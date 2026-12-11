export interface UVSignalSummary {
  signal_id: string;
  label: string;
  units: string;
  wavelength_nm: number | null;
  points: number;
  rt_range: [number, number];
}

export interface MSSignalSummary {
  signal_id: string;
  label: string;
  polarity: string;
  ionization: string;
  scans: number;
  rt_range: [number, number];
  mz_range: [number, number];
}

export interface RunSummary {
  run_id: string;
  sample_name: string;
  folder_name: string;
  acquired_at: string;
  instrument: string;
  method_name: string;
  vial_location: string;
  stop_time_min: number | null;
  ms_polarity: string;
  uv_signals: UVSignalSummary[];
  ms_signals: MSSignalSummary[];
}

export interface GradientStep {
  time_min: number;
  percent_a: number;
  percent_b: number;
  flow_ml_min: number;
}

export interface RunMetadata {
  sample_name: string;
  folder_name: string;
  acquired_at: string;
  operator: string;
  instrument: string;
  method_name: string;
  flow_ml_min: number | null;
  stop_time_min: number | null;
  column_temp_c: number | null;
  injection_vol_ul: number | null;
  solvent_a: string;
  solvent_b: string;
  gradient: GradientStep[];
  uv_wavelength_nm: number | null;
  uv_sampling_hz: number | null;
  ms_ionization: string;
  ms_polarity: string;
  ms_mass_range: [number, number];
  ms_fragmentor_v: number | null;
  dilution: number;
  vial_location: string;
  vendor: string;
  raw_acq_text: string;
}

export interface ChromatogramTrace {
  signal_id: string;
  label: string;
  units: string;
  wavelength_nm?: number | null;
  rt: number[];
  intensity: number[];
  raw_intensity?: number[];
  baseline?: number[];
  base_peak_mz?: number[];
}

export interface ChromatogramResponse {
  run_id: string;
  uv: ChromatogramTrace | null;
  tic: ChromatogramTrace | null;
  bpc: ChromatogramTrace | null;
}

export interface TopIon {
  mz: number;
  rel_intensity: number;
  intensity?: number;
}

export interface PeakItem {
  peak_no: number;
  label: string;
  rt: number;
  rt_start: number;
  rt_end: number;
  width_min: number;
  height: number;
  area: number;
  area_pct: number;
  base_peak_mz: number | null;
  top_ions: TopIon[];
}

export interface PeakTableResponse {
  signal_label: string;
  units: string;
  total_area: number;
  peaks: PeakItem[];
}

export interface ManualRange {
  id: string;
  label: string;
  rt_start: number;
  rt_end: number;
}

export interface SpectrumResponse {
  mz: number[];
  intensity: number[];
  rel_intensity: number[];
  n_scans: number;
  bg_scans: number;
  rt_start: number;
  rt_end: number;
  base_peak_mz: number | null;
  base_peak_intensity: number;
  top_peaks: TopIon[];
}

export interface EICTargetItem {
  id: string;
  mz: number;
  label: string;
  tolerance: number;
  color: string;
}

export interface EICTrace {
  mz: number;
  tolerance: number;
  label: string;
  rt: number[];
  intensity: number[];
  max_intensity: number;
  max_rt: number;
}

export interface AdductEntry {
  adduct: string;
  polarity: string;
  charge: number;
  mz_monoisotopic: number;
  mz_average: number;
  detected: boolean;
  max_intensity: number;
  best_rt: number | null;
  signal_pct_of_tic: number;
}

export interface CompoundAnalysisResponse {
  name: string;
  input_type: string;
  formula: string | null;
  exact_mass: number;
  avg_mw: number;
  canonical_smiles: string | null;
  svg: string | null;
  has_halogens: boolean;
  adducts: AdductEntry[];
}

export interface IsotopePeak {
  offset?: number;
  label?: string;
  mz: number;
  intensity?: number;
  rel_intensity: number;
}

export interface IsotopeResponse {
  formula: string;
  adduct: string;
  charge: number;
  monoisotopic_mz: number;
  theoretical: IsotopePeak[];
  observed: IsotopePeak[];
  cosine_similarity: number | null;
}

export interface CompareTrace {
  run_id: string;
  sample_name: string;
  acquired_at: string;
  units: string;
  rt: number[];
  intensity: number[];
}

export interface ReactionMatrixRow {
  run_id: string;
  sample_name: string;
  acquired_at: string;
  total_area: number;
  peaks: PeakItem[];
}

export interface CompareResponse {
  signal_type: string;
  traces: CompareTrace[];
  reaction_matrix: ReactionMatrixRow[];
}
