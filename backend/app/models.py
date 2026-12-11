"""Core data models for the LCMS Analyzer backend."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple
import numpy as np
from pydantic import BaseModel, Field


@dataclass
class ChromatogramData:
    """1D chromatogram signal (e.g., UV VWD/DAD, TIC, BPC, EIC)."""
    signal_id: str
    label: str
    detector: str  # "UV" | "MS"
    units: str
    rt: np.ndarray  # Retention time in minutes (float64)
    intensity: np.ndarray  # Signal values (float64)
    wavelength_nm: Optional[float] = None
    source_file: Optional[str] = None


@dataclass
class MSScanData:
    """Container for all MS scans in a single MS signal file (e.g., MSD1.MS)."""
    signal_id: str
    label: str
    polarity: str  # "Positive" | "Negative" | "Unknown"
    ionization: str  # e.g., "API-ES"
    rt: np.ndarray  # (N,) scan retention times in minutes
    tic: np.ndarray  # (N,) total ion current
    bpc_mz: np.ndarray  # (N,) base peak m/z per scan
    bpc_intensity: np.ndarray  # (N,) base peak intensity per scan
    scan_mzs: List[np.ndarray]  # list of sorted float64 arrays of m/z
    scan_intensities: List[np.ndarray]  # list of float64 arrays of abundance
    mz_min: float = 0.0
    mz_max: float = 2000.0
    source_file: Optional[str] = None


@dataclass
class GradientStep:
    time_min: float
    percent_a: float
    percent_b: float
    flow_ml_min: float


@dataclass
class MethodMetadata:
    sample_name: str
    folder_name: str
    acquired_at: str = ""
    operator: str = ""
    instrument: str = ""
    method_name: str = ""
    flow_ml_min: Optional[float] = None
    stop_time_min: Optional[float] = None
    column_temp_c: Optional[float] = None
    injection_vol_ul: Optional[float] = None
    solvent_a: str = ""
    solvent_b: str = ""
    gradient: List[GradientStep] = field(default_factory=list)
    uv_wavelength_nm: Optional[float] = None
    uv_sampling_hz: Optional[float] = None
    ms_ionization: str = ""
    ms_polarity: str = ""
    ms_mass_range: Tuple[float, float] = (100.0, 2000.0)
    ms_fragmentor_v: Optional[float] = None
    dilution: float = 1.0
    vial_location: str = ""
    vendor: str = "Agilent ChemStation"
    raw_acq_text: str = ""


@dataclass
class LCMSRun:
    """Unified vendor-agnostic representation of a single LC-MS injection."""
    run_id: str
    metadata: MethodMetadata
    uv_signals: Dict[str, ChromatogramData] = field(default_factory=dict)
    ms_signals: Dict[str, MSScanData] = field(default_factory=dict)
    source_path: str = ""


# --- Pydantic API request/response models ---

class ChromatogramRequest(BaseModel):
    uv_signal: Optional[str] = None
    ms_signal: Optional[str] = None
    baseline_correct: bool = False
    baseline_lam: float = Field(default=1e5, ge=1e2, le=1e9)
    baseline_p: float = Field(default=0.005, gt=0.0, lt=0.5)
    smooth_window: int = Field(default=0, ge=0, le=51)
    ms_delay_min: float = Field(default=0.0, ge=-2.0, le=2.0)


class PeakDetectRequest(BaseModel):
    signal_type: str = "UV"  # "UV" | "TIC" | "BPC"
    signal_id: Optional[str] = None
    baseline_correct: bool = True
    baseline_lam: float = 1e5
    baseline_p: float = 0.005
    smooth_window: int = 5
    prominence_pct: float = Field(default=1.5, ge=0.05, le=100.0)
    min_height_pct: float = Field(default=1.0, ge=0.0, le=100.0)
    min_distance_min: float = Field(default=0.08, ge=0.01, le=5.0)
    rt_min: float = Field(default=0.5, ge=0.0)
    rt_max: Optional[float] = None
    ms_delay_min: float = 0.0
    ms_signal: Optional[str] = None


class ManualPeakRange(BaseModel):
    label: str = ""
    rt_start: float
    rt_end: float


class ManualIntegrateRequest(BaseModel):
    signal_type: str = "UV"
    signal_id: Optional[str] = None
    baseline_correct: bool = True
    baseline_lam: float = 1e5
    baseline_p: float = 0.005
    ms_delay_min: float = 0.0
    ms_signal: Optional[str] = None
    ranges: List[ManualPeakRange]


class SpectrumRequest(BaseModel):
    ms_signal: Optional[str] = None
    rt_start: float
    rt_end: Optional[float] = None
    bg_start: Optional[float] = None
    bg_end: Optional[float] = None
    ms_delay_min: float = 0.0
    bin_width: float = Field(default=0.1, ge=0.05, le=1.0)
    min_rel_intensity: float = Field(default=0.2, ge=0.0, le=50.0)


class EICTarget(BaseModel):
    mz: float
    label: Optional[str] = None
    tolerance: float = Field(default=0.5, ge=0.05, le=5.0)


class EICRequest(BaseModel):
    ms_signal: Optional[str] = None
    targets: List[EICTarget]
    ms_delay_min: float = 0.0
    smooth_window: int = Field(default=0, ge=0, le=21)


class CompoundAnalysisRequest(BaseModel):
    name: str = "Target"
    query: str  # SMILES, molecular formula, or numeric MW
    query_type: str = "auto"  # "auto" | "smiles" | "formula" | "mw"
    polarity: str = "Positive"  # "Positive" | "Negative" | "Both"
    tolerance: float = Field(default=0.5, ge=0.05, le=5.0)
    ms_signal: Optional[str] = None
    ms_delay_min: float = 0.0


class IsotopeRequest(BaseModel):
    query: str  # formula or SMILES
    query_type: str = "auto"
    adduct: str = "[M+H]+"
    rt_start: Optional[float] = None
    rt_end: Optional[float] = None
    bg_start: Optional[float] = None
    bg_end: Optional[float] = None
    ms_signal: Optional[str] = None
    ms_delay_min: float = 0.0
    mz_window: float = Field(default=6.0, ge=2.0, le=20.0)


class CompareRunsRequest(BaseModel):
    run_ids: List[str]
    signal_type: str = "UV"  # "UV" | "TIC" | "BPC" | "EIC"
    eic_mz: Optional[float] = None
    eic_tolerance: float = 0.5
    baseline_correct: bool = True
    normalize: bool = False
    ms_delay_min: float = 0.0
    reaction_peaks: List[ManualPeakRange] = Field(default_factory=list)
