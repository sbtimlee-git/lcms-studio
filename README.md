# LCMS Studio — Agilent `.D` Web Analytical Workbench

**[Live Web App (GitHub Pages)](https://sbtimlee-git.github.io/lcms-studio/)** · Supports **KR / EN** language toggle · **100% Client-Side Browser Processing** (your LC-MS data never leaves your computer)

LCMS Studio is an interactive web workbench for visualizing and analyzing **Agilent ChemStation `.D`** LC-MS data (`VWD1A.ch` / `DAD*.ch` + `MSD1.MS` + `acq.txt` / `SAMPLE.XML`) directly in the browser — plus an optional full-stack Python (FastAPI + RDKit + SciPy) + React/Plotly server edition.

---

## Key Features / 주요 기능

- **Zero-Install Client-Side Agilent `.D` Parser** (`docs/index.html`)
  - Drag & drop or upload Agilent sequence `.zip` archives or `.D` folders directly in Chrome/Edge/Safari/Firefox.
  - Native binary decoders for ChemStation `.ch` (v130 / v179 / v181), `.MS` (v2), `acq.txt`, `SAMPLE.XML`, `MSPARMS.txt`, and `RUN.LOG`.
  - **Privacy-first**: all binary parsing and signal processing happen 100% locally in your browser.
- **Bilingual Interface (`KR / EN`)**
  - Instant Korean / English toggle in the top bar with saved preference.
- **Single Run Analysis (`UV · TIC · BPC · EIC` + `Mass Spectrum` + `UV Purity`)**
  - X-axis synchronized multi-panel chromatograms with baseline correction, smoothing, and **UV ↔ MS tubing delay alignment**.
  - Interactive drag modes: **Zoom**, **Average MS Spectrum**, **Background Subtraction (BG)**, and **Add Manual Peak Integration**.
  - Automatic peak detection & manual range integration for **UV Purity (`Area %`)** with corresponding MS Base Peak `m/z`.
- **Target Compound · Adduct Matcher · Isotope Pattern Simulator**
  - Accepts **Molecular Formula**, **SMILES**, or **Molecular Weight (MW)**.
  - Computes ESI+/ESI- adducts (`[M+H]+`, `[M+Na]+`, `[M+K]+`, `[M+NH4]+`, `[M+ACN+H]+`, `[M+2H]2+`, `[2M+H]+`, `[M-H]-`, `[M+FA-H]-`, `[M+Cl]-`) and checks presence across the run with 1-click **EIC** extraction.
  - Exact elemental convolution **Isotope Pattern Simulator** (`Br`, `Cl`, `C`, `H`, `N`, `O`, `S`, etc.) overlaid against observed MS spectra with Cosine Similarity score.
- **Reaction Monitoring & Multi-Sample Comparison**
  - **Overlay** and **Stacked** comparisons for `UV`, `TIC`, `BPC`, or `EIC` traces with `0–100%` normalization.
  - Custom RT windows (`SM`, `Product`, `Byproduct`) calculating Area % conversion across injections.
- **Method Viewer & Export**
  - LC solvent gradient profile chart, instrument parameters, raw `acq.txt` viewer, plus **CSV** peak table and printable **HTML** report export.

---

## Architecture / 프로젝트 구조

```text
lcms-studio/
├── docs/
│   └── index.html          # Standalone bilingual web app (served on GitHub Pages)
├── scripts/
│   ├── template_studio.html # Bilingual KR/EN single-file web template
│   └── build_web.py        # Generates docs/index.html with synthetic demo dataset
├── backend/                # Optional FastAPI + SciPy + RDKit server (extensible ParserRegistry)
│   └── app/
│       ├── parsers/        # base.py (extensible interface) & agilent.py
│       ├── analysis/       # chromatogram.py, ms.py, report.py
│       └── main.py
└── frontend/               # Optional React + TypeScript + Plotly.js SPA
```

## Optional Local Server (Python FastAPI + RDKit + React)

```bash
# 1. Backend
cd backend
uv venv .venv && uv pip install --python .venv/bin/python fastapi "uvicorn[standard]" python-multipart numpy scipy rdkit
.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000

# 2. Frontend (separate terminal)
cd frontend
npm install && npm run dev
```

## License
MIT
