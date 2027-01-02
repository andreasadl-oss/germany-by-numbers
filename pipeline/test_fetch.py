"""Tests for pipeline/fetch.py, run by `npm test` (test/pipeline.test.ts).

The network is the only thing stubbed: http_get returns small documents shaped
like the source's answers (JSON-stat for Eurostat, CSV for Our World in Data).
"""

import contextlib
import io
import json
import sys
import tempfile
import unittest
import unittest.mock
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
            "deflate": {"dataset": "prc_hicp_ainr", "filters": {"unit": "INX_A_AVG"},
                        "series_dim": "coicop18", "series_values": ["TOTAL"], "base_year": 2015},
        }}

    def test_adds_an_inflation_adjusted_series_divided_by_the_price_index(self):
        self.answers["prc_hpi_a"] = jsonstat("purchase", {(2015, "TOTAL"): 100.0, (2022, "TOTAL"): 164.1})
        self.answers["prc_hicp_ainr"] = jsonstat("coicop18", {(2015, "TOTAL"): 100.0, (2022, "TOTAL"): 118.0})
        rows = {(y, s): v for y, g, s, v in fetch.fetch_eurostat(self.house_prices())}
        self.assertEqual(rows[(2022, "TOTAL")], 164.1)
        self.assertIn((2022, "TOTAL_REAL"), rows, "an inflation-adjusted series")
        self.assertAlmostEqual(rows[(2022, "TOTAL_REAL")], 139.068, places=3)
        self.assertAlmostEqual(rows[(2015, "TOTAL_REAL")], 100.0)

    def test_leaves_out_years_without_a_price_index(self):
        self.answers["prc_hpi_a"] = jsonstat("purchase", {(2015, "TOTAL"): 100.0, (2026, "TOTAL"): 150.0})
        self.answers["prc_hicp_ainr"] = jsonstat("coicop18", {(2015, "TOTAL"): 100.0})
        rows = {(y, s) for y, g, s, v in fetch.fetch_eurostat(self.house_prices())}
        self.assertEqual(rows, {(2015, "TOTAL"), (2026, "TOTAL"), (2015, "TOTAL_REAL")})

    def test_rebases_a_price_index_with_another_base_year_to_the_series_base_year(self):
        self.answers["prc_hpi_a"] = jsonstat("purchase", {(2015, "TOTAL"): 100.0, (2022, "TOTAL"): 164.1})
        # The same prices as above, expressed as 2025 = 100.
        self.answers["prc_hicp_ainr"] = jsonstat("coicop18", {(2015, "TOTAL"): 80.0, (2022, "TOTAL"): 94.4})
        rows = {(y, s): v for y, g, s, v in fetch.fetch_eurostat(self.house_prices())}
        self.assertAlmostEqual(rows[(2015, "TOTAL_REAL")], 100.0)
        self.assertAlmostEqual(rows[(2022, "TOTAL_REAL")], 139.068, places=3)

    def test_stops_when_the_price_index_lacks_the_base_year(self):
        self.answers["prc_hpi_a"] = jsonstat("purchase", {(2022, "TOTAL"): 164.1})
        self.answers["prc_hicp_ainr"] = jsonstat("coicop18", {(2022, "TOTAL"): 118.0})
        with self.assertRaisesRegex(RuntimeError, "2015"):
            fetch.fetch_eurostat(self.house_prices())

    def test_stops_when_the_price_query_returns_more_than_one_series(self):
        self.answers["prc_hpi_a"] = jsonstat("purchase", {(2015, "TOTAL"): 100.0})
        self.answers["prc_hicp_ainr"] = jsonstat("coicop18", {(2015, "TOTAL"): 100.0, (2015, "FOOD"): 50.0})
        ind = self.house_prices()
        ind["fetch"]["deflate"]["series_values"] = ["TOTAL", "FOOD"]
        with self.assertRaisesRegex(RuntimeError, "one price index"):
            fetch.fetch_eurostat(ind)

    def test_stops_when_the_price_index_has_no_values_for_a_land(self):
        self.answers["prc_hpi_a"] = jsonstat("purchase", {(2015, "TOTAL"): 100.0}, geo="DE1")
        self.answers["prc_hicp_ainr"] = jsonstat("coicop18", {(2015, "TOTAL"): 100.0})
        with self.assertRaisesRegex(RuntimeError, "DE1"):
            fetch.fetch_eurostat(self.house_prices())

    def test_stops_with_a_clear_message_when_base_year_is_missing_or_not_a_year(self):
        self.answers["prc_hpi_a"] = jsonstat("purchase", {(2015, "TOTAL"): 100.0})
        self.answers["prc_hicp_ainr"] = jsonstat("coicop18", {(2015, "TOTAL"): 100.0})
        for base in (None, "2015"):
            ind = self.house_prices()
            if base is None:
                del ind["fetch"]["deflate"]["base_year"]
            else:
                ind["fetch"]["deflate"]["base_year"] = base
            with self.subTest(base_year=base), self.assertRaisesRegex(RuntimeError, "base_year must be a whole year"):
                fetch.fetch_eurostat(ind)


