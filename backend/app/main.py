"""FastAPI application for LCMS Studio (Agilent .D Analyzer)."""

from __future__ import annotations

import shutil
import tempfile
import uuid
import zipfile
from dataclasses import asdict
from pathlib import Path
from typing import Any, Dict, List, Optional

import numpy as np
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles

from .analysis.chromatogram import (
    detect_and_integrate_peaks,
    integrate_manual_ranges,
    process_signal,
)
from .analysis.ms import (
    analyze_compound_adducts,
    extract_eic_trace,
    extract_eics,
    extract_spectrum,
    simulate_isotope_pattern,
)
from .analysis.report import generate_html_report, peaks_to_csv
from .models import (
    ChromatogramRequest,
    CompareRunsRequest,
    CompoundAnalysisRequest,
    EICRequest,
    IsotopeRequest,
    LCMSRun,
    ManualIntegrateRequest,
    PeakDetectRequest,
    SpectrumRequest,
)
from .parsers import ParserRegistry

PROJECT_ROOT = Path(__file__).resolve().parents[2]
SAMPLE_DIR = PROJECT_ROOT / "sample_data"
FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"


def _find_sample_zip() -> Optional[Path]:
    if not SAMPLE_DIR.exists():
        return None
    zips = sorted(SAMPLE_DIR.glob("*.zip"))
    return zips[0] if zips else None

