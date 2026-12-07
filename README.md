<p align="center">
  <a href="https://deutschland-nach-zahlen.de/">
    <img src="docs/images/banner.svg" alt="Germany by Numbers / Deutschland nach Zahlen" width="100%">
  </a>
</p>

<h3 align="center">
  👉 <a href="https://deutschland-nach-zahlen.de/">deutschland-nach-zahlen.de</a> 👈
</h3>

<p align="center">
  <a href="https://deutschland-nach-zahlen.de/en/">🇬🇧 English</a> ·
  <a href="https://deutschland-nach-zahlen.de/de/">🇩🇪 Deutsch</a>
</p>

<p align="center">
  <a href="https://deutschland-nach-zahlen.de/"><img alt="Website" src="https://img.shields.io/badge/website-live-1baf7a?style=for-the-badge&logo=githubpages&logoColor=white"></a>
  <a href="https://github.com/andreasadl-oss/germany-by-numbers/actions/workflows/site.yml"><img alt="Data refresh" src="https://img.shields.io/github/actions/workflow/status/andreasadl-oss/germany-by-numbers/site.yml?branch=main&style=for-the-badge&label=weekly%20data%20refresh&color=2a78d6"></a>
  <a href="https://creativecommons.org/licenses/by/4.0/"><img alt="Charts: CC BY 4.0" src="https://img.shields.io/badge/charts-CC%20BY%204.0-eda100?style=for-the-badge"></a>
  <a href="LICENSE"><img alt="Code: MIT" src="https://img.shields.io/badge/code-MIT-6250d6?style=for-the-badge"></a>
</p>

Open, reliable data about Germany, free for everyone. The charts cover the
economy, public finances, population, health, energy, climate, crime and
education, for Germany as a whole and for the 16 Länder. The site is in
German and English, and every number comes straight from an official source.

<p align="center">
  <a href="https://deutschland-nach-zahlen.de/en/energy/">
    <img src="docs/images/electricity-mix.png" alt="Chart: more wind and solar power, less coal and no more nuclear" width="100%">
  </a>
</p>

<table>
  <tr>
    <td width="50%"><a href="https://deutschland-nach-zahlen.de/en/public-life/"><img src="docs/images/bundestag-second-votes.png" alt="Chart: CDU/CSU and SPD win a much smaller combined share of the vote than in the 1990s"></a></td>
    <td width="50%"><a href="https://deutschland-nach-zahlen.de/en/society/"><img src="docs/images/life-expectancy.png" alt="Chart: life expectancy has risen markedly since 1991, but has barely improved since around 2010"></a></td>
  </tr>
</table>

## 🗂️ What's inside

