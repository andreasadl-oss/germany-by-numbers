# Show only unified Germany; cut Eurostat national series at 1991

Eurostat's "DE" means West Germany before 1991, so its long series jump by about
17 million people at reunification. Charts instead show only unified Germany:
Eurostat data are cut at 1991 (`UNIFIED_FROM` in `pipeline/fetch.py`). Sources
that reconstruct today's borders for earlier years (Our World in Data's energy
and CO₂ series) keep their full history. So does Eurostat's greenhouse gas
inventory (`env_air_gge`) for 1990: it republishes Germany's UNFCCC inventory,
whose 1990 base year covers unified Germany (#89). West/East German history could come
back later as its own clearly labelled indicators, never mixed into "Germany".

Bundestag election results start with the election of 2 December 1990, the
first held across unified Germany.
