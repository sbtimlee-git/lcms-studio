"""Build standalone bilingual (KR/EN) LCMS Studio HTML apps:
1. Public GitHub Pages web app (docs/index.html) with a clean synthetic Suzuki coupling demo dataset
   (zero private lab data exposed).
2. Optional private local artifact preloaded with local .D samples.
"""

from __future__ import annotations

import base64
import gzip
import json
import math
import re
import subprocess
import sys
from dataclasses import asdict
from pathlib import Path
from typing import Any, Dict, List

import numpy as np

PROJECT_ROOT = Path(__file__).resolve().parents[1]
TEMPLATE_PATH = PROJECT_ROOT / "scripts" / "template_studio.html"
PUBLIC_OUT = PROJECT_ROOT / "docs" / "index.html"


def _gaussian(x: np.ndarray, mu: float, sigma: float, amp: float) -> np.ndarray:
    return amp * np.exp(-0.5 * ((x - mu) / sigma) ** 2)


def build_synthetic_demo_runs() -> List[Dict[str, Any]]:
    """Create 2 realistic synthetic Agilent 1220 LC + G6135B MSD runs (Suzuki coupling 1hr vs 4hr)."""
    rng = np.random.default_rng(42)
    uv_rt = np.linspace(0.0, 12.0, 1800)
    ms_rt = np.linspace(0.05, 11.98, 560)
    delay = 0.05  # realistic UV -> MS tubing delay

    # Chemical species in demo reaction:
    # 1) SM: 4-Bromoacetophenone (C8H7BrO, exact 197.9680 -> [M+H]+ 198.98 (100%), M+2 200.98 (97.3%))
    # 2) Product: 4-Phenylacetophenone (C14H12O, exact 196.0888 -> [M+H]+ 197.10, [M+Na]+ 219.08, [2M+H]+ 393.19)
    # 3) Byproduct: 4,4'-Diacetylbiphenyl (C16H14O2, exact 238.0994 -> [M+H]+ 239.11, [M+Na]+ 261.09)
    configs = [
        {
            "run_id": "demo_1hr",
            "sample_name": "Demo_Suzuki_Rxn_1hr",
            "acquired_at": "Demo Run 1 (1 hr)",
            "vial": "Vial 1",
            "sm_uv": 980.0,
            "prod_uv": 640.0,
            "byp_uv": 85.0,
        },
        {
            "run_id": "demo_4hr",
            "sample_name": "Demo_Suzuki_Rxn_4hr",
            "acquired_at": "Demo Run 2 (4 hr)",
            "vial": "Vial 2",
            "sm_uv": 195.0,
            "prod_uv": 1410.0,
            "byp_uv": 92.0,
        },
    ]

    gradient = [
        {"time_min": 0.0, "percent_a": 90.0, "percent_b": 10.0, "flow_ml_min": 0.7},
        {"time_min": 7.0, "percent_a": 0.0, "percent_b": 100.0, "flow_ml_min": 0.7},
        {"time_min": 12.0, "percent_a": 0.0, "percent_b": 100.0, "flow_ml_min": 0.7},
    ]

    runs = []
    for cfg in configs:
        # UV baseline drift + solvent front + 3 peaks
        uv_bl = 12.0 + 0.9 * uv_rt + 6.0 * np.sin(uv_rt * 0.4)
        uv_y = (
            uv_bl
            + _gaussian(uv_rt, 0.35, 0.05, 420.0)  # solvent front
            + _gaussian(uv_rt, 5.42, 0.065, cfg["sm_uv"])
            + _gaussian(uv_rt, 7.85, 0.072, cfg["prod_uv"])
            + _gaussian(uv_rt, 9.60, 0.075, cfg["byp_uv"])
            + rng.normal(0.0, 1.4, size=len(uv_rt))
        )

        # MS envelopes shifted by +0.05 min delay
        sm_env = _gaussian(ms_rt, 5.42 + delay, 0.075, cfg["sm_uv"] * 3200.0)
        prod_env = _gaussian(ms_rt, 7.85 + delay, 0.082, cfg["prod_uv"] * 4100.0)
        byp_env = _gaussian(ms_rt, 9.60 + delay, 0.085, cfg["byp_uv"] * 2800.0)

        bg_ions = [
            (102.1, 45000), (149.0, 62000), (214.1, 38000),
            (279.2, 51000), (391.3, 42000), (413.3, 29000),
        ]

        scans = []
        tic = []
        bpc = []
        bpmz = []
        for i in range(len(ms_rt)):
            ion_map: Dict[float, float] = {}
            for bm, bi in bg_ions:
                ion_map[bm] = max(100.0, bi * (0.85 + 0.3 * rng.random()))

            # SM: 4-Bromoacetophenone C8H7BrO ([M+H]+ 199.0 / 201.0 exact 79Br/81Br doublet + 13C)
            s_amp = float(sm_env[i])
            if s_amp > 2000:
                sm_peaks = [
                    (199.0, 1.000), (200.0, 0.089), (201.0, 0.977), (202.0, 0.086),  # [M+H]+
                    (221.0, 0.240), (223.0, 0.234),  # [M+Na]+
                    (240.0, 0.140), (242.0, 0.136),  # [M+ACN+H]+
                    (181.0, 0.110), (183.0, 0.107),  # [M-H2O+H]+
                ]
                for mz_v, rel in sm_peaks:
                    v = s_amp * rel * (0.96 + 0.08 * rng.random())
                    ion_map[mz_v] = ion_map.get(mz_v, 0.0) + v

            # Product: 4-Phenylacetophenone C14H12O ([M+H]+ 197.1, M+1 198.1, [M+Na]+ 219.1, [2M+H]+ 393.2)
            p_amp = float(prod_env[i])
            if p_amp > 2000:
                p_peaks = [
                    (197.1, 1.000), (198.1, 0.154), (199.1, 0.013),
                    (219.1, 0.310), (220.1, 0.048),
                    (238.1, 0.160),
                    (393.2, 0.185), (394.2, 0.056),
                ]
                for mz_v, rel in p_peaks:
                    v = p_amp * rel * (0.96 + 0.08 * rng.random())
                    ion_map[mz_v] = ion_map.get(mz_v, 0.0) + v

            # Byproduct: 4,4'-Diacetylbiphenyl C16H14O2 ([M+H]+ 239.1, [M+Na]+ 261.1)
            b_amp = float(byp_env[i])
            if b_amp > 2000:
                b_peaks = [
                    (239.1, 1.000), (240.1, 0.176), (241.1, 0.018),
                    (261.1, 0.280), (262.1, 0.049),
                ]
                for mz_v, rel in b_peaks:
                    v = b_amp * rel * (0.96 + 0.08 * rng.random())
                    ion_map[mz_v] = ion_map.get(mz_v, 0.0) + v

            pk_list = sorted([[round(m, 1), int(round(v))] for m, v in ion_map.items()], key=lambda x: x[0])
            scans.append(pk_list)
            t_sum = sum(v for _, v in pk_list)
            bp = max(pk_list, key=lambda x: x[1])
            tic.append(int(t_sum))
            bpc.append(int(bp[1]))
            bpmz.append(float(bp[0]))

        raw_acq = (
            f"Data File  : {cfg['sample_name']}.D (Synthetic Demo Dataset)\n"
            f"Acq. Method: DEMO_12min_254nm.M\n"
            f"Pump Flow  : 0.700 mL/min | Stoptime: 12.00 min | Column Temp: 35.0 C | Inj: 5.0 uL\n"
            f"Solvent A  : H2O 0.1% Formic acid\n"
            f"Solvent B  : ACN 0.1% Formic acid\n"
            f"Gradient   : 0 min (10% B) -> 7.0 min (100% B) -> 12.0 min (100% B)\n"
            f"VWD        : 254 nm (5 Hz)\n"
            f"MSD        : API-ES Positive, m/z 100 - 1200, Fragmentor 70 V\n"
        )

        runs.append({
            "run_id": cfg["run_id"],
            "metadata": {
                "sample_name": cfg["sample_name"],
                "folder_name": f"{cfg['sample_name']}.D",
                "acquired_at": cfg["acquired_at"],
                "operator": "DEMO",
                "instrument": "Agilent LC + G6135B MSD (Demo)",
                "method_name": "DEMO_12min_254nm.M",
                "flow_ml_min": 0.7,
                "stop_time_min": 12.0,
                "column_temp_c": 35.0,
                "injection_vol_ul": 5.0,
                "solvent_a": "H2O 0.1% Formic acid",
                "solvent_b": "ACN 0.1% Formic acid",
                "gradient": gradient,
                "uv_wavelength_nm": 254.0,
                "uv_sampling_hz": 5.0,
                "ms_ionization": "API-ES",
                "ms_polarity": "Positive",
                "ms_mass_range": [100.0, 1200.0],
                "ms_fragmentor_v": 70.0,
                "dilution": 1.0,
                "vial_location": cfg["vial"],
                "vendor": "Agilent ChemStation",
                "raw_acq_text": raw_acq,
            },
            "uv": {
                "label": "VWD1A, Wavelength=254 nm",
                "units": "mAU",
                "wavelength": 254.0,
                "rt": [round(float(x), 4) for x in uv_rt],
                "intensity": [round(float(x), 2) for x in uv_y],
            },
            "ms": {
                "rt": [round(float(x), 4) for x in ms_rt],
                "tic": tic,
                "bpc": bpc,
                "bpmz": bpmz,
                "scans": scans,
            },
        })
    return runs