app = FastAPI(title="LCMS Studio API", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# In-memory store for loaded LCMS runs + extracted temp directories
RUNS: Dict[str, LCMSRun] = {}
TEMP_DIRS: List[Path] = []


def _serialize_run_summary(run: LCMSRun) -> Dict[str, Any]:
    m = run.metadata
    uv_list = [
        {
            "signal_id": k,
            "label": v.label,
            "units": v.units,
            "wavelength_nm": v.wavelength_nm,
            "points": int(len(v.rt)),
            "rt_range": [round(float(v.rt[0]), 3), round(float(v.rt[-1]), 3)] if len(v.rt) else [0.0, 0.0],
        }
        for k, v in run.uv_signals.items()
    ]
    ms_list = [
        {
            "signal_id": k,
            "label": v.label,
            "polarity": v.polarity,
            "ionization": v.ionization,
            "scans": int(len(v.rt)),
            "rt_range": [round(float(v.rt[0]), 3), round(float(v.rt[-1]), 3)] if len(v.rt) else [0.0, 0.0],
            "mz_range": [round(v.mz_min, 1), round(v.mz_max, 1)],
        }
        for k, v in run.ms_signals.items()
    ]
    return {
        "run_id": run.run_id,
        "sample_name": m.sample_name,
        "folder_name": m.folder_name,
        "acquired_at": m.acquired_at,
        "instrument": m.instrument or m.vendor,
        "method_name": m.method_name,
        "vial_location": m.vial_location,
        "stop_time_min": m.stop_time_min,
        "ms_polarity": m.ms_polarity,
        "uv_signals": uv_list,
        "ms_signals": ms_list,
    }


def _load_from_directory(root_dir: Path) -> List[Dict[str, Any]]:
    discovered = ParserRegistry.discover_runs(root_dir)
    if not discovered:
        raise ValueError("No valid Agilent .D folders containing .ch or .MS files were found.")
    loaded = []
    for path in discovered:
        parser = ParserRegistry.find_parser(path)
        run_id = f"run_{uuid.uuid4().hex[:8]}"
        run = parser.parse_run(path, run_id)
        RUNS[run_id] = run
        loaded.append(_serialize_run_summary(run))
    return loaded


def _load_sample_dataset() -> List[Dict[str, Any]]:
    sample_zip = _find_sample_zip()
    if sample_zip is None or not sample_zip.exists():
        return []
    tmp_dir = Path(tempfile.mkdtemp(prefix="lcms_sample_"))
    TEMP_DIRS.append(tmp_dir)
    with zipfile.ZipFile(sample_zip, "r") as zf:
        zf.extractall(tmp_dir)
    return _load_from_directory(tmp_dir)


def _get_run(run_id: str) -> LCMSRun:
    run = RUNS.get(run_id)
    if run is None:
        raise HTTPException(status_code=404, detail=f"Run '{run_id}' not found.")
    return run


def _get_ms(run: LCMSRun, ms_signal: Optional[str]):
    if not run.ms_signals:
        raise HTTPException(status_code=400, detail="This run contains no MS data.")
    key = ms_signal if (ms_signal and ms_signal in run.ms_signals) else next(iter(run.ms_signals))
    return run.ms_signals[key]


@app.on_event("startup")
def on_startup() -> None:
    if not RUNS and _find_sample_zip() is not None:
        try:
            _load_sample_dataset()
        except Exception:
            pass


@app.get("/api/health")
def health() -> Dict[str, Any]:
    return {"status": "ok", "loaded_runs": len(RUNS), "supported_formats": ["Agilent .D"]}


@app.get("/api/runs")
def list_runs() -> Dict[str, Any]:
    return {"runs": [_serialize_run_summary(r) for r in RUNS.values()]}


@app.post("/api/load-sample")
def load_sample() -> Dict[str, Any]:
    loaded = _load_sample_dataset()
    return {"loaded": loaded, "runs": [_serialize_run_summary(r) for r in RUNS.values()]}


@app.delete("/api/runs/{run_id}")
def delete_run(run_id: str) -> Dict[str, Any]:
    if run_id not in RUNS:
        raise HTTPException(status_code=404, detail="Run not found.")
    del RUNS[run_id]
    return {"deleted": run_id, "runs": [_serialize_run_summary(r) for r in RUNS.values()]}


@app.post("/api/upload")
async def upload_files(files: List[UploadFile] = File(...)) -> Dict[str, Any]:
    """Accept either .zip archive(s) or a multi-file directory upload (webkitRelativePath)."""
    if not files:
        raise HTTPException(status_code=400, detail="No files uploaded.")

    tmp_dir = Path(tempfile.mkdtemp(prefix="lcms_upload_"))
    TEMP_DIRS.append(tmp_dir)

    try:
        for uf in files:
            raw_name = (uf.filename or "upload").replace("\\", "/")
            # Prevent path traversal
            safe_parts = [p for p in Path(raw_name).parts if p not in ("", ".", "..", "/")]
            if not safe_parts:
                continue
            dest = tmp_dir.joinpath(*safe_parts)
            dest.parent.mkdir(parents=True, exist_ok=True)
            content = await uf.read()
            dest.write_bytes(content)

            if dest.suffix.lower() == ".zip":
                extract_dir = dest.parent / f"{dest.stem}_extracted"
                extract_dir.mkdir(parents=True, exist_ok=True)
                with zipfile.ZipFile(dest, "r") as zf:
                    # Safe extraction preventing ZipSlip
                    for member in zf.infolist():
                        m_parts = [p for p in Path(member.filename.replace("\\", "/")).parts if p not in ("", ".", "..", "/")]
                        if not m_parts or "__MACOSX" in m_parts:
                            continue
                        target = extract_dir.joinpath(*m_parts)
                        if member.is_dir():
                            target.mkdir(parents=True, exist_ok=True)
                        else:
                            target.parent.mkdir(parents=True, exist_ok=True)
                            with zf.open(member) as src, target.open("wb") as dst:
                                shutil.copyfileobj(src, dst)

        loaded = _load_from_directory(tmp_dir)
        return {"loaded": loaded, "runs": [_serialize_run_summary(r) for r in RUNS.values()]}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except zipfile.BadZipFile:
        raise HTTPException(status_code=400, detail="Uploaded ZIP archive is corrupted.")
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to parse uploaded LCMS data: {exc}")


@app.get("/api/runs/{run_id}/metadata")
def get_metadata(run_id: str) -> Dict[str, Any]:
    run = _get_run(run_id)
    d = asdict(run.metadata)
    return d


@app.post("/api/runs/{run_id}/chromatogram")
def get_chromatograms(run_id: str, req: ChromatogramRequest) -> Dict[str, Any]:
    run = _get_run(run_id)
    resp: Dict[str, Any] = {"run_id": run_id, "uv": None, "tic": None, "bpc": None}

    if run.uv_signals:
        uv_key = req.uv_signal if (req.uv_signal and req.uv_signal in run.uv_signals) else next(iter(run.uv_signals))
        uv = run.uv_signals[uv_key]
        corr, bl, sm = process_signal(
            uv.rt, uv.intensity,
            baseline_correct=req.baseline_correct,
            baseline_lam=req.baseline_lam,
            baseline_p=req.baseline_p,
            smooth_window=req.smooth_window,
        )
        resp["uv"] = {
            "signal_id": uv.signal_id,
            "label": uv.label,
            "units": uv.units,
            "wavelength_nm": uv.wavelength_nm,
            "rt": [round(float(x), 4) for x in uv.rt],
            "intensity": [round(float(x), 3) for x in corr],
            "raw_intensity": [round(float(x), 3) for x in sm],
            "baseline": [round(float(x), 3) for x in bl],
        }

    if run.ms_signals:
        ms_key = req.ms_signal if (req.ms_signal and req.ms_signal in run.ms_signals) else next(iter(run.ms_signals))
        ms = run.ms_signals[ms_key]
        aligned_rt = ms.rt - req.ms_delay_min
        tic_corr, tic_bl, _ = process_signal(
            aligned_rt, ms.tic,
            baseline_correct=req.baseline_correct,
            baseline_lam=req.baseline_lam,
            baseline_p=req.baseline_p,
            smooth_window=req.smooth_window,
        )
        bpc_corr, _bpc_bl, _ = process_signal(
            aligned_rt, ms.bpc_intensity,
            baseline_correct=False,
            smooth_window=req.smooth_window,
        )
        rt_list = [round(float(x), 4) for x in aligned_rt]
        resp["tic"] = {
            "signal_id": ms.signal_id,
            "label": f"{ms.label} — TIC",
            "units": "Counts",
            "rt": rt_list,
            "intensity": [round(float(x), 1) for x in tic_corr],
            "baseline": [round(float(x), 1) for x in tic_bl],
        }
        resp["bpc"] = {
            "signal_id": ms.signal_id,
            "label": f"{ms.label} — BPC",
            "units": "Counts",
            "rt": rt_list,
            "intensity": [round(float(x), 1) for x in bpc_corr],
            "base_peak_mz": [round(float(x), 2) for x in ms.bpc_mz],
        }

    return resp


@app.post("/api/runs/{run_id}/peaks/detect")
def detect_peaks(run_id: str, req: PeakDetectRequest) -> Dict[str, Any]:
    run = _get_run(run_id)
    try:
        return detect_and_integrate_peaks(
            run,
            signal_type=req.signal_type,
            signal_id=req.signal_id,
            baseline_correct=req.baseline_correct,
            baseline_lam=req.baseline_lam,
            baseline_p=req.baseline_p,
            smooth_window=req.smooth_window,
            prominence_pct=req.prominence_pct,
            min_height_pct=req.min_height_pct,
            min_distance_min=req.min_distance_min,
            rt_min=req.rt_min,
            rt_max=req.rt_max,
            ms_delay_min=req.ms_delay_min,
            ms_signal=req.ms_signal,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/runs/{run_id}/peaks/manual")
def manual_peaks(run_id: str, req: ManualIntegrateRequest) -> Dict[str, Any]:
    run = _get_run(run_id)
    try:
        return integrate_manual_ranges(
            run,
            ranges=req.ranges,
            signal_type=req.signal_type,
            signal_id=req.signal_id,
            baseline_correct=req.baseline_correct,
            baseline_lam=req.baseline_lam,
            baseline_p=req.baseline_p,
            ms_delay_min=req.ms_delay_min,
            ms_signal=req.ms_signal,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/runs/{run_id}/spectrum")
def get_spectrum(run_id: str, req: SpectrumRequest) -> Dict[str, Any]:
    run = _get_run(run_id)
    ms = _get_ms(run, req.ms_signal)
    return extract_spectrum(
        ms,
        rt_start=req.rt_start,
        rt_end=req.rt_end,
        bg_start=req.bg_start,
        bg_end=req.bg_end,
        ms_delay_min=req.ms_delay_min,
        bin_width=req.bin_width,
        min_rel_intensity=req.min_rel_intensity,
    )


@app.post("/api/runs/{run_id}/eic")
def get_eics(run_id: str, req: EICRequest) -> Dict[str, Any]:
    run = _get_run(run_id)
    ms = _get_ms(run, req.ms_signal)
    traces = extract_eics(
        ms,
        targets=req.targets,
        ms_delay_min=req.ms_delay_min,
        smooth_window=req.smooth_window,
    )
    return {"run_id": run_id, "ms_signal": ms.signal_id, "traces": traces}


@app.post("/api/runs/{run_id}/compound")
def analyze_compound(run_id: str, req: CompoundAnalysisRequest) -> Dict[str, Any]:
    run = _get_run(run_id)
    ms = run.ms_signals.get(req.ms_signal) if req.ms_signal else (next(iter(run.ms_signals.values())) if run.ms_signals else None)
    try:
        res = analyze_compound_adducts(
            query=req.query,
            query_type=req.query_type,
            polarity=req.polarity,
            tolerance=req.tolerance,
            ms=ms,
            ms_delay_min=req.ms_delay_min,
        )
        res["name"] = req.name
        return res
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/runs/{run_id}/isotope")
def analyze_isotope(run_id: str, req: IsotopeRequest) -> Dict[str, Any]:
    run = _get_run(run_id)
    ms = run.ms_signals.get(req.ms_signal) if req.ms_signal else (next(iter(run.ms_signals.values())) if run.ms_signals else None)
    try:
        return simulate_isotope_pattern(
            query=req.query,
            query_type=req.query_type,
            adduct=req.adduct,
            ms=ms,
            rt_start=req.rt_start,
            rt_end=req.rt_end,
            bg_start=req.bg_start,
            bg_end=req.bg_end,
            ms_delay_min=req.ms_delay_min,
            mz_window=req.mz_window,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/compare")
def compare_runs(req: CompareRunsRequest) -> Dict[str, Any]:
    """Compare multiple runs (overlay/stacked traces + reaction conversion table)."""
    traces = []
    reaction_matrix = []

    for rid in req.run_ids:
        run = RUNS.get(rid)
        if run is None:
            continue
        st = req.signal_type.upper()
        rt_arr: Optional[np.ndarray] = None
        y_arr: Optional[np.ndarray] = None
        units = ""

        if st == "UV" and run.uv_signals:
            uv = next(iter(run.uv_signals.values()))
            rt_arr = uv.rt
            y_arr, _, _ = process_signal(uv.rt, uv.intensity, baseline_correct=req.baseline_correct)
            units = uv.units
        elif st in ("TIC", "BPC") and run.ms_signals:
            ms = next(iter(run.ms_signals.values()))
            rt_arr = ms.rt - req.ms_delay_min
            raw_y = ms.bpc_intensity if st == "BPC" else ms.tic
            y_arr, _, _ = process_signal(rt_arr, raw_y, baseline_correct=req.baseline_correct if st == "TIC" else False)
            units = "Counts"
        elif st == "EIC" and run.ms_signals and req.eic_mz is not None:
            ms = next(iter(run.ms_signals.values()))
            eic = extract_eic_trace(ms, req.eic_mz, tolerance=req.eic_tolerance, ms_delay_min=req.ms_delay_min)
            rt_arr = np.array(eic["rt"], dtype=np.float64)
            y_arr = np.array(eic["intensity"], dtype=np.float64)
            units = "Counts"

        if rt_arr is not None and y_arr is not None and len(y_arr) > 0:
            plot_y = y_arr.copy()
            if req.normalize:
                mx = float(np.max(plot_y))
                if mx > 0:
                    plot_y = plot_y / mx * 100.0
                units = "% Max"
            traces.append({
                "run_id": rid,
                "sample_name": run.metadata.sample_name,
                "acquired_at": run.metadata.acquired_at,
                "units": units,
                "rt": [round(float(x), 4) for x in rt_arr],
                "intensity": [round(float(x), 3) for x in plot_y],
            })

        # Optional reaction monitoring peak area comparison across runs
        if req.reaction_peaks:
            sig_for_int = "UV" if (st == "UV" and run.uv_signals) else ("TIC" if run.ms_signals else "UV")
            try:
                integ = integrate_manual_ranges(
                    run,
                    ranges=req.reaction_peaks,
                    signal_type=sig_for_int,
                    baseline_correct=req.baseline_correct,
                    ms_delay_min=req.ms_delay_min,
                )
                reaction_matrix.append({
                    "run_id": rid,
                    "sample_name": run.metadata.sample_name,
                    "acquired_at": run.metadata.acquired_at,
                    "total_area": integ["total_area"],
                    "peaks": integ["peaks"],
                })
            except Exception:
                pass

    return {"signal_type": req.signal_type, "traces": traces, "reaction_matrix": reaction_matrix}


@app.post("/api/runs/{run_id}/export/csv")
def export_csv(run_id: str, req: PeakDetectRequest) -> PlainTextResponse:
    run = _get_run(run_id)
    peaks_res = detect_and_integrate_peaks(
        run,
        signal_type=req.signal_type,
        signal_id=req.signal_id,
        baseline_correct=req.baseline_correct,
        baseline_lam=req.baseline_lam,
        baseline_p=req.baseline_p,
        smooth_window=req.smooth_window,
        prominence_pct=req.prominence_pct,
        min_height_pct=req.min_height_pct,
        min_distance_min=req.min_distance_min,
        rt_min=req.rt_min,
        rt_max=req.rt_max,
        ms_delay_min=req.ms_delay_min,
        ms_signal=req.ms_signal,
    )
    csv_text = peaks_to_csv(run, peaks_res["peaks"])
    fname = f"{run.metadata.sample_name}_peaks.csv"
    return PlainTextResponse(
        content=csv_text,
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@app.post("/api/runs/{run_id}/export/html")
def export_html(run_id: str, req: PeakDetectRequest) -> HTMLResponse:
    run = _get_run(run_id)
    chroms = get_chromatograms(
        run_id,
        ChromatogramRequest(
            baseline_correct=req.baseline_correct,
            baseline_lam=req.baseline_lam,
            baseline_p=req.baseline_p,
            smooth_window=req.smooth_window,
            ms_delay_min=req.ms_delay_min,
        ),
    )
    peaks_res = detect_and_integrate_peaks(
        run,
        signal_type=req.signal_type,
        signal_id=req.signal_id,
        baseline_correct=req.baseline_correct,
        baseline_lam=req.baseline_lam,
        baseline_p=req.baseline_p,
        smooth_window=req.smooth_window,
        prominence_pct=req.prominence_pct,
        min_height_pct=req.min_height_pct,
        min_distance_min=req.min_distance_min,
        rt_min=req.rt_min,
        rt_max=req.rt_max,
        ms_delay_min=req.ms_delay_min,
        ms_signal=req.ms_signal,
    )
    html_doc = generate_html_report(run, peaks_res, chroms.get("uv") or {}, chroms.get("tic") or {})
    fname = f"{run.metadata.sample_name}_report.html"
    return HTMLResponse(
        content=html_doc,
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


# Serve built React frontend if present
if FRONTEND_DIST.exists():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIST), html=True), name="frontend")
