"""Agilent ChemStation (.D) binary and metadata parser.

Supports:
- UV / DAD chromatogram files (*.ch): versions 130 (delta int16), 179 (float64),
  181 (delta int16 UTF-16), and 8 / 81 (legacy delta).
- Single-Quadrupole MSD scan files (*.MS): version 2 (TIC, BPC, full m/z spectra).
- Acquisition metadata: acq.txt, SAMPLE.XML, MSPARMS.txt, sequence.acaml.
"""

from __future__ import annotations

import re
import struct
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np

from ..models import (
    ChromatogramData,
    GradientStep,
    LCMSRun,
    MSScanData,
    MethodMetadata,
)
from .base import BaseLCMSParser, ParserRegistry


def _read_text_auto(path: Path) -> str:
    """Read UTF-16 (with BOM) or UTF-8/latin1 text files cleanly with normalized newlines."""
    raw = path.read_bytes()
    if raw.startswith((b"\xff\xfe", b"\xfe\xff")):
        text = raw.decode("utf-16", errors="replace")
    elif len(raw) > 4 and raw[1] == 0 and raw[3] == 0:
        text = raw.decode("utf-16-le", errors="replace")
    else:
        text = raw.decode("utf-8", errors="replace")
    return text.replace("\r\n", "\n").replace("\r", "\n")


def _read_utf16_pascal(f, offset: int) -> str:
    """Read a length-prefixed UTF-16LE string at the given offset in a .ch file."""
    f.seek(offset)
    b = f.read(1)
    if not b:
        return ""
    length = b[0]
    if length == 0:
        return ""
    return f.read(length * 2).decode("utf-16-le", errors="replace").strip("\x00 ")


def _read_ascii_pascal(f, offset: int) -> str:
    """Read a length-prefixed ASCII/Latin1 string at the given offset."""
    f.seek(offset)
    b = f.read(1)
    if not b:
        return ""
    length = b[0]
    if length == 0:
        return ""
    return f.read(length).decode("latin1", errors="replace").strip("\x00 ")