| | Topic | Charts |
|---|---|---|
| 💶 | [Economy, tax & spending](https://deutschland-nach-zahlen.de/en/economy/) | GDP, inflation, unemployment, public revenue, spending and debt |
| 👪 | [People, health & society](https://deutschland-nach-zahlen.de/en/society/) | Population, births and deaths, migration, life expectancy, causes of death, poverty risk, house prices |
| ⚡ | [Energy & climate](https://deutschland-nach-zahlen.de/en/energy/) | Electricity mix, renewables, energy use, CO₂ and greenhouse gases |
| 🗳️ | [Elections, crime & education](https://deutschland-nach-zahlen.de/en/public-life/) | Bundestag results and turnout, recorded crime, homicide, education |

Every chart can be shown as a table and downloaded as PNG, SVG or CSV, or
embedded in another page. Sources and licences:
[data sources](https://deutschland-nach-zahlen.de/en/sources/).

## 🛠️ How it works

```
indicators/*.json   what to show: titles (DE/EN), chart type, source, how to fetch it
pipeline/fetch.py   downloads each indicator from its official source → data/<id>.csv
pipeline/check.py   checks the CSVs in data/ before they are published (+ _check.json)
data/               tidy CSVs: year, geo (NUTS code), series, value  (+ _status.json)
site/build.ts       generates the static site → dist/  (no framework)
site/assets/        chart rendering (Observable Plot, chart.ts), styles
test/               browser tests (Playwright + node:test); test_*.py: Destatis probe (unittest)
docs/DATA_SOURCES.md  which source is used for what, licences, status, roadmap
```

To add a chart, add an entry to `indicators/<topic>.json`, then run the pipeline
and the build.

To mark a year on a chart, add a `notes` list to the indicator:

```json
"notes": [
  { "year": 2011, "kind": "break", "text": { "de": "…", "en": "…" } },
  { "year": 2020, "to_year": 2021, "kind": "event", "text": { "de": "…", "en": "…" } },
  { "year": 2006, "kind": "data", "text": { "de": "…", "en": "…" } }
]
```

A `break` means the source changed its method or definition (a dashed line); an
`event` means something really happened (a solid line, or a shaded band with
`to_year`); a `data` note means the source's figure for that year is counted
differently from the rest of the series or from its other publications (a dotted
line), e.g. a value before a deduction that every other year is after. Keep each text to one short line, and check it against the source's
own metadata. The build stops if a note lacks a language, has another kind, or
falls outside the indicator's data years. Notes work on charts with a year
axis (`line`, `area`, `bar-time`), not on `bar-latest`.

`line` and `bar-time` charts start their y-axis at zero, so a reader can judge
size at a glance. To zoom an indicator to its data range instead, add
`"baseline": "data"` (the default is `"zero"`). Use it only where the level is
near-constant and the change is the story, such as population. The build stops
on any other baseline value. Area charts
always start at zero and ignore the field. Stacked shares in % run to 100 only
when the series add up to about 100 % (a yearly total of at least 95 %);
otherwise the axis ends at the first tick above the largest total.

To link a chart to related ones, add `"see_also": ["<indicator id>", …]`. The
card then shows a "See also" line under its subtitle. Use it where a title or
subtitle points to a claim another chart shows. The build stops if an id is
not an indicator with data.

To shade and name the gap between two series of a `line` chart, add a band:

```json
"band": { "from": "co2_per_capita", "to": "consumption_co2_per_capita", "label": { "de": "Netto-Importe", "en": "Net imported emissions" } }
```

The gap (`to` minus `from`) gets its own legend entry, tooltip row and table
column. The build stops if the chart isn't a line, a series is unknown, or the
label lacks a language.

To show a Eurostat series adjusted for inflation as well, add a `deflate` query
for a price index with the same base year to the indicator's `fetch`:

```json
"deflate": { "dataset": "prc_hicp_aind", "filters": { "unit": "INX_A_AVG" }, "series_dim": "coicop", "series_values": ["CP00"], "base_year": 2015 }
```

`base_year` is the year in which the series is 100. The pipeline then writes
each series a second time as `<series>_REAL`: the value divided by that year's
price index, times the price index in the base year, so it stays right if the
price index is rebased. Name it in `series` to chart it. The fetch stops if the
query returns more than one price index, or none for the base year in a geo
the series has (so it works for national series only, as HICP is national).

To draw the same measure from a second Eurostat dataset as a line of its own
(for example, unrevised figures next to revised ones), add an `add_series`
query to the indicator's `fetch`:

```json
"add_series": [{ "dataset": "lfst_r_lfu3rt", "filters": { "unit": "PC" }, "series_dim": "sex", "series_values": ["T"], "as": "T_UNREVISED", "to_year": 2020 }]
```

`as` is the new series' key (label it in `series`), and `to_year`, if given, is
the last year kept. The query uses the indicator's geos. The fetch stops if the
query returns more than one series, or if `as` is missing or already a series.

A `bar-latest` chart whose series are the parts of one whole (they add up to
it, for example with an `other` series computed from the source's total) can
add `"bar_length": "share"` (the default is `"value"`). Each bar's length is
then its share of the whole, in %, and its label and tooltip read
`334.065 · 33,2 %`; the data table keeps the plain values. The build stops on
any other value, on a chart other than `bar-latest`, on shares by Land, and
when the latest year lacks one of the series, since the bars would then no
longer add up to the whole.

On a phone, a bar chart wraps long category names. A word too long for its
line breaks where its series label marks a soft hyphen (`\u00ad`), between the
parts of a compound: `"Behandlungs\u00adkomplikationen"`. Readers never see the
mark. A bar chart's test fails if a word breaks anywhere else, so add a mark
when a new long word needs one.

## 💻 Run locally

```bash
npm install
python3 pipeline/fetch.py        # or: python3 pipeline/fetch.py <indicator-id>
npm run build
npm run serve                    # http://localhost:8080
```

Python needs only the standard library.

## 🔎 Data check

```bash
npm run check                    # or: python3 pipeline/check.py
python3 pipeline/check.py --data <dir> --indicators <dir> --previous <dir>
```

The data check reads every indicator in `indicators/` and its CSV in `data/`,
and reports what is wrong with it, indicator by indicator. Each finding has a
severity (`error` or `warning`), a check name and a message. The command prints
the report, writes it as JSON to `data/_check.json` (next to `_status.json`),
and exits with status 1 if there is any error. It runs the same locally and in
CI.

These structure checks are errors:

| Check | What it means |
|---|---|
| `file` | the indicator has no CSV |
| `columns` | the columns aren't exactly `year, geo, series, value`, or a row has more or fewer fields |
| `geo` | a `geo` is neither `DE` nor a Land code (`DE1`–`DEG`) |
| `undeclared-series` | the CSV has a series the indicator's `series` doesn't declare |
| `missing-series` | a series the indicator declares has no rows |
| `row-count` | the CSV has more than 20 % fewer rows than the file in `--previous` |

`--previous` names a folder with the CSVs as last committed; without it, the
row-count check is skipped. To compare against the last commit:

```bash
mkdir -p /tmp/previous && git archive HEAD data | tar -x -C /tmp/previous
python3 pipeline/check.py --previous /tmp/previous/data
```

## ✅ Tests

```bash
npm run typecheck                 # seconds; no browser
npx playwright install chromium   # once; cloud sessions already have a browser
npm test
```

`npm run typecheck` runs the TypeScript compiler over the site's code in strict
mode, without writing any files. The site generator, the chart script and the
browser tests are all TypeScript: Node runs the generator and the tests as they
are, and the build strips the chart script's types into `assets/chart.js`. The
shared shapes (an indicator, a note, a data row, a chart spec) are in
`site/types.ts`, and the chart script's page globals in `site/globals.d.ts`.
See [ADR 0002](docs/adr/0002-typescript-without-a-bundler.md).

`npm test` builds the site into a temporary folder, serves it and opens pages
in headless Chromium at a phone width (390 px) and a desktop width (1280 px).
Tests check only what a reader sees: page text, chart labels and element boxes.
`npm test` also runs the data pipeline's own tests (`pipeline/test_*.py`, with
`python3`). They check what the pipeline writes for an indicator from stubbed
source answers, and what the data check reports for small fixture folders,
since no reader sees that step directly. To run only those:
`python3 -m unittest discover -s pipeline -p "test_*.py"`.
They live in `test/`; `test/harness.ts` has the helpers (`buildSite`, `serve`,
`open`), and `test/fixtures/` holds small indicator definitions and data for
cases the real data can't show. To build from other locations yourself:
`node site/build.ts --indicators <dir> --data <dir> --out <dir>`.

If Playwright's own Chromium isn't installed, the tests fall back to a shared one
at `$PLAYWRIGHT_BROWSERS_PATH/chromium` (as in cloud sessions), which may be built
for a slightly older Playwright version.

The site tests above check only what a reader sees. The Destatis probe
(`pipeline/destatis_probe.py`) has its own standard-library Python tests, which
call its functions directly and need no network or credentials. CI runs them
in a separate job that does not hold back the refresh or the site:

```bash
python3 -m unittest discover -s test -p "test_*.py"
```

## 🚀 Publishing

`.github/workflows/site.yml` refreshes the data every Monday, commits any
changes and deploys `dist/` to GitHub Pages at
<https://deutschland-nach-zahlen.de/>. You can also start it manually
from the Actions tab. To turn on GitHub Pages, go to repository **Settings → Pages →
Source: GitHub Actions**.

## 📜 Licence

- **Charts and text:** [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
  Credit "Germany by Numbers" and the original source.
- **Code:** [MIT](LICENSE).
- **Data:** belongs to its publishers and stays under their licences (Eurostat
  and Our World in Data: CC BY 4.0; Destatis and the Bundeswahlleiterin:
  Datenlizenz Deutschland – Namensnennung 2.0; some OWID energy data comes from third parties such as the
  Energy Institute, with their own terms). Every chart names its source; see
  [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md).

## 💛 Thanks

- **Hannah Ritchie**, whose *UK by Numbers* inspired this project. This is an
  independent project and is not affiliated with her.
- Built with help from **Claude** (Anthropic). The numbers are not generated by
  AI; the pipeline downloads them from the official sources.