def build_private_local_runs(d_root: Path) -> List[Dict[str, Any]]:
    sys.path.insert(0, str(PROJECT_ROOT / "backend"))
    from app.parsers import ParserRegistry

    runs_payload = []
    for i, r in enumerate(ParserRegistry.discover_runs(d_root)):
        run = ParserRegistry.find_parser(r).parse_run(r, f"sample_{i+1}")
        uv = next(iter(run.uv_signals.values())) if run.uv_signals else None
        ms = next(iter(run.ms_signals.values())) if run.ms_signals else None
        scans = []
        if ms:
            for mzs, ints in zip(ms.scan_mzs, ms.scan_intensities):
                if len(mzs) == 0:
                    scans.append([])
                    continue
                mx = float(ints.max())
                order = ints.argsort()[::-1]
                kept = []
                for j in order[:35]:
                    if ints[j] < mx * 0.008 and len(kept) >= 10:
                        break
                    kept.append([round(float(mzs[j]), 1), int(round(float(ints[j])))])
                kept.sort(key=lambda x: x[0])
                scans.append(kept)

        runs_payload.append({
            "run_id": run.run_id,
            "metadata": asdict(run.metadata),
            "uv": {
                "label": uv.label,
                "units": uv.units,
                "wavelength": uv.wavelength_nm,
                "rt": [round(float(x), 4) for x in uv.rt[::2]],
                "intensity": [round(float(x), 2) for x in uv.intensity[::2]],
            } if uv else None,
            "ms": {
                "rt": [round(float(x), 4) for x in ms.rt],
                "tic": [int(round(float(x))) for x in ms.tic],
                "bpc": [int(round(float(x))) for x in ms.bpc_intensity],
                "bpmz": [round(float(x), 1) for x in ms.bpc_mz],
                "scans": scans,
            } if ms else None,
        })
    return runs_payload