def parse_agilent_ch(path: Path) -> ChromatogramData:
    """Parse an Agilent ChemStation .ch chromatogram file (v130, v179, v181, v8/81)."""
    with path.open("rb") as f:
        vlen_b = f.read(1)
        if not vlen_b:
            raise ValueError(f"Empty .ch file: {path}")
        ver = f.read(vlen_b[0]).decode("ascii", errors="replace").strip()

        if ver in ("130", "179", "181"):
            f.seek(0x108)
            data_offset = (struct.unpack(">I", f.read(4))[0] - 1) * 512
            f.seek(0x11A)
            start_ms, end_ms = struct.unpack(">ii", f.read(8))
            units = _read_utf16_pascal(f, 4172) or "mAU"
            signal_desc = _read_utf16_pascal(f, 4213) or path.stem
            f.seek(4724)
            intercept, slope = struct.unpack(">dd", f.read(16))
            if slope == 0.0:
                slope = 1.0

            f.seek(data_offset)
            raw = f.read()

            if ver == "179":
                # IEEE 754 little-endian float64 array
                n_pts = len(raw) // 8
                vals = np.frombuffer(raw[: n_pts * 8], dtype="<f8").astype(np.float64)
                # v179 values are typically already scaled or scaled by slope
                if abs(slope - 1.0) > 1e-12 and np.max(np.abs(vals)) > 1e6:
                    vals = vals * slope + intercept
            else:
                # v130 / v181 delta compression: 0x10 <count> followed by int16 deltas
                # with -32768 (0x8000) escape for an absolute int32 value.
                vals_list: List[float] = []
                pos = 0
                n = len(raw)
                cur = 0
                while pos + 2 <= n:
                    flag = raw[pos]
                    count = raw[pos + 1]
                    pos += 2
                    if flag == 0x10:
                        for _ in range(count):
                            if pos + 2 > n:
                                break
                            delta = struct.unpack_from(">h", raw, pos)[0]
                            pos += 2
                            if delta == -32768:
                                if pos + 4 > n:
                                    break
                                cur = struct.unpack_from(">i", raw, pos)[0]
                                pos += 4
                            else:
                                cur += delta
                            vals_list.append(cur * slope + intercept)
                    elif flag == 0x00 and count == 0x00:
                        break
                    else:
                        # Handle occasional 0x0001 / unknown padding safely
                        break
                vals = np.array(vals_list, dtype=np.float64)
        elif ver in ("8", "81"):
            # Legacy ChemStation 8/81 format
            f.seek(0x108)
            data_offset = (struct.unpack(">I", f.read(4))[0] - 1) * 512
            f.seek(0x11A)
            start_ms, end_ms = struct.unpack(">ii", f.read(8))
            units = _read_ascii_pascal(f, 580) or "mAU"
            signal_desc = _read_ascii_pascal(f, 596) or path.stem
            f.seek(636)
            intercept, slope = struct.unpack(">dd", f.read(16))
            if slope == 0.0:
                slope = 1.0
            f.seek(data_offset)
            raw = f.read()
            vals_list = []
            pos = 0
            n = len(raw)
            cur = 0
            while pos + 2 <= n:
                flag = raw[pos]
                count = raw[pos + 1]
                pos += 2
                if flag == 0x10:
                    for _ in range(count):
                        if pos + 2 > n:
                            break
                        delta = struct.unpack_from(">h", raw, pos)[0]
                        pos += 2
                        if delta == -32768:
                            if pos + 4 > n:
                                break
                            cur = struct.unpack_from(">i", raw, pos)[0]
                            pos += 4
                        else:
                            cur += delta
                        vals_list.append(cur * slope + intercept)
                else:
                    break
            vals = np.array(vals_list, dtype=np.float64)
        else:
            raise ValueError(f"Unsupported Agilent .ch version '{ver}' in {path}")

    start_min = start_ms / 60000.0
    end_min = end_ms / 60000.0
    rt = np.linspace(start_min, end_min, len(vals), dtype=np.float64) if len(vals) > 0 else np.array([], dtype=np.float64)

    # Extract wavelength from signal description if available (e.g. "VWD1A, Wavelength=254 nm" or "DAD1 A, Sig=254,4")
    wl: Optional[float] = None
    m_wl = re.search(r"(?:Wavelength|Sig)\s*=\s*(\d+(?:\.\d+)?)", signal_desc, re.IGNORECASE)
    if m_wl:
        wl = float(m_wl.group(1))

    return ChromatogramData(
        signal_id=path.stem,
        label=signal_desc,
        detector="UV",
        units=units,
        rt=rt,
        intensity=vals,
        wavelength_nm=wl,
        source_file=path.name,
    )


