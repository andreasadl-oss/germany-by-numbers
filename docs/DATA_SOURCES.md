# Data sources: where Germany's numbers come from

This file maps each topic to the best public source, says how we fetch it, and
records what has been verified. Use it to decide what to add next.

**Status key:** ✅ fetched and charted · 🟡 wired in the pipeline, not yet run
(the dataset code and filters still need checking against the live API) · 📋
planned, no fetcher yet.

> Eurostat data is refreshed by the GitHub Actions workflow. A cloud session
> can fetch it too if its network settings allow `ec.europa.eu`. Failures and
> their API error messages are recorded in `data/_status.json`. Eurostat's
> national series start in 1991 because its "DE" means West Germany before
> then (see `docs/adr/0001-unified-germany-only.md`).
> The exception is greenhouse gases (`env_air_gge`), which starts in 1990: it
> republishes Germany's UNFCCC inventory, whose 1990 base year covers unified Germany.

## Principles

1. **Official first.** Destatis, Eurostat (which republishes Destatis data in a
   harmonised, easy-to-query form), federal agencies. Curated aggregators (Our
   World in Data) only when they add real value, e.g. long energy series.
2. **Licence must allow reuse.** Our charts are CC BY 4.0; the data stays under
   each source's licence. Sources below all permit reuse with attribution.
3. **Same geography codes everywhere.** `DE` for Germany, NUTS 1 `DE1`–`DEG`
   for the 16 Länder. Kreise (NUTS 3) and Gemeinden (AGS) fit in the same
   `geo` column later.
4. **Automated.** Every chart is fetched by `pipeline/fetch.py`. Nothing is
   typed in by hand.

## Sources by organisation

| Source | What it has | Access | Licence | Status |
|---|---|---|---|---|
| **Eurostat** | Harmonised German data on GDP, prices, labour, public finances (COFOG), population, health, poverty (EU-SILC), crime, education, emissions. National + Länder (NUTS 1/2) + Kreise (NUTS 3) for some series | Open REST API, JSON-stat, no key | Free reuse with attribution (CC BY 4.0) | ✅ 23 indicators |
| **Our World in Data** (GitHub) | Energy mix and CO₂ series from 1950 (Ember, Energy Institute, Global Carbon Budget) | CSV on GitHub, no key | CC BY 4.0 (OWID); underlying third-party data have their own terms, credited on each chart | ✅ 6 indicators |
| **Destatis GENESIS-Online** | The primary source for nearly everything German: public finances, tax revenue by tax (Kassenmäßige Steuereinnahmen), causes of death, Mikrozensus, housing, wages (Verdiensterhebung), Länder and Kreis data | REST API `genesis.destatis.de/genesisWS/rest/2020`; needs a free account/API token | Datenlizenz Deutschland – Namensnennung 2.0 (dl-de/by-2-0) | 🟡 2 indicators wired; connected via `DESTATIS_TOKEN` (see `docs/DESTATIS_SETUP.md`) |
| **Regionalstatistik.de** (Statistische Ämter des Bundes und der Länder) | Same GENESIS engine, for Kreise and Gemeinden: the source for a "look up your Kreis" feature | Same API as GENESIS; free account | dl-de/by-2-0 | 📋 for v2 |
| **Bundeswahlleiterin** | Bundestag and European election results by Land and Wahlkreis. One table holds every Bundestag result since 1949 by Land (`btw_ab49_datenbank_ergebnisse.csv`) | CSV downloads, no key. The file URL contains an ID that changes when the table is republished (after each election): update `fetch.url` in `indicators/public-life.json` then | dl-de/by-2-0 | ✅ 3 indicators |
| **Bundeskriminalamt – PKS** | Polizeiliche Kriminalstatistik: all recorded offences by type and Land, back to 1987 | Yearly CSV/Excel tables | Free reuse with attribution | 📋 (Eurostat covers headline categories for now) |
| **SMARD (Bundesnetzagentur)** / **Energy-Charts (Fraunhofer ISE)** | Hourly/daily electricity generation, prices, imports | Open JSON APIs | CC BY 4.0 | 📋 (for monthly/real-time energy charts) |
| **Umweltbundesamt** | Official GHG inventory by sector (Klimaschutzgesetz sectors), air quality | Excel/CSV downloads | dl-de/by-2-0 | 📋 (Eurostat env_air_gge used meanwhile) |
| **Deutsche Bundesbank** | Interest rates, government debt, household wealth | Open SDMX API, no key | Free reuse with attribution | 📋 |
| **Bundesagentur für Arbeit** | Registered unemployment (SGB II/III), Bürgergeld recipients, by Kreis, monthly | Excel downloads; some APIs | Free reuse with attribution | 📋 |
| **Deutscher Wetterdienst** | Temperature and rainfall since 1881, by Land | Open data server (CSV) | CC BY 4.0 | 📋 |
| **Kraftfahrt-Bundesamt** | Car fleet and new registrations by fuel (EVs) | Excel downloads | Free reuse with attribution | 📋 |
| **GBE-Bund (RKI/Destatis)** | Health reporting: causes of death, hospital data | Web tables | dl-de/by-2-0 | 📋 |

## Indicator list

The machine-readable list lives in `indicators/*.json`. Each entry carries its
titles (DE/EN), chart type, source and fetch specification.