def render_html(
    runs: List[Dict[str, Any]],
    presets: List[Dict[str, Any]],
    reaction_peaks: List[Dict[str, Any]],
    out_path: Path,
) -> None:
    raw_json = json.dumps(runs, separators=(",", ":")).encode("utf-8")
    b64 = base64.b64encode(gzip.compress(raw_json, compresslevel=9)).decode("ascii")
    tpl = TEMPLATE_PATH.read_text(encoding="utf-8")
    html = (
        tpl.replace("__PRELOADED_DATA_B64__", b64, 1)
        .replace("__BUILD_PRESETS__", json.dumps(presets, ensure_ascii=False), 1)
        .replace("__DEFAULT_REACTION_PEAKS__", json.dumps(reaction_peaks, ensure_ascii=False), 1)
    )
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(html, encoding="utf-8")

    # Verify JS syntax
    m = re.search(r"<script>([\s\S]*?)</script>", html)
    assert m is not None
    chk = PROJECT_ROOT / "scripts" / "_tmp_check.js"
    chk.write_text(m.group(1), encoding="utf-8")
    res = subprocess.run(["node", "--check", str(chk)], capture_output=True, text=True)
    chk.unlink(missing_ok=True)
    if res.returncode != 0:
        raise RuntimeError(f"JS syntax check failed for {out_path}: {res.stderr}")
    print(f"Built {out_path} ({len(html):,} bytes, JS syntax OK)")