def parse_agilent_ms(path: Path, polarity: str = "Positive", ionization: str = "API-ES") -> MSScanData:
    """Parse an Agilent ChemStation .MS binary file (version 2)."""
    with path.open("rb") as f:
        vlen_b = f.read(1)
        if not vlen_b:
            raise ValueError(f"Empty .MS file: {path}")
        ver = f.read(vlen_b[0]).decode("ascii", errors="replace").strip()
        if ver != "2":
            raise ValueError(f"Unsupported Agilent .MS version '{ver}' in {path}")

        # Scan directory offset (in 2-byte words, 1-indexed) at 0x104
        f.seek(0x104)
        dir_off = struct.unpack(">I", f.read(4))[0] * 2 - 2
        f.seek(0x116)
        num_scans, _start_ms, _end_ms, _max_sig, _min_sig = struct.unpack(">5i", f.read(20))

        # Read scan directory: (offset_words uint32, rt_ms int32, tic int32)
        f.seek(dir_off)
        dir_raw = f.read(num_scans * 12)

        rts = np.empty(num_scans, dtype=np.float64)
        tics = np.empty(num_scans, dtype=np.float64)
        bpc_mzs = np.empty(num_scans, dtype=np.float64)
        bpc_ints = np.empty(num_scans, dtype=np.float64)
        scan_mzs: List[np.ndarray] = []
        scan_intensities: List[np.ndarray] = []

        global_mz_min = float("inf")
        global_mz_max = 0.0

        # Pre-compute powers of 8 for Agilent's 2-bit exponent + 14-bit mantissa abundance encoding
        pow8 = np.array([1.0, 8.0, 64.0, 512.0], dtype=np.float64)

        for i in range(num_scans):
            off_w, rt_ms, tic = struct.unpack_from(">Iii", dir_raw, i * 12)
            rts[i] = rt_ms / 60000.0
            tics[i] = float(tic)

            scan_off = off_w * 2 - 2
            f.seek(scan_off)
            hdr = f.read(18)
            if len(hdr) < 18:
                scan_mzs.append(np.array([], dtype=np.float64))
                scan_intensities.append(np.array([], dtype=np.float64))
                bpc_mzs[i] = 0.0
                bpc_ints[i] = 0.0
                continue

            # Scan header (18 bytes from scan_off):
            # 0..2: total_words (H)
            # 2..6: rt_ms (i)
            # 6..8: ? (H)
            # 8..10: ? (H)
            # 10..12: ? (H)
            # 12..14: num_peaks (H)
            # 14..16: base_peak_mz_raw (H) -> / 20.0
            # 16..18: base_peak_ab_raw (H) -> mantissa * 8^exp
            _tot_w, _rt2, _u1, _u2, _u3, n_peaks, bp_mz_raw, bp_ab_raw = struct.unpack(">HiHHHHHH", hdr)
            bpc_mzs[i] = bp_mz_raw / 20.0
            bpc_ints[i] = float((bp_ab_raw & 0x3FFF) * (8 ** (bp_ab_raw >> 14)))

            if n_peaks > 0:
                peak_buf = f.read(n_peaks * 4)
                pairs = np.frombuffer(peak_buf, dtype=">u2").reshape(-1, 2)
                # Stored in descending m/z order -> reverse to ascending m/z
                mz_arr = (pairs[::-1, 0].astype(np.float64)) / 20.0
                ab_raw = pairs[::-1, 1]
                ab_arr = (ab_raw & 0x3FFF).astype(np.float64) * pow8[ab_raw >> 14]
                if len(mz_arr) > 0:
                    if mz_arr[0] < global_mz_min:
                        global_mz_min = float(mz_arr[0])
                    if mz_arr[-1] > global_mz_max:
                        global_mz_max = float(mz_arr[-1])
                scan_mzs.append(mz_arr)
                scan_intensities.append(ab_arr)
            else:
                scan_mzs.append(np.array([], dtype=np.float64))
                scan_intensities.append(np.array([], dtype=np.float64))

    if global_mz_min == float("inf"):
        global_mz_min = 0.0

    label = f"{path.stem} ({ionization} {polarity})"
    return MSScanData(
        signal_id=path.stem,
        label=label,
        polarity=polarity,
        ionization=ionization,
        rt=rts,
        tic=tics,
        bpc_mz=bpc_mzs,
        bpc_intensity=bpc_ints,
        scan_mzs=scan_mzs,
        scan_intensities=scan_intensities,
        mz_min=global_mz_min,
        mz_max=global_mz_max,
        source_file=path.name,
    )


