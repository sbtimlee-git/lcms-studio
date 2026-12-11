"""Mass spectrometry engine: spectrum averaging/background subtraction, EIC,
RDKit SMILES/formula/MW adduct analysis, and exact isotope pattern simulation."""

from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
from rdkit import Chem
from rdkit.Chem import Descriptors, rdMolDescriptors
from rdkit.Chem.Draw import rdMolDraw2D

from ..models import EICTarget, MSScanData
from .chromatogram import smooth_signal

PROTON_MASS = 1.007276466621
ELECTRON_MASS = 0.000548579909

# Accurate monoisotopic masses and natural isotope distributions (mass_offset, abundance)
# Covers all common organic / organometallic / medicinal chemistry elements
ELEMENT_ISOTOPES: Dict[str, Tuple[float, List[Tuple[int, float]]]] = {
    "H": (1.007825032, [(0, 0.999885), (1, 0.000115)]),
    "C": (12.0000000, [(0, 0.9893), (1, 0.0107)]),
    "N": (14.003074005, [(0, 0.99632), (1, 0.00368)]),
    "O": (15.994914620, [(0, 0.99757), (1, 0.00038), (2, 0.00205)]),
    "F": (18.998403163, [(0, 1.0)]),
    "Na": (22.989769282, [(0, 1.0)]),
    "P": (30.973761998, [(0, 1.0)]),
    "S": (31.972071174, [(0, 0.9493), (1, 0.0076), (2, 0.0429), (4, 0.0002)]),
    "Cl": (34.968852682, [(0, 0.7578), (2, 0.2422)]),
    "K": (38.963706487, [(0, 0.932581), (1, 0.000117), (2, 0.067302)]),
    "Br": (78.9183376, [(0, 0.5069), (2, 0.4931)]),
    "I": (126.9044719, [(0, 1.0)]),
    "B": (11.0093054, [(-1, 0.199), (0, 0.801)]),
    "Si": (27.976926535, [(0, 0.922297), (1, 0.046832), (2, 0.030872)]),
    "Se": (79.9165218, [(-6, 0.0089), (-4, 0.0937), (-3, 0.0763), (-2, 0.2377), (0, 0.4961), (2, 0.0873)]),
}

# Standard atomic weights (IUPAC) for average MW fallback when parsing formula without RDKit
ELEMENT_AVG_MASS: Dict[str, float] = {
    "H": 1.00794, "C": 12.0107, "N": 14.0067, "O": 15.9994, "F": 18.9984,
    "Na": 22.9898, "P": 30.9738, "S": 32.065, "Cl": 35.453, "K": 39.0983,
    "Br": 79.904, "I": 126.9045, "B": 10.811, "Si": 28.0855, "Se": 78.96,
}

# Adduct definitions: (name, polarity, mult, charge, delta_mass, formula_delta)
ADDUCT_DEFINITIONS: List[Tuple[str, str, int, int, float, Dict[str, int]]] = [
    ("[M+H]+", "Positive", 1, 1, 1.007276, {"H": 1}),
    ("[M+Na]+", "Positive", 1, 1, 22.989221, {"Na": 1}),
    ("[M+K]+", "Positive", 1, 1, 38.963158, {"K": 1}),
    ("[M+NH4]+", "Positive", 1, 1, 18.033823, {"N": 1, "H": 4}),
    ("[M+ACN+H]+", "Positive", 1, 1, 42.033823, {"C": 2, "H": 4, "N": 1}),
    ("[M+2H]2+", "Positive", 1, 2, 2.014553, {"H": 2}),
    ("[M+H+Na]2+", "Positive", 1, 2, 23.996497, {"H": 1, "Na": 1}),
    ("[2M+H]+", "Positive", 2, 1, 1.007276, {"H": 1}),
    ("[2M+Na]+", "Positive", 2, 1, 22.989221, {"Na": 1}),
    ("[M-H2O+H]+", "Positive", 1, 1, -17.003288, {"H": -1, "O": -1}),
    ("[M-H]-", "Negative", 1, 1, -1.007276, {"H": -1}),
    ("[M+FA-H]-", "Negative", 1, 1, 44.998201, {"C": 1, "H": 1, "O": 2}),
    ("[M+Cl]-", "Negative", 1, 1, 34.969402, {"Cl": 1}),
    ("[M-2H]2-", "Negative", 1, 2, -2.014553, {"H": -2}),
    ("[2M-H]-", "Negative", 2, 1, -1.007276, {"H": -1}),
]


