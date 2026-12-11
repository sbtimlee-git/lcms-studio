"""Chromatogram signal processing: AsLS baseline, smoothing, peak picking, and integration."""

from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple
import numpy as np
from scipy import sparse
from scipy.sparse.linalg import spsolve
from scipy.signal import find_peaks, savgol_filter

from ..models import LCMSRun, ManualPeakRange, MSScanData


def baseline_asls(y: np.ndarray, lam: float = 1e5, p: float = 0.005, niter: int = 10) -> np.ndarray:
    """Asymmetric Least Squares (Eilers & Boelens, 2005) baseline estimation."""
    n = len(y)
    if n < 5:
        return np.zeros_like(y)
    D = sparse.diags([1.0, -2.0, 1.0], [0, -1, -2], shape=(n, n - 2), format="csc")
    D_term = lam * (D @ D.T)
    w = np.ones(n, dtype=np.float64)
    z = np.zeros(n, dtype=np.float64)
    for _ in range(niter):
        W = sparse.spdiags(w, 0, n, n, format="csc")
        Z = W + D_term
        z = spsolve(Z, w * y)
        w = p * (y > z) + (1.0 - p) * (y <= z)
    return z


def smooth_signal(y: np.ndarray, window: int = 0) -> np.ndarray:
    """Apply optional Savitzky-Golay smoothing."""
    if window < 3 or len(y) < 5:
        return y.copy()
    w = min(window, len(y))
    if w % 2 == 0:
        w -= 1
    if w < 3:
        return y.copy()
    poly = min(2, w - 1)
    return savgol_filter(y, window_length=w, polyorder=poly)