class EurostatAddSeries(unittest.TestCase):
    def setUp(self):
        self.answers = {}
        self.real_get = fetch.http_get
        fetch.http_get = lambda url: self.answers[urllib.parse.urlparse(url).path.rsplit("/", 1)[-1]]

    def tearDown(self):
        fetch.http_get = self.real_get

    def unemployment(self, **extra):
        return {"fetch": {
            "type": "eurostat", "dataset": "une_rt_a", "filters": {"unit": "PC_ACT"},
            "series_dim": "sex", "series_values": ["T"],
            "add_series": [{"dataset": "lfst_r_lfu3rt", "filters": {"unit": "PC"},
                            "series_dim": "sex", "series_values": ["T"], "as": "T_UNREVISED", **extra}],
        }}

    def test_adds_a_series_from_another_dataset_under_its_own_name(self):
        self.answers["une_rt_a"] = jsonstat("sex", {(2009, "T"): 7.3, (2021, "T"): 3.6})
        self.answers["lfst_r_lfu3rt"] = jsonstat("sex", {(2005, "T"): 11.2, (2009, "T"): 7.8})
        rows = {(y, g, s): v for y, g, s, v in fetch.fetch_eurostat(self.unemployment())}
        self.assertEqual(rows, {(2009, "DE", "T"): 7.3, (2021, "DE", "T"): 3.6,
                                (2005, "DE", "T_UNREVISED"): 11.2, (2009, "DE", "T_UNREVISED"): 7.8})

    def test_leaves_out_years_after_to_year(self):
        self.answers["une_rt_a"] = jsonstat("sex", {(2021, "T"): 3.6})
        self.answers["lfst_r_lfu3rt"] = jsonstat("sex", {(2020, "T"): 3.9, (2021, "T"): 3.6})
        rows = {(y, s) for y, g, s, v in fetch.fetch_eurostat(self.unemployment(to_year=2020))}
        self.assertEqual(rows, {(2021, "T"), (2020, "T_UNREVISED")})

    def test_stops_when_the_added_query_returns_more_than_one_series(self):
        self.answers["une_rt_a"] = jsonstat("sex", {(2021, "T"): 3.6})
        self.answers["lfst_r_lfu3rt"] = jsonstat("sex", {(2020, "T"): 3.9, (2020, "F"): 3.5})
        ind = self.unemployment()
        ind["fetch"]["add_series"][0]["series_values"] = ["T", "F"]
        with self.assertRaisesRegex(RuntimeError, "add_series T_UNREVISED: the query must return one series"):
            fetch.fetch_eurostat(ind)

    def test_stops_when_the_name_is_missing_or_already_taken(self):
        self.answers["une_rt_a"] = jsonstat("sex", {(2021, "T"): 3.6})
        self.answers["lfst_r_lfu3rt"] = jsonstat("sex", {(2020, "T"): 3.9})
        for name in (None, "T"):
            ind = self.unemployment()
            if name is None:
                del ind["fetch"]["add_series"][0]["as"]
            else:
                ind["fetch"]["add_series"][0]["as"] = name
            with self.subTest(name=name), self.assertRaisesRegex(RuntimeError, "add_series: \"as\" must name a new series"):
                fetch.fetch_eurostat(ind)


