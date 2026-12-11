import React, { useMemo, useState } from 'react';
import type * as Plotly from 'plotly.js';
import { Plus, Sparkles } from 'lucide-react';
import { PlotlyChart } from './PlotlyChart';
import type { SpectrumResponse } from '../types';

interface SpectrumPanelProps {
  spectrum: SpectrumResponse | null;
  loading?: boolean;
  onAddEIC: (mz: number, label?: string) => void;
}

export const SpectrumPanel: React.FC<SpectrumPanelProps> = ({ spectrum, loading, onAddEIC }) => {
  const [relativeMode, setRelativeMode] = useState(true);
  const [clickedMz, setClickedMz] = useState<number | null>(null);

  const { traces, layout } = useMemo(() => {
    if (!spectrum || spectrum.mz.length === 0) {
      return { traces: [] as Plotly.Data[], layout: {} as Partial<Plotly.Layout> };
    }

    // Build vertical stick-line array (x: [m, m, null, ...], y: [0, i, null, ...]) for crisp MS sticks
    const xs: (number | null)[] = [];
    const ys: (number | null)[] = [];
    const vals = relativeMode ? spectrum.rel_intensity : spectrum.intensity;

    for (let i = 0; i < spectrum.mz.length; i++) {
      xs.push(spectrum.mz[i], spectrum.mz[i], null);
      ys.push(0, vals[i], null);
    }

    const data: Plotly.Data[] = [
      {
        type: 'scatter',
        mode: 'lines',
        name: 'MS Spectrum',
        x: xs,
        y: ys,
        line: { color: '#0f766e', width: 1.4 },
        hoverinfo: 'skip',
      },
      // Invisible scatter points at stick tops for super-responsive hover & click
      {
        type: 'scatter',
        mode: 'markers',
        name: 'Peaks',
        x: spectrum.mz,
        y: vals,
        marker: { size: 5, color: '#0f766e', opacity: 0.01 },
        hovertemplate: relativeMode
          ? 'm/z: %{x:.2f}<br>Rel: %{y:.1f}%<extra></extra>'
          : 'm/z: %{x:.2f}<br>Int: %{y:,.0f}<extra></extra>',
      },
    ];

    // Annotate top non-overlapping peaks cleanly (minimum 38 Da spacing at full range)
    const labeledMzs: number[] = [];
    const annotations: Partial<Plotly.Annotations>[] = [];
    for (const p of spectrum.top_peaks) {
      if (labeledMzs.every((m) => Math.abs(m - p.mz) >= 38)) {
        labeledMzs.push(p.mz);
        annotations.push({
          x: p.mz,
          y: relativeMode ? p.rel_intensity : p.intensity || 0,
          text: p.mz.toFixed(1),
          showarrow: false,
          yshift: 10,
          font: { size: 10, color: '#0f172a', family: 'ui-monospace, SFMono-Regular, monospace' },
        });
        if (annotations.length >= 7) break;
      }
    }

    const maxY = relativeMode ? 112 : Math.max(...vals, 1) * 1.15;
    const layoutObj: Partial<Plotly.Layout> = {
      autosize: true,
      margin: { l: 54, r: 16, t: 10, b: 38 },
      paper_bgcolor: '#ffffff',
      plot_bgcolor: '#ffffff',
      showlegend: false,
      hovermode: 'closest',
      xaxis: {
        title: { text: 'm/z', font: { size: 11, color: '#475569' } },
        showgrid: true,
        gridcolor: '#f1f5f9',
        tickfont: { size: 10, color: '#475569' },
      },
      yaxis: {
        title: { text: relativeMode ? 'Rel. Intensity (%)' : 'Intensity (Counts)', font: { size: 11, color: '#475569' } },
        range: [0, maxY],
        showgrid: true,
        gridcolor: '#f1f5f9',
        tickfont: { size: 10, color: '#475569' },
      },
      annotations,
    };

    return { traces: data, layout: layoutObj };
  }, [spectrum, relativeMode]);

  const handleClick = (evt: Plotly.PlotMouseEvent) => {
    const pt = evt.points?.[0];
    if (pt && typeof pt.x === 'number') {
      setClickedMz(Number(pt.x.toFixed(2)));
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-xs flex flex-col overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 bg-slate-50/80 border-b border-slate-200">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-teal-600" />
          <span className="text-xs font-semibold text-slate-800">Mass Spectrum</span>
          {spectrum && (
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 font-medium tabular-nums">
              {spectrum.rt_start === spectrum.rt_end
                ? `RT ${spectrum.rt_start.toFixed(3)} min`
                : `Avg ${spectrum.rt_start.toFixed(2)}–${spectrum.rt_end.toFixed(2)} min (${spectrum.n_scans} scans)`}
            </span>
          )}
          {spectrum && spectrum.bg_scans > 0 && (
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-medium">
              BG 차감 ({spectrum.bg_scans} scans)
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {clickedMz !== null && (
            <button
              type="button"
              onClick={() => onAddEIC(clickedMz, `EIC ${clickedMz.toFixed(1)}`)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-rose-600 text-white text-[11px] font-medium hover:bg-rose-700 transition tabular-nums"
            >
              <Plus className="w-3 h-3" /> m/z {clickedMz.toFixed(1)} EIC 추가
            </button>
          )}
          <div className="inline-flex rounded-md border border-slate-200 overflow-hidden text-[11px]">
            <button
              type="button"
              onClick={() => setRelativeMode(true)}
              className={`px-2 py-1 font-medium ${relativeMode ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}
            >
              %
            </button>
            <button
              type="button"
              onClick={() => setRelativeMode(false)}
              className={`px-2 py-1 font-medium ${!relativeMode ? 'bg-slate-800 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}
            >
              Counts
            </button>
          </div>
        </div>
      </div>

      <div className="relative h-[270px] p-1">
        {loading && (
          <div className="absolute inset-0 z-10 bg-white/60 flex items-center justify-center text-xs text-slate-500">
            스펙트럼 추출 중...
          </div>
        )}
        {spectrum && spectrum.mz.length > 0 ? (
          <PlotlyChart
            data={traces}
            layout={layout}
            style={{ width: '100%', height: '100%' }}
            onClick={handleClick}
          />
        ) : (
          <div className="h-full flex items-center justify-center text-xs text-slate-400">
            상단 크로마토그램에서 원하는 RT를 클릭하거나 피크 구간을 드래그하세요.
          </div>
        )}
      </div>

      {/* Top Ions quick EIC strip */}
      {spectrum && spectrum.top_peaks.length > 0 && (
        <div className="px-3.5 py-2 border-t border-slate-100 bg-slate-50/50 flex items-center gap-1.5 flex-wrap">
          <span className="text-[11px] font-medium text-slate-500 mr-1">주요 이온 (클릭→EIC):</span>
          {spectrum.top_peaks.slice(0, 7).map((ion) => (
            <button
              key={ion.mz}
              type="button"
              onClick={() => onAddEIC(ion.mz, `m/z ${ion.mz.toFixed(1)}`)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-slate-200 bg-white hover:border-rose-300 hover:bg-rose-50 text-[11px] text-slate-700 hover:text-rose-700 transition tabular-nums"
              title="클릭하여 EIC 크로마토그램 추가"
            >
              <span className="font-semibold">{ion.mz.toFixed(1)}</span>
              <span className="text-slate-400">({ion.rel_intensity.toFixed(0)}%)</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
