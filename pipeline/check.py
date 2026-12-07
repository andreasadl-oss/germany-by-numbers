"""Check the indicator CSVs in a data folder before they are published.

Reports, per indicator, a list of findings, each with a severity ("error" or
"warning"), a check name and a message. Prints a readable report, writes the
same report as JSON to <data>/_check.json (next to the refresh status file),
and exits with status 1 if there is any error.

Standard library only, so it runs the same locally and in CI.

Usage:
    python pipeline/check.py                       # data/ against indicators/
    python pipeline/check.py --data DIR --indicators DIR --previous DIR

--previous names a folder with the previously committed CSVs, for the
row-count check; without it that check is skipped.
"""

from __future__ import annotations

import argparse
import json
import sys
from dataclasses import asdict, dataclass
from pathlib import Path

from indicator_data import COLUMNS, LAENDER, load_indicators, read_csv

ROOT = Path(__file__).resolve().parent.parent
REPORT = "_check.json"
GEOS = {"DE", *LAENDER}
# The largest share of rows an indicator may lose against the previous file.
MAX_ROW_DROP = 0.2


@dataclass
class Finding:
    """One thing wrong with an indicator's data, named by the check that found it."""
    indicator: str
    check: str
    message: str
    severity: str = "error"  # or "warning"


def check_folder(data: Path, indicators: Path, previous: Path | None) -> list[Finding]:
    """Every finding for the indicators defined in indicators/, in the CSVs in data/."""
    return [f for ind in load_indicators(indicators) for f in check_indicator(ind, data, previous)]


def check_indicator(ind: dict, data: Path, previous: Path | None) -> list[Finding]:
    """The structure errors in one indicator's CSV."""
    def error(check: str, message: str) -> Finding:
        return Finding(ind["id"], check, message)

    path = data / f"{ind['id']}.csv"
    if not path.exists():
        return [error("file", f"no data file {path.name}")]
    columns, rows = read_csv(path)
    if columns != COLUMNS:
        return [error("columns", f"columns are {', '.join(columns)}; expected {', '.join(COLUMNS)}")]
    # csv fills a short row's missing fields with None and keeps a long row's extras under None.
    ragged = [i + 2 for i, r in enumerate(rows) if None in r or None in r.values()]
    if ragged:
        lines = ", ".join(map(str, ragged[:5])) + (" …" if len(ragged) > 5 else "")
        return [error("columns", f"{len(ragged)} row(s) without exactly {len(COLUMNS)} fields, at line {lines}")]
    out = []
    unknown = sorted({r["geo"] for r in rows} - GEOS)
    if unknown:
        out.append(error("geo", f"unknown geo codes: {', '.join(unknown)} (expected DE or a Land, DE1–DEG)"))
    series = {r["series"] for r in rows}
    undeclared = sorted(series - set(ind["series"]))
    if undeclared:
        out.append(error("undeclared-series", f"series not declared in the indicator: {', '.join(undeclared)}"))
    missing = [s for s in ind["series"] if s not in series]
    if missing:
        out.append(error("missing-series", f"declared series without data: {', '.join(missing)}"))
    previous_file = previous / path.name if previous else None
    if previous_file and previous_file.exists():
        _, old_rows = read_csv(previous_file)
        if len(rows) < len(old_rows) * (1 - MAX_ROW_DROP):
            out.append(error("row-count", f"{len(rows)} rows, down from {len(old_rows)} "
                                          f"(more than {MAX_ROW_DROP:.0%} fewer)"))
    return out


def print_report(findings: list[Finding]) -> None:
    if not findings:
        print("Data check: no findings.")
        return
    by_indicator: dict[str, list[Finding]] = {}
    for f in findings:
        by_indicator.setdefault(f.indicator, []).append(f)
    for ind_id, found in by_indicator.items():
        print(ind_id)
        for f in found:
            print(f"  {f.severity:7s} {f.check:18s} {f.message}")
    print(f"\nData check: {len(findings)} finding(s).")


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Check the indicator CSVs in a data folder.")
    parser.add_argument("--data", type=Path, default=ROOT / "data")
    parser.add_argument("--indicators", type=Path, default=ROOT / "indicators")
    parser.add_argument("--previous", type=Path, default=None,
                        help="folder with the previously committed CSVs (for the row-count check)")
    args = parser.parse_args(argv)
    if not args.data.is_dir():
        parser.error(f"no data folder {args.data}")

    findings = check_folder(args.data, args.indicators, args.previous)
    print_report(findings)
    report = {"findings": [asdict(f) for f in findings]}
    (args.data / REPORT).write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return 1 if any(f.severity == "error" for f in findings) else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
