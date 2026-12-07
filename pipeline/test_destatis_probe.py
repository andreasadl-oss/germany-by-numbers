"""Tests for the read-only Destatis probe's --years option (#18).

Run by `npm test` (test/pipeline.test.ts), or alone with:
python3 -m unittest discover -s pipeline -p "test_*.py"
GENESIS is never called: the probe's call() is replaced by a stub.
"""

from __future__ import annotations

import contextlib
import io
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import destatis_probe as probe  # noqa: E402

FFCSV = (
    "statistics_code;time;value;1_variable_code;1_variable_attribute_label\n"
    "71211;2005;118919271;START1;Lohnsteuer\n"
    '71211;2006;157727309;START1;"Lohn; steuer"\n'
    "71211;2007;131773289;START1;Lohnsteuer\n"
)


def run(argv: list[str], response: str = FFCSV) -> tuple[int, str, str, list]:
    """Run the probe's main() with a stubbed API; return (exit code, stdout, stderr, calls)."""
    calls = []

    def call(method, **params):
        calls.append((method, params))
        return b'{"Status": "ok"}' if method.startswith("helloworld") else response.encode()

    out, err = io.StringIO(), io.StringIO()
    original, probe.call = probe.call, call
    code = 0
    try:
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            probe.main(argv)
    except SystemExit as exc:
        code = exc.code
    finally:
        probe.call = original
    return code, out.getvalue(), err.getvalue(), calls


class ParseYears(unittest.TestCase):
    def test_range_and_single_year(self):
        self.assertEqual(probe.parse_years("2004-2007"), (2004, 2007))
        self.assertEqual(probe.parse_years(" 2004 - 2007 "), (2004, 2007))
        self.assertEqual(probe.parse_years("2006"), (2006, 2006))

    def test_rejects_malformed(self):
        for bad in ["", " ", "abc", "2004–2007", "²004", "２００４", "2007-2004", "2004-", "-2004",
                    "04-07", "2004-2005-2006"]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                probe.parse_years(bad)


class RowsInYears(unittest.TestCase):
    def test_keeps_whole_lines_in_range(self):
        lines, reason = probe.rows_in_years(FFCSV, (2006, 2007))
        self.assertEqual(lines, ['71211;2006;157727309;START1;"Lohn; steuer"',
                                 "71211;2007;131773289;START1;Lohnsteuer"])
        self.assertIsNone(reason)

    def test_padded_time_counts_as_its_year(self):
        self.assertEqual(probe.rows_in_years("time;value\n 2004;1\n", (2004, 2004)), ([" 2004;1"], None))

    def test_matches_dated_time_values_by_year(self):
        text = "time;value\n2005-12-31;1\n2006-12-31;2\n"
        self.assertEqual(probe.rows_in_years(text, (2006, 2006)), (["2006-12-31;2"], None))

    def test_says_why_nothing_matched(self):
        cases = {
            "no time column; response starts 'a;b'": "a;b\n1;2\n",
            "no time column; response starts 'HTTP 401: denied'": "HTTP 401: denied",
            "empty response": "",
            "no data rows": "time;value\n\n;footnote\n",
            "3 in other years": FFCSV,
            "2 skipped, time not a year, e.g. '31.12.2005'": "time;value\n31.12.2005;1\nx;2\n",
            "1 skipped, time not a year, e.g. '²005'": "time;value\n²005;1\n",
            "1 in other years": "time;value\n2005;1\n\n;footnote\n",
            "1 in other years, 1 skipped, time not a year, e.g. 'Q1'": "time;value\n2005;1\nQ1;2\n",
        }
        for expected, text in cases.items():
            with self.subTest(expected=expected):
                self.assertEqual(probe.rows_in_years(text, (2004, 2004)), ([], expected))


class Main(unittest.TestCase):
    def test_prints_rows_and_asks_from_start_year_like_the_pipeline(self):
        code, out, _, calls = run(["--years", "2006", "--table", "71211-0001"])
        self.assertEqual(code, 0)
        self.assertIn('rows for 2006-2006:\n   71211;2006;157727309;START1;"Lohn; steuer"\n', out)
        self.assertNotIn("71211;2007", out.split("rows for")[1])
        table_call = calls[-1]
        self.assertEqual(table_call[0], "data/tablefile")
        self.assertEqual(table_call[1].get("startyear"), "2006")
        self.assertNotIn("endyear", table_call[1])  # fetch.py sends only startyear

    def test_prints_reason_when_no_row_matches(self):
        _, out, _, _ = run(["--years", "2004", "--table", "X"], response="a;b\n1;2\n")
        self.assertIn("rows for 2004-2004: none (no time column; response starts 'a;b')\n", out)

    def test_without_years_requests_as_before(self):
        code, out, _, calls = run(["--table", "71211-0001"])
        self.assertEqual(code, 0)
        self.assertNotIn("rows for", out)
        self.assertEqual(calls[-1][1], {"name": "71211-0001", "area": "all",
                                        "compress": "false", "format": "ffcsv"})

    def test_blank_years_counts_as_absent(self):
        code, out, _, calls = run(["--years", " ", "--table", "71211-0001"])
        self.assertEqual(code, 0)
        self.assertNotIn("rows for", out)
        self.assertNotIn("startyear", calls[-1][1])

    def test_bad_years_exit_2_before_any_api_call(self):
        for argv in (["--years", "abc", "--table", "X"], ["--table", "X", "--years"],
                     ["--years", "2004", "--table", "X", "--years", "2005"]):
            with self.subTest(argv=argv):
                code, out, err, calls = run(argv)
                self.assertEqual(code, 2)
                self.assertEqual(calls, [])
                self.assertIn("--years", err)
                self.assertNotIn("Traceback", err)


if __name__ == "__main__":
    unittest.main()
