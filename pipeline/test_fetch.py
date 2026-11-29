"""Tests for pipeline/fetch.py, run by `npm test` (test/pipeline.test.mjs).

The network is the only thing stubbed: http_get returns small JSON-stat
documents shaped like Eurostat's answers.
"""

import json
import sys
import unittest
import urllib.parse
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fetch  # noqa: E402


def jsonstat(series_dim: str, values: dict, geo: str = "DE") -> bytes:
    """A JSON-stat 2.0 document for one geo: values maps (year, series) -> value."""
    years = sorted({y for y, _ in values})
    series = sorted({s for _, s in values})
    dims = ["geo", series_dim, "time"]
    cats = {"geo": [geo], series_dim: series, "time": [str(y) for y in years]}
    flat = {}
    for (y, s), v in values.items():
        flat[str(series.index(s) * len(years) + years.index(y))] = v
    return json.dumps({
        "id": dims,
        "size": [len(cats[d]) for d in dims],
        "dimension": {d: {"category": {"index": {c: i for i, c in enumerate(cats[d])}}} for d in dims},
        "value": flat,
    }).encode()


class EurostatDeflate(unittest.TestCase):
    def setUp(self):
        self.answers = {}
        self.real_get = fetch.http_get
        fetch.http_get = lambda url: self.answers[urllib.parse.urlparse(url).path.rsplit("/", 1)[-1]]

    def tearDown(self):
        fetch.http_get = self.real_get

    def house_prices(self):
        return {"fetch": {
            "type": "eurostat", "dataset": "prc_hpi_a", "filters": {"unit": "I15_A_AVG"},
            "series_dim": "purchase", "series_values": ["TOTAL"],
            "deflate": {"dataset": "prc_hicp_aind", "filters": {"unit": "INX_A_AVG"},
                        "series_dim": "coicop", "series_values": ["CP00"], "base_year": 2015},
        }}

    def test_adds_an_inflation_adjusted_series_divided_by_the_price_index(self):
        self.answers["prc_hpi_a"] = jsonstat("purchase", {(2015, "TOTAL"): 100.0, (2022, "TOTAL"): 164.1})
        self.answers["prc_hicp_aind"] = jsonstat("coicop", {(2015, "CP00"): 100.0, (2022, "CP00"): 118.0})
        rows = {(y, s): v for y, g, s, v in fetch.fetch_eurostat(self.house_prices())}
        self.assertEqual(rows[(2022, "TOTAL")], 164.1)
        self.assertIn((2022, "TOTAL_REAL"), rows, "an inflation-adjusted series")
        self.assertAlmostEqual(rows[(2022, "TOTAL_REAL")], 139.068, places=3)
        self.assertAlmostEqual(rows[(2015, "TOTAL_REAL")], 100.0)

    def test_leaves_out_years_without_a_price_index(self):
        self.answers["prc_hpi_a"] = jsonstat("purchase", {(2015, "TOTAL"): 100.0, (2026, "TOTAL"): 150.0})
        self.answers["prc_hicp_aind"] = jsonstat("coicop", {(2015, "CP00"): 100.0})
        rows = {(y, s) for y, g, s, v in fetch.fetch_eurostat(self.house_prices())}
        self.assertEqual(rows, {(2015, "TOTAL"), (2026, "TOTAL"), (2015, "TOTAL_REAL")})

    def test_rebases_a_price_index_with_another_base_year_to_the_series_base_year(self):
        self.answers["prc_hpi_a"] = jsonstat("purchase", {(2015, "TOTAL"): 100.0, (2022, "TOTAL"): 164.1})
        # The same prices as above, expressed as 2025 = 100.
        self.answers["prc_hicp_aind"] = jsonstat("coicop", {(2015, "CP00"): 80.0, (2022, "CP00"): 94.4})
        rows = {(y, s): v for y, g, s, v in fetch.fetch_eurostat(self.house_prices())}
        self.assertAlmostEqual(rows[(2015, "TOTAL_REAL")], 100.0)
        self.assertAlmostEqual(rows[(2022, "TOTAL_REAL")], 139.068, places=3)

    def test_stops_when_the_price_index_lacks_the_base_year(self):
        self.answers["prc_hpi_a"] = jsonstat("purchase", {(2022, "TOTAL"): 164.1})
        self.answers["prc_hicp_aind"] = jsonstat("coicop", {(2022, "CP00"): 118.0})
        with self.assertRaisesRegex(RuntimeError, "2015"):
            fetch.fetch_eurostat(self.house_prices())

    def test_stops_when_the_price_query_returns_more_than_one_series(self):
        self.answers["prc_hpi_a"] = jsonstat("purchase", {(2015, "TOTAL"): 100.0})
        self.answers["prc_hicp_aind"] = jsonstat("coicop", {(2015, "CP00"): 100.0, (2015, "FOOD"): 50.0})
        ind = self.house_prices()
        ind["fetch"]["deflate"]["series_values"] = ["CP00", "FOOD"]
        with self.assertRaisesRegex(RuntimeError, "one price index"):
            fetch.fetch_eurostat(ind)

    def test_stops_when_the_price_index_has_no_values_for_a_land(self):
        self.answers["prc_hpi_a"] = jsonstat("purchase", {(2015, "TOTAL"): 100.0}, geo="DE1")
        self.answers["prc_hicp_aind"] = jsonstat("coicop", {(2015, "CP00"): 100.0})
        with self.assertRaisesRegex(RuntimeError, "DE1"):
            fetch.fetch_eurostat(self.house_prices())

    def test_stops_with_a_clear_message_when_base_year_is_missing_or_not_a_year(self):
        self.answers["prc_hpi_a"] = jsonstat("purchase", {(2015, "TOTAL"): 100.0})
        self.answers["prc_hicp_aind"] = jsonstat("coicop", {(2015, "CP00"): 100.0})
        for base in (None, "2015"):
            ind = self.house_prices()
            if base is None:
                del ind["fetch"]["deflate"]["base_year"]
            else:
                ind["fetch"]["deflate"]["base_year"] = base
            with self.subTest(base_year=base), self.assertRaisesRegex(RuntimeError, "base_year must be a whole year"):
                fetch.fetch_eurostat(ind)


if __name__ == "__main__":
    unittest.main()