def _bin_scans(
    ms: MSScanData,
    scan_indices: np.ndarray,
    bin_width: float = 0.1,
) -> Dict[int, float]:
    """Average spectra over scan_indices onto a fixed m/z grid (unit = bin_width)."""
    if len(scan_indices) == 0:
        return {}
    accum: Dict[int, float] = {}
    inv_bw = 1.0 / bin_width
    for idx in scan_indices:
        mzs = ms.scan_mzs[int(idx)]
        ints = ms.scan_intensities[int(idx)]
        if len(mzs) == 0:
            continue
        bins = np.rint(mzs * inv_bw).astype(np.int64)
        for b, val in zip(bins.tolist(), ints.tolist()):
            accum[b] = accum.get(b, 0.0) + val
    n = float(len(scan_indices))
    for k in accum:
        accum[k] /= n
    return accum


def extract_spectrum(
    ms: MSScanData,
    rt_start: float,
    rt_end: Optional[float] = None,
    bg_start: Optional[float] = None,
    bg_end: Optional[float] = None,
    ms_delay_min: float = 0.0,
    bin_width: float = 0.1,
    min_rel_intensity: float = 0.2,
) -> Dict[str, Any]:
    """Extract single-RT or range-averaged MS spectrum with optional background subtraction."""
    aligned_rt = ms.rt - ms_delay_min
    if len(aligned_rt) == 0:
        return {"mz": [], "intensity": [], "rel_intensity": [], "n_scans": 0, "top_peaks": []}

    if rt_end is None or abs(rt_end - rt_start) < 1e-4:
        idx = int(np.argmin(np.abs(aligned_rt - rt_start)))
        sig_indices = np.array([idx], dtype=np.int64)
        actual_rt_start = float(aligned_rt[idx])
        actual_rt_end = actual_rt_start
    else:
        t0, t1 = min(rt_start, rt_end), max(rt_start, rt_end)
        sig_indices = np.where((aligned_rt >= t0) & (aligned_rt <= t1))[0]
        if len(sig_indices) == 0:
            idx = int(np.argmin(np.abs(aligned_rt - 0.5 * (t0 + t1))))
            sig_indices = np.array([idx], dtype=np.int64)
        actual_rt_start = float(aligned_rt[sig_indices[0]])
        actual_rt_end = float(aligned_rt[sig_indices[-1]])

    sig_map = _bin_scans(ms, sig_indices, bin_width=bin_width)

    bg_scans = 0
    if bg_start is not None and bg_end is not None:
        b0, b1 = min(bg_start, bg_end), max(bg_start, bg_end)
        bg_indices = np.where((aligned_rt >= b0) & (aligned_rt <= b1))[0]
        bg_scans = len(bg_indices)
        if bg_scans > 0:
            bg_map = _bin_scans(ms, bg_indices, bin_width=bin_width)
            for k in list(sig_map.keys()):
                sub = sig_map[k] - bg_map.get(k, 0.0)
                if sub <= 0.0:
                    del sig_map[k]
                else:
                    sig_map[k] = sub

    if not sig_map:
        return {
            "mz": [], "intensity": [], "rel_intensity": [],
            "n_scans": int(len(sig_indices)), "bg_scans": int(bg_scans),
            "rt_start": round(actual_rt_start, 4), "rt_end": round(actual_rt_end, 4),
            "base_peak_mz": None, "base_peak_intensity": 0.0, "top_peaks": [],
        }

    keys = sorted(sig_map.keys())
    mzs = np.array([k * bin_width for k in keys], dtype=np.float64)
    ints = np.array([sig_map[k] for k in keys], dtype=np.float64)
    max_int = float(np.max(ints))
    rel = (ints / max_int * 100.0) if max_int > 0 else np.zeros_like(ints)

    keep = rel >= min_rel_intensity
    mzs = mzs[keep]
    ints = ints[keep]
    rel = rel[keep]

    # Pick top 15 centroided-like annotated peaks (suppress neighbors within 0.45 Da)
    order = np.argsort(ints)[::-1]
    top_peaks: List[Dict[str, float]] = []
    for idx in order:
        mz_v = round(float(mzs[idx]), 2)
        if all(abs(mz_v - p["mz"]) > 0.45 for p in top_peaks):
            top_peaks.append({
                "mz": mz_v,
                "intensity": round(float(ints[idx]), 1),
                "rel_intensity": round(float(rel[idx]), 1),
            })
            if len(top_peaks) >= 15:
                break

    bp_idx = int(np.argmax(ints)) if len(ints) > 0 else 0
    return {
        "mz": [round(float(x), 2) for x in mzs],
        "intensity": [round(float(x), 1) for x in ints],
        "rel_intensity": [round(float(x), 2) for x in rel],
        "n_scans": int(len(sig_indices)),
        "bg_scans": int(bg_scans),
        "rt_start": round(actual_rt_start, 4),
        "rt_end": round(actual_rt_end, 4),
        "base_peak_mz": round(float(mzs[bp_idx]), 2) if len(mzs) else None,
        "base_peak_intensity": round(float(ints[bp_idx]), 1) if len(ints) else 0.0,
        "top_peaks": top_peaks,
    }