| Topic | Indicator | Source dataset | Geography | Status |
|---|---|---|---|---|
| Economy | GDP per person (real) | Eurostat `nama_10_pc` | DE | ✅ |
| Economy | GDP per person by Land | Eurostat `nama_10r_2gdp` | Länder | ✅ |
| Economy | Inflation (HICP) | Eurostat `prc_hicp_ainr` | DE | ✅ |
| Economy | Unemployment rate | Eurostat `une_rt_a` | DE | ✅ |
| Economy | Unemployment by Land | Eurostat `lfst_r_lfu3rt` | Länder | ✅ |
| Economy | Government spending by function (COFOG) | Eurostat `gov_10a_exp` | DE | ✅ |
| Economy | Government revenue vs. spending | Eurostat `gov_10a_main` | DE | ✅ |
| Economy | Tax revenue by type | Eurostat `gov_10a_taxag` | DE | ✅ |
| Economy | Tax revenue by individual tax | Destatis `71211-0001` | DE | 🟡 |
| Economy | Government debt | Eurostat `gov_10dd_edpt1` | DE | ✅ |
| Society | Population | Eurostat `demo_gind` | DE | ✅ |
| Society | Population change: natural change and net migration | Eurostat `demo_gind` | DE | ✅ |
| Society | Population by Land | Eurostat `demo_r_d2jan` | Länder | ✅ |
| Society | Births and deaths | Eurostat `demo_gind` | DE | ✅ |
| Society | Net migration | Eurostat `demo_gind` | DE | ✅ |
| Society | Life expectancy by sex | Eurostat `demo_mlexpec` | DE | ✅ |
| Society | Life expectancy by Land | Eurostat `demo_r_mlifexp` | Länder | ✅ |
| Society | Causes of death | Destatis `23211-0001` | DE | 🟡 |
| Society | At-risk-of-poverty rate | Eurostat `ilc_li02` | DE | ✅ |
| Society | House prices, nominal and adjusted for inflation | Eurostat `prc_hpi_a`, divided by HICP `prc_hicp_ainr` | DE | ✅ |
| Energy | Electricity generation by source | OWID energy-data | DE | ✅ |
| Energy | Renewable share of electricity | OWID energy-data | DE | ✅ |
| Energy | Primary energy by source | OWID energy-data | DE | ✅ |
| Energy | CO₂ emissions | OWID co2-data | DE | ✅ |
| Energy | CO₂ by fuel | OWID co2-data | DE | ✅ |
| Energy | CO₂ per person, territorial vs. consumption | OWID co2-data | DE | ✅ |
| Energy | GHG emissions by sector | Eurostat `env_air_gge` | DE | ✅ |
| Public life | Bundestag second votes by party, 1990–2025 | Bundeswahlleiterin, results since 1949 | DE | ✅ |
| Public life | Bundestag turnout, 1990–2025 | Bundeswahlleiterin, results since 1949 | DE | ✅ |
| Public life | Bundestag turnout by Land (latest election) | Bundeswahlleiterin, results since 1949 | Länder | ✅ |
| Public life | Intentional homicide rate | Eurostat `crim_off_cat` | DE | ✅ |
| Public life | Recorded burglary, theft, robbery | Eurostat `crim_off_cat` | DE | ✅ |
| Public life | Tertiary attainment, 25–34 | Eurostat `edat_lfse_03` | DE | ✅ |
| Public life | Early school leavers | Eurostat `edat_lfse_14` | DE | ✅ |

## Publication delays

The data check warns when an indicator's newest year is more than 2 years
behind the current one. These indicators set a longer `max_lag_years`. Data
published 14 to 18 months after its year is 3 years behind each January, until
that year's release. The dates are from Eurostat's metadata and its catalogue,
read in December 2026.

| Indicators | `max_lag_years` | Why |
|---|---|---|
| `gdp-per-capita-laender` | 3 | `nama_10r_2gdp` is released once a year, in the first half of February; 2024 came out on 10 February 2026 |
| `government-spending-by-function` | 3 | `gov_10a_exp` is released about 14 months after the year, in February. Some countries send a year earlier; in December 2026 Germany's 2025 wasn't there yet |
| `ghg-by-sector` | 3 | The European Environment Agency publishes the inventory in May, two years after its year, and Eurostat (`env_air_gge`) shortly after; 2024 came out on 2 June 2026 |
| `homicide-rate`, `recorded-crime` | 3 | `crim_off_cat` is released about 16 months after the year; 2024 came out on 29 April 2026 |
| `life-expectancy`, `life-expectancy-laender` | 3 | Mortality indicators come out in February or March, two years after their year; regional data within 15 months (`demo_mlexpec`, `demo_r_mlifexp`) |
| `bundestag-second-votes`, `bundestag-turnout`, `bundestag-turnout-laender` | 4 | Bundestag elections are normally four years apart |

`primary-energy-mix` also ends in 2024 but keeps the default, because its source
has stopped: Our World in Data archived the GitHub repositories `energy-data` and
`co2-data` on 15 December 2026 and now publishes both datasets on its own site.
The check warns about it from 2027, until its fetch is moved to the new address.

## Next sources to add (suggested order)

1. **Destatis GENESIS** (connected): more tables, e.g. public spending by
   function (`71141-0004`), public debt by level (`71321-0005`), rents.
   **Federal budget by ministry (Einzelplan)** is not in GENESIS: it comes
   from the Federal Ministry of Finance (bundeshaushalt.de open data).
2. **Bundeswahlleiterin, more**: second votes by party per Land, seats,
   European elections.
3. **PKS (BKA)**: crime by type and Land, the official German series.
4. **SMARD / Energy-Charts**: monthly electricity data and prices.
5. **Regionalstatistik**: Kreis-level maps (v2).
