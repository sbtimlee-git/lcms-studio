import React, { useEffect, useMemo, useState } from 'react';
import type * as Plotly from 'plotly.js';
import { GitCompareArrows, Layers, Plus, Trash2 } from 'lucide-react';
import { api } from '../api';
import { PlotlyChart } from './PlotlyChart';
import type { CompareResponse, ManualRange, RunSummary } from '../types';

interface CompareReactionTabProps {
  runs: RunSummary[];
  selectedRunIds: string[];
  onToggleRunId: (id: string) => void;
  msDelayMin: number;
}

const COLORS = ['#2563eb', '#e11d48', '#0d9488', '#d97706', '#7c3aed', '#059669'];

export const CompareReactionTab: React.FC<CompareReactionTabProps> = ({
  runs,
  selectedRunIds,
  onToggleRunId,
  msDelayMin,
}) => {
  const [signalType, setSignalType] = useState<'UV' | 'TIC' | 'BPC' | 'EIC'>('UV');
  const [eicMz, setEicMz] = useState<string>('653.8');
  const [eicTol, setEicTol] = useState(0.5);
  const [viewMode, setViewMode] = useState<'overlay' | 'stacked'>('overlay');
  const [normalize, setNormalize] = useState(true);
  const [baselineCorrect, setBaselineCorrect] = useState(true);

  const [reactionPeaks, setReactionPeaks] = useState<ManualRange[]>([
    { id: 'rp1', label: 'SM (Peak A)', rt_start: 8.35, rt_end: 8.65 },
    { id: 'rp2', label: 'Product (Peak B)', rt_start: 9.05, rt_end: 9.32 },
  ]);
  const [newLabel, setNewLabel] = useState('');
  const [newStart, setNewStart] = useState('');
  const [newEnd, setNewEnd] = useState('');

  const [data, setData] = useState<CompareResponse | null>(null);
  const [loading, setLoading] = useState(false);

  const activeIds = selectedRunIds.length > 0 ? selectedRunIds : runs.map((r) => r.run_id);

  useEffect(() => {
    if (activeIds.length === 0) return;
    let cancelled = false;
    setLoading(true);
    api
      .compareRuns({
        run_ids: activeIds,
        signal_type: signalType,
        eic_mz: signalType === 'EIC' ? Number(eicMz) || null : null,
        eic_tolerance: eicTol,
        baseline_correct: baselineCorrect,
        normalize,
        ms_delay_min: msDelayMin,
        reaction_peaks: reactionPeaks.map((p) => ({
          label: p.label,
          rt_start: p.rt_start,
          rt_end: p.rt_end,
        })),
      })
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeIds.join(','), signalType, eicMz, eicTol, normalize, baselineCorrect, msDelayMin, reactionPeaks]);

  const { traces, layout } = useMemo(() => {
    if (!data || data.traces.length === 0) {
      return { traces: [] as Plotly.Data[], layout: {} as Partial<Plotly.Layout> };
    }
    const maxVal = Math.max(
      ...data.traces.flatMap((t) => (t.intensity.length ? [Math.max(...t.intensity)] : [0])),
      1,
    );
    const offsetStep = normalize ? 115 : maxVal * 1.15;

    const plotTraces: Plotly.Data[] = data.traces.map((tr, idx) => {
      const color = COLORS[idx % COLORS.length];
      const yOffset = viewMode === 'stacked' ? (data.traces.length - 1 - idx) * offsetStep : 0;
      return {
        type: 'scatter',
        mode: 'lines',
        name: tr.sample_name,
        x: tr.rt,
        y: yOffset > 0 ? tr.intensity.map((v) => v + yOffset) : tr.intensity,
        line: { color, width: 1.6 },
      };
    });

    const shapes: Partial<Plotly.Shape>[] = reactionPeaks.map((rp, idx) => ({
      type: 'rect',
      xref: 'x',
      yref: 'paper',
      x0: rp.rt_start,
      x1: rp.rt_end,
      y0: 0,
      y1: 1,
      fillcolor: idx % 2 === 0 ? 'rgba(37, 99, 235, 0.08)' : 'rgba(16, 185, 129, 0.10)',
      line: { color: idx % 2 === 0 ? '#60a5fa' : '#34d399', width: 1, dash: 'dot' },
    }));

    const annotations: Partial<Plotly.Annotations>[] = reactionPeaks.map((rp, idx) => ({
      x: (rp.rt_start + rp.rt_end) / 2,
      y: idx % 2 === 0 ? 1.0 : 0.91,
      xref: 'x',
      yref: 'paper',
      yanchor: 'top',
      text: rp.label,
      showarrow: false,
      font: { size: 10, color: '#334155' },
      bgcolor: 'rgba(255,255,255,0.88)',
      borderpad: 2,
    }));

    const layoutObj: Partial<Plotly.Layout> = {
      autosize: true,
      margin: { l: 58, r: 16, t: 16, b: 40 },
      paper_bgcolor: '#ffffff',
      plot_bgcolor: '#ffffff',
      hovermode: 'x unified',
      legend: { orientation: 'h', x: 0, y: 1.1, font: { size: 11 } },
      xaxis: { title: { text: 'Retention Time (min)', font: { size: 11 } }, showgrid: true, gridcolor: '#f1f5f9' },
      yaxis: {
        title: { text: normalize ? 'Normalized (% Max)' : data.traces[0]?.units || 'Intensity', font: { size: 11 } },
        showgrid: true,
        gridcolor: '#f1f5f9',
      },
      shapes,
      annotations,
    };
    return { traces: plotTraces, layout: layoutObj };
  }, [data, viewMode, normalize, reactionPeaks]);

  const addReactionPeak = () => {
    const s = Number(newStart);
    const e = Number(newEnd);
    if (Number.isNaN(s) || Number.isNaN(e) || Math.abs(e - s) < 0.01) return;
    setReactionPeaks((prev) => [
      ...prev,
      {
        id: `rp_${Date.now()}`,
        label: newLabel.trim() || `Peak ${prev.length + 1}`,
        rt_start: Math.min(s, e),
        rt_end: Math.max(s, e),
      },
    ]);
    setNewLabel('');
    setNewStart('');
    setNewEnd('');
  };

  return (
    <div className="space-y-4">
      {/* Control bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <GitCompareArrows className="w-4 h-4 text-blue-600" />
          <span className="text-xs font-semibold text-slate-800 mr-1">비교 신호:</span>
          {(['UV', 'TIC', 'BPC', 'EIC'] as const).map((sig) => (
            <button
              key={sig}
              type="button"
              onClick={() => setSignalType(sig)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition ${
                signalType === sig
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {sig}
            </button>
          ))}
          {signalType === 'EIC' && (
            <div className="flex items-center gap-1.5 ml-1 text-xs">
              <span>m/z:</span>
              <input
                type="text"
                value={eicMz}
                onChange={(e) => setEicMz(e.target.value)}
                className="w-20 px-2 py-1 rounded border border-slate-200 tabular-nums"
              />
              <span>±</span>
              <input
                type="number"
                step={0.1}
                value={eicTol}
                onChange={(e) => setEicTol(Number(e.target.value))}
                className="w-14 px-1.5 py-1 rounded border border-slate-200 tabular-nums"
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="inline-flex rounded-md border border-slate-200 overflow-hidden">
            <button
              type="button"
              onClick={() => setViewMode('overlay')}
              className={`px-2.5 py-1 font-medium ${viewMode === 'overlay' ? 'bg-slate-800 text-white' : 'bg-white text-slate-600'}`}
            >
              겹쳐보기 (Overlay)
            </button>
            <button
              type="button"
              onClick={() => setViewMode('stacked')}
              className={`px-2.5 py-1 font-medium inline-flex items-center gap-1 ${viewMode === 'stacked' ? 'bg-slate-800 text-white' : 'bg-white text-slate-600'}`}
            >
              <Layers className="w-3 h-3" /> 스택 (Stacked)
            </button>
          </div>
          <label className="flex items-center gap-1.5 text-slate-700 cursor-pointer">
            <input type="checkbox" checked={normalize} onChange={(e) => setNormalize(e.target.checked)} className="accent-blue-600" />
            정규화 (0–100%)
          </label>
          <label className="flex items-center gap-1.5 text-slate-700 cursor-pointer">
            <input type="checkbox" checked={baselineCorrect} onChange={(e) => setBaselineCorrect(e.target.checked)} className="accent-blue-600" />
            Baseline 보정
          </label>
        </div>
      </div>

      {/* Sample selector pills */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-slate-500">비교 대상 샘플:</span>
        {runs.map((r, idx) => {
          const checked = activeIds.includes(r.run_id);
          return (
            <button
              key={r.run_id}
              type="button"
              onClick={() => onToggleRunId(r.run_id)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition ${
                checked
                  ? 'bg-white border-slate-300 text-slate-800 shadow-2xs'
                  : 'bg-slate-100 border-transparent text-slate-400'
              }`}
            >
              <span
                className="w-2.5 h-2.5 rounded-full"
                style={{ backgroundColor: checked ? COLORS[idx % COLORS.length] : '#cbd5e1' }}
              />
              {r.sample_name}
            </button>
          );
        })}
      </div>

      {/* Overlay / Stacked chart */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs p-2 relative h-[360px]">
        {loading && (
          <div className="absolute inset-0 z-10 bg-white/60 flex items-center justify-center text-xs text-slate-500">
            비교 차트 불러오는 중...
          </div>
        )}
        <PlotlyChart data={traces} layout={layout} style={{ width: '100%', height: '100%' }} />
      </div>

      {/* Reaction Monitoring / Conversion Table */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
        <div className="px-4 py-2.5 bg-slate-50/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-slate-800">합성 반응 모니터링 · 전환율 (Area % 비교)</h3>
            <p className="text-[11px] text-slate-500">
              SM(반응물), Product(생성물), 부산물 등의 RT 구간을 지정하면 샘플별 면적 비율(Area %)을 자동 비교합니다.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <input
              type="text"
              placeholder="피크명 (예: Product)"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              className="w-28 px-2 py-1 rounded border border-slate-200 bg-white text-xs"
            />
            <input
              type="number"
              step={0.05}
              placeholder="시작 RT"
              value={newStart}
              onChange={(e) => setNewStart(e.target.value)}
              className="w-20 px-2 py-1 rounded border border-slate-200 bg-white text-xs tabular-nums"
            />
            <span className="text-slate-400">–</span>
            <input
              type="number"
              step={0.05}
              placeholder="종료 RT"
              value={newEnd}
              onChange={(e) => setNewEnd(e.target.value)}
              className="w-20 px-2 py-1 rounded border border-slate-200 bg-white text-xs tabular-nums"
            />
            <button
              type="button"
              onClick={addReactionPeak}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 text-white font-medium hover:bg-emerald-700"
            >
              <Plus className="w-3.5 h-3.5" /> 구간 추가
            </button>
          </div>
        </div>

        {/* Active reaction peak chips */}
        <div className="px-4 py-2 border-b border-slate-100 flex flex-wrap gap-2">
          {reactionPeaks.map((rp) => (
            <span
              key={rp.id}
              className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-slate-100 text-xs text-slate-700 tabular-nums"
            >
              <strong>{rp.label}</strong> ({rp.rt_start.toFixed(2)}–{rp.rt_end.toFixed(2)} min)
              <button
                type="button"
                onClick={() => setReactionPeaks((prev) => prev.filter((x) => x.id !== rp.id))}
                className="text-slate-400 hover:text-rose-600"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>

        {/* Comparison matrix */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500">
              <tr>
                <th className="py-2 px-4">샘플명</th>
                <th className="py-2 px-3">측정 시각</th>
                {reactionPeaks.map((rp) => (
                  <th key={rp.id} className="py-2 px-3">
                    {rp.label} <span className="font-normal text-slate-400">({rp.rt_start}–{rp.rt_end}m)</span>
                  </th>
                ))}
                <th className="py-2 px-3 text-right">총 적분 면적</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {(data?.reaction_matrix || []).map((row) => (
                <tr key={row.run_id} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-4 font-semibold text-slate-800">{row.sample_name}</td>
                  <td className="py-2.5 px-3 text-slate-500">{row.acquired_at || '-'}</td>
                  {reactionPeaks.map((rp) => {
                    const matched = row.peaks.find((p) => p.label === rp.label);
                    return (
                      <td key={rp.id} className="py-2.5 px-3">
                        {matched ? (
                          <div>
                            <span className="font-bold text-blue-700">{matched.area_pct.toFixed(1)}%</span>
                            <span className="text-[11px] text-slate-400 ml-1.5">
                              (Area {matched.area.toFixed(1)}
                              {matched.base_peak_mz ? `, m/z ${matched.base_peak_mz.toFixed(1)}` : ''})
                            </span>
                          </div>
                        ) : (
                          <span className="text-slate-300">0.0%</span>
                        )}
                      </td>
                    );
                  })}
                  <td className="py-2.5 px-3 text-right font-mono text-slate-700">{row.total_area.toFixed(1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
