import React from 'react';
import { BarChart3, Plus, Trash2 } from 'lucide-react';
import type { ManualRange, PeakItem, PeakTableResponse } from '../types';

interface PeakTablePanelProps {
  mode: 'auto' | 'manual';
  onModeChange: (mode: 'auto' | 'manual') => void;
  peakData: PeakTableResponse | null;
  prominencePct: number;
  onProminenceChange: (val: number) => void;
  rtMin: number;
  onRtMinChange: (val: number) => void;
  manualRanges: ManualRange[];
  onUpdateManualLabel: (id: string, label: string) => void;
  onDeleteManualRange: (id: string) => void;
  onClearManualRanges: () => void;
  onJumpToPeak: (peak: PeakItem) => void;
  onAddEIC: (mz: number, label?: string) => void;
  onEnableManualDrag: () => void;
}

export const PeakTablePanel: React.FC<PeakTablePanelProps> = ({
  mode,
  onModeChange,
  peakData,
  prominencePct,
  onProminenceChange,
  rtMin,
  onRtMinChange,
  manualRanges,
  onUpdateManualLabel,
  onDeleteManualRange,
  onClearManualRanges,
  onJumpToPeak,
  onAddEIC,
  onEnableManualDrag,
}) => {
  const peaks = peakData?.peaks || [];

  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-xs flex flex-col overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 bg-slate-50/80 border-b border-slate-200">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-blue-600" />
          <span className="text-xs font-semibold text-slate-800">피크 적분 · UV 순도 (Area %)</span>
        </div>

        <div className="inline-flex rounded-md border border-slate-200 overflow-hidden text-[11px]">
          <button
            type="button"
            onClick={() => onModeChange('auto')}
            className={`px-2.5 py-1 font-medium ${mode === 'auto' ? 'bg-blue-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}
          >
            자동 검출
          </button>
          <button
            type="button"
            onClick={() => onModeChange('manual')}
            className={`px-2.5 py-1 font-medium ${mode === 'manual' ? 'bg-blue-600 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}
          >
            수동 구간 ({manualRanges.length})
          </button>
        </div>
      </div>

      {/* Controls bar */}
      {mode === 'auto' ? (
        <div className="px-3.5 py-2 border-b border-slate-100 bg-slate-50/40 flex flex-wrap items-center gap-4 text-[11px]">
          <label className="flex items-center gap-2 text-slate-600">
            <span>민감도(Prominence):</span>
            <input
              type="range"
              min={0.5}
              max={15}
              step={0.5}
              value={prominencePct}
              onChange={(e) => onProminenceChange(Number(e.target.value))}
              className="w-20 accent-blue-600"
            />
            <span className="font-semibold tabular-nums text-slate-800">{prominencePct.toFixed(1)}%</span>
          </label>
          <label className="flex items-center gap-1.5 text-slate-600">
            <span>시작 RT:</span>
            <input
              type="number"
              min={0}
              max={20}
              step={0.5}
              value={rtMin}
              onChange={(e) => onRtMinChange(Number(e.target.value))}
              className="w-14 px-1.5 py-0.5 rounded border border-slate-200 bg-white text-slate-800 tabular-nums"
            />
            <span>min</span>
          </label>
        </div>
      ) : (
        <div className="px-3.5 py-2 border-b border-slate-100 bg-blue-50/40 flex items-center justify-between gap-2 text-[11px]">
          <span className="text-blue-800">
            차트에서 <strong>수동 적분 추가</strong> 모드로 피크 구간을 드래그하세요.
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onEnableManualDrag}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-600 text-white font-medium hover:bg-blue-700"
            >
              <Plus className="w-3 h-3" /> 드래그 모드 켜기
            </button>
            {manualRanges.length > 0 && (
              <button
                type="button"
                onClick={onClearManualRanges}
                className="px-2 py-0.5 rounded border border-slate-200 bg-white text-slate-600 hover:text-rose-600"
              >
                초기화
              </button>
            )}
          </div>
        </div>
      )}

      {/* Table */}
      <div className="overflow-auto max-h-[290px] flex-1">
        <table className="w-full text-left border-collapse text-xs">
          <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500">
            <tr>
              <th className="py-1.5 px-2.5 font-semibold">#</th>
              <th className="py-1.5 px-2 font-semibold">피크 / 라벨</th>
              <th className="py-1.5 px-2 font-semibold">RT (min)</th>
              <th className="py-1.5 px-2 font-semibold">Area %</th>
              <th className="py-1.5 px-2 font-semibold">Base m/z</th>
              {mode === 'manual' && <th className="py-1.5 px-2 w-7" />}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">
            {peaks.length === 0 ? (
              <tr>
                <td colSpan={mode === 'manual' ? 6 : 5} className="py-8 text-center text-slate-400">
                  {mode === 'auto'
                    ? '검출된 피크가 없습니다. 민감도(Prominence)를 낮춰 보세요.'
                    : '수동 적분 구간이 없습니다. 크로마토그램에서 피크 구간을 드래그해 추가하세요.'}
                </td>
              </tr>
            ) : (
              peaks.map((p, idx) => {
                const manualItem = mode === 'manual' ? manualRanges[idx] : undefined;
                return (
                  <tr
                    key={`${p.peak_no}-${p.rt}`}
                    onClick={() => onJumpToPeak(p)}
                    className="hover:bg-blue-50/60 cursor-pointer transition"
                    title="클릭하여 이 피크 구간의 평균 MS 스펙트럼 보기"
                  >
                    <td className="py-1.5 px-2.5 text-slate-500">{p.peak_no}</td>
                    <td className="py-1.5 px-2" onClick={(e) => mode === 'manual' && e.stopPropagation()}>
                      {mode === 'manual' && manualItem ? (
                        <input
                          type="text"
                          value={manualItem.label}
                          onChange={(e) => onUpdateManualLabel(manualItem.id, e.target.value)}
                          className="w-24 px-1.5 py-0.5 rounded border border-slate-200 text-xs font-medium text-slate-800"
                        />
                      ) : (
                        <span className="font-medium text-slate-700">{p.label}</span>
                      )}
                    </td>
                    <td className="py-1.5 px-2">
                      <div className="font-semibold text-slate-800">{p.rt.toFixed(3)}</div>
                      <div className="text-[10px] text-slate-400">
                        {p.rt_start.toFixed(2)}–{p.rt_end.toFixed(2)}
                      </div>
                    </td>
                    <td className="py-1.5 px-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold text-blue-700 w-12">{p.area_pct.toFixed(2)}%</span>
                        <div className="w-12 h-1.5 rounded-full bg-slate-100 overflow-hidden hidden sm:block">
                          <div
                            className="h-full bg-blue-600 rounded-full"
                            style={{ width: `${Math.min(100, p.area_pct)}%` }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="py-1.5 px-2">
                      {p.base_peak_mz !== null ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onAddEIC(p.base_peak_mz!, `Peak#${p.peak_no} (${p.base_peak_mz!.toFixed(1)})`);
                          }}
                          className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-800 hover:bg-teal-100 font-semibold text-[11px]"
                          title="클릭하여 이 m/z의 EIC 추가"
                        >
                          {p.base_peak_mz.toFixed(1)}
                        </button>
                      ) : (
                        <span className="text-slate-300">-</span>
                      )}
                    </td>
                    {mode === 'manual' && manualItem && (
                      <td className="py-1.5 px-2" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => onDeleteManualRange(manualItem.id)}
                          className="text-slate-400 hover:text-rose-600"
                          title="구간 삭제"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
