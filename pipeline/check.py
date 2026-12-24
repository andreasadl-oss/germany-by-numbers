"""Check the indicator CSVs in a data folder before they are published.

Reports, per indicator, a list of findings, each with a severity ("error" or
"warning"), a check name and a message. Prints a readable report, writes the
same report as JSON to <data>/_check.json (next to the refresh status file),
and exits with status 1 if there is any error.

Standard library only, so it runs the same locally and in CI.

Usage:
    python pipeline/check.py                       # data/ against indicators/
    python pipeline/check.py --data DIR --indicators DIR --references FILE --previous DIR
    python pipeline/check.py --year 2027           # as if it were 2027
    python pipeline/check.py --previous DIR --keep-last-good [--fail INDICATOR]

--references names the official reference figures the data must match
(default pipeline/reference_figures.json). --previous names a folder with the
previously committed CSVs, for the row-count and jump checks; without it those
checks are skipped.

An indicator whose newest year is too old gets a warning, which doesn't change
the exit status: its source may have stopped publishing. The limit is 2 years, or the
indicator's own max_lag_years. --year sets the current year (default: the clock).

A change of more than 50 % (or the indicator's own max_jump_percent) between two
neighbouring values of a series also gets a warning, if the previous data didn't
have that jump and no break note covers its later year.

--keep-last-good rejects the new data of every indicator with an error: it puts
back the indicator's CSV and refresh status entry from --previous (or removes
them if there were none), and lists the indicator under "rejected" in the
report. The refresh workflow runs it between the fetch and the commit.
--fail fails one indicator on purpose, to try out that reject path.
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import shutil
import sys
from datetime import date
from pathlib import Path

from indicator_data import COLUMNS, LAENDER, load_indicators, read_csv, read_status, write_status

ROOT = Path(__file__).resolve().parent.parent
REPORT = "_check.json"
GEOS = {"DE", *LAENDER}
# The largest share of rows an indicator may lose against the previous file.
MAX_ROW_DROP = 0.2
# How many years an indicator's newest year may lie behind the current year,
# unless its definition sets max_lag_years.
MAX_LAG_YEARS = 2
# The check name of the warning about an indicator whose newest year is too old.
STALE = "stale"
# The largest change between two neighbouring values of a series, in percent of the earlier one,
# unless its definition sets max_jump_percent.
MAX_JUMP_PERCENT = 50
# The check name of the warning about a change larger than that.
JUMP = "jump"
# The check name of every finding about a reference figure.
REFERENCE = "reference-figure"
# The check name of the error --fail adds.
ON_PURPOSE = "on-purpose"


def check_folder(data: Path, indicators: Path, references: Path, previous: Path | None,
                 this_year: int, fail: str | None = None) -> list[dict]:
    """Every finding for the indicators defined in indicators/, in the CSVs in data/.

    fail names an indicator to fail on purpose, to try out what happens to rejected data.
    """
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
        if ind["id"] == fail:
            found.append((ON_PURPOSE, "failed on purpose (--fail), to try out the reject path"))
        for name, message in found:
            findings.append({"severity": "error", "indicator": ind["id"],
                             "check": name, "message": message})
        findings += check_staleness(ind, data, this_year)
        findings += check_jumps(ind, data, previous)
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
    old_rows = read_previous(path.name, previous)
    if len(rows) < len(old_rows) * (1 - MAX_ROW_DROP):
        out.append(("row-count", f"{len(rows)} rows, down from {len(old_rows)} "
                                 f"(more than {MAX_ROW_DROP:.0%} fewer)"))
    return out


def check_staleness(ind: dict, data: Path, this_year: int) -> list[dict]:
    """A warning if the indicator's newest year is older than its source's normal publication delay."""
    path = data / f"{ind['id']}.csv"
    if not path.exists():
        return []
    # Only whole years, so an odd row is no reason to crash; the structure check reports broken files.
    years = [int(y) for r in read_csv(path)[1] if (y := r.get("year") or "").isdecimal()]
    max_lag = ind.get("max_lag_years", MAX_LAG_YEARS)
    if not years or max(years) >= this_year - max_lag:
        return []
    return [{"severity": "warning", "indicator": ind["id"], "check": STALE,
             "message": f"the newest year is {max(years)}, more than {max_lag} year(s) before {this_year}: "
                        f"has the source stopped publishing, or moved?"}]


def check_jumps(ind: dict, data: Path, previous: Path | None) -> list[dict]:
    """A warning for each jump in one indicator's CSV that the previous CSV doesn't have, unless a break note covers it.

    "geo", "series" and "years" (the pair of years) say which jump it is; a later revision can change "values".
    """
    path = data / f"{ind['id']}.csv"
    old_values = series_values(read_previous(path.name, previous))
    if not old_values or not path.exists():
        return []
    max_percent = ind.get("max_jump_percent", MAX_JUMP_PERCENT)
    known = jumps(old_values, max_percent)
    breaks = [(n["year"], n.get("to_year") or n["year"]) for n in ind.get("notes", []) if n["kind"] == "break"]
    out = []
    for jump, (before, after) in jumps(series_values(read_csv(path)[1]), max_percent).items():
        geo, series, start, end = jump
        if jump in known or any(first <= end <= last for first, last in breaks):
            continue
        out.append({"severity": "warning", "indicator": ind["id"], "check": JUMP,
                    "message": f"{geo} {series} went from {before:.10g} in {start} to {after:.10g} in {end}, "
                               f"a change of more than {max_percent:g} %: a real change, a break in the series, or bad data?",
                    "geo": geo, "series": series, "years": [start, end], "values": [before, after]})
    return out


def series_values(rows: list[dict]) -> dict[tuple[str, str], dict[int, float]]:
    """The values by year of each (geo, series), without the rows that have no whole year or no finite number."""
    out: dict[tuple[str, str], dict[int, float]] = {}
    for r in rows:
        geo, series = r.get("geo"), r.get("series")
        try:
            year, value = int(r.get("year") or ""), float(r.get("value") or "")
        except ValueError:
            continue
        if geo and series and math.isfinite(value):
            out.setdefault((geo, series), {})[year] = value
    return out


def jumps(values: dict[tuple[str, str], dict[int, float]], max_percent: float) -> dict[tuple, tuple[float, float]]:
    """The changes of more than max_percent between neighbouring values, as
    (geo, series, earlier year, later year) -> (earlier value, later value)."""
    out = {}
    for (geo, series), by_year in values.items():
        years = sorted(by_year)
        for start, end in zip(years, years[1:]):
            before, after = by_year[start], by_year[end]
            if before == 0:
                continue
            percent = abs(after - before) / abs(before) * 100
            # Rounding must not turn a change of exactly max_percent into a jump.
            if percent > max_percent and not math.isclose(percent, max_percent):
                out[geo, series, start, end] = (before, after)
    return out


def read_previous(name: str, previous: Path | None) -> list[dict]:
    """The rows of the previously committed CSV; none if there is no such file, or it can't be read."""
    path = previous / name if previous else None
    if not path or not path.exists():
        return []
    try:
        return read_csv(path)[1]
    except (UnicodeDecodeError, csv.Error):
        return []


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


