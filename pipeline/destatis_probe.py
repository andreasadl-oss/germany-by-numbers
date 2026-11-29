"""Read-only probe of the Destatis GENESIS API, run by .github/workflows/destatis-probe.yml.

Checks the login, searches the catalogue and prints the first lines of
candidate tables, so table codes and column names can be chosen from real
output. Writes nothing. Prints no credentials.

Usage: python pipeline/destatis_probe.py [search terms...] [--table CODE ...] [--years FROM-TO]

With --years, every row of each table whose year falls in FROM-TO is printed
in full, e.g. to check one suspicious value against a published report.
"""

from __future__ import annotations

import csv
import io
import json
import zipfile
import os
import sys
import urllib.parse
import urllib.request

API = "https://genesis.destatis.de/genesisWS/rest/2020/"


def call(method: str, **params) -> bytes:
    token = os.environ.get("DESTATIS_TOKEN", "")
    user = token or os.environ.get("DESTATIS_USER", "")
    password = "" if token else os.environ.get("DESTATIS_PASSWORD", "")
    params.setdefault("language", "de")
    req = urllib.request.Request(
        API + method,
        data=urllib.parse.urlencode(params).encode(),
        headers={"username": user, "password": password,
                 "Content-Type": "application/x-www-form-urlencoded",
                 "User-Agent": "germany-by-numbers data pipeline"},
    )
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            return r.read()
    except urllib.error.HTTPError as e:
        return f"HTTP {e.code}: {e.read()[:600]!r}".encode()


def main(argv: list[str]) -> None:
    years = None
    if "--years" in argv:
        i = argv.index("--years")
        value = argv[i + 1] if i + 1 < len(argv) else None
        argv = argv[:i] + argv[i + 2:]
        if value is None or "--years" in argv:
            usage_error("--years needs one value, given once")
        if value.strip():  # a blank workflow input means no range
            try:
                years = parse_years(value)
            except ValueError:
                usage_error(f"--years {value!r}: expected FROM-TO with FROM <= TO, e.g. 2004-2007, or one year")

    has = [k for k in ("DESTATIS_TOKEN", "DESTATIS_USER", "DESTATIS_PASSWORD") if os.environ.get(k)]
    print("credentials present:", has or "none")
    print("logincheck:", call("helloworld/logincheck")[:300].decode("utf-8", "replace"))

    tables = []
    if "--table" in argv:
        i = argv.index("--table")
        argv, tables = argv[:i], [t for t in argv[i + 1:] if t != "--table"]

    for term in argv:
        print(f"\n=== find tables: {term}")
        raw = call("find/find", term=term, category="tables", pagelength="40")
        try:
            doc = json.loads(raw)
            for t in doc.get("Tables") or []:
                print(f"  {t.get('Code')}  {t.get('Content', '').replace(chr(10), ' ')[:160]}  [{t.get('Time', '')}]")
            if not doc.get("Tables"):
                print("  ", str(doc.get("Status"))[:300])
        except ValueError:
            print("  ", raw[:400])

    for code in tables:
        print(f"\n=== tablefile {code} (ffcsv)")
        # startyear only, like pipeline/fetch.py. fetch.py keeps only rows whose time
        # is exactly a year; the listing below also shows dated ("2006-12-31") and
        # space-padded (" 2006") times, which fetch.py skips.
        extra = {"startyear": str(years[0])} if years else {}
        raw = call("data/tablefile", name=code, area="all", compress="false", format="ffcsv", **extra)
        if raw[:2] == b"PK":  # GENESIS answers with a zip even when compress=false
            with zipfile.ZipFile(io.BytesIO(raw)) as z:
                raw = z.read(z.namelist()[0])
        text = raw.decode("utf-8-sig", "replace")
        lines = text.splitlines()
        print(f"  {len(lines)} lines")
        for line in lines[:6]:
            print("  ", line[:400])
        rows = list(csv.reader(io.StringIO(text), delimiter=";"))
        if len(rows) > 1:
            head = rows[0]
            for i, col in enumerate(head):
                vals = sorted({r[i] for r in rows[1:] if i < len(r)})
                if 1 < len(vals) <= 80 or col.endswith("_label") or "label" in col:
                    print(f"  column {col}: {len(vals)} values: {vals[:80]}")
        if years:
            lines, reason = rows_in_years(text, years)
            print(f"\n  rows for {years[0]}-{years[1]}:" + (f" none ({reason})" if reason else ""))
            for line in lines:
                print("  ", line)


def usage_error(message: str) -> None:
    print(message, file=sys.stderr)
    sys.exit(2)


def parse_years(arg: str) -> tuple[int, int]:
    """'2004-2007' -> (2004, 2007); '2006' -> (2006, 2006). ValueError otherwise."""
    parts = [p.strip() for p in arg.split("-")]
    if len(parts) > 2 or not all(len(p) == 4 and p.isascii() and p.isdigit() for p in parts):
        raise ValueError(arg)
    first, last = int(parts[0]), int(parts[-1])
    if first > last:
        raise ValueError(arg)
    return first, last


def rows_in_years(text: str, years: tuple[int, int]) -> tuple[list[str], str | None]:
    """The ffcsv lines whose "time" starts with a year in the range, unshortened.

    Returns (lines, None), or ([], why nothing matched) so an empty result is
    never mistaken for a table with no data in those years.
    """
    lines = text.splitlines()
    if not lines:
        return [], "empty response"
    head = next(csv.reader([lines[0]], delimiter=";"))
    if "time" not in head:
        return [], f"no time column; response starts {lines[0][:80]!r}"
    col = head.index("time")
    out, skipped, other_years = [], [], 0
    for line in lines[1:]:
        cells = next(csv.reader([line], delimiter=";"), [])
        t = cells[col].strip() if col < len(cells) else ""
        if not t:
            continue  # blank lines and footnotes
        if not (t[:4].isascii() and t[:4].isdigit()):
            skipped.append(t)
        elif years[0] <= int(t[:4]) <= years[1]:
            out.append(line)
        else:
            other_years += 1
    if out:
        return out, None
    counts = ([f"{other_years} in other years"] if other_years else []) + \
        ([f"{len(skipped)} skipped, time not a year, e.g. {skipped[0]!r}"] if skipped else [])
    return [], ", ".join(counts) or "no data rows"

if __name__ == "__main__":
    main(sys.argv[1:])