def extract_eic_trace(
    ms: MSScanData,
    target_mz: float,
    tolerance: float = 0.5,
    ms_delay_min: float = 0.0,
    smooth_window: int = 0,
) -> Dict[str, Any]:
    """Fast Extracted Ion Chromatogram (EIC/XIC) for target_mz ± tolerance."""
    n = len(ms.rt)
    lo = target_mz - tolerance
    hi = target_mz + tolerance
    eic = np.zeros(n, dtype=np.float64)

    for i in range(n):
        mzs = ms.scan_mzs[i]
        if len(mzs) == 0:
            continue
        # Since scan_mzs is sorted ascending, use binary search (O(log M))
        left = int(np.searchsorted(mzs, lo, side="left"))
        right = int(np.searchsorted(mzs, hi, side="right"))
        if right > left:
            eic[i] = float(np.sum(ms.scan_intensities[i][left:right]))

    if smooth_window >= 3:
        eic = np.maximum(smooth_signal(eic, smooth_window), 0.0)

    aligned_rt = ms.rt - ms_delay_min
    max_idx = int(np.argmax(eic)) if n > 0 else 0
    max_val = float(eic[max_idx]) if n > 0 else 0.0
    max_rt = float(aligned_rt[max_idx]) if n > 0 else 0.0

    return {
        "mz": round(target_mz, 4),
        "tolerance": tolerance,
        "rt": [round(float(x), 4) for x in aligned_rt],
        "intensity": [round(float(x), 1) for x in eic],
        "max_intensity": round(max_val, 1),
        "max_rt": round(max_rt, 4),
    }


def extract_eics(
    ms: MSScanData,
    targets: List[EICTarget],
    ms_delay_min: float = 0.0,
    smooth_window: int = 0,
) -> List[Dict[str, Any]]:
    results = []
    for t in targets:
        trace = extract_eic_trace(ms, t.mz, t.tolerance, ms_delay_min=ms_delay_min, smooth_window=smooth_window)
        trace["label"] = t.label or f"EIC {t.mz:.2f} (±{t.tolerance})"
        results.append(trace)
    return results