def _parse_metadata(d_dir: Path) -> Tuple[MethodMetadata, Dict[int, Tuple[str, str]]]:
    """Parse acq.txt, SAMPLE.XML, MSPARMS.txt, and RUN.LOG for rich run metadata.

    Returns (MethodMetadata, ms_signal_polarity_map {signal_num: (ionization, polarity)}).
    """
    sample_name = d_dir.stem
    meta = MethodMetadata(
        sample_name=sample_name,
        folder_name=d_dir.name,
    )
    ms_sig_info: Dict[int, Tuple[str, str]] = {}

    # 1. SAMPLE.XML
    sample_xml = d_dir / "SAMPLE.XML"
    if sample_xml.exists():
        try:
            text = _read_text_auto(sample_xml).lstrip("\ufeff")
            root = ET.fromstring(text)
            name_el = root.find("Name")
            if name_el is not None and name_el.text:
                meta.sample_name = name_el.text.strip()
            dil_el = root.find("Dilution")
            if dil_el is not None and dil_el.text:
                meta.dilution = float(dil_el.text.strip())
            acq_m = root.find("ACQMethodPath")
            if acq_m is not None and acq_m.text:
                meta.method_name = Path(acq_m.text.replace("\\", "/")).name
        except Exception:
            pass

    # 2. MSPARMS.txt (date, operator, instrument)
    msparms = d_dir / "MSPARMS.txt"
    if msparms.exists():
        try:
            txt = _read_text_auto(msparms)
            m = re.search(r"Date acquired\s*:\s*(.+)", txt)
            if m:
                meta.acquired_at = m.group(1).strip()
            m = re.search(r"Operator\s*:\s*(.+)", txt)
            if m:
                meta.operator = m.group(1).strip()
            m = re.search(r"Instrument\s*:\s*(.+)", txt)
            if m:
                meta.instrument = m.group(1).strip()
        except Exception:
            pass

    # 3. RUN.LOG (vial location)
    run_log = d_dir / "RUN.LOG"
    if run_log.exists():
        try:
            txt = _read_text_auto(run_log)
            m = re.search(r"location\s+'?(\d+)'?", txt, re.IGNORECASE)
            if m:
                meta.vial_location = f"Vial {m.group(1)}"
        except Exception:
            pass

    # 4. acq.txt (pump, gradient, sampler, oven, VWD, MSD parameters)
    acq_txt = d_dir / "acq.txt"
    if acq_txt.exists():
        try:
            txt = _read_text_auto(acq_txt)
            meta.raw_acq_text = txt

            if not meta.method_name:
                m = re.search(r"Acq\.\s*Method\s*:\s*(.+)", txt)
                if m:
                    meta.method_name = m.group(1).strip()

            m = re.search(r"Flow:\s*([\d.]+)\s*mL/min", txt)
            if m:
                meta.flow_ml_min = float(m.group(1))

            m = re.search(r"Stoptime:\s*([\d.]+)\s*min", txt)
            if m:
                meta.stop_time_min = float(m.group(1))

            m = re.search(r"Injection Volume:\s*([\d.]+)\s*[µu]L", txt)
            if m:
                meta.injection_vol_ul = float(m.group(1))

            m = re.search(r"Temperature:\s*([\d.]+)\s*°?C", txt)
            if m:
                meta.column_temp_c = float(m.group(1))

            # Solvent A / B names
            m_a = re.search(r"^\s*A\s+(.+?)\s+Yes\s+([\d.]+)", txt, re.MULTILINE)
            if m_a:
                meta.solvent_a = m_a.group(1).strip()
            m_b = re.search(r"^\s*B\s+(.+?)\s+Yes\s+([\d.]+)", txt, re.MULTILINE)
            if m_b:
                meta.solvent_b = m_b.group(1).strip()

            # Gradient timetable
            tt_match = re.search(
                r"Timetable\s*\n\s*Time\s+A\s+B\s+Flow.*?\n-+\s*\n(.*?)(?:\n\s*\n\s*\n|Instrument Curves)",
                txt,
                re.DOTALL,
            )
            if tt_match:
                steps: List[GradientStep] = []
                for line in tt_match.group(1).splitlines():
                    line_s = line.strip()
                    if not line_s:
                        continue
                    nums = re.findall(r"\d+(?:\.\d+)?", line_s)
                    if line_s.startswith("Start"):
                        if len(nums) >= 3:
                            steps.append(
                                GradientStep(
                                    time_min=0.0,
                                    percent_a=float(nums[0]),
                                    percent_b=float(nums[1]),
                                    flow_ml_min=float(nums[2]),
                                )
                            )
                    else:
                        if len(nums) >= 4:
                            steps.append(
                                GradientStep(
                                    time_min=float(nums[0]),
                                    percent_a=float(nums[1]),
                                    percent_b=float(nums[2]),
                                    flow_ml_min=float(nums[3]),
                                )
                            )
                meta.gradient = steps

            # VWD wavelength & sampling Hz
            m = re.search(r"Signal Wavelength:\s*([\d.]+)\s*nm", txt)
            if m:
                meta.uv_wavelength_nm = float(m.group(1))
            m = re.search(r"Signal Peakwidth:.*?\(([\d.]+)\s*Hz\)", txt)
            if m:
                meta.uv_sampling_hz = float(m.group(1))

            # MSD hardware model
            m = re.search(r"Mass Spectrometer Detector\s*\(([^)]+)\)", txt)
            if m:
                meta.instrument = f"Agilent LC + {m.group(1)} MSD"

            # MSD signals [Signal 1] .. [Signal 4]
            sig_blocks = re.split(r"\[Signal\s+(\d+)\]", txt)
            for idx in range(1, len(sig_blocks), 2):
                sig_num = int(sig_blocks[idx])
                block = sig_blocks[idx + 1]
                if "Not Active" in block[:80]:
                    continue
                m_ion = re.search(r"Ionization Mode\s*:\s*(.+)", block)
                m_pol = re.search(r"Polarity\s*:\s*(.+)", block)
                ion = m_ion.group(1).strip() if m_ion else "API-ES"
                pol = m_pol.group(1).strip() if m_pol else "Positive"
                ms_sig_info[sig_num] = (ion, pol)
                if sig_num == 1:
                    meta.ms_ionization = ion
                    meta.ms_polarity = pol
                    m_scan = re.search(
                        r"^\s*[\d.]+\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)",
                        block[block.find("Scan Parameters") :] if "Scan Parameters" in block else block,
                        re.MULTILINE,
                    )
                    if m_scan:
                        meta.ms_mass_range = (float(m_scan.group(1)), float(m_scan.group(2)))
                        meta.ms_fragmentor_v = float(m_scan.group(3))
        except Exception:
            pass

    return meta, ms_sig_info


