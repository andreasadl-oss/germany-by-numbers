"""Indicator definitions and indicator CSVs, shared by the fetch and the data check.

An indicator CSV (data/<id>.csv) is tidy: one row per year, geo and series,

    year,geo,series,value

Standard library only.
"""

from __future__ import annotations

import csv
import json
from pathlib import Path

COLUMNS = ["year", "geo", "series", "value"]

# The refresh status file in a data folder: per indicator id, when it was last
# fetched ("updated", "rows", "years") and the last fetch's error ("last_error").
STATUS = "_status.json"

# NUTS 1 codes of the 16 Länder; Germany as a whole is "DE".
LAENDER = ["DE1", "DE2", "DE3", "DE4", "DE5", "DE6", "DE7", "DE8",
           "DE9", "DEA", "DEB", "DEC", "DED", "DEE", "DEF", "DEG"]

# Eurostat's EU-27 aggregate (the 27 members since 2020), for an indicator whose
# fetch asks for a comparison line with "eu27_as". It is not a German geography.
EU27 = "EU27_2020"


def load_indicators(folder: Path) -> list[dict]:
    """Every indicator in folder/*.json, each with its topic's id as "topic"."""
    out = []
    for path in sorted(Path(folder).glob("*.json")):
        topic = json.loads(path.read_text(encoding="utf-8"))
        for ind in topic["indicators"]:
            ind["topic"] = topic["topic"]["id"]
            out.append(ind)
    return out


def write_csv(path: Path, rows: list[tuple]) -> None:
    """Write (year, geo, series, value) rows, sorted by geo, series and year."""
    rows = sorted(set(rows), key=lambda r: (r[1], r[2], r[0]))
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(COLUMNS)
        for year, geo, series, value in rows:
            w.writerow([year, geo, series, f"{value:.10g}"])


def read_csv(path: Path) -> tuple[list[str], list[dict]]:
    """The header and the rows of a CSV, each row a dict of column -> text."""
    with open(path, newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        return list(reader.fieldnames or []), list(reader)


def read_status(data: Path) -> dict:
    """The refresh status in a data folder, or {} if it has none."""
    path = Path(data) / STATUS
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def write_status(data: Path, status: dict) -> None:
    Path(data).mkdir(parents=True, exist_ok=True)
    (Path(data) / STATUS).write_text(json.dumps(status, indent=2, sort_keys=True) + "\n")
