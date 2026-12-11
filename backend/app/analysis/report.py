"""Export utilities: CSV peak tables and self-contained HTML analytical reports."""

from __future__ import annotations

import csv
import html
import io
from typing import Any, Dict, List

from ..models import LCMSRun


def peaks_to_csv(run: LCMSRun, peaks: List[Dict[str, Any]]) -> str:
    """Serialize detected or manual peak integration table to UTF-8 CSV."""
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([
        "Sample", "Peak #", "Label", "RT (min)", "RT Start (min)", "RT End (min)",
        "Width (min)", "Height", "Area", "Area %", "Base Peak m/z", "Top Ions",
    ])
    for p in peaks:
        top_str = "; ".join(f"{ion['mz']} ({ion['rel_intensity']}%)" for ion in p.get("top_ions", []))
        writer.writerow([
            run.metadata.sample_name,
            p.get("peak_no", ""),
            p.get("label", ""),
            p.get("rt", ""),
            p.get("rt_start", ""),
            p.get("rt_end", ""),
            p.get("width_min", ""),
            p.get("height", ""),
            p.get("area", ""),
            p.get("area_pct", ""),
            p.get("base_peak_mz", ""),
            top_str,
        ])
    return buf.getvalue()


def generate_html_report(
    run: LCMSRun,
    peaks_result: Dict[str, Any],
    uv_trace: Dict[str, Any],
    tic_trace: Dict[str, Any],
) -> str:
    """Generate a clean, printable self-contained HTML analytical report with inline SVG chromatograms."""
    m = run.metadata

    def _svg_polyline(rt: List[float], vals: List[float], color: str, title: str, y_unit: str) -> str:
        if not rt or not vals:
            return f"<p>No {html.escape(title)} data.</p>"
        w, h = 860, 220
        pad_l, pad_r, pad_t, pad_b = 64, 20, 26, 36
        x_min, x_max = min(rt), max(rt)
        y_min, y_max = min(vals), max(vals)
        if x_max <= x_min:
            x_max = x_min + 1.0
        if y_max <= y_min:
            y_max = y_min + 1.0
        # Downsample if huge
        step = max(1, len(rt) // 900)
        pts = []
        for x_v, y_v in zip(rt[::step], vals[::step]):
            px = pad_l + (x_v - x_min) / (x_max - x_min) * (w - pad_l - pad_r)
            py = pad_t + (1.0 - (y_v - y_min) / (y_max - y_min)) * (h - pad_t - pad_b)
            pts.append(f"{px:.1f},{py:.1f}")
        x_ticks = "".join(
            f'<text x="{pad_l + frac * (w - pad_l - pad_r):.1f}" y="{h - 10}" font-size="11" fill="#475569" text-anchor="middle">{x_min + frac * (x_max - x_min):.1f}</text>'
            for frac in [0.0, 0.2, 0.4, 0.6, 0.8, 1.0]
        )
        return f"""
        <svg viewBox="0 0 {w} {h}" style="width:100%;max-width:860px;background:#fff;border:1px solid #e2e8f0;border-radius:8px;">
          <text x="{pad_l}" y="17" font-size="12" font-weight="600" fill="#0f172a">{html.escape(title)} ({html.escape(y_unit)})</text>
          <line x1="{pad_l}" y1="{pad_t}" x2="{pad_l}" y2="{h - pad_b}" stroke="#94a3b8" stroke-width="1"/>
          <line x1="{pad_l}" y1="{h - pad_b}" x2="{w - pad_r}" y2="{h - pad_b}" stroke="#94a3b8" stroke-width="1"/>
          <text x="{pad_l - 6}" y="{pad_t + 8}" font-size="10" fill="#64748b" text-anchor="end">{y_max:.1f}</text>
          <text x="{pad_l - 6}" y="{h - pad_b}" font-size="10" fill="#64748b" text-anchor="end">{y_min:.1f}</text>
          {x_ticks}
          <text x="{w / 2:.1f}" y="{h - 1}" font-size="10" fill="#64748b" text-anchor="middle">Retention Time (min)</text>
          <polyline fill="none" stroke="{color}" stroke-width="1.5" points="{' '.join(pts)}"/>
        </svg>"""

    grad_rows = "".join(
        f"<tr><td>{g.time_min:.2f}</td><td>{g.percent_a:.1f}%</td><td>{g.percent_b:.1f}%</td><td>{g.flow_ml_min:.3f}</td></tr>"
        for g in m.gradient
    )
    peak_rows = "".join(
        f"<tr><td>{p['peak_no']}</td><td>{html.escape(str(p.get('label', '')))}</td>"
        f"<td>{p['rt']:.3f}</td><td>{p['rt_start']:.3f}–{p['rt_end']:.3f}</td>"
        f"<td>{p['height']:.1f}</td><td>{p['area']:.2f}</td><td><strong>{p['area_pct']:.2f}%</strong></td>"
        f"<td>{p['base_peak_mz'] if p['base_peak_mz'] is not None else '-'}</td></tr>"
        for p in peaks_result.get("peaks", [])
    )

    uv_svg = _svg_polyline(uv_trace.get("rt", []), uv_trace.get("intensity", []), "#2563eb", uv_trace.get("label", "UV"), uv_trace.get("units", "mAU"))
    tic_svg = _svg_polyline(tic_trace.get("rt", []), tic_trace.get("intensity", []), "#0d9488", tic_trace.get("label", "MS TIC"), "Counts")

    return f"""<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8"/>
<title>LC-MS Report — {html.escape(m.sample_name)}</title>
<style>
  body {{ font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; margin: 28px auto; max-width: 920px; line-height: 1.5; }}
  h1 {{ font-size: 22px; margin-bottom: 4px; }}
  h2 {{ font-size: 15px; margin-top: 24px; border-bottom: 1px solid #e2e8f0; padding-bottom: 6px; color: #1e293b; }}
  .meta-grid {{ display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; background: #f8fafc; padding: 14px; border-radius: 8px; border: 1px solid #e2e8f0; font-size: 13px; }}
  .meta-label {{ color: #64748b; font-size: 11px; text-transform: uppercase; }}
  table {{ width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 8px; }}
  th, td {{ border: 1px solid #e2e8f0; padding: 6px 10px; text-align: left; }}
  th {{ background: #f1f5f9; font-weight: 600; }}
  .charts {{ display: flex; flex-direction: column; gap: 14px; margin-top: 10px; }}
</style>
</head>
<body>
  <h1>LC-MS Analytical Report: {html.escape(m.sample_name)}</h1>
  <div style="color:#64748b;font-size:13px;margin-bottom:16px;">Folder: {html.escape(m.folder_name)} | Acquired: {html.escape(m.acquired_at)}</div>

  <div class="meta-grid">
    <div><div class="meta-label">Instrument</div><div>{html.escape(m.instrument or m.vendor)}</div></div>
    <div><div class="meta-label">Method</div><div>{html.escape(m.method_name)}</div></div>
    <div><div class="meta-label">Injection / Temp</div><div>{m.injection_vol_ul or '-'} µL / {m.column_temp_c or '-'} °C</div></div>
    <div><div class="meta-label">Mobile Phase A</div><div>{html.escape(m.solvent_a or '-')}</div></div>
    <div><div class="meta-label">Mobile Phase B</div><div>{html.escape(m.solvent_b or '-')}</div></div>
    <div><div class="meta-label">MS Scan</div><div>{html.escape(m.ms_ionization)} {html.escape(m.ms_polarity)} ({m.ms_mass_range[0]:.0f}–{m.ms_mass_range[1]:.0f} m/z)</div></div>
  </div>

  <h2>Chromatograms</h2>
  <div class="charts">{uv_svg}{tic_svg}</div>

  <h2>Peak Integration Summary ({html.escape(peaks_result.get('signal_label', 'UV'))})</h2>
  <table>
    <thead><tr><th>#</th><th>Label</th><th>RT (min)</th><th>Range (min)</th><th>Height</th><th>Area</th><th>Area %</th><th>Base Peak m/z</th></tr></thead>
    <tbody>{peak_rows or '<tr><td colspan="8">No peaks detected</td></tr>'}</tbody>
  </table>

  <h2>LC Gradient Program</h2>
  <table>
    <thead><tr><th>Time (min)</th><th>Solvent A</th><th>Solvent B</th><th>Flow (mL/min)</th></tr></thead>
    <tbody>{grad_rows or '<tr><td colspan="4">Not recorded</td></tr>'}</tbody>
  </table>
</body>
</html>"""