def parse_formula_counts(formula: str) -> Dict[str, int]:
    """Parse chemical formula like 'C24H21BrN4O2' into element counts."""
    clean = formula.strip()
    if not clean:
        raise ValueError("Empty molecular formula")
    tokens = re.findall(r"([A-Z][a-z]?)(\d*)", clean)
    rebuilt = "".join(f"{el}{cnt}" for el, cnt in tokens)
    if rebuilt != clean:
        raise ValueError(f"Invalid molecular formula: {formula}")
    counts: Dict[str, int] = {}
    for el, cnt_s in tokens:
        if el not in ELEMENT_ISOTOPES:
            raise ValueError(f"Unsupported element '{el}' in formula '{formula}'")
        cnt = int(cnt_s) if cnt_s else 1
        counts[el] = counts.get(el, 0) + cnt
    return counts


def parse_compound_query(query: str, query_type: str = "auto") -> Dict[str, Any]:
    """Resolve SMILES, molecular formula, or numeric MW into mass, formula, counts, and SVG."""
    q = query.strip()
    if not q:
        raise ValueError("Empty compound query")

    # 1. Numeric MW
    if query_type == "mw" or (query_type == "auto" and re.fullmatch(r"\d+(?:\.\d+)?", q)):
        mw = float(q)
        return {
            "input_type": "mw",
            "formula": None,
            "counts": None,
            "exact_mass": mw,
            "avg_mw": mw,
            "canonical_smiles": None,
            "svg": None,
        }

    # 2. Try Formula if query_type == "formula" or looks strictly like a valid formula (no SMILES punctuation)
    looks_like_formula = (
        query_type == "formula"
        or (
            query_type == "auto"
            and re.fullmatch(r"([A-Z][a-z]?\d*)+", q) is not None
            and any(ch.isdigit() for ch in q)  # avoids mistaking "CCNO" SMILES for formula
        )
    )
    if looks_like_formula:
        try:
            counts = parse_formula_counts(q)
            exact_mass = sum(ELEMENT_ISOTOPES[el][0] * n for el, n in counts.items())
            avg_mw = sum(ELEMENT_AVG_MASS.get(el, ELEMENT_ISOTOPES[el][0]) * n for el, n in counts.items())
            return {
                "input_type": "formula",
                "formula": q,
                "counts": counts,
                "exact_mass": exact_mass,
                "avg_mw": avg_mw,
                "canonical_smiles": None,
                "svg": None,
            }
        except ValueError:
            if query_type == "formula":
                raise

    # 3. Try SMILES via RDKit
    mol = Chem.MolFromSmiles(q)
    if mol is not None:
        formula = rdMolDescriptors.CalcMolFormula(mol)
        counts = parse_formula_counts(formula)
        exact_mass = float(Descriptors.ExactMolWt(mol))
        avg_mw = float(Descriptors.MolWt(mol))
        canon = Chem.MolToSmiles(mol)
        svg: Optional[str] = None
        try:
            drawer = rdMolDraw2D.MolDraw2DSVG(260, 170)
            opts = drawer.drawOptions()
            opts.clearBackground = False
            rdMolDraw2D.PrepareAndDrawMolecule(drawer, mol)
            drawer.FinishDrawing()
            svg = drawer.GetDrawingText()
        except Exception:
            svg = None
        return {
            "input_type": "smiles",
            "formula": formula,
            "counts": counts,
            "exact_mass": exact_mass,
            "avg_mw": avg_mw,
            "canonical_smiles": canon,
            "svg": svg,
        }

    # Fallback: try formula without digits (e.g., HCl, NaOH)
    counts = parse_formula_counts(q)
    exact_mass = sum(ELEMENT_ISOTOPES[el][0] * n for el, n in counts.items())
    avg_mw = sum(ELEMENT_AVG_MASS.get(el, ELEMENT_ISOTOPES[el][0]) * n for el, n in counts.items())
    return {
        "input_type": "formula",
        "formula": q,
        "counts": counts,
        "exact_mass": exact_mass,
        "avg_mw": avg_mw,
        "canonical_smiles": None,
        "svg": None,
    }


