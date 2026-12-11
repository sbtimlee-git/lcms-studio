import React, { useMemo, useState } from 'react';
import type * as Plotly from 'plotly.js';
import { Atom, CheckCircle2, FlaskConical, Plus, Search, Sparkles } from 'lucide-react';
import { api } from '../api';
import { PlotlyChart } from './PlotlyChart';
import type { CompoundAnalysisResponse, IsotopeResponse } from '../types';

interface CompoundIsotopeTabProps {
  runId: string | null;
  msDelayMin: number;
  selectedRT: { start: number; end: number | null } | null;
  bgRange: { start: number; end: number } | null;
  onAddEICAndSwitch: (mz: number, label: string, tolerance: number) => void;
}

export const CompoundIsotopeTab: React.FC<CompoundIsotopeTabProps> = ({
  runId,
  msDelayMin,
  selectedRT,
  bgRange,
  onAddEICAndSwitch,
}) => {
  const [name, setName] = useState('Target Product');
  const [query, setQuery] = useState('652.8');
  const [polarity, setPolarity] = useState<'Positive' | 'Negative' | 'Both'>('Positive');
  const [tolerance, setTolerance] = useState(0.5);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CompoundAnalysisResponse | null>(null);

  const [isoAdduct, setIsoAdduct] = useState('[M+H]+');
  const [isoRt, setIsoRt] = useState<string>('');
  const [isoResult, setIsoResult] = useState<IsotopeResponse | null>(null);
  const [isoLoading, setIsoLoading] = useState(false);

  const handleAnalyze = async (customQuery?: string, customName?: string) => {
    if (!runId) return;
    const q = (customQuery ?? query).trim();
    if (!q) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.analyzeCompound(runId, {
        name: customName ?? name,
        query: q,
        query_type: 'auto',
        polarity,
        tolerance,
        ms_delay_min: msDelayMin,
      });
      setResult(res);

      // Auto-trigger isotope simulation if formula/SMILES was provided
      if (res.formula) {
        const bestAdduct = res.adducts.find((a) => a.detected) || res.adducts[0];
        const adName = bestAdduct?.adduct || '[M+H]+';
        setIsoAdduct(adName);
        const rtVal = bestAdduct?.best_rt ?? selectedRT?.start ?? null;
        setIsoRt(rtVal !== null ? rtVal.toFixed(3) : '');
        await runIsotope(q, adName, rtVal);
      } else {
        setIsoResult(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '화합물 분석 실패');
    } finally {
      setLoading(false);
    }
  };

  const runIsotope = async (q: string, adductName: string, rtVal: number | null) => {
    if (!runId) return;
    setIsoLoading(true);
    try {
      const res = await api.analyzeIsotope(runId, {
        query: q,
        query_type: 'auto',
        adduct: adductName,
        rt_start: rtVal !== null ? rtVal - 0.08 : null,
        rt_end: rtVal !== null ? rtVal + 0.08 : null,
        bg_start: bgRange?.start ?? null,
        bg_end: bgRange?.end ?? null,
        ms_delay_min: msDelayMin,
        mz_window: 7.0,
      });
      setIsoResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : '동위원소 계산 실패');
    } finally {
      setIsoLoading(false);
    }
  };

  const { isoTraces, isoLayout } = useMemo(() => {
    if (!isoResult) return { isoTraces: [] as Plotly.Data[], isoLayout: {} as Partial<Plotly.Layout> };
    const data: Plotly.Data[] = [];

    // Observed spectrum sticks (teal)
    if (isoResult.observed.length > 0) {
      const ox: (number | null)[] = [];
      const oy: (number | null)[] = [];
      isoResult.observed.forEach((p) => {
        ox.push(p.mz, p.mz, null);
        oy.push(0, p.rel_intensity, null);
      });
      data.push({
        type: 'scatter',
        mode: 'lines',
        name: '실측 스펙트럼 (Observed)',
        x: ox,
        y: oy,
        line: { color: '#0d9488', width: 2 },
      });
    }

    // Theoretical isotope bars (rose, semi-transparent markers + stems)
    data.push({
      type: 'bar',
      name: `이론 동위원소 (${isoResult.formula} ${isoResult.adduct})`,
      x: isoResult.theoretical.map((p) => p.mz),
      y: isoResult.theoretical.map((p) => p.rel_intensity),
      width: 0.22,
      marker: { color: 'rgba(225, 29, 72, 0.45)', line: { color: '#e11d48', width: 1.5 } },
      text: isoResult.theoretical.map((p) => `${p.label}<br>${p.rel_intensity.toFixed(1)}%`),
      textposition: 'outside',
      textfont: { size: 10, color: '#be123c' },
    });

    const layout: Partial<Plotly.Layout> = {
      autosize: true,
      margin: { l: 50, r: 16, t: 18, b: 40 },
      paper_bgcolor: '#ffffff',
      plot_bgcolor: '#ffffff',
      barmode: 'overlay',
      legend: { orientation: 'h', x: 0, y: 1.12, font: { size: 11 } },
      xaxis: { title: { text: 'm/z', font: { size: 11 } }, showgrid: true, gridcolor: '#f1f5f9' },
      yaxis: { title: { text: 'Rel. Intensity (%)', font: { size: 11 } }, range: [0, 122], showgrid: true, gridcolor: '#f1f5f9' },
    };
    return { isoTraces: data, isoLayout: layout };
  }, [isoResult]);

  return (
    <div className="space-y-4">
      {/* Input card */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <FlaskConical className="w-4 h-4 text-indigo-600" />
            <h2 className="text-sm font-semibold text-slate-800">타겟 화합물 · Adduct 자동 매칭 · 동위원소 패턴 검증</h2>
          </div>
          <div className="flex items-center gap-1.5 text-[11px]">
            <span className="text-slate-400">빠른 예시:</span>
            <button
              type="button"
              onClick={() => {
                setName('Sample1 Major (MW 652.8)');
                setQuery('652.8');
                handleAnalyze('652.8', 'Sample1 Major (MW 652.8)');
              }}
              className="px-2 py-0.5 rounded bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-slate-600 font-medium"
            >
              MW 652.8
            </button>
            <button
              type="button"
              onClick={() => {
                setName('Br-Pyrazole Example');
                setQuery('Brc1ccc(-c2ccn[nH]2)cc1');
                handleAnalyze('Brc1ccc(-c2ccn[nH]2)cc1', 'Br-Pyrazole Example');
              }}
              className="px-2 py-0.5 rounded bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-slate-600 font-medium"
            >
              SMILES (Br 포함)
            </button>
            <button
              type="button"
              onClick={() => {
                setName('Formula Example');
                setQuery('C22H20BrClN4O2');
                handleAnalyze('C22H20BrClN4O2', 'Formula Example');
              }}
              className="px-2 py-0.5 rounded bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-slate-600 font-medium"
            >
              C22H20BrClN4O2
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-2">
            <label className="block text-[11px] font-medium text-slate-500 mb-1">화합물명</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
            />
          </div>
          <div className="md:col-span-5">
            <label className="block text-[11px] font-medium text-slate-500 mb-1">
              SMILES, 분자식(Formula), 또는 분자량(MW)
            </label>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleAnalyze()}
              placeholder="예: Brc1ccc(-c2ccn[nH]2)cc1 또는 C20H21BrN4O2 또는 652.8"
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-[11px] font-medium text-slate-500 mb-1">이온화 극성</label>
            <select
              value={polarity}
              onChange={(e) => setPolarity(e.target.value as 'Positive' | 'Negative' | 'Both')}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
            >
              <option value="Positive">ESI+ Positive</option>
              <option value="Negative">ESI- Negative</option>
              <option value="Both">Both (+/-)</option>
            </select>
          </div>
          <div className="md:col-span-1">
            <label className="block text-[11px] font-medium text-slate-500 mb-1">±m/z</label>
            <input
              type="number"
              step={0.1}
              min={0.1}
              max={3}
              value={tolerance}
              onChange={(e) => setTolerance(Number(e.target.value))}
              className="w-full px-2 py-1.5 rounded-lg border border-slate-200 text-xs tabular-nums"
            />
          </div>
          <div className="md:col-span-2">
            <button
              type="button"
              disabled={loading || !runId}
              onClick={() => handleAnalyze()}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-50 transition"
            >
              <Search className="w-3.5 h-3.5" />
              {loading ? '계산 중...' : 'Adduct 탐색'}
            </button>
          </div>
        </div>

        {error && (
          <div className="mt-3 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
            {error}
          </div>
        )}
      </div>

      {/* Results grid */}
      {result && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left: Structure + Adduct table */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
            <div className="p-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-bold text-slate-900">{result.name}</div>
                <div className="flex flex-wrap items-center gap-3 mt-1 text-xs text-slate-600 tabular-nums">
                  {result.formula && (
                    <span>
                      분자식: <strong className="font-mono text-slate-900">{result.formula}</strong>
                    </span>
                  )}
                  <span>
                    Exact Mass: <strong className="text-slate-900">{result.exact_mass.toFixed(4)}</strong>
                  </span>
                  <span>
                    Avg MW: <strong className="text-slate-900">{result.avg_mw.toFixed(2)}</strong>
                  </span>
                  {result.has_halogens && (
                    <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-semibold">
                      Br/Cl 동위원소 특징 있음
                    </span>
                  )}
                </div>
              </div>
              {result.svg && (
                <div
                  className="bg-white border border-slate-200 rounded-lg p-1 overflow-hidden"
                  style={{ width: 170, height: 112 }}
                  dangerouslySetInnerHTML={{
                    __html: result.svg.replace('<svg ', '<svg style="width:100%;height:100%" '),
                  }}
                />
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-500">
                  <tr>
                    <th className="py-2 px-3">Adduct</th>
                    <th className="py-2 px-2">Exact m/z</th>
                    <th className="py-2 px-2">Avg m/z</th>
                    <th className="py-2 px-2">검출 여부</th>
                    <th className="py-2 px-2">최대 RT</th>
                    <th className="py-2 px-2">EIC 최대강도</th>
                    <th className="py-2 px-3 text-right">동작</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {result.adducts.map((a) => (
                    <tr key={a.adduct} className={a.detected ? 'bg-emerald-50/40' : ''}>
                      <td className="py-2 px-3 font-semibold text-slate-800">{a.adduct}</td>
                      <td className="py-2 px-2 font-mono text-slate-800">{a.mz_monoisotopic.toFixed(2)}</td>
                      <td className="py-2 px-2 font-mono text-slate-500">{a.mz_average.toFixed(2)}</td>
                      <td className="py-2 px-2">
                        {a.detected ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-semibold">
                            <CheckCircle2 className="w-3 h-3" /> 검출 ({a.signal_pct_of_tic}%)
                          </span>
                        ) : (
                          <span className="text-slate-400 text-[11px]">미검출</span>
                        )}
                      </td>
                      <td className="py-2 px-2 text-slate-700 whitespace-nowrap">
                        {a.best_rt !== null ? `${a.best_rt.toFixed(2)} min` : '-'}
                      </td>
                      <td className="py-2 px-2 text-slate-600 whitespace-nowrap">{Math.round(a.max_intensity).toLocaleString()}</td>
                      <td className="py-2 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              onAddEICAndSwitch(a.mz_monoisotopic, `${result.name} ${a.adduct}`, tolerance)
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-rose-600 text-white hover:bg-rose-700 text-[11px] font-medium whitespace-nowrap"
                          >
                            <Plus className="w-3 h-3" /> EIC
                          </button>
                          {result.formula && (
                            <button
                              type="button"
                              onClick={() => {
                                setIsoAdduct(a.adduct);
                                setIsoRt(a.best_rt !== null ? a.best_rt.toFixed(3) : '');
                                runIsotope(query, a.adduct, a.best_rt);
                              }}
                              className="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-indigo-50 hover:text-indigo-700 text-[11px] font-medium whitespace-nowrap"
                            >
                              동위원소
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Right: Isotope Pattern Simulator */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl shadow-xs flex flex-col overflow-hidden">
            <div className="px-3.5 py-2.5 bg-slate-50/80 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Atom className="w-4 h-4 text-rose-600" />
                <span className="text-xs font-semibold text-slate-800">동위원소 패턴 시뮬레이션 vs 실측 비교</span>
              </div>
              {isoResult?.cosine_similarity !== null && isoResult?.cosine_similarity !== undefined && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[11px] font-bold tabular-nums">
                  <Sparkles className="w-3 h-3" /> 유사도 {(isoResult.cosine_similarity * 100).toFixed(1)}%
                </span>
              )}
            </div>

            {result.formula ? (
              <>
                <div className="px-3.5 py-2 border-b border-slate-100 flex flex-wrap items-center gap-2 text-xs">
                  <select
                    value={isoAdduct}
                    onChange={(e) => setIsoAdduct(e.target.value)}
                    className="px-2 py-1 rounded border border-slate-200 bg-white text-xs"
                  >
                    {result.adducts.map((a) => (
                      <option key={a.adduct} value={a.adduct}>
                        {a.adduct} ({a.mz_monoisotopic.toFixed(2)})
                      </option>
                    ))}
                  </select>
                  <label className="flex items-center gap-1 text-slate-600">
                    <span>비교 RT:</span>
                    <input
                      type="text"
                      value={isoRt}
                      onChange={(e) => setIsoRt(e.target.value)}
                      placeholder="예: 8.53"
                      className="w-16 px-2 py-1 rounded border border-slate-200 text-xs tabular-nums"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={isoLoading}
                    onClick={() => runIsotope(query, isoAdduct, isoRt ? Number(isoRt) : null)}
                    className="px-2.5 py-1 rounded bg-slate-800 text-white text-xs font-medium hover:bg-slate-900"
                  >
                    {isoLoading ? '계산 중...' : '비교 실행'}
                  </button>
                </div>

                <div className="h-[260px] p-1">
                  {isoResult ? (
                    <PlotlyChart data={isoTraces} layout={isoLayout} style={{ width: '100%', height: '100%' }} />
                  ) : (
                    <div className="h-full flex items-center justify-center text-xs text-slate-400">
                      비교 실행을 누르면 이론 동위원소 패턴이 표시됩니다.
                    </div>
                  )}
                </div>

                {isoResult && (
                  <div className="px-3.5 py-2 border-t border-slate-100 bg-slate-50/60 flex flex-wrap gap-2 text-[11px] tabular-nums">
                    {isoResult.theoretical.map((tp) => (
                      <span
                        key={tp.label}
                        className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700"
                      >
                        <strong>{tp.label}</strong>: {tp.mz.toFixed(2)} ({tp.rel_intensity.toFixed(1)}%)
                      </span>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <div className="p-8 text-center text-xs text-slate-400">
                동위원소 패턴(M, M+1, M+2, Br/Cl 패턴) 시뮬레이션을 보려면 숫자 분자량 대신{' '}
                <strong>분자식(예: C22H20BrClN4O2)</strong> 또는 <strong>SMILES</strong>를 입력해 주세요.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