@ParserRegistry.register
class AgilentChemStationParser(BaseLCMSParser):
    """Parser for Agilent ChemStation .D sample folders."""

    vendor_name = "Agilent ChemStation"

    @classmethod
    def can_parse(cls, path: Path) -> bool:
        if not path.is_dir() or not path.name.upper().endswith(".D"):
            return False
        # Must contain at least one .ch or .MS data file
        has_ch = any(path.glob("*.ch")) or any(path.glob("*.CH"))
        has_ms = any(path.glob("*.MS")) or any(path.glob("*.ms"))
        return has_ch or has_ms

    @classmethod
    def parse_run(cls, path: Path, run_id: str) -> LCMSRun:
        meta, ms_sig_info = _parse_metadata(path)

        uv_signals: Dict[str, ChromatogramData] = {}
        for ch_file in sorted(list(path.glob("*.ch")) + list(path.glob("*.CH"))):
            try:
                chrom = parse_agilent_ch(ch_file)
                uv_signals[chrom.signal_id] = chrom
            except Exception:
                continue

        ms_signals: Dict[str, MSScanData] = {}
        for ms_file in sorted(list(path.glob("*.MS")) + list(path.glob("*.ms"))):
            # Skip method files (ACQ.MS)
            if ms_file.name.upper() == "ACQ.MS":
                continue
            m_num = re.search(r"(\d+)$", ms_file.stem)
            sig_num = int(m_num.group(1)) if m_num else 1
            ion, pol = ms_sig_info.get(sig_num, (meta.ms_ionization or "API-ES", meta.ms_polarity or "Positive"))
            try:
                ms_data = parse_agilent_ms(ms_file, polarity=pol, ionization=ion)
                ms_signals[ms_data.signal_id] = ms_data
            except Exception:
                continue

        return LCMSRun(
            run_id=run_id,
            metadata=meta,
            uv_signals=uv_signals,
            ms_signals=ms_signals,
            source_path=str(path),
        )