class OurWorldInData(unittest.TestCase):
    """The real indicator definitions against files with Our World in Data's column names."""

    ENERGY_URL = "https://catalog.ourworldindata.org/energy/owid_energy/owid_energy.csv"
    CO2_URL = "https://catalog.ourworldindata.org/emissions/owid_co2/owid_co2.csv"
    # The real column names with made-up values of a realistic size.
    FILES = {
        ENERGY_URL: {
            "wind_electricity_twh": "141.6", "solar_electricity_twh": "74.13", "hydro_electricity_twh": "23.83",
            "bioenergy_electricity_twh": "48", "nuclear_electricity_twh": "0", "gas_electricity_twh": "80",
            "coal_electricity_twh": "105", "oil_electricity_twh": "18.5",
            "other_renewables_excluding_bioenergy_electricity_twh": "0.25",
            "renewables_electricity_share_pct": "58.642", "fossil_fuels_electricity_share_pct": "41.358",
            "nuclear_electricity_share_pct": "0",
            "renewables_energy_share_pct": "15.1", "nuclear_energy_share_pct": "0", "gas_energy_share_pct": "27.1",
            "oil_energy_share_pct": "42.1", "coal_energy_share_pct": "15.7",
        },
        CO2_URL: {
            "co2": "572", "coal_co2": "200", "oil_co2": "210", "gas_co2": "150", "cement_co2": "10",
            "co2_per_capita": "6.8", "consumption_co2_per_capita": "8.4",
        },
    }

    def rows(self, ind_id):
        def get(url):
            values = self.FILES[url]
            header = ["country", "year", "iso_code", *values]
            return "\n".join([",".join(header), ",".join(["Germany", "2024", "DEU", *values.values()]),
                              ",".join(["France", "2024", "FRA", *values.values()])]).encode()

        ind = next(i for i in fetch.load_indicators(fetch.INDICATORS) if i["id"] == ind_id)
        with unittest.mock.patch.object(fetch, "http_get", get), unittest.mock.patch.dict(fetch._owid_cache, clear=True):
            return [(year, geo, ind["series"][s]["en"], value)
                    for year, geo, s, value in fetch.FETCHERS[ind["fetch"]["type"]](ind)]

    def assert_2024(self, ind_id, expected):
        self.assertEqual(self.rows(ind_id), [(2024, "DE", label, value) for label, value in expected.items()])

    def test_electricity_by_source_folds_oil_and_small_renewables_into_other(self):
        self.assert_2024("electricity-mix", {
            "Wind": 141.6, "Solar": 74.13, "Hydropower": 23.83, "Bioenergy": 48, "Nuclear": 0,
            "Other (oil etc.)": 18.75, "Gas": 80, "Coal": 105})

    def test_electricity_shares(self):
        self.assert_2024("renewables-share-electricity", {"Renewables": 58.642, "Fossil fuels": 41.358, "Nuclear": 0})

    def test_primary_energy_is_the_share_of_total_energy_supply(self):
        self.assert_2024("primary-energy-mix", {"Renewables": 15.1, "Nuclear": 0, "Gas": 27.1, "Oil": 42.1, "Coal": 15.7})

    def test_co2_emissions(self):
        self.assert_2024("co2-emissions", {"CO₂ emissions": 572})

    def test_co2_by_fuel(self):
        self.assert_2024("co2-by-fuel", {"Coal": 200, "Oil": 210, "Gas": 150, "Cement": 10})

    def test_co2_per_person(self):
        self.assert_2024("co2-per-capita", {"Territorial": 6.8, "Including imports (consumption-based)": 8.4})


class FetchRun(unittest.TestCase):
    """The exit status and the refresh status file of a whole run, with one stubbed source."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.data = Path(tmp.name) / "data"
        indicators = Path(tmp.name) / "indicators"
        indicators.mkdir()
        (indicators / "t.json").write_text(json.dumps({"topic": {"id": "t"}, "indicators": [
            {"id": "wind", "fetch": {"type": "stub"}}, {"id": "solar", "fetch": {"type": "stub"}}]}))
        self.failing = set()
        for name, value in {"INDICATORS": indicators, "DATA": self.data, "FETCHERS": {"stub": self.fetch_one}}.items():
            patch = unittest.mock.patch.object(fetch, name, value)
            patch.start()
            self.addCleanup(patch.stop)

    def fetch_one(self, ind):
        if ind["id"] in self.failing:
            raise RuntimeError(f"{ind['id']} is down")
        return [(2024, "DE", "x", 1.0)]

    def run_fetch(self):
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            status = fetch.main([])
        return status, json.loads((self.data / "_status.json").read_text())

    def test_a_run_where_a_source_failed_does_not_exit_like_a_crash(self):
        self.failing = {"wind"}
        status, recorded = self.run_fetch()
        self.assertEqual(status, 3)  # Python itself exits with 1 on a crash
        self.assertEqual(recorded["wind"]["last_error"], "wind is down")

    def test_an_error_is_gone_once_the_source_works_again(self):
        self.failing = {"wind"}
        self.run_fetch()
        self.failing = set()
        status, recorded = self.run_fetch()
        self.assertEqual(status, 0)
        self.assertNotIn("last_error", recorded["wind"])


if __name__ == "__main__":
    unittest.main()