def process_signal(
    rt: np.ndarray,
    intensity: np.ndarray,
    baseline_correct: bool = False,
    baseline_lam: float = 1e5,
    baseline_p: float = 0.005,
    smooth_window: int = 0,
) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Return (processed_intensity, baseline, raw_smoothed)."""
    y = smooth_signal(intensity, smooth_window)
    if baseline_correct and len(y) >= 5:
        bl = baseline_asls(y, lam=baseline_lam, p=baseline_p)
        corrected = y - bl
        return corrected, bl, y
    return y, np.zeros_like(y), y


def _get_ms_peak_summary(ms: Optional[MSScanData], rt_peak: float, ms_delay_min: float = 0.0) -> Dict[str, Any]:
    """Find the closest MS scan (accounting for UV->MS delay) and return base peak + top ions."""
    if ms is None or len(ms.rt) == 0:
        return {"base_peak_mz": None, "top_ions": []}
    # MS sees the analyte at rt_ms = rt_uv + ms_delay_min
    target_ms_rt = rt_peak + ms_delay_min
    idx = int(np.argmin(np.abs(ms.rt - target_ms_rt)))
    if abs(ms.rt[idx] - target_ms_rt) > 0.5:
        return {"base_peak_mz": None, "top_ions": []}
    mzs = ms.scan_mzs[idx]
    ints = ms.scan_intensities[idx]
    if len(mzs) == 0:
        return {"base_peak_mz": None, "top_ions": []}
    order = np.argsort(ints)[::-1]
    top_ions = []
    max_int = float(ints[order[0]])
    for j in order[:5]:
        mz_v = round(float(mzs[j]), 2)
        rel = round(float(ints[j]) / max_int * 100.0, 1) if max_int > 0 else 0.0
        # Deduplicate ions within 0.3 Da
        if all(abs(mz_v - prev["mz"]) > 0.35 for prev in top_ions):
            top_ions.append({"mz": mz_v, "rel_intensity": rel})
    return {
        "base_peak_mz": round(float(mzs[order[0]]), 2),
        "top_ions": top_ions[:3],
    }


def _find_peak_bounds(y: np.ndarray, peak_idx: int, min_val: float = 0.0) -> Tuple[int, int]:
    """Walk left and right from a peak apex until local valley or baseline crossing."""
    n = len(y)
    # Walk left
    l = peak_idx
    while l > 0 and y[l - 1] <= y[l] and y[l] > min_val:
        l -= 1
    # Walk right
    r = peak_idx
    while r < n - 1 and y[r + 1] <= y[r] and y[r] > min_val:
        r += 1
    return l, r


def _resolve_signal(
    run: LCMSRun,
    signal_type: str,
    signal_id: Optional[str] = None,
    ms_delay_min: float = 0.0,
) -> Tuple[np.ndarray, np.ndarray, str, str]:
    """Return (rt, intensity, units, label) for UV, TIC, or BPC."""
    st = signal_type.upper()
    if st == "UV":
        if not run.uv_signals:
            raise ValueError("No UV chromatogram available in this run")
        key = signal_id if (signal_id and signal_id in run.uv_signals) else next(iter(run.uv_signals))
        chrom = run.uv_signals[key]
        return chrom.rt.copy(), chrom.intensity.copy(), chrom.units, chrom.label
    if not run.ms_signals:
        raise ValueError("No MS scan data available in this run")
    ms_key = signal_id if (signal_id and signal_id in run.ms_signals) else next(iter(run.ms_signals))
    ms = run.ms_signals[ms_key]
    aligned_rt = ms.rt - ms_delay_min
    if st == "BPC":
        return aligned_rt, ms.bpc_intensity.copy(), "Counts", f"{ms.signal_id} BPC"
    return aligned_rt, ms.tic.copy(), "Counts", f"{ms.signal_id} TIC"


def detect_and_integrate_peaks(
    run: LCMSRun,
    signal_type: str = "UV",
    signal_id: Optional[str] = None,
    baseline_correct: bool = True,
    baseline_lam: float = 1e5,
    baseline_p: float = 0.005,
    smooth_window: int = 5,
    prominence_pct: float = 1.5,
    min_height_pct: float = 1.0,
    min_distance_min: float = 0.08,
    rt_min: float = 0.5,
    rt_max: Optional[float] = None,
    ms_delay_min: float = 0.0,
    ms_signal: Optional[str] = None,
) -> Dict[str, Any]:
    """Automatically detect chromatographic peaks, compute Area / Area %, and match MS ions."""
    rt, raw_y, units, label = _resolve_signal(run, signal_type, signal_id, ms_delay_min=ms_delay_min)
    if len(rt) < 5:
        return {"signal_label": label, "units": units, "peaks": [], "total_area": 0.0}

    y, bl, _ = process_signal(
        rt, raw_y,
        baseline_correct=baseline_correct,
        baseline_lam=baseline_lam,
        baseline_p=baseline_p,
        smooth_window=smooth_window,
    )

    rt_hi = rt_max if rt_max is not None else float(rt[-1])
    mask = (rt >= rt_min) & (rt <= rt_hi)
    if not np.any(mask):
        return {"signal_label": label, "units": units, "peaks": [], "total_area": 0.0}

    y_win = y[mask]
    y_span = float(np.max(y_win) - np.min(y_win))
    if y_span <= 0:
        return {"signal_label": label, "units": units, "peaks": [], "total_area": 0.0}

    dt = float(np.median(np.diff(rt))) if len(rt) > 1 else 0.01
    min_dist_pts = max(1, int(round(min_distance_min / max(dt, 1e-6))))
    prominence = y_span * (prominence_pct / 100.0)
    min_height = float(np.max(y_win)) * (min_height_pct / 100.0)

    peak_indices, _props = find_peaks(
        y,
        prominence=prominence,
        height=min_height,
        distance=min_dist_pts,
    )
    # Keep peaks within requested RT window
    peak_indices = [int(i) for i in peak_indices if rt_min <= rt[i] <= rt_hi]

    # Resolve MS signal for annotating peaks with base peak m/z
    ms_obj: Optional[MSScanData] = None
    if run.ms_signals:
        mk = ms_signal if (ms_signal and ms_signal in run.ms_signals) else next(iter(run.ms_signals))
        ms_obj = run.ms_signals[mk]

    peaks_raw = []
    for idx in peak_indices:
        l_idx, r_idx = _find_peak_bounds(y, idx, min_val=0.0)
        if r_idx <= l_idx:
            continue
        seg_rt = rt[l_idx : r_idx + 1]
        seg_y = y[l_idx : r_idx + 1]
        # Linear drop-line baseline between left and right bounds
        drop_bl = np.linspace(seg_y[0], seg_y[-1], len(seg_y))
        net_y = np.maximum(seg_y - drop_bl, 0.0)
        area = float(np.trapezoid(net_y, seg_rt))
        if area <= 0:
            continue
        height = float(y[idx] - np.interp(rt[idx], [seg_rt[0], seg_rt[-1]], [seg_y[0], seg_y[-1]]))
        ms_info = _get_ms_peak_summary(ms_obj, float(rt[idx]), ms_delay_min=ms_delay_min if signal_type.upper() == "UV" else 0.0)
        peaks_raw.append({
            "rt": round(float(rt[idx]), 4),
            "rt_start": round(float(seg_rt[0]), 4),
            "rt_end": round(float(seg_rt[-1]), 4),
            "width_min": round(float(seg_rt[-1] - seg_rt[0]), 4),
            "height": round(max(height, 0.0), 3),
            "area": round(area, 4),
            "base_peak_mz": ms_info["base_peak_mz"],
            "top_ions": ms_info["top_ions"],
        })

    total_area = sum(p["area"] for p in peaks_raw)
    peaks_out = []
    for i, p in enumerate(peaks_raw, start=1):
        p["peak_no"] = i
        p["label"] = f"Peak {i}"
        p["area_pct"] = round((p["area"] / total_area) * 100.0, 2) if total_area > 0 else 0.0
        peaks_out.append(p)

    return {
        "signal_label": label,
        "units": units,
        "total_area": round(total_area, 4),
        "peaks": peaks_out,
    }


def integrate_manual_ranges(
    run: LCMSRun,
    ranges: List[ManualPeakRange],
    signal_type: str = "UV",
    signal_id: Optional[str] = None,
    baseline_correct: bool = True,
    baseline_lam: float = 1e5,
    baseline_p: float = 0.005,
    ms_delay_min: float = 0.0,
    ms_signal: Optional[str] = None,
) -> Dict[str, Any]:
    """Integrate user-specified [rt_start, rt_end] intervals for exact purity/conversion Area %."""
    rt, raw_y, units, label = _resolve_signal(run, signal_type, signal_id, ms_delay_min=ms_delay_min)
    y, _bl, _ = process_signal(
        rt, raw_y,
        baseline_correct=baseline_correct,
        baseline_lam=baseline_lam,
        baseline_p=baseline_p,
        smooth_window=0,
    )

    ms_obj: Optional[MSScanData] = None
    if run.ms_signals:
        mk = ms_signal if (ms_signal and ms_signal in run.ms_signals) else next(iter(run.ms_signals))
        ms_obj = run.ms_signals[mk]

    peaks_raw = []
    for i, rng in enumerate(ranges, start=1):
        t0, t1 = min(rng.rt_start, rng.rt_end), max(rng.rt_start, rng.rt_end)
        mask = (rt >= t0) & (rt <= t1)
        if np.sum(mask) < 2:
            continue
        seg_rt = rt[mask]
        seg_y = y[mask]
        drop_bl = np.linspace(seg_y[0], seg_y[-1], len(seg_y))
        net_y = np.maximum(seg_y - drop_bl, 0.0)
        area = float(np.trapezoid(net_y, seg_rt))
        apex_rel = int(np.argmax(net_y))
        apex_rt = float(seg_rt[apex_rel])
        height = float(net_y[apex_rel])
        ms_info = _get_ms_peak_summary(ms_obj, apex_rt, ms_delay_min=ms_delay_min if signal_type.upper() == "UV" else 0.0)
        peaks_raw.append({
            "peak_no": i,
            "label": rng.label.strip() or f"Manual {i}",
            "rt": round(apex_rt, 4),
            "rt_start": round(float(seg_rt[0]), 4),
            "rt_end": round(float(seg_rt[-1]), 4),
            "width_min": round(float(seg_rt[-1] - seg_rt[0]), 4),
            "height": round(height, 3),
            "area": round(area, 4),
            "base_peak_mz": ms_info["base_peak_mz"],
            "top_ions": ms_info["top_ions"],
        })

    total_area = sum(p["area"] for p in peaks_raw)
    for p in peaks_raw:
        p["area_pct"] = round((p["area"] / total_area) * 100.0, 2) if total_area > 0 else 0.0

    return {
        "signal_label": label,
        "units": units,
        "total_area": round(total_area, 4),
        "peaks": peaks_raw,
    }