def keep_last_good(data: Path, previous: Path, ids: list[str]) -> None:
    """Put back the previous CSV and refresh status entry of each indicator in ids.

    An indicator without a previous CSV loses its new one, and its status entry.
    A fetch error recorded in this run's status stays, so a fetch failure isn't lost.
    """
    for ind_id in ids:
        old = previous / f"{ind_id}.csv"
        if old.exists():
            shutil.copyfile(old, data / old.name)
        else:
            (data / old.name).unlink(missing_ok=True)
    if not ids:
        return
    status, old_status = read_status(data), read_status(previous)
    for ind_id in ids:
        fetch_error = status.get(ind_id, {}).get("last_error")
        status.pop(ind_id, None)
        if ind_id in old_status:
            # An earlier run's fetch error isn't this run's.
            status[ind_id] = {k: v for k, v in old_status[ind_id].items() if k != "last_error"}
        if fetch_error:
            status.setdefault(ind_id, {})["last_error"] = fetch_error
    write_status(data, status)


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
    if report.get("rejected"):
        print(f"Rejected, kept the last good data: {', '.join(report['rejected'])}")


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Check the indicator CSVs in a data folder.")
    parser.add_argument("--data", type=Path, default=ROOT / "data")
    parser.add_argument("--indicators", type=Path, default=ROOT / "indicators")
    parser.add_argument("--references", type=Path, default=ROOT / "pipeline" / "reference_figures.json",
                        help="the official figures the data must match")
    parser.add_argument("--previous", type=Path, default=None,
                        help="folder with the previously committed CSVs (for the row-count and jump checks)")
    parser.add_argument("--year", type=int, default=date.today().year,
                        help="the current year, for the staleness check (default: from the clock)")
    parser.add_argument("--fail", metavar="INDICATOR", default=None,
                        help="fail this indicator on purpose, to try out the reject path")
    parser.add_argument("--keep-last-good", action="store_true",
                        help="put back the --previous file of every indicator with an error")
    args = parser.parse_args(argv)
    if not args.data.is_dir():
        parser.error(f"no data folder {args.data}")

    defined = {ind["id"] for ind in load_indicators(args.indicators)}
    if args.fail and args.fail not in defined:
        parser.error(f"--fail names no defined indicator: {args.fail}")
    if args.keep_last_good and not args.previous:
        parser.error("--keep-last-good needs --previous")

    findings = check_folder(args.data, args.indicators, args.references, args.previous, args.year, args.fail)
    report = {
        "errors": sum(f["severity"] == "error" for f in findings),
        "warnings": sum(f["severity"] == "warning" for f in findings),
        "findings": findings,
    }
    if args.keep_last_good:
        report["rejected"] = sorted({f["indicator"] for f in findings
                                     if f["severity"] == "error" and f["indicator"] in defined})
        keep_last_good(args.data, args.previous, report["rejected"])
    print_report(report)
    (args.data / REPORT).write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return 1 if report["errors"] else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
