import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Download,
  FileSpreadsheet,
  FlaskConical,
  FolderUp,
  GitCompareArrows,
  Plus,
  RefreshCw,
  Settings2,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from './api';
import { ChromatogramPanel, type DragTool } from './components/ChromatogramPanel';
import { SpectrumPanel } from './components/SpectrumPanel';
import { PeakTablePanel } from './components/PeakTablePanel';
import { CompoundIsotopeTab } from './components/CompoundIsotopeTab';
import { CompareReactionTab } from './components/CompareReactionTab';
import { MethodTab } from './components/MethodTab';
import type {
  ChromatogramResponse,
  EICTargetItem,
  EICTrace,
  ManualRange,
  PeakItem,
  PeakTableResponse,
  RunMetadata,
  RunSummary,
  SpectrumResponse,
} from './types';

type ActiveTab = 'analyze' | 'compound' | 'compare' | 'method';

const EIC_COLORS = ['#e11d48', '#d97706', '#059669', '#9333ea', '#0284c7', '#ea580c'];

export default function App() {
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState<ActiveTab>('analyze');

  const [uploading, setUploading] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Signal display & processing controls
  const [showUV, setShowUV] = useState(true);
  const [showTIC, setShowTIC] = useState(true);
  const [showBPC, setShowBPC] = useState(false);
  const [showBaseline, setShowBaseline] = useState(false);
  const [baselineCorrect, setBaselineCorrect] = useState(true);
  const [smoothWindow, setSmoothWindow] = useState(0);
  const [msDelayMin, setMsDelayMin] = useState(0.05);

  // Interactive chromatogram & spectrum state
  const [dragTool, setDragTool] = useState<DragTool>('zoom');
  const [chromData, setChromData] = useState<ChromatogramResponse | null>(null);
  const [chromLoading, setChromLoading] = useState(false);
  const [metadata, setMetadata] = useState<RunMetadata | null>(null);

  const [selectedRT, setSelectedRT] = useState<{ start: number; end: number | null } | null>(null);
  const [bgRange, setBgRange] = useState<{ start: number; end: number } | null>(null);
  const [spectrum, setSpectrum] = useState<SpectrumResponse | null>(null);
  const [specLoading, setSpecLoading] = useState(false);

  // Peaks (auto vs manual)
  const [peakMode, setPeakMode] = useState<'auto' | 'manual'>('auto');
  const [prominencePct, setProminencePct] = useState(2.0);
  const [rtMin, setRtMin] = useState(0.5);
  const [manualRanges, setManualRanges] = useState<ManualRange[]>([]);
  const [peakData, setPeakData] = useState<PeakTableResponse | null>(null);

  // EIC targets & traces
  const [eicTargets, setEicTargets] = useState<EICTargetItem[]>([]);
  const [eicTraces, setEicTraces] = useState<EICTrace[]>([]);
  const [quickMz, setQuickMz] = useState('');
  const [quickTol, setQuickTol] = useState(0.5);

  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const notify = useCallback((type: 'ok' | 'err', msg: string) => {
    setToast({ type, msg });
    window.setTimeout(() => setToast(null), 4000);
  }, []);

  const activeRun = runs.find((r) => r.run_id === activeRunId) || null;

  // Initial load of runs
  useEffect(() => {
    api
      .listRuns()
      .then((res) => {
        setRuns(res.runs);
        if (res.runs.length > 0) {
          setActiveRunId(res.runs[0].run_id);
          setCompareIds(res.runs.map((r) => r.run_id));
        }
      })
      .catch((err) => notify('err', `초기 데이터 조회 실패: ${err.message}`));
  }, [notify]);

  // Fetch metadata when active run changes
  useEffect(() => {
    if (!activeRunId) {
      setMetadata(null);
      return;
    }
    setManualRanges([]);
    setBgRange(null);
    setSelectedRT(null);
    api
      .getMetadata(activeRunId)
      .then(setMetadata)
      .catch(() => setMetadata(null));
  }, [activeRunId]);

  // Fetch chromatograms
  useEffect(() => {
    if (!activeRunId) {
      setChromData(null);
      return;
    }
    let cancelled = false;
    setChromLoading(true);
    api
      .getChromatograms(activeRunId, {
        baseline_correct: baselineCorrect,
        smooth_window: smoothWindow,
        ms_delay_min: msDelayMin,
      })
      .then((res) => {
        if (!cancelled) {
          setChromData(res);
          // Auto-select max TIC RT if nothing selected yet
          if (!selectedRT && res.tic && res.tic.intensity.length > 0) {
            let maxIdx = 0;
            for (let i = 1; i < res.tic.intensity.length; i++) {
              if (res.tic.intensity[i] > res.tic.intensity[maxIdx]) maxIdx = i;
            }
            setSelectedRT({ start: res.tic.rt[maxIdx], end: null });
          }
        }
      })
      .catch((err) => !cancelled && notify('err', err.message))
      .finally(() => !cancelled && setChromLoading(false));
    return () => {
      cancelled = true;
    };
  }, [activeRunId, baselineCorrect, smoothWindow, msDelayMin]);

  // Fetch peaks (auto or manual)
  useEffect(() => {
    if (!activeRunId) {
      setPeakData(null);
      return;
    }
    let cancelled = false;
    if (peakMode === 'auto') {
      api
        .detectPeaks(activeRunId, {
          signal_type: 'UV',
          baseline_correct: baselineCorrect,
          smooth_window: smoothWindow || 5,
          prominence_pct: prominencePct,
          min_height_pct: 1.0,
          min_distance_min: 0.08,
          rt_min: rtMin,
          ms_delay_min: msDelayMin,
        })
        .then((res) => !cancelled && setPeakData(res))
        .catch(() => {});
    } else if (manualRanges.length > 0) {
      api
        .manualIntegrate(activeRunId, {
          signal_type: 'UV',
          baseline_correct: baselineCorrect,
          ms_delay_min: msDelayMin,
          ranges: manualRanges.map((r) => ({ label: r.label, rt_start: r.rt_start, rt_end: r.rt_end })),
        })
        .then((res) => !cancelled && setPeakData(res))
        .catch(() => {});
    } else {
      setPeakData({ signal_label: 'UV', units: 'mAU', total_area: 0, peaks: [] });
    }
    return () => {
      cancelled = true;
    };
  }, [activeRunId, peakMode, baselineCorrect, smoothWindow, prominencePct, rtMin, msDelayMin, manualRanges]);

  // Fetch MS spectrum when selectedRT or bgRange changes
  useEffect(() => {
    if (!activeRunId || !selectedRT) {
      setSpectrum(null);
      setSpecLoading(false);
      return;
    }
    let cancelled = false;
    setSpecLoading(true);
    api
      .getSpectrum(activeRunId, {
        rt_start: selectedRT.start,
        rt_end: selectedRT.end,
        bg_start: bgRange?.start ?? null,
        bg_end: bgRange?.end ?? null,
        ms_delay_min: msDelayMin,
      })
      .then((res) => !cancelled && setSpectrum(res))
      .catch(() => {})
      .finally(() => !cancelled && setSpecLoading(false));
    return () => {
      cancelled = true;
    };
  }, [activeRunId, selectedRT, bgRange, msDelayMin]);

  // Fetch EIC traces
  useEffect(() => {
    if (!activeRunId || eicTargets.length === 0) {
      setEicTraces([]);
      return;
    }
    let cancelled = false;
    api
      .getEICs(activeRunId, {
        targets: eicTargets.map((t) => ({ mz: t.mz, label: t.label, tolerance: t.tolerance })),
        ms_delay_min: msDelayMin,
        smooth_window: smoothWindow,
      })
      .then((res) => !cancelled && setEicTraces(res.traces))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeRunId, eicTargets, msDelayMin, smoothWindow]);

  const handleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      const res = await api.uploadFiles(files);
      setRuns(res.runs);
      if (res.loaded.length > 0) {
        setActiveRunId(res.loaded[0].run_id);
        setCompareIds((prev) => Array.from(new Set([...prev, ...res.loaded.map((r) => r.run_id)])));
        notify('ok', `${res.loaded.length}개의 Agilent .D 샘플을 불러왔습니다.`);
      }
    } catch (err) {
      notify('err', err instanceof Error ? err.message : '업로드 실패');
    } finally {
      setUploading(false);
    }
  };

  const handleLoadSample = async () => {
    setUploading(true);
    try {
      const res = await api.loadSample();
      setRuns(res.runs);
      if (res.loaded.length > 0) {
        setActiveRunId(res.loaded[0].run_id);
        setCompareIds(res.runs.map((r) => r.run_id));
        notify('ok', '기본 업로드 샘플(2개 .D)을 다시 불러왔습니다.');
      }
    } catch (err) {
      notify('err', err instanceof Error ? err.message : '샘플 로드 실패');
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteRun = async (runId: string) => {
    try {
      const res = await api.deleteRun(runId);
      setRuns(res.runs);
      setCompareIds((prev) => prev.filter((id) => id !== runId));
      if (activeRunId === runId) {
        setActiveRunId(res.runs[0]?.run_id || null);
      }
    } catch (err) {
      notify('err', err instanceof Error ? err.message : '삭제 실패');
    }
  };

  const addEIC = useCallback((mz: number, label?: string, tol = 0.5) => {
    if (Number.isNaN(mz) || mz <= 0) return;
    setEicTargets((prev) => {
      if (prev.some((t) => Math.abs(t.mz - mz) < 0.05)) return prev;
      const color = EIC_COLORS[prev.length % EIC_COLORS.length];
      return [
        ...prev,
        {
          id: `eic_${Date.now()}_${Math.random()}`,
          mz: Number(mz.toFixed(2)),
          label: label || `m/z ${mz.toFixed(1)}`,
          tolerance: tol,
          color,
        },
      ];
    });
  }, []);

  const handleAddManualRange = (start: number, end: number) => {
    setPeakMode('manual');
    setManualRanges((prev) => [
      ...prev,
      {
        id: `m_${Date.now()}`,
        label: `Peak ${prev.length + 1}`,
        rt_start: Number(start.toFixed(3)),
        rt_end: Number(end.toFixed(3)),
      },
    ]);
    notify('ok', `수동 적분 구간 추가 (${start.toFixed(2)}–${end.toFixed(2)} min)`);
  };

  const handleJumpToPeak = (peak: PeakItem) => {
    setSelectedRT({ start: peak.rt_start, end: peak.rt_end });
  };

  const handleExport = async (kind: 'csv' | 'html') => {
    if (!activeRun) return;
    try {
      const ext = kind === 'csv' ? 'peaks.csv' : 'report.html';
      await api.downloadExport(
        activeRun.run_id,
        kind,
        {
          signal_type: 'UV',
          baseline_correct: baselineCorrect,
          smooth_window: smoothWindow || 5,
          prominence_pct: prominencePct,
          rt_min: rtMin,
          ms_delay_min: msDelayMin,
        },
        `${activeRun.sample_name}_${ext}`,
      );
      notify('ok', `${kind.toUpperCase()} 파일을 저장했습니다.`);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : '내보내기 실패');
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Header */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-blue-600 to-teal-600 flex items-center justify-center text-white shadow-xs">
              <Activity className="w-4.5 h-4.5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold tracking-tight text-slate-900">LCMS Studio</span>
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                  Agilent .D
                </span>
              </div>
              <div className="text-[11px] text-slate-500">UV · TIC · EIC · Adduct · Isotope · Reaction Workbench</div>
            </div>
          </div>

          {/* Navigation Tabs */}
          <nav className="flex items-center gap-1 ml-2 bg-slate-100 p-1 rounded-lg">
            {[
              { id: 'analyze', label: '단일 분석 (UV·MS)', icon: Activity },
              { id: 'compound', label: '타겟 · Adduct · 동위원소', icon: FlaskConical },
              { id: 'compare', label: '반응 모니터링 · 비교', icon: GitCompareArrows },
              { id: 'method', label: '메서드 · 조건', icon: Settings2 },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id as ActiveTab)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                    active ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Upload & Export actions */}
        <div className="flex items-center gap-2">
          <input
            ref={zipInputRef}
            type="file"
            accept=".zip"
            multiple
            className="hidden"
            onChange={(e) => {
              handleUpload(e.target.files);
              e.target.value = '';
            }}
          />
          <input
            ref={folderInputRef}
            type="file"
            webkitdirectory=""
            multiple
            className="hidden"
            onChange={(e) => {
              handleUpload(e.target.files);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => zipInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-50 transition shadow-2xs"
          >
            <Upload className="w-3.5 h-3.5" />
            {uploading ? '파싱 중...' : 'ZIP 업로드'}
          </button>
          <button
            type="button"
            disabled={uploading}
            onClick={() => folderInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 transition"
          >
            <FolderUp className="w-3.5 h-3.5 text-slate-500" />
            .D 폴더
          </button>
          {activeRun && (
            <>
              <button
                type="button"
                onClick={() => handleExport('csv')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50"
                title="피크 적분 테이블 CSV 다운로드"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" /> CSV
              </button>
              <button
                type="button"
                onClick={() => handleExport('html')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50"
                title="분석 조건 및 그래프 포함 HTML 리포트 저장"
              >
                <Download className="w-3.5 h-3.5 text-indigo-600" /> 리포트
              </button>
            </>
          )}
        </div>
      </header>

      {/* Toast */}
      {toast && (
        <div
          className={`fixed bottom-4 right-4 z-50 px-4 py-2.5 rounded-lg shadow-lg text-xs font-medium flex items-center gap-2 border ${
            toast.type === 'ok'
              ? 'bg-slate-900 text-white border-slate-700'
              : 'bg-rose-600 text-white border-rose-500'
          }`}
        >
          <span>{toast.msg}</span>
          <button type="button" onClick={() => setToast(null)}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Body: Sidebar + Main Workbench */}
      <div className="flex-1 flex flex-col lg:flex-row max-w-[1680px] w-full mx-auto">
        {/* Left Sidebar */}
        <aside className="w-full lg:w-[272px] shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 p-3.5 space-y-5">
          {/* Sample Sequence List */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                샘플 시퀀스 ({runs.length})
              </span>
              <button
                type="button"
                onClick={handleLoadSample}
                className="inline-flex items-center gap-1 text-[11px] text-blue-600 hover:underline font-medium"
                title="업로드된 기본 샘플 데이터 불러오기"
              >
                <RefreshCw className="w-3 h-3" /> 기본 샘플
              </button>
            </div>
            <div className="space-y-1.5 max-h-[240px] overflow-y-auto pr-0.5">
              {runs.length === 0 ? (
                <div className="p-3 rounded-lg border border-dashed border-slate-300 text-center text-xs text-slate-400">
                  상단에서 Agilent `.zip` 또는 `.D` 폴더를 업로드하세요.
                </div>
              ) : (
                runs.map((r) => {
                  const isActive = r.run_id === activeRunId;
                  return (
                    <div
                      key={r.run_id}
                      onClick={() => setActiveRunId(r.run_id)}
                      className={`group p-2.5 rounded-lg border cursor-pointer transition ${
                        isActive
                          ? 'bg-blue-50/80 border-blue-300 shadow-2xs'
                          : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-1">
                        <div className="text-xs font-semibold text-slate-800 break-all leading-snug">
                          {r.sample_name}
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteRun(r.run_id);
                          }}
                          className="opacity-0 group-hover:opacity-100 text-slate-400 hover:text-rose-600 shrink-0"
                          title="제거"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500 tabular-nums">
                        {r.uv_signals[0] && (
                          <span className="px-1.5 py-0.2 rounded bg-blue-100/70 text-blue-800 font-medium">
                            UV {r.uv_signals[0].wavelength_nm ?? ''}nm
                          </span>
                        )}
                        {r.ms_signals[0] && (
                          <span className="px-1.5 py-0.2 rounded bg-teal-100/70 text-teal-800 font-medium">
                            {r.ms_signals[0].polarity === 'Positive' ? 'ESI+' : r.ms_signals[0].polarity} (
                            {r.ms_signals[0].scans})
                          </span>
                        )}
                        {r.vial_location && <span>{r.vial_location}</span>}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Signal & Processing Controls */}
          <div className="border-t border-slate-100 pt-4 space-y-3">
            <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-500">
              <SlidersHorizontal className="w-3.5 h-3.5" /> 신호 · 전처리 설정
            </div>

            <div className="grid grid-cols-2 gap-1.5 text-xs">
              <label className="flex items-center gap-1.5 p-1.5 rounded border border-slate-200 cursor-pointer hover:bg-slate-50">
                <input type="checkbox" checked={showUV} onChange={(e) => setShowUV(e.target.checked)} className="accent-blue-600" />
                <span className="font-medium text-blue-700">UV</span>
              </label>
              <label className="flex items-center gap-1.5 p-1.5 rounded border border-slate-200 cursor-pointer hover:bg-slate-50">
                <input type="checkbox" checked={showTIC} onChange={(e) => setShowTIC(e.target.checked)} className="accent-teal-600" />
                <span className="font-medium text-teal-700">MS TIC</span>
              </label>
              <label className="flex items-center gap-1.5 p-1.5 rounded border border-slate-200 cursor-pointer hover:bg-slate-50">
                <input type="checkbox" checked={showBPC} onChange={(e) => setShowBPC(e.target.checked)} className="accent-violet-600" />
                <span className="font-medium text-violet-700">MS BPC</span>
              </label>
              <label className="flex items-center gap-1.5 p-1.5 rounded border border-slate-200 cursor-pointer hover:bg-slate-50">
                <input
                  type="checkbox"
                  checked={showBaseline}
                  onChange={(e) => setShowBaseline(e.target.checked)}
                  className="accent-slate-600"
                />
                <span className="text-slate-600">Baseline선</span>
              </label>
            </div>

            <label className="flex items-center justify-between text-xs text-slate-700 cursor-pointer">
              <span>AsLS Baseline 보정</span>
              <input
                type="checkbox"
                checked={baselineCorrect}
                onChange={(e) => setBaselineCorrect(e.target.checked)}
                className="accent-blue-600"
              />
            </label>

            <div>
              <div className="flex items-center justify-between text-xs text-slate-700 mb-1">
                <span>UV ↔ MS 지연 보정</span>
                <span className="font-mono font-semibold text-teal-700 tabular-nums">
                  {msDelayMin >= 0 ? '+' : ''}
                  {msDelayMin.toFixed(2)} min
                </span>
              </div>
              <input
                type="range"
                min={-0.3}
                max={0.3}
                step={0.01}
                value={msDelayMin}
                onChange={(e) => setMsDelayMin(Number(e.target.value))}
                className="w-full accent-teal-600"
              />
            </div>

            <div>
              <div className="flex items-center justify-between text-xs text-slate-700 mb-1">
                <span>Smoothing (Savitzky-Golay)</span>
                <span className="font-mono font-semibold tabular-nums">
                  {smoothWindow === 0 ? 'Off' : `${smoothWindow} pts`}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={15}
                step={3}
                value={smoothWindow}
                onChange={(e) => setSmoothWindow(Number(e.target.value))}
                className="w-full accent-blue-600"
              />
            </div>
          </div>

          {/* EIC Quick Builder */}
          <div className="border-t border-slate-100 pt-4 space-y-2.5">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-500">EIC 추출 (m/z)</div>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                placeholder="m/z (예: 653.8)"
                value={quickMz}
                onChange={(e) => setQuickMz(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && quickMz.trim()) {
                    addEIC(Number(quickMz), `m/z ${Number(quickMz).toFixed(1)}`, quickTol);
                    setQuickMz('');
                  }
                }}
                className="flex-1 min-w-0 px-2 py-1 rounded-md border border-slate-200 text-xs tabular-nums"
              />
              <input
                type="number"
                step={0.1}
                min={0.1}
                max={3}
                value={quickTol}
                onChange={(e) => setQuickTol(Number(e.target.value))}
                className="w-12 px-1.5 py-1 rounded-md border border-slate-200 text-xs tabular-nums"
                title="허용 오차 (±Da)"
              />
              <button
                type="button"
                onClick={() => {
                  if (quickMz.trim()) {
                    addEIC(Number(quickMz), `m/z ${Number(quickMz).toFixed(1)}`, quickTol);
                    setQuickMz('');
                  }
                }}
                className="p-1.5 rounded-md bg-rose-600 text-white hover:bg-rose-700"
                title="EIC 추가"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            {eicTargets.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {eicTargets.map((t) => (
                  <span
                    key={t.id}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border bg-white tabular-nums"
                    style={{ borderColor: t.color + '66', color: t.color }}
                  >
                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: t.color }} />
                    {t.label}
                    <button
                      type="button"
                      onClick={() => setEicTargets((prev) => prev.filter((x) => x.id !== t.id))}
                      className="ml-0.5 hover:opacity-70"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-slate-400">
                스펙트럼 피크나 타겟 Adduct를 클릭하면 여기에 EIC가 추가됩니다.
              </p>
            )}
          </div>
        </aside>

        {/* Main Content Area */}
        <main className="flex-1 p-4 min-w-0 space-y-4">
          {/* Active Run Banner */}
          {activeRun && activeTab !== 'compare' && (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-4 py-2.5 shadow-2xs">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-sm font-bold text-slate-900">{activeRun.sample_name}</h1>
                <span className="text-xs text-slate-400">|</span>
                <span className="text-xs text-slate-600">{activeRun.method_name}</span>
                {metadata?.solvent_a && (
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                    {metadata.solvent_a} / {metadata.solvent_b} ({metadata.flow_ml_min} mL/min)
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-500 tabular-nums">
                {activeRun.acquired_at} · {activeRun.instrument}
              </div>
            </div>
          )}

          {activeTab === 'analyze' && (
            <>
              <ChromatogramPanel
                chromData={chromData}
                eicTargets={eicTargets}
                eicTraces={eicTraces}
                peaks={peakData?.peaks || []}
                showUV={showUV}
                showTIC={showTIC}
                showBPC={showBPC}
                showBaseline={showBaseline}
                dragTool={dragTool}
                onDragToolChange={setDragTool}
                selectedRT={selectedRT}
                bgRange={bgRange}
                onClearBg={() => setBgRange(null)}
                onSelectRT={(start, end) => setSelectedRT({ start, end })}
                onSelectBg={(start, end) => {
                  setBgRange({ start, end });
                  notify('ok', `배경 차감 구간 설정 (${start.toFixed(2)}–${end.toFixed(2)} min)`);
                }}
                onAddManualRange={handleAddManualRange}
                loading={chromLoading}
              />

              <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                <div className="xl:col-span-7">
                  <SpectrumPanel
                    spectrum={spectrum}
                    loading={specLoading}
                    onAddEIC={(mz, label) => addEIC(mz, label, quickTol)}
                  />
                </div>
                <div className="xl:col-span-5">
                  <PeakTablePanel
                    mode={peakMode}
                    onModeChange={setPeakMode}
                    peakData={peakData}
                    prominencePct={prominencePct}
                    onProminenceChange={setProminencePct}
                    rtMin={rtMin}
                    onRtMinChange={setRtMin}
                    manualRanges={manualRanges}
                    onUpdateManualLabel={(id, label) =>
                      setManualRanges((prev) => prev.map((r) => (r.id === id ? { ...r, label } : r)))
                    }
                    onDeleteManualRange={(id) => setManualRanges((prev) => prev.filter((r) => r.id !== id))}
                    onClearManualRanges={() => setManualRanges([])}
                    onJumpToPeak={handleJumpToPeak}
                    onAddEIC={(mz, label) => addEIC(mz, label, quickTol)}
                    onEnableManualDrag={() => setDragTool('manual_peak')}
                  />
                </div>
              </div>
            </>
          )}

          {activeTab === 'compound' && (
            <CompoundIsotopeTab
              runId={activeRunId}
              msDelayMin={msDelayMin}
              selectedRT={selectedRT}
              bgRange={bgRange}
              onAddEICAndSwitch={(mz, label, tol) => {
                addEIC(mz, label, tol);
                setActiveTab('analyze');
                notify('ok', `EIC 추가됨: ${label} (m/z ${mz.toFixed(2)})`);
              }}
            />
          )}

          {activeTab === 'compare' && (
            <CompareReactionTab
              runs={runs}
              selectedRunIds={compareIds}
              onToggleRunId={(id) =>
                setCompareIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
              }
              msDelayMin={msDelayMin}
            />
          )}

          {activeTab === 'method' && <MethodTab metadata={metadata} />}
        </main>
      </div>
    </div>
  );
}