def analyze_compound_adducts(
    query: str,
    query_type: str = "auto",
    polarity: str = "Positive",
    tolerance: float = 0.5,
    ms: Optional[MSScanData] = None,
    ms_delay_min: float = 0.0,
) -> Dict[str, Any]:
    """Calculate adducts for SMILES/formula/MW and check EIC presence in the MS run."""
    info = parse_compound_query(query, query_type=query_type)
    exact_mass = info["exact_mass"]
    avg_mw = info["avg_mw"]

    pol_filter = polarity.lower()
    adducts = []
    # Reference baseline intensity from TIC max to estimate relative detectability
    tic_max = float(np.max(ms.tic)) if (ms is not None and len(ms.tic) > 0) else 1.0

    for name, pol, mult, charge, delta_m, _f_delta in ADDUCT_DEFINITIONS:
        if pol_filter != "both" and pol.lower() != pol_filter:
            continue
        mz_exact = (mult * exact_mass + delta_m) / charge
        mz_avg = (mult * avg_mw + delta_m) / charge
        entry: Dict[str, Any] = {
            "adduct": name,
            "polarity": pol,
            "charge": charge,
            "mz_monoisotopic": round(mz_exact, 4),
            "mz_average": round(mz_avg, 2),
            "detected": False,
            "max_intensity": 0.0,
            "best_rt": None,
            "signal_pct_of_tic": 0.0,
        }
        if ms is not None and len(ms.rt) > 0 and ms.mz_min - 5 <= mz_exact <= ms.mz_max + 5:
            trace = extract_eic_trace(ms, mz_exact, tolerance=tolerance, ms_delay_min=ms_delay_min)
            max_i = trace["max_intensity"]
            entry["max_intensity"] = max_i
            entry["best_rt"] = trace["max_rt"]
            pct = (max_i / tic_max * 100.0) if tic_max > 0 else 0.0
            entry["signal_pct_of_tic"] = round(pct, 2)
            # Heuristic: considered detected if EIC peak is meaningful (> 1000 counts and > 0.3% of max TIC)
            entry["detected"] = bool(max_i > 1000 and pct > 0.3)
        adducts.append(entry)

    return {
        "input_type": info["input_type"],
        "formula": info["formula"],
        "exact_mass": round(exact_mass, 4),
        "avg_mw": round(avg_mw, 2),
        "canonical_smiles": info["canonical_smiles"],
        "svg": info["svg"],
        "has_halogens": bool(info["counts"] and (info["counts"].get("Br", 0) > 0 or info["counts"].get("Cl", 0) > 0)),
        "adducts": adducts,
    }


def _poly_pow(dist: Dict[int, float], n: int, prune: float = 1e-6) -> Dict[int, float]:
    """Compute n-fold discrete convolution of an isotope offset distribution using binary exponentiation."""
    result: Dict[int, float] = {0: 1.0}
    base = dict(dist)
    exp = n
    while exp > 0:
        if exp & 1:
            nxt: Dict[int, float] = {}
            for k1, v1 in result.items():
                for k2, v2 in base.items():
                    v = v1 * v2
                    if v >= prune:
                        nxt[k1 + k2] = nxt.get(k1 + k2, 0.0) + v
            result = nxt
        exp >>= 1
        if exp > 0:
            nxt_b: Dict[int, float] = {}
            for k1, v1 in base.items():
                for k2, v2 in base.items():
                    v = v1 * v2
                    if v >= prune:
                        nxt_b[k1 + k2] = nxt_b.get(k1 + k2, 0.0) + v
            base = nxt_b
    return result


