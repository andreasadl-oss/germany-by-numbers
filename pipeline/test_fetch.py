"""Tests for pipeline/fetch.py, run by `npm test` (test/pipeline.test.ts).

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
    return jsonstat_geos(series_dim, {(y, geo, s): v for (y, s), v in values.items()})


def jsonstat_geos(series_dim: str, values: dict) -> bytes:
    """A JSON-stat 2.0 document for several geos: values maps (year, geo, series) -> value."""
    dims = ["geo", series_dim, "time"]
    cats = {"geo": sorted({g for _, g, _ in values}), series_dim: sorted({s for _, _, s in values}),
            "time": sorted({str(y) for y, _, _ in values})}
    flat = {}
    for (y, g, s), v in values.items():
        at = cats["geo"].index(g) * len(cats[series_dim]) + cats[series_dim].index(s)
        flat[str(at * len(cats["time"]) + cats["time"].index(str(y)))] = v
    return json.dumps({
        "id": dims,
        "size": [len(cats[d]) for d in dims],
        "dimension": {d: {"category": {"index": {c: i for i, c in enumerate(cats[d])}}} for d in dims},
        "value": flat,
    }).encode()


class StubbedNetwork(unittest.TestCase):
    """Replaces http_get for each test: a Eurostat query gets self.answers[dataset], unless the test sets another stub."""

    def setUp(self):
        self.addCleanup(setattr, fetch, "http_get", fetch.http_get)
        self.answers = {}
        fetch.http_get = lambda url: self.answers[urllib.parse.urlparse(url).path.rsplit("/", 1)[-1]]


class EurostatDeflate(StubbedNetwork):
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


class EurostatAddSeries(StubbedNetwork):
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


class EurostatComparisonLine(StubbedNetwork):
    """"eu27_as" asks for one line for the EU-27 beside Germany, under a series key of its own."""

    def setUp(self):
        super().setUp()
        self.urls = []

    def answer(self, doc: bytes) -> None:
        def get(url):
            self.urls.append(url)
            return doc
        fetch.http_get = get

    def query(self, series_dim: str = "sex", series: tuple = ("T",), **extra) -> dict:
        return {"fetch": {"type": "eurostat", "dataset": "edat", "filters": {"unit": "PC"},
                          "series_dim": series_dim, "series_values": list(series), **extra}}

    def test_eu27_rows_have_their_own_geo_and_series_whatever_the_series_dimension(self):
        for dim, code in (("sex", "T"), ("isced11", "ED5-8")):
            with self.subTest(series_dim=dim):
                self.answer(jsonstat_geos(dim, {(2001, "DE", code): 12.3, (2002, "DE", code): 12.5,
                                                (2002, "EU27_2020", code): 16.9}))
                rows = fetch.fetch_eurostat(self.query(dim, (code,), eu27_as="EU27"))
                self.assertEqual(sorted(rows), [(2001, "DE", code, 12.3), (2002, "DE", code, 12.5),
                                                (2002, "EU27_2020", "EU27", 16.9)])
                asked = urllib.parse.parse_qs(urllib.parse.urlparse(self.urls[-1]).query)
                self.assertEqual(asked["geo"], ["DE", "EU27_2020"])

    def test_without_the_option_the_request_is_unchanged(self):
        self.answer(jsonstat("sex", {(2002, "T"): 12.5}))
        rows = fetch.fetch_eurostat(self.query())
        self.assertEqual(rows, [(2002, "DE", "T", 12.5)])
        self.assertEqual(self.urls, ["https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/edat"
                                     "?format=JSON&lang=EN&geo=DE&unit=PC&sex=T"])

    def test_stops_when_the_key_is_empty_or_already_a_series(self):
        self.answer(jsonstat_geos("sex", {(2002, "DE", "T"): 12.5, (2002, "EU27_2020", "T"): 16.9}))
        for name in ("", "T", True):
            with self.subTest(name=name), self.assertRaisesRegex(RuntimeError, "eu27_as: must name a new series"):
                fetch.fetch_eurostat(self.query(eu27_as=name))

    def test_stops_when_the_query_asks_for_more_than_one_series(self):
        self.answer(jsonstat_geos("sex", {(2002, "DE", "F"): 12.5, (2002, "DE", "M"): 12.6}))
        with self.assertRaisesRegex(RuntimeError, "eu27_as: the query must ask for one series"):
            fetch.fetch_eurostat(self.query(series=("F", "M"), eu27_as="EU27"))


class BundestagTurnoutGroups(StubbedNetwork):
    EAST = ["DE4", "DE8"]
    WEST = ["DE1", "DE5"]

    def setUp(self):
        super().setUp()
        fetch.http_get = lambda url: self.table
        fetch._bwl_cache.clear()
        self.addCleanup(fetch._bwl_cache.clear)

    def results(self, counts: dict) -> bytes:
        """The Bundeswahlleiterin's table for 2025: counts maps Land name -> (eligible, voters); any other is "–"."""
        lands = list(fetch.LAND_CODES)
        lines = [["Merkmal/Partei", "Jahr", ""] + lands, ["", "", ""] + ["Zweitstimmen"] * 17, ["", "", ""] + ["Anzahl"] * 17]
        for i, label in enumerate(["Wahlberechtigte", "Wählende"]):
            lines.append([label, "2025", ""] + [str(counts[land][i]) if land in counts else "–" for land in lands])
        return "\n".join(";".join(line) for line in lines).encode()

    def turnout(self, **extra):
        return {"series": {}, "fetch": {"type": "bundeswahlleiterin", "url": "results.csv", "measure": "turnout",
                                        "from_year": 1990, "groups": {"west": self.WEST, "east": self.EAST}, **extra}}

    # Berlin is large and has a turnout of 10 %, so it would show in either group.
    COUNTS = {"Deutschland": (3000, 1510), "Berlin": (1000, 100),
              "Baden-Württemberg": (900, 810), "Bremen": (100, 50),
              "Brandenburg": (800, 480), "Mecklenburg-Vorpommern": (200, 70)}

    def test_groups_are_weighted_by_electorate_and_leave_out_berlin(self):
        self.table = self.results(self.COUNTS)
        rows = {(y, g, s): round(v, 6) for y, g, s, v in fetch.fetch_bundeswahlleiterin(self.turnout())}
        # West 860 of 1000 (its Länder average 70 %), East 550 of 1000 (47.5 %).
        self.assertEqual(rows, {(2025, "DE", "turnout"): 50.333333, (2025, "DE", "west"): 86.0, (2025, "DE", "east"): 55.0})

    def test_stops_when_a_land_of_a_group_has_no_result(self):
        self.table = self.results({land: c for land, c in self.COUNTS.items() if land != "Bremen"})
        with self.assertRaisesRegex(RuntimeError, "west.*2025.*DE5"):
            fetch.fetch_bundeswahlleiterin(self.turnout())

    def test_stops_when_groups_come_with_another_measure(self):
        self.table = self.results(self.COUNTS)
        ind = self.turnout(measure="second_vote_share", parties={})
        with self.assertRaisesRegex(RuntimeError, "groups: only for the turnout measure, got 'second_vote_share'"):
            fetch.fetch_bundeswahlleiterin(ind)

    def test_stops_when_a_group_key_is_empty_or_already_a_series(self):
        self.table = self.results(self.COUNTS)
        for name in ("", "turnout"):
            with self.subTest(name=name), self.assertRaisesRegex(RuntimeError, "groups: each key must name a new series"):
                fetch.fetch_bundeswahlleiterin(self.turnout(groups={"west": self.WEST, name: self.EAST}))

    def test_the_turnout_chart_asks_for_east_and_west_without_berlin(self):
        ind = next(i for i in fetch.load_indicators(fetch.INDICATORS) if i["id"] == "bundestag-turnout")
        self.assertEqual({k: sorted(v) for k, v in ind["fetch"]["groups"].items()}, {
            "west": ["DE1", "DE2", "DE5", "DE6", "DE7", "DE9", "DEA", "DEB", "DEC", "DEF"],
            "east": ["DE4", "DE8", "DED", "DEE", "DEG"],
        })


if __name__ == "__main__":
    unittest.main()
