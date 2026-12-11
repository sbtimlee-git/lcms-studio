import React, { useMemo } from 'react';
import type * as Plotly from 'plotly.js';
import { Crosshair, Eraser, MousePointerClick, PlusSquare, ZoomIn } from 'lucide-react';
import { PlotlyChart } from './PlotlyChart';
import type { ChromatogramResponse, EICTargetItem, EICTrace, PeakItem } from '../types';

export type DragTool = 'zoom' | 'spectrum' | 'background' | 'manual_peak';

interface ChromatogramPanelProps {
  chromData: ChromatogramResponse | null;
  eicTargets: EICTargetItem[];
  eicTraces: EICTrace[];
  peaks: PeakItem[];
  showUV: boolean;
  showTIC: boolean;
  showBPC: boolean;
  showBaseline: boolean;
  dragTool: DragTool;
  onDragToolChange: (tool: DragTool) => void;
  selectedRT: { start: number; end: number | null } | null;
  bgRange: { start: number; end: number } | null;
  onClearBg: () => void;
  onSelectRT: (start: number, end: number | null) => void;
  onSelectBg: (start: number, end: number) => void;
  onAddManualRange: (start: number, end: number) => void;
  loading?: boolean;
}

export const ChromatogramPanel: React.FC<ChromatogramPanelProps> = ({
  chromData,
  eicTargets,
  eicTraces,
  peaks,
  showUV,
  showTIC,
  showBPC,
  showBaseline,
  dragTool,
  onDragToolChange,
  selectedRT,
  bgRange,
  onClearBg,
  onSelectRT,
  onSelectBg,
  onAddManualRange,
  loading,
}) => {
  const { traces, layout } = useMemo(() => {
    const data: Plotly.Data[] = [];
    const shapes: Partial<Plotly.Shape>[] = [];
    const annotations: Partial<Plotly.Annotations>[] = [];

    const hasUV = Boolean(showUV && chromData?.uv);
    const hasMS = Boolean((showTIC && chromData?.tic) || (showBPC && chromData?.bpc));
    const hasEIC = eicTraces.length > 0;

    const panels: ('UV' | 'MS' | 'EIC')[] = [];
    if (hasUV) panels.push('UV');
    if (hasMS) panels.push('MS');
    if (hasEIC) panels.push('EIC');
    if (panels.length === 0) panels.push('UV');

    // Compute vertical domains cleanly
    const gap = 0.06;
    const totalGap = gap * (panels.length - 1);
    const panelHeight = (1 - totalGap) / panels.length;
    const domainMap: Record<string, [number, number]> = {};
    const axisMap: Record<string, string> = {};

    panels.forEach((panel, idx) => {
      const top = 1 - idx * (panelHeight + gap);
      const bottom = Math.max(0, top - panelHeight);
      domainMap[panel] = [bottom, top];
      axisMap[panel] = idx === 0 ? 'y' : `y${idx + 1}`;
    });

    // 1. UV Panel
    if (hasUV && chromData?.uv) {
      const yAxis = axisMap['UV'];
      const uv = chromData.uv;
      data.push({
        type: 'scatter',
        mode: 'lines',
        name: uv.label,
        x: uv.rt,
        y: uv.intensity,
        yaxis: yAxis,
        line: { color: '#2563eb', width: 1.5 },
        hovertemplate: 'RT: %{x:.3f} min<br>UV: %{y:.2f} ' + uv.units + '<extra></extra>',
      });
      if (showBaseline && uv.baseline && uv.raw_intensity) {
        data.push({
          type: 'scatter',
          mode: 'lines',
          name: 'UV Baseline (AsLS)',
          x: uv.rt,
          y: uv.baseline,
          yaxis: yAxis,
          line: { color: '#94a3b8', width: 1, dash: 'dot' },
          hoverinfo: 'skip',
        });
      }
      // Shade detected/manual peaks on UV panel; suppress overlapping annotations
      const labeledRts: number[] = [];
      const sortedForLabels = [...peaks].sort((a, b) => b.area_pct - a.area_pct);
      const allowedLabels = new Set<number>();
      for (const p of sortedForLabels) {
        if (labeledRts.every((r) => Math.abs(r - p.rt) > 0.45)) {
          labeledRts.push(p.rt);
          allowedLabels.add(p.peak_no);
        }
      }
      peaks.forEach((p) => {
        shapes.push({
          type: 'rect',
          xref: 'x',
          yref: `${yAxis} domain` as Plotly.Shape['yref'],
          x0: p.rt_start,
          x1: p.rt_end,
          y0: 0,
          y1: 1,
          fillcolor: 'rgba(37, 99, 235, 0.09)',
          line: { color: 'rgba(37, 99, 235, 0.35)', width: 1 },
        });
        if (allowedLabels.has(p.peak_no)) {
          annotations.push({
            x: p.rt,
            y: p.height,
            xref: 'x',
            yref: yAxis as Plotly.Annotations['yref'],
            text: `${p.rt.toFixed(2)}<br><span style="font-size:9px;color:#1d4ed8">${p.area_pct.toFixed(1)}%</span>`,
            showarrow: true,
            arrowhead: 0,
            arrowcolor: '#93c5fd',
            ay: -22,
            font: { size: 10, color: '#1e293b' },
            bgcolor: 'rgba(255,255,255,0.82)',
            borderpad: 2,
          });
        }
      });
    }

    // 2. MS TIC / BPC Panel
    if (hasMS) {
      const yAxis = axisMap['MS'];
      if (showTIC && chromData?.tic) {
        data.push({
          type: 'scatter',
          mode: 'lines',
          name: 'MS TIC',
          x: chromData.tic.rt,
          y: chromData.tic.intensity,
          yaxis: yAxis,
          line: { color: '#0d9488', width: 1.5 },
          hovertemplate: 'RT: %{x:.3f} min<br>TIC: %{y:,.0f}<extra></extra>',
        });
      }
      if (showBPC && chromData?.bpc) {
        data.push({
          type: 'scatter',
          mode: 'lines',
          name: 'MS BPC',
          x: chromData.bpc.rt,
          y: chromData.bpc.intensity,
          yaxis: yAxis,
          line: { color: '#7c3aed', width: 1.3 },
          hovertemplate: 'RT: %{x:.3f} min<br>BPC: %{y:,.0f}<extra></extra>',
        });
      }
    }

    // 3. EIC Panel
    if (hasEIC) {
      const yAxis = axisMap['EIC'];
      const palette = ['#e11d48', '#d97706', '#059669', '#9333ea', '#0284c7', '#ea580c'];
      eicTraces.forEach((tr, idx) => {
        const matched = eicTargets[idx];
        const color = matched?.color || palette[idx % palette.length];
        data.push({
          type: 'scatter',
          mode: 'lines',
          name: tr.label,
          x: tr.rt,
          y: tr.intensity,
          yaxis: yAxis,
          line: { color, width: 1.6 },
          fill: 'tozeroy',
          fillcolor: color + '18',
          hovertemplate: `${tr.label}<br>RT: %{x:.3f} min<br>Int: %{y:,.0f}<extra></extra>`,
        });
      });
    }

    // Highlight selected RT or RT window across entire plot
    if (selectedRT) {
      if (selectedRT.end !== null && Math.abs(selectedRT.end - selectedRT.start) > 0.002) {
        shapes.push({
          type: 'rect',
          xref: 'x',
          yref: 'paper',
          x0: Math.min(selectedRT.start, selectedRT.end),
          x1: Math.max(selectedRT.start, selectedRT.end),
          y0: 0,
          y1: 1,
          fillcolor: 'rgba(13, 148, 136, 0.14)',
          line: { color: '#0d9488', width: 1.5, dash: 'dash' },
        });
      } else {
        shapes.push({
          type: 'line',
          xref: 'x',
          yref: 'paper',
          x0: selectedRT.start,
          x1: selectedRT.start,
          y0: 0,
          y1: 1,
          line: { color: '#0d9488', width: 1.5, dash: 'dash' },
        });
      }
    }

    // Highlight background subtraction range across entire plot
    if (bgRange) {
      shapes.push({
        type: 'rect',
        xref: 'x',
        yref: 'paper',
        x0: Math.min(bgRange.start, bgRange.end),
        x1: Math.max(bgRange.start, bgRange.end),
        y0: 0,
        y1: 1,
        fillcolor: 'rgba(245, 158, 11, 0.14)',
        line: { color: '#d97706', width: 1.2, dash: 'dot' },
      });
    }

    const layoutObj: Record<string, unknown> = {
      autosize: true,
      margin: { l: 64, r: 18, t: 10, b: 40 },
      paper_bgcolor: '#ffffff',
      plot_bgcolor: '#ffffff',
      hovermode: 'x unified',
      dragmode: dragTool === 'zoom' ? 'zoom' : 'select',
      selectdirection: 'h',
      showlegend: true,
      legend: {
        orientation: 'h',
        x: 0,
        y: 1.06,
        font: { size: 11, color: '#334155' },
        bgcolor: 'rgba(255,255,255,0.7)',
      },
      xaxis: {
        anchor: panels.length === 1 ? 'y' : `y${panels.length}`,
        title: { text: 'Retention Time (min)', font: { size: 11, color: '#475569' } },
        showgrid: true,
        gridcolor: '#f1f5f9',
        zeroline: false,
        tickfont: { size: 10, color: '#475569' },
      },
      shapes,
      annotations,
    };

    panels.forEach((panel, idx) => {
      const axisKey = idx === 0 ? 'yaxis' : `yaxis${idx + 1}`;
      const titleText =
        panel === 'UV'
          ? `UV (${chromData?.uv?.units || 'mAU'})`
          : panel === 'MS'
            ? 'MS (Counts)'
            : 'EIC (Counts)';
      layoutObj[axisKey] = {
        domain: domainMap[panel],
        title: { text: titleText, font: { size: 11, color: '#475569' } },
        showgrid: true,
        gridcolor: '#f1f5f9',
        zeroline: true,
        zerolinecolor: '#e2e8f0',
        tickfont: { size: 10, color: '#475569' },
        fixedrange: dragTool !== 'zoom',
      };
    });

    return { traces: data, layout: layoutObj as Partial<Plotly.Layout> };
  }, [chromData, eicTargets, eicTraces, peaks, showUV, showTIC, showBPC, showBaseline, dragTool, selectedRT, bgRange]);

  const handleClick = (evt: Plotly.PlotMouseEvent) => {
    const pt = evt.points?.[0];
    if (pt && typeof pt.x === 'number') {
      onSelectRT(pt.x, null);
    }
  };

  const handleSelected = (evt: Plotly.PlotSelectionEvent) => {
    const xRange = evt?.range?.x;
    if (!xRange || xRange.length < 2) return;
    const x0 = Math.min(Number(xRange[0]), Number(xRange[1]));
    const x1 = Math.max(Number(xRange[0]), Number(xRange[1]));
    if (x1 - x0 < 0.005) return;
    if (dragTool === 'spectrum') {
      onSelectRT(x0, x1);
    } else if (dragTool === 'background') {
      onSelectBg(x0, x1);
    } else if (dragTool === 'manual_peak') {
      onAddManualRange(x0, x1);
    }
  };

  const panelCount =
    (showUV && chromData?.uv ? 1 : 0) +
    ((showTIC && chromData?.tic) || (showBPC && chromData?.bpc) ? 1 : 0) +
    (eicTraces.length > 0 ? 1 : 0);
  const chartHeight = panelCount >= 3 ? 430 : panelCount === 2 ? 360 : 280;

  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 bg-slate-50/80 border-b border-slate-200">
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-semibold text-slate-700 mr-1">드래그 동작:</span>
          <button
            type="button"
            onClick={() => onDragToolChange('zoom')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition ${
              dragTool === 'zoom'
                ? 'bg-slate-800 text-white shadow-xs'
                : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            <ZoomIn className="w-3.5 h-3.5" /> 줌 (Zoom)
          </button>
          <button
            type="button"
            onClick={() => onDragToolChange('spectrum')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition ${
              dragTool === 'spectrum'
                ? 'bg-teal-600 text-white shadow-xs'
                : 'bg-white text-slate-600 border border-slate-200 hover:bg-teal-50 hover:text-teal-700'
            }`}
          >
            <Crosshair className="w-3.5 h-3.5" /> MS 구간 평균
          </button>
          <button
            type="button"
            onClick={() => onDragToolChange('background')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition ${
              dragTool === 'background'
                ? 'bg-amber-600 text-white shadow-xs'
                : 'bg-white text-slate-600 border border-slate-200 hover:bg-amber-50 hover:text-amber-700'
            }`}
          >
            <Eraser className="w-3.5 h-3.5" /> 배경 차감 구간
          </button>
          <button
            type="button"
            onClick={() => onDragToolChange('manual_peak')}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium transition ${
              dragTool === 'manual_peak'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'bg-white text-slate-600 border border-slate-200 hover:bg-blue-50 hover:text-blue-700'
            }`}
          >
            <PlusSquare className="w-3.5 h-3.5" /> 수동 적분 추가
          </button>
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-500">
          <span className="inline-flex items-center gap-1">
            <MousePointerClick className="w-3.5 h-3.5 text-teal-600" />
            클릭: 단일 RT 스펙트럼
          </span>
          {bgRange && (
            <button
              type="button"
              onClick={onClearBg}
              className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 hover:bg-amber-200 font-medium tabular-nums"
            >
              BG {bgRange.start.toFixed(2)}–{bgRange.end.toFixed(2)}m ✕
            </button>
          )}
        </div>
      </div>

      <div className="relative p-1" style={{ height: chartHeight }}>
        {loading && (
          <div className="absolute inset-0 z-10 bg-white/60 flex items-center justify-center text-xs text-slate-500">
            크로마토그램 계산 중...
          </div>
        )}
        <PlotlyChart
          data={traces}
          layout={layout}
          style={{ width: '100%', height: '100%' }}
          onClick={handleClick}
          onSelected={handleSelected}
        />
      </div>
    </div>
  );
};
