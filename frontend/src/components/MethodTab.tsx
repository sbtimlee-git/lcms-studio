import React, { useMemo, useState } from 'react';
import type * as Plotly from 'plotly.js';
import { ChevronDown, ChevronUp, FileText, Settings2 } from 'lucide-react';
import { PlotlyChart } from './PlotlyChart';
import type { RunMetadata } from '../types';

interface MethodTabProps {
  metadata: RunMetadata | null;
}

export const MethodTab: React.FC<MethodTabProps> = ({ metadata }) => {
  const [showRaw, setShowRaw] = useState(false);

  const { traces, layout } = useMemo(() => {
    if (!metadata || metadata.gradient.length === 0) {
      return { traces: [] as Plotly.Data[], layout: {} as Partial<Plotly.Layout> };
    }
    const xs = metadata.gradient.map((g) => g.time_min);
    const yb = metadata.gradient.map((g) => g.percent_b);
    const ya = metadata.gradient.map((g) => g.percent_a);

    const data: Plotly.Data[] = [
      {
        type: 'scatter',
        mode: 'lines+markers',
        name: `Solvent B (${metadata.solvent_b || 'B'}) %`,
        x: xs,
        y: yb,
        line: { color: '#2563eb', width: 2.5 },
        fill: 'tozeroy',
        fillcolor: 'rgba(37, 99, 235, 0.1)',
      },
      {
        type: 'scatter',
        mode: 'lines+markers',
        name: `Solvent A (${metadata.solvent_a || 'A'}) %`,
        x: xs,
        y: ya,
        line: { color: '#94a3b8', width: 1.5, dash: 'dash' },
      },
    ];

    const layoutObj: Partial<Plotly.Layout> = {
      autosize: true,
      margin: { l: 50, r: 16, t: 16, b: 38 },
      paper_bgcolor: '#ffffff',
      plot_bgcolor: '#ffffff',
      legend: { orientation: 'h', x: 0, y: 1.15, font: { size: 11 } },
      xaxis: { title: { text: 'Time (min)', font: { size: 11 } }, showgrid: true, gridcolor: '#f1f5f9' },
      yaxis: { title: { text: 'Composition (%)', font: { size: 11 } }, range: [0, 108], showgrid: true, gridcolor: '#f1f5f9' },
    };
    return { traces: data, layout: layoutObj };
  }, [metadata]);

  if (!metadata) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-xs text-slate-400">
        샘플을 선택하면 LC/MS 분석 조건과 그래디언트 정보가 표시됩니다.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
            <Settings2 className="w-4 h-4 text-blue-600" /> 샘플 · 장비 정보
          </div>
          <dl className="grid grid-cols-2 gap-y-1.5 text-xs">
            <dt className="text-slate-500">샘플명</dt>
            <dd className="font-semibold text-slate-800 break-all">{metadata.sample_name}</dd>
            <dt className="text-slate-500">장비</dt>
            <dd className="text-slate-800">{metadata.instrument || metadata.vendor}</dd>
            <dt className="text-slate-500">메서드</dt>
            <dd className="font-mono text-slate-800">{metadata.method_name || '-'}</dd>
            <dt className="text-slate-500">측정 시각</dt>
            <dd className="text-slate-800">{metadata.acquired_at || '-'}</dd>
            <dt className="text-slate-500">바이알 위치</dt>
            <dd className="text-slate-800">{metadata.vial_location || '-'}</dd>
          </dl>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-2">
          <div className="text-xs font-semibold text-slate-800">LC 펌프 · 컬럼 · VWD 조건</div>
          <dl className="grid grid-cols-2 gap-y-1.5 text-xs">
            <dt className="text-slate-500">유속 (Flow)</dt>
            <dd className="font-semibold tabular-nums text-slate-800">{metadata.flow_ml_min ?? '-'} mL/min</dd>
            <dt className="text-slate-500">총 분석 시간</dt>
            <dd className="tabular-nums text-slate-800">{metadata.stop_time_min ?? '-'} min</dd>
            <dt className="text-slate-500">주입량 / 컬럼온도</dt>
            <dd className="tabular-nums text-slate-800">
              {metadata.injection_vol_ul ?? '-'} µL / {metadata.column_temp_c ?? '-'} °C
            </dd>
            <dt className="text-slate-500">Mobile Phase A</dt>
            <dd className="text-slate-800">{metadata.solvent_a || '-'}</dd>
            <dt className="text-slate-500">Mobile Phase B</dt>
            <dd className="text-slate-800">{metadata.solvent_b || '-'}</dd>
            <dt className="text-slate-500">UV (VWD)</dt>
            <dd className="tabular-nums text-slate-800">
              {metadata.uv_wavelength_nm ?? '-'} nm ({metadata.uv_sampling_hz ?? '-'} Hz)
            </dd>
          </dl>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-2">
          <div className="text-xs font-semibold text-slate-800">MSD (질량분석기) 조건</div>
          <dl className="grid grid-cols-2 gap-y-1.5 text-xs">
            <dt className="text-slate-500">이온화 방식</dt>
            <dd className="font-semibold text-slate-800">{metadata.ms_ionization || '-'}</dd>
            <dt className="text-slate-500">극성 (Polarity)</dt>
            <dd className="text-slate-800">{metadata.ms_polarity || '-'}</dd>
            <dt className="text-slate-500">스캔 범위</dt>
            <dd className="tabular-nums text-slate-800">
              {metadata.ms_mass_range[0]} – {metadata.ms_mass_range[1]} m/z
            </dd>
            <dt className="text-slate-500">Fragmentor</dt>
            <dd className="tabular-nums text-slate-800">{metadata.ms_fragmentor_v ?? '-'} V</dd>
            <dt className="text-slate-500">희석 배수</dt>
            <dd className="tabular-nums text-slate-800">{metadata.dilution}</dd>
          </dl>
        </div>
      </div>

      {/* Gradient Chart + Table */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-3 shadow-xs">
          <div className="text-xs font-semibold text-slate-800 mb-1">LC 용매 그래디언트 프로파일</div>
          <div className="h-[220px]">
            {metadata.gradient.length > 0 ? (
              <PlotlyChart data={traces} layout={layout} style={{ width: '100%', height: '100%' }} />
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-400">
                그래디언트 테이블 정보가 없습니다.
              </div>
            )}
          </div>
        </div>
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-3 shadow-xs">
          <div className="text-xs font-semibold text-slate-800 mb-2">Gradient Timetable</div>
          <table className="w-full text-left border-collapse text-xs tabular-nums">
            <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500">
              <tr>
                <th className="py-1.5 px-2.5">Time (min)</th>
                <th className="py-1.5 px-2.5">A (%)</th>
                <th className="py-1.5 px-2.5">B (%)</th>
                <th className="py-1.5 px-2.5">Flow (mL/min)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {metadata.gradient.map((g, idx) => (
                <tr key={idx}>
                  <td className="py-1.5 px-2.5 font-semibold">{g.time_min.toFixed(2)}</td>
                  <td className="py-1.5 px-2.5">{g.percent_a.toFixed(1)}%</td>
                  <td className="py-1.5 px-2.5 text-blue-700 font-semibold">{g.percent_b.toFixed(1)}%</td>
                  <td className="py-1.5 px-2.5">{g.flow_ml_min.toFixed(3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Collapsible raw acq.txt */}
      {metadata.raw_acq_text && (
        <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
          <button
            type="button"
            onClick={() => setShowRaw((v) => !v)}
            className="w-full px-4 py-2.5 flex items-center justify-between text-xs font-semibold text-slate-700 bg-slate-50/70 hover:bg-slate-100"
          >
            <span className="inline-flex items-center gap-1.5">
              <FileText className="w-4 h-4 text-slate-500" /> 원본 acq.txt 전체 보기
            </span>
            {showRaw ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
          {showRaw && (
            <pre className="p-4 text-[11px] font-mono text-slate-700 bg-slate-50 overflow-x-auto max-h-[360px]">
              {metadata.raw_acq_text}
            </pre>
          )}
        </div>
      )}
    </div>
  );
};