def simulate_isotope_pattern(
    query: str,
    query_type: str = "auto",
    adduct: str = "[M+H]+",
    ms: Optional[MSScanData] = None,
    rt_start: Optional[float] = None,
    rt_end: Optional[float] = None,
    bg_start: Optional[float] = None,
    bg_end: Optional[float] = None,
    ms_delay_min: float = 0.0,
    mz_window: float = 6.0,
) -> Dict[str, Any]:
    """Simulate theoretical isotope envelope (M, M+1, M+2, ...) and compare with observed MS spectrum."""
    info = parse_compound_query(query, query_type=query_type)
    if not info["counts"]:
        raise ValueError("Isotope simulation requires a molecular formula or SMILES (not plain MW).")

    # Find adduct definition
    adduct_def = next((a for a in ADDUCT_DEFINITIONS if a[0] == adduct), ADDUCT_DEFINITIONS[0])
    adduct_name, _pol, mult, charge, delta_m, f_delta = adduct_def

    ion_counts: Dict[str, int] = {}
    for el, cnt in info["counts"].items():
        ion_counts[el] = cnt * mult
    for el, d_cnt in f_delta.items():
        ion_counts[el] = ion_counts.get(el, 0) + d_cnt
        if ion_counts[el] <= 0:
            ion_counts.pop(el, None)

    # Convolve elemental isotope distributions
    total_dist: Dict[int, float] = {0: 1.0}
    for el, cnt in ion_counts.items():
        if cnt <= 0 or el not in ELEMENT_ISOTOPES:
            continue
        el_dist = {off: prob for off, prob in ELEMENT_ISOTOPES[el][1]}
        el_conv = _poly_pow(el_dist, cnt)
        nxt: Dict[int, float] = {}
        for k1, v1 in total_dist.items():
            for k2, v2 in el_conv.items():
                v = v1 * v2
                if v >= 1e-5:
                    nxt[k1 + k2] = nxt.get(k1 + k2, 0.0) + v
        total_dist = nxt

    mono_mz = (mult * info["exact_mass"] + delta_m) / charge
    neutron_step = 1.003355 / charge  # average mass spacing per neutron divided by charge

    max_p = max(total_dist.values()) if total_dist else 1.0
    theo_peaks = []
    for offset in sorted(total_dist.keys()):
        rel = total_dist[offset] / max_p * 100.0
        if rel >= 0.5:
            theo_peaks.append({
                "offset": offset,
                "label": "M" if offset == 0 else (f"M+{offset}" if offset > 0 else f"M{offset}"),
                "mz": round(mono_mz + offset * neutron_step, 3),
                "rel_intensity": round(rel, 2),
            })

    # Optional comparison against observed spectrum around mono_mz
    obs_peaks: List[Dict[str, float]] = []
    cosine_sim: Optional[float] = None
    if ms is not None and rt_start is not None:
        spec = extract_spectrum(
            ms, rt_start=rt_start, rt_end=rt_end,
            bg_start=bg_start, bg_end=bg_end,
            ms_delay_min=ms_delay_min, bin_width=0.1, min_rel_intensity=0.0,
        )
        lo_mz = mono_mz - 2.0
        hi_mz = mono_mz + mz_window
        w_mzs = []
        w_ints = []
        for m_v, i_v in zip(spec["mz"], spec["intensity"]):
            if lo_mz <= m_v <= hi_mz:
                w_mzs.append(m_v)
                w_ints.append(i_v)
        if w_ints:
            w_max = max(w_ints)
            obs_peaks = [
                {"mz": round(m_v, 2), "intensity": round(i_v, 1), "rel_intensity": round(i_v / w_max * 100.0, 2)}
                for m_v, i_v in zip(w_mzs, w_ints)
                if w_max > 0 and (i_v / w_max * 100.0) >= 0.5
            ]
            # Compute cosine similarity between theoretical peaks and max observed within ±0.45 Da of each theo m/z
            theo_vec = []
            obs_vec = []
            obs_arr_mz = np.array(w_mzs)
            obs_arr_in = np.array(w_ints)
            for tp in theo_peaks:
                theo_vec.append(tp["rel_intensity"])
                near = np.abs(obs_arr_mz - tp["mz"]) <= 0.45
                obs_vec.append(float(np.max(obs_arr_in[near])) if np.any(near) else 0.0)
            tv = np.array(theo_vec, dtype=np.float64)
            ov = np.array(obs_vec, dtype=np.float64)
            denom = float(np.linalg.norm(tv) * np.linalg.norm(ov))
            cosine_sim = round(float(np.dot(tv, ov) / denom), 4) if denom > 0 else 0.0

    return {
        "formula": info["formula"],
        "adduct": adduct_name,
        "charge": charge,
        "monoisotopic_mz": round(mono_mz, 4),
        "theoretical": theo_peaks,
        "observed": obs_peaks,
        "cosine_similarity": cosine_sim,
    }
