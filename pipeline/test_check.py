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
        self.indicators.mkdir()
        self.define("electricity", {"wind": "Wind", "solar": "Solar"})
        self.write(self.data, "electricity", [HEADER] + ROWS)

    # ---------------------------------------------------------------- fixtures

    def define(self, ind_id: str, series: dict) -> None:
        topic = {"topic": {"id": "energy"}, "indicators": [{"id": ind_id, "series": {
            key: {"de": label, "en": label} for key, label in series.items()}}]}
        (self.indicators / f"{ind_id}.json").write_text(json.dumps(topic), encoding="utf-8")

    def write(self, folder: Path, ind_id: str, rows: list) -> None:
        folder.mkdir(exist_ok=True)
        with open(folder / f"{ind_id}.csv", "w", newline="", encoding="utf-8") as f:
            csv.writer(f).writerows(rows)

    def run_check(self, previous: bool = False) -> tuple[int, list[dict]]:
        args = [sys.executable, str(CHECK), "--data", str(self.data), "--indicators", str(self.indicators)]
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


if __name__ == "__main__":
    unittest.main()
