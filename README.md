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
pipeline/alarm.py   opens, updates or closes the GitHub issue about a refresh's problems
pipeline/reference_figures.json  official figures, with citations, the data must match
data/               tidy CSVs: year, geo (NUTS code), series, value  (+ _status.json)
site/build.ts       generates the static site → dist/  (no framework)
site/assets/        chart rendering (Observable Plot, chart.ts), styles
test/               browser tests (Playwright + node:test)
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
python3 pipeline/check.py --data <dir> --indicators <dir> --references <file> --previous <dir>
```

The data check reads every indicator in `indicators/` and its CSV in `data/`,
and reports what is wrong with it, indicator by indicator. Each finding has a
severity (`error` or `warning`), a check name and a message. The command prints
the report, writes it as JSON to `data/_check.json` (next to `_status.json`),
and exits with status 1 if there is any error. It runs the same locally and in
CI, where every pull request is checked against its base branch's `data/`
(`.github/workflows/pr.yml`).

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
row-count check and the jump check are skipped. To compare against the last commit:

```bash
mkdir -p /tmp/previous && git archive HEAD data | tar -x -C /tmp/previous
python3 pipeline/check.py --previous /tmp/previous/data
```

### Stale data

An indicator whose newest year is too old gets a `warning` with the check name
`stale`: its source may have stopped publishing, or moved. A warning doesn't
change the exit status, and the new data isn't rejected. The limit is 2 years:
in 2027, data that ends in 2024 is stale and data that ends in 2025 isn't. If a
source normally takes longer, set `"max_lag_years"` in the indicator (a whole
number, 0 or more; the build stops on anything else). Look up when the source
publishes and set no more than that needs, since a limit that is too long hides
a dead source. The reasons for the current ones are in
[docs/DATA_SOURCES.md](docs/DATA_SOURCES.md#publication-delays).

The current year comes from the clock; `--year 2027` checks as if it were 2027.

### Jumps

A change of more than 50 % between two neighbouring values of a series, in one
`geo` and relative to the earlier value, is a jump. A jump that the new data has
and the data in `--previous` didn't gets a `warning` with the check name `jump`:
the change may be real, the source may have changed its method, or the data may
be wrong. That covers a new
year, and an old year the source has revised. Jumps that were already published
aren't reported again. Neighbouring means next to each other in the data, so
elections four years apart are compared too. A change from 0 is skipped.

Look at the source first. If it changed its method or definition, add a *break*
note for the later year, which stops the warning. If the series simply moves
that much, set `"max_jump_percent"` in the indicator (a positive number, e.g.
`80`; the build stops on anything else) and give the reason in the commit.

In `_check.json`, a jump finding also has `geo`, `series`, `years` (the two
years) and `values` (their values). With the indicator, the first three say
which jump it is; a later revision can change the values.

### Reference figures

The structure checks compare our data with itself. The reference figures
compare it with the outside world: `pipeline/reference_figures.json` lists a few
official figures, each with a citation, and the data must match each one within
its tolerance. A mismatch is an error with the check name `reference-figure`.
So is a figure the data can't be checked against, because its indicator isn't
defined or its year, `geo` or series has no row: an error and not a warning,
because a figure that quietly stops being checked protects nothing. An
indicator whose CSV already fails a structure check isn't compared.

Each entry looks like this:

```json
{
  "indicator": "inflation", "geo": "DE", "series": "CP00", "year": 2023,
  "value": 6.0, "tolerance": 0.05,
  "citation": "https://www.destatis.de/DE/Presse/Pressemitteilungen/2024/01/PD24_020_611.html",
  "cited": "Destatis press release 020 of 16 January 2024: HICP, +6.0 % in the annual average 2023"
}
```

To add one:

- Take the figure from an official publication (a Destatis press release, the
  Bundeswahlleiterin's results, an official table), never from our own data or
  from the source the indicator downloads. Prefer figures that are rarely
  revised: final election results, final counts, past years' price indices.
- Make sure it measures the same thing as the indicator (for example the
  harmonised index, not the national CPI; gross, not net, electricity
  generation). Say in `cited` exactly what was cited, and why the tolerance is
  as wide as it is if it isn't just rounding.
- Set `tolerance` in the indicator's unit: half the last published digit for a
  figure that should match exactly, wider where the source and the publication
  measure slightly differently.
- Run `npm run check` and confirm the real `data/` passes.

Each figure is a promise to recheck it when its source revises (for example
Destatis revising population after a census). When a refresh breaks one, first
find out whether our data or the official figure changed; if the publication
was revised, update the entry and its citation.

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
`python3`, standard library only). They check what the pipeline writes for an
indicator from stubbed source answers, what the data check reports for small
fixture folders, what the refresh alarm does after a refresh (against a small
fake GitHub on localhost), and what the Destatis probe prints from stubbed GENESIS answers,
since no reader sees those steps directly. They need no network or credentials.
To run only those: `python3 -m unittest discover -s pipeline -p "test_*.py"`.

The browser tests live in `test/`; `test/harness.ts` has the helpers (`buildSite`, `serve`,
`open`), and `test/fixtures/` holds small indicator definitions and data for
cases the real data can't show. To build from other locations yourself:
`node site/build.ts --indicators <dir> --data <dir> --out <dir>`.

If Playwright's own Chromium isn't installed, the tests fall back to a shared one
at `$PLAYWRIGHT_BROWSERS_PATH/chromium` (as in cloud sessions), which may be built
for a slightly older Playwright version.

## 🚀 Publishing

`.github/workflows/site.yml` refreshes the data every Monday, commits any
changes and deploys `dist/` to GitHub Pages at
<https://deutschland-nach-zahlen.de/>. You can also start it manually
from the Actions tab. To turn on GitHub Pages, go to repository **Settings → Pages →
Source: GitHub Actions**.

A refresh runs in three steps: fetch, data check, publish. Only checked data
is published:

- An indicator whose fetch fails keeps its last committed CSV. The error is
  recorded as `last_error` in `data/_status.json`, and the fetch step shows as
  failed.
- An indicator with a check error is rejected: the check runs with
  `--keep-last-good`, which puts back its last committed CSV and status entry.
  The findings and the rejected indicators are in `data/_check.json`, and in the
  run's summary; the check step shows as failed.
- The other indicators are still committed and deployed.
- If the check doesn't finish (it crashed, or `fail_indicator` names no
  indicator), the run stops and publishes nothing.

To try out the reject path without bad data, start the workflow manually with
**fail_indicator** set to an indicator id: the check fails that indicator on
purpose (check name `on-purpose`), and its file stays as it was. Locally:

```bash
mkdir -p /tmp/previous && git archive HEAD data | tar -x -C /tmp/previous
python3 pipeline/check.py --previous /tmp/previous/data --keep-last-good --fail population
```

### Refresh alarm

When a refresh, weekly or started manually, has problems, the workflow opens one
issue, "Refresh problems", labelled `refresh-alarm` (`pipeline/alarm.py`; the
label is created if it is missing). A push to `main` doesn't touch it. Problems are:

- a fetch failure of this refresh,
- every finding of the data check, errors and warnings,
- a fetch or a data check that didn't finish.

The issue lists each problem's indicator, source, check and message, and links
the run. The next refresh with problems replaces the text of the open issue; the
next clean one closes it with a comment that links the clean run. A closed alarm
is never reopened: new problems open a new issue. The workflow only uses issues
it opened itself, whatever their label.

**Jumps wait for a person.** The data check reports a jump only in the refresh
that brings it in, so the open alarm keeps it, in the section "Jumps from earlier
refreshes" with a link to its run, and a clean refresh doesn't close the alarm.
Look at the jumps (see [Jumps](#jumps)), then close the issue yourself. The
exception is a jump in rejected data: it wasn't published, so the next refresh
reports it again by itself, and the alarm lists it only for the run it was found
in. The jumps are kept in the issue's text, in an HTML comment
(`refresh-alarm-jumps`); leave that line in. If it is lost, the alarm says that
jumps may be missing and stays open until you close it. Write your notes as
comments on the issue: a later refresh replaces its text, but not the comments.

The issue is public. Anything in a message that looks like a credential is
replaced by `[removed]`, and messages are shown as code, so they can't mention
people or break the table. A long list is cut to what an issue can hold.

If the alarm step itself fails, it shows as failed in the run, and the data is
still published. Read that run's summary then: a jump it brought in isn't
reported again.

To check the alarm once after a change to it, from the **Actions** tab:

1. Start the workflow with **fail_indicator** set to an indicator id, for example
   `gdp-per-capita`. It opens "Refresh problems" with an `on-purpose` row for that
   indicator, or updates the alarm that is already open. The run's summary shows
   the same error, and the refresh's data commit doesn't change that indicator's
   CSV or its entry in `data/_status.json`.
2. Start it again with **fail_indicator** empty. It closes the issue with a
   comment linking this run. If the issue stays open instead, its text says why:
   a real problem, or a jump that waits for you.

`.github/workflows/pr.yml` guards every pull request. Its job `check` runs the
data check against the base branch, `npm run typecheck` and `npm test`; `main`
requires it to pass (see [docs/BRANCH_PROTECTION.md](docs/BRANCH_PROTECTION.md)).
Its job `screenshots` takes full-page screenshots of every topic page and
single-chart page, in both languages at 390 and 1280 px, of the base branch and
of the pull request. It lists the pages that look different in the run's summary
and uploads the screenshots and diffs as the artifact `screenshots`. It is for
information only: a pull request may change a page's look on purpose. Locally:

```bash
node site/build.ts --out /tmp/site-a       # on one commit
node site/build.ts --out /tmp/site-b       # on the other
node test/screenshots.ts shoot /tmp/site-a /tmp/shots/base
node test/screenshots.ts shoot /tmp/site-b /tmp/shots/head
node test/screenshots.ts compare /tmp/shots/base /tmp/shots/head /tmp/shots/diff
```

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