def main() -> None:
    import argparse

    parser = argparse.ArgumentParser(description="Build standalone bilingual LCMS Studio HTML.")
    parser.add_argument("--data-dir", type=Path, default=None, help="Optional directory containing Agilent .D folders")
    parser.add_argument("--out", type=Path, default=PUBLIC_OUT, help="Output HTML file path")
    args = parser.parse_args()

    if args.data_dir and args.data_dir.exists():
        runs = build_private_local_runs(args.data_dir)
        presets = [
            {"name": "Target MW", "query": "300.1", "btnKo": "MW 예시", "btnEn": "MW Example", "mz": 301.1},
            {"name": "Br Compound", "query": "C9H7BrN2", "btnKo": "C9H7BrN2 (Br)", "btnEn": "C9H7BrN2 (Br)", "mz": 222.99},
            {"name": "SMILES (Br)", "query": "Brc1ccc(-c2ccn[nH]2)cc1", "btnKo": "SMILES 예시", "btnEn": "SMILES Example", "mz": 222.99},
        ]
        rp = [
            {"id": "rp1", "label": "Peak A", "rt_start": 5.0, "rt_end": 5.5},
            {"id": "rp2", "label": "Peak B", "rt_start": 7.5, "rt_end": 8.0},
        ]
        render_html(runs, presets, rp, args.out)
        return

    # Default: Public GitHub Pages build with clean synthetic Suzuki coupling demo
    demo_runs = build_synthetic_demo_runs()
    demo_presets = [
        {"name": "4-Bromoacetophenone (SM)", "query": "C8H7BrO", "btnKo": "반응물 C8H7BrO (Br)", "btnEn": "SM: C8H7BrO (Br)", "mz": 198.98},
        {"name": "4-Phenylacetophenone (Product)", "query": "C14H12O", "btnKo": "생성물 C14H12O", "btnEn": "Product: C14H12O", "mz": 197.10},
        {"name": "SM (SMILES)", "query": "CC(=O)c1ccc(Br)cc1", "btnKo": "SMILES 예시 (Br)", "btnEn": "SMILES Example (Br)", "mz": 198.98},
        {"name": "Byproduct (C16H14O2)", "query": "C16H14O2", "btnKo": "부산물 C16H14O2", "btnEn": "Byproduct: C16H14O2", "mz": 239.11},
    ]
    demo_rp = [
        {"id": "rp1", "label": "SM (4-Br)", "rt_start": 5.20, "rt_end": 5.65},
        {"id": "rp2", "label": "Product", "rt_start": 7.60, "rt_end": 8.10},
        {"id": "rp3", "label": "Byproduct", "rt_start": 9.35, "rt_end": 9.85},
    ]
    render_html(demo_runs, demo_presets, demo_rp, args.out)
    if args.out == PUBLIC_OUT:
        root_index = PROJECT_ROOT / "index.html"
        root_index.write_text(PUBLIC_OUT.read_text(encoding="utf-8"), encoding="utf-8")
        print(f"Synced {root_index}")


if __name__ == "__main__":
    main()
