import type {
  ChromatogramResponse,
  CompareResponse,
  CompoundAnalysisResponse,
  EICTrace,
  IsotopeResponse,
  PeakTableResponse,
  RunMetadata,
  RunSummary,
  SpectrumResponse,
} from './types';

const API_BASE = '/api';

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, init);
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data?.detail) msg = data.detail;
    } catch {
      // ignore json parse error
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  listRuns: () => apiFetch<{ runs: RunSummary[] }>('/runs'),

  loadSample: () =>
    apiFetch<{ loaded: RunSummary[]; runs: RunSummary[] }>('/load-sample', {
      method: 'POST',
    }),

  deleteRun: (runId: string) =>
    apiFetch<{ deleted: string; runs: RunSummary[] }>(`/runs/${runId}`, {
      method: 'DELETE',
    }),

  uploadFiles: async (files: FileList | File[]) => {
    const fd = new FormData();
    Array.from(files).forEach((file) => {
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
      fd.append('files', file, rel && rel.length > 0 ? rel : file.name);
    });
    return apiFetch<{ loaded: RunSummary[]; runs: RunSummary[] }>('/upload', {
      method: 'POST',
      body: fd,
    });
  },

  getMetadata: (runId: string) => apiFetch<RunMetadata>(`/runs/${runId}/metadata`),

  getChromatograms: (
    runId: string,
    params: {
      uv_signal?: string;
      ms_signal?: string;
      baseline_correct: boolean;
      smooth_window: number;
      ms_delay_min: number;
    },
  ) =>
    apiFetch<ChromatogramResponse>(`/runs/${runId}/chromatogram`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    }),

  detectPeaks: (
    runId: string,
    params: {
      signal_type: string;
      signal_id?: string;
      baseline_correct: boolean;
      smooth_window: number;
      prominence_pct: number;
      min_height_pct: number;
      min_distance_min: number;
      rt_min: number;
      rt_max?: number | null;
      ms_delay_min: number;
    },
  ) =>
    apiFetch<PeakTableResponse>(`/runs/${runId}/peaks/detect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    }),

  manualIntegrate: (
    runId: string,
    params: {
      signal_type: string;
      signal_id?: string;
      baseline_correct: boolean;
      ms_delay_min: number;
      ranges: { label: string; rt_start: number; rt_end: number }[];
    },
  ) =>
    apiFetch<PeakTableResponse>(`/runs/${runId}/peaks/manual`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    }),

  getSpectrum: (
    runId: string,
    params: {
      ms_signal?: string;
      rt_start: number;
      rt_end?: number | null;
      bg_start?: number | null;
      bg_end?: number | null;
      ms_delay_min: number;
    },
  ) =>
    apiFetch<SpectrumResponse>(`/runs/${runId}/spectrum`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    }),

  getEICs: (
    runId: string,
    params: {
      ms_signal?: string;
      targets: { mz: number; label?: string; tolerance: number }[];
      ms_delay_min: number;
      smooth_window: number;
    },
  ) =>
    apiFetch<{ run_id: string; ms_signal: string; traces: EICTrace[] }>(`/runs/${runId}/eic`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    }),

  analyzeCompound: (
    runId: string,
    params: {
      name: string;
      query: string;
      query_type: string;
      polarity: string;
      tolerance: number;
      ms_delay_min: number;
    },
  ) =>
    apiFetch<CompoundAnalysisResponse>(`/runs/${runId}/compound`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    }),

  analyzeIsotope: (
    runId: string,
    params: {
      query: string;
      query_type: string;
      adduct: string;
      rt_start?: number | null;
      rt_end?: number | null;
      bg_start?: number | null;
      bg_end?: number | null;
      ms_delay_min: number;
      mz_window: number;
    },
  ) =>
    apiFetch<IsotopeResponse>(`/runs/${runId}/isotope`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    }),

  compareRuns: (params: {
    run_ids: string[];
    signal_type: string;
    eic_mz?: number | null;
    eic_tolerance: number;
    baseline_correct: boolean;
    normalize: boolean;
    ms_delay_min: number;
    reaction_peaks: { label: string; rt_start: number; rt_end: number }[];
  }) =>
    apiFetch<CompareResponse>('/compare', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    }),

  downloadExport: async (
    runId: string,
    kind: 'csv' | 'html',
    params: {
      signal_type: string;
      baseline_correct: boolean;
      smooth_window: number;
      prominence_pct: number;
      rt_min: number;
      ms_delay_min: number;
    },
    filename: string,
  ) => {
    const res = await fetch(`${API_BASE}/runs/${runId}/export/${kind}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    if (!res.ok) throw new Error(`Export failed (${res.status})`);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
};
