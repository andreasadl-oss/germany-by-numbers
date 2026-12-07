"""Check the indicator CSVs in a data folder before they are published.

Reports, per indicator, a list of findings, each with a severity ("error" or
"warning"), a check name and a message. Prints a readable report, writes the
same report as JSON to <data>/_check.json (next to the refresh status file),
and exits with status 1 if there is any error.

Standard library only, so it runs the same locally and in CI.

Usage:
    python pipeline/check.py                       # data/ against indicators/
    python pipeline/check.py --data DIR --indicators DIR --references FILE --previous DIR

--references names the official reference figures the data must match
(default pipeline/reference_figures.json). --previous names a folder with the
previously committed CSVs, for the row-count check; without it that check is
skipped.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from indicator_data import COLUMNS, LAENDER, load_indicators, read_csv

ROOT = Path(__file__).resolve().parent.parent
REPORT = "_check.json"
GEOS = {"DE", *LAENDER}
# The largest share of rows an indicator may lose against the previous file.
MAX_ROW_DROP = 0.2
# The check name of every finding about a reference figure.
REFERENCE = "reference-figure"


def check_folder(data: Path, indicators: Path, references: Path, previous: Path | None) -> list[dict]:
    """Every finding for the indicators defined in indicators/, in the CSVs in data/."""
    findings: list[dict] = []
    figures = json.loads(references.read_text(encoding="utf-8"))
    defined = load_indicators(indicators)
    ids = {ind["id"] for ind in defined}
    for fig in figures:
        if fig["indicator"] not in ids:
            findings.append({"severity": "error", "indicator": fig["indicator"], "check": REFERENCE,
                             "message": f"a reference figure checks an indicator that isn't defined "
                                        f"({fig['citation']})"})
    for ind in defined:
        found = check_indicator(ind, data, previous)
        if not found:
            found = check_references(ind, data, [f for f in figures if f["indicator"] == ind["id"]])
        for name, message in found:
            findings.append({"severity": "error", "indicator": ind["id"],
                             "check": name, "message": message})
    return findings


def check_indicator(ind: dict, data: Path, previous: Path | None) -> list[tuple[str, str]]:
    """The structure errors in one indicator's CSV, as (check name, message)."""
    path = data / f"{ind['id']}.csv"
    if not path.exists():
        return [("file", f"no data file {path.name}")]
    columns, rows = read_csv(path)
    if columns != COLUMNS:
        return [("columns", f"columns are {', '.join(columns)}; expected {', '.join(COLUMNS)}")]
    # csv fills a short row's missing fields with None and keeps a long row's extras under None.
    ragged = [i + 2 for i, r in enumerate(rows) if None in r or None in r.values()]
    if ragged:
        lines = ", ".join(map(str, ragged[:5])) + (" …" if len(ragged) > 5 else "")
        return [("columns", f"{len(ragged)} row(s) without exactly {len(COLUMNS)} fields, at line {lines}")]
    out = []
    unknown = sorted({r["geo"] for r in rows} - GEOS)
    if unknown:
        out.append(("geo", f"unknown geo codes: {', '.join(unknown)} (expected DE or a Land, DE1–DEG)"))
    series = {r["series"] for r in rows}
    undeclared = sorted(series - set(ind["series"]))
    if undeclared:
        out.append(("undeclared-series", f"series not declared in the indicator: {', '.join(undeclared)}"))
    missing = [s for s in ind["series"] if s not in series]
    if missing:
        out.append(("missing-series", f"declared series without data: {', '.join(missing)}"))
    previous_file = previous / path.name if previous else None
    if previous_file and previous_file.exists():
        _, old_rows = read_csv(previous_file)
        if len(rows) < len(old_rows) * (1 - MAX_ROW_DROP):
            out.append(("row-count", f"{len(rows)} rows, down from {len(old_rows)} "
                                     f"(more than {MAX_ROW_DROP:.0%} fewer)"))
    return out


def check_references(ind: dict, data: Path, figures: list[dict]) -> list[tuple[str, str]]:
    """The reference figures that one indicator's CSV contradicts, as (check name, message)."""
    _, rows = read_csv(data / f"{ind['id']}.csv")
    # Raw text, parsed only for the rows a figure looks up: a bad value elsewhere is no reason to crash.
    values = {(r["year"], r["geo"], r["series"]): r["value"] for r in rows}
    out = []
    for fig in figures:
        where = f"{fig['year']} {fig['geo']} {fig['series']}"
        text = values.get((str(fig["year"]), fig["geo"], fig["series"]))
        try:
            value = float(text) if text is not None else None
        except ValueError:
            out.append((REFERENCE, f"{where} is {text!r}, not a number ({fig['citation']})"))
            continue
        if value is None:
            out.append((REFERENCE, f"no value for {where}, which a reference figure checks ({fig['citation']})"))
        elif abs(value - fig["value"]) > fig["tolerance"]:
            out.append((REFERENCE, f"{where} is {value:g}; the reference is "
                                   f"{fig['value']:g} ± {fig['tolerance']:g} ({fig['citation']})"))
    return out


def print_report(report: dict) -> None:
    findings = report["findings"]
    if not findings:
        print("Data check: no findings.")
        return
    by_indicator: dict[str, list[dict]] = {}
    for f in findings:
        by_indicator.setdefault(f["indicator"], []).append(f)
    for ind_id, found in by_indicator.items():
        print(ind_id)
        for f in found:
            print(f"  {f['severity']:7s} {f['check']:18s} {f['message']}")
    print(f"\nData check: {report['errors']} error(s), {report['warnings']} warning(s).")


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Check the indicator CSVs in a data folder.")
    parser.add_argument("--data", type=Path, default=ROOT / "data")
    parser.add_argument("--indicators", type=Path, default=ROOT / "indicators")
    parser.add_argument("--references", type=Path, default=ROOT / "pipeline" / "reference_figures.json",
                        help="the official figures the data must match")
    parser.add_argument("--previous", type=Path, default=None,
                        help="folder with the previously committed CSVs (for the row-count check)")
    args = parser.parse_args(argv)
    if not args.data.is_dir():
        parser.error(f"no data folder {args.data}")

    findings = check_folder(args.data, args.indicators, args.references, args.previous)
    report = {
        "errors": sum(f["severity"] == "error" for f in findings),
        "warnings": sum(f["severity"] == "warning" for f in findings),
        "findings": findings,
    }
    print_report(report)
    (args.data / REPORT).write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return 1 if report["errors"] else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
