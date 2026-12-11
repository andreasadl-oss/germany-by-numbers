# Germany by Numbers / Deutschland nach Zahlen

A public website of charts about Germany, built from official open data and free to reuse.

## Language

**Germany**:
The territory of unified Germany (since 3 October 1990). National series start in 1991 unless a source reconstructs today's borders for earlier years.
_Avoid_: Federal Republic (ambiguous before 1990), West Germany

**Land** (plural **Länder**):
One of the 16 federal states, identified by its NUTS 1 code (DE1–DEG).
_Avoid_: state, Bundesland in code, region

**Topic**:
A group of related indicators shown on one page (e.g. Energy & climate).
_Avoid_: category, section

**Indicator**:
One measured quantity with a source, unit and chart, e.g. "Electricity generation by source". The unit everything else is organised around.
_Avoid_: chart (a chart is how an indicator is drawn), dataset, metric

**Series**:
One line, bar or band within an indicator, e.g. "Wind" within electricity generation.
_Avoid_: variable, column

**Band**:
The shaded gap between two series of a line chart, with its own name, e.g. "Net imported emissions" between territorial and consumption-based CO₂. It is worked out from the two series, not a series of its own.
_Avoid_: area, range

**Note**:
A short bilingual explanation attached to a year (or year range) of an indicator. A time chart marks it on its year axis; a latest-year bar chart has no year axis, so there it appears only in the notes list and against its year in the table view (a Länder table, with the years as columns, leaves it out). Its kind is *break* (the source changed method or definition), *event* (something real happened) or *data* (the source's figure for that year is counted differently from the rest of the series or from the source's other publications, so it isn't comparable).
_Avoid_: annotation, footnote

**Source**:
The organisation that publishes the data an indicator uses, credited on every chart.
_Avoid_: provider

**Refresh**:
An automated run that re-downloads every indicator from its source, runs the data check over it and republishes the site. An indicator whose fetch fails, or whose new data has a check error (*rejected* data), keeps its last committed data.
_Avoid_: update, sync
