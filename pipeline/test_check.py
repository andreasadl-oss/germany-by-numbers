"""Tests for pipeline/check.py, the data check, run by `npm test` (test/pipeline.test.ts).

Each test builds a small folder of indicator definitions and CSVs, runs the
check command over it, and looks only at its exit status and the findings in
the JSON report it writes.
"""

import csv
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

CHECK = Path(__file__).resolve().parent / "check.py"

HEADER = ("year", "geo", "series", "value")
ROWS = [
    (2023, "DE", "wind", 140.0), (2024, "DE", "wind", 136.0),
    (2023, "DE", "solar", 62.0), (2024, "DE", "solar", 72.0),
    (2023, "DE1", "wind", 4.0), (2024, "DE1", "wind", 4.2),
    (2023, "DE1", "solar", 16.0), (2024, "DE1", "solar", 18.5),
]


class DataCheck(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.indicators = self.root / "indicators"
        self.data = self.root / "data"
        self.previous = self.root / "previous"
        self.references = self.root / "reference-figures.json"
        self.indicators.mkdir()
        self.cite([])
        self.define("electricity", {"wind": "Wind", "solar": "Solar"})
        self.write(self.data, "electricity", [HEADER] + ROWS)

    # ---------------------------------------------------------------- fixtures

    def define(self, ind_id: str, series: dict, **fetch) -> None:
        topic = {"topic": {"id": "energy"}, "indicators": [{"id": ind_id, "fetch": fetch, "series": {
            key: {"de": label, "en": label} for key, label in series.items()}}]}
        (self.indicators / f"{ind_id}.json").write_text(json.dumps(topic), encoding="utf-8")

    def write(self, folder: Path, ind_id: str, rows: list) -> None:
        folder.mkdir(exist_ok=True)
        with open(folder / f"{ind_id}.csv", "w", newline="", encoding="utf-8") as f:
            csv.writer(f).writerows(rows)

    def cite(self, figures: list[dict]) -> None:
        self.references.write_text(json.dumps(figures), encoding="utf-8")

    def figure(self, value: float, tolerance: float, **where) -> dict:
        """A reference figure for electricity, wind, DE, 2024 unless where says otherwise."""
        return {"indicator": "electricity", "geo": "DE", "series": "wind", "year": 2024, **where,
                "value": value, "tolerance": tolerance,
                "citation": "https://www.destatis.de/example", "cited": "a press release"}

    def run_check(self, previous: bool = False, extra: tuple = ()) -> tuple[int, list[dict]]:
        args = [sys.executable, str(CHECK), "--data", str(self.data), "--indicators", str(self.indicators),
                "--references", str(self.references), *extra]
        if previous:
            args += ["--previous", str(self.previous)]
        done = subprocess.run(args, capture_output=True, text=True)
        report = json.loads((self.data / "_check.json").read_text(encoding="utf-8"))
        return done.returncode, report["findings"]

    def assertOneError(self, findings: list[dict], indicator: str, check: str) -> None:
        self.assertEqual(
            [(f["severity"], f["indicator"], f["check"]) for f in findings],
            [("error", indicator, check)], findings)
        self.assertTrue(findings[0]["message"])

    # ---------------------------------------------------------------- tests

    def test_a_clean_folder_passes_with_no_findings(self):
        self.write(self.previous, "electricity", [HEADER] + ROWS)
        status, findings = self.run_check(previous=True)
        self.assertEqual(findings, [])
        self.assertEqual(status, 0)

    def test_a_wrong_column_is_an_error(self):
        self.write(self.data, "electricity", [("year", "geo", "series", "amount")] + ROWS)
        status, findings = self.run_check()
        self.assertOneError(findings, "electricity", "columns")
        self.assertNotEqual(status, 0)

    def test_a_row_with_missing_fields_is_an_error(self):
        self.write(self.data, "electricity", [HEADER] + ROWS + [(2025,)])
        status, findings = self.run_check()
        self.assertOneError(findings, "electricity", "columns")
        self.assertNotEqual(status, 0)

    def test_an_unknown_geo_code_is_an_error(self):
        self.write(self.data, "electricity", [HEADER] + ROWS + [(2024, "DE11", "wind", 1.0)])
        status, findings = self.run_check()
        self.assertOneError(findings, "electricity", "geo")
        self.assertNotEqual(status, 0)

    def test_the_eu27_is_a_valid_geo_only_where_the_indicator_asks_for_it(self):
        series = {"wind": "Wind", "solar": "Solar", "EU27": "EU-27"}
        self.write(self.data, "electricity", [HEADER] + ROWS + [(2024, "EU27_2020", "EU27", 480.0)])
        self.define("electricity", series, type="eurostat", eu27_as="EU27")
        status, findings = self.run_check()
        self.assertEqual((status, findings), (0, []))
        self.define("electricity", series, type="eurostat")
        status, findings = self.run_check()
        self.assertOneError(findings, "electricity", "geo")
        self.assertNotEqual(status, 0)

    def test_a_series_the_indicator_does_not_declare_is_an_error(self):
        self.write(self.data, "electricity", [HEADER] + ROWS + [(2024, "DE", "coal", 80.0)])
        status, findings = self.run_check()
        self.assertOneError(findings, "electricity", "undeclared-series")
        self.assertNotEqual(status, 0)

    def test_a_declared_series_without_data_is_an_error(self):
        self.define("electricity", {"wind": "Wind", "solar": "Solar", "hydro": "Hydro"})
        status, findings = self.run_check()
        self.assertOneError(findings, "electricity", "missing-series")
        self.assertNotEqual(status, 0)

    def test_far_fewer_rows_than_the_previous_file_is_an_error(self):
        older = [(year - 2, geo, series, value) for year, geo, series, value in ROWS]
        self.write(self.previous, "electricity", [HEADER] + ROWS + older)  # 16 rows; now 8
        status, findings = self.run_check(previous=True)
        self.assertOneError(findings, "electricity", "row-count")
        self.assertNotEqual(status, 0)

    def test_a_figure_off_by_more_than_its_tolerance_is_an_error(self):
        self.cite([self.figure(130.0, 5.0)])  # the data says 136.0
        status, findings = self.run_check()
        self.assertOneError(findings, "electricity", "reference-figure")
        self.assertNotEqual(status, 0)

    def test_a_figure_within_its_tolerance_gives_no_finding(self):
        self.cite([self.figure(135.0, 2.0)])  # the data says 136.0
        status, findings = self.run_check()
        self.assertEqual(findings, [])
        self.assertEqual(status, 0)

    def test_a_figure_whose_year_is_missing_from_the_data_is_an_error(self):
        self.cite([self.figure(120.0, 5.0, year=2020)])
        status, findings = self.run_check()
        self.assertOneError(findings, "electricity", "reference-figure")
        self.assertNotEqual(status, 0)

    def test_a_value_that_is_not_a_number_is_an_error_for_the_figure_that_checks_it(self):
        rows = [r if r[:3] != (2024, "DE", "wind") else (2024, "DE", "wind", "") for r in ROWS]
        self.write(self.data, "electricity", [HEADER] + rows)
        self.cite([self.figure(136.0, 1.0)])
        status, findings = self.run_check()
        self.assertOneError(findings, "electricity", "reference-figure")
        self.assertNotEqual(status, 0)

    def test_a_figure_for_an_indicator_that_is_not_defined_is_an_error(self):
        self.cite([self.figure(136.0, 1.0, indicator="electricity-generation")])
        status, findings = self.run_check()
        self.assertOneError(findings, "electricity-generation", "reference-figure")
        self.assertNotEqual(status, 0)

    def test_failing_an_indicator_on_purpose_is_an_error(self):
        status, findings = self.run_check(extra=("--fail", "electricity"))
        self.assertOneError(findings, "electricity", "on-purpose")
        self.assertNotEqual(status, 0)

    def test_keeping_last_good_puts_back_the_previous_file_of_an_indicator_with_an_error(self):
        self.define("population", {"total": "Total"})
        self.write(self.data, "population", [HEADER, (2024, "DE", "total", 84.7)])
        self.write(self.previous, "population", [HEADER, (2023, "DE", "total", 84.4)])
        self.write(self.previous, "electricity", [HEADER] + ROWS[:6] + [(2023, "DE1", "solar", 15.0)] + ROWS[7:])
        good = (self.previous / "electricity.csv").read_text(encoding="utf-8")
        fresh = (self.data / "population.csv").read_text(encoding="utf-8")
        self.write(self.data, "electricity", [HEADER] + ROWS + [(2024, "DE11", "wind", 1.0)])

        status, findings = self.run_check(True, extra=("--keep-last-good",))

        self.assertOneError(findings, "electricity", "geo")
        self.assertNotEqual(status, 0)
        self.assertEqual((self.data / "electricity.csv").read_text(encoding="utf-8"), good)
        self.assertEqual((self.data / "population.csv").read_text(encoding="utf-8"), fresh)
        report = json.loads((self.data / "_check.json").read_text(encoding="utf-8"))
        self.assertEqual(report["rejected"], ["electricity"])

    def test_keeping_last_good_puts_back_the_previous_status_of_an_indicator_with_an_error(self):
        self.define("population", {"total": "Total"})
        self.write(self.data, "population", [HEADER, (2024, "DE", "total", 84.7)])
        self.write(self.previous, "population", [HEADER, (2023, "DE", "total", 84.4)])
        self.write(self.previous, "electricity", [HEADER] + ROWS)
        old = {"electricity": {"updated": "2026-01-05", "rows": 8, "years": [2023, 2024]},
               "population": {"updated": "2026-01-05", "rows": 1, "years": [2023, 2023]}}
        new = {"electricity": {"updated": "2026-02-02", "rows": 9, "years": [2023, 2024]},
               "population": {"updated": "2026-02-02", "rows": 1, "years": [2024, 2024]}}
        (self.previous / "_status.json").write_text(json.dumps(old), encoding="utf-8")
        (self.data / "_status.json").write_text(json.dumps(new), encoding="utf-8")
        self.write(self.data, "electricity", [HEADER] + ROWS + [(2024, "DE11", "wind", 1.0)])

        self.run_check(True, extra=("--keep-last-good",))

        status = json.loads((self.data / "_status.json").read_text(encoding="utf-8"))
        self.assertEqual(status, {"electricity": old["electricity"], "population": new["population"]})

    def test_keeping_last_good_removes_the_file_of_an_indicator_with_an_error_and_no_previous_file(self):
        self.previous.mkdir()
        self.write(self.data, "electricity", [HEADER] + ROWS + [(2024, "DE11", "wind", 1.0)])
        (self.data / "_status.json").write_text(json.dumps(
            {"electricity": {"updated": "2026-02-02", "rows": 9, "years": [2023, 2024]}}), encoding="utf-8")

        status, findings = self.run_check(True, extra=("--keep-last-good",))

        self.assertOneError(findings, "electricity", "geo")
        self.assertFalse((self.data / "electricity.csv").exists())
        self.assertEqual(json.loads((self.data / "_status.json").read_text(encoding="utf-8")), {})

    def test_keeping_last_good_keeps_the_fetch_error_of_an_indicator_with_an_error(self):
        self.write(self.previous, "electricity", [HEADER] + ROWS)
        old = {"electricity": {"updated": "2026-01-05", "rows": 8, "years": [2023, 2024]}}
        new = {"electricity": {**old["electricity"], "last_error": "GET https://example.org failed"}}
        (self.previous / "_status.json").write_text(json.dumps(old), encoding="utf-8")
        (self.data / "_status.json").write_text(json.dumps(new), encoding="utf-8")

        self.run_check(True, extra=("--keep-last-good", "--fail", "electricity"))

        self.assertEqual(json.loads((self.data / "_status.json").read_text(encoding="utf-8")), new)


if __name__ == "__main__":
    unittest.main()
