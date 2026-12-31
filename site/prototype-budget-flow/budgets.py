"""PROTOTYPE, throwaway (issue #106). Works out variant D's flows for 2024 -> budgets.json.

Exact (published): revenue by budget; transfers between budgets, by payer and receiver.
ESTIMATED: spending by function and budget WITHOUT transfers. Eurostat publishes it with
them, so money passed on is counted twice. How much is counted twice is known per function
and per paying budget; which budget paid it for which function is not. That is filled in by
proportional fitting, starting from each budget's published transfers (D7 + D9) by function.
"""
import itertools, json, pathlib, urllib.request
API = "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/"
SUB = ["S1311", "S1312", "S1313", "S1314"]
FN = ["GF10", "GF07", "GF01", "GF04", "GF09", "GF03", "GF02", "GF08", "GF05", "GF06"]

def load(ds):
    url = f"{API}{ds}?geo=DE&unit=MIO_EUR&time=2024&" + "&".join(f"sector={s}" for s in ["S13", *SUB])
    d = json.load(urllib.request.urlopen(url))
    dims = [sorted(i, key=i.get) for i in (d["dimension"][k]["category"]["index"] for k in d["id"])]
    keep = [d["id"].index(k) for k in ("sector", "na_item", "cofog99") if k in d["id"]]
    return {tuple(c[k] for k in keep): d["value"][str(n)] for n, c in enumerate(itertools.product(*dims)) if str(n) in d["value"]}

def fit(m, rows, cols, rounds=500):
    for _ in range(rounds):
        for i, r in enumerate(rows):
            s = sum(m[i]); m[i] = [x * r / s if s else 0 for x in m[i]]
        for j, c in enumerate(cols):
            s = sum(r[j] for r in m)
            for r in m: r[j] = r[j] * c / s if s else 0
    return m

main, exp = load("gov_10a_main"), load("gov_10a_exp")
g = lambda s, k: main.get((s, k), 0)
x = lambda s, k, f: exp.get((s, k, f), 0)
paid = {(a, b): sum(g(a, f"{k}PAY_{b}") for k in ("D4", "D7", "D9")) for a in SUB for b in SUB if a != b}
revenue = {s: {"contrib": g(s, "D61REC"), "inctax": g(s, "D5REC"), "prodtax": g(s, "D2REC")} for s in SUB}
for s in SUB:
    own = g(s, "TR") - sum(v for (a, b), v in paid.items() if b == s)
    revenue[s]["otherrev"] = own - sum(revenue[s].values())
    revenue[s]["borrow"] = -g(s, "B9")
direct = [g(s, "TE") - sum(v for (a, b), v in paid.items() if a == s) for s in SUB]
passed = [sum(x(s, "TE", f) for s in SUB) - x("S13", "TE", f) for f in FN]
out = [sum(v for (a, b), v in paid.items() if a == s) for s in SUB]
scale = sum(passed) / sum(out)
t = fit([[max(0, x(s, "D7", f) + x(s, "D9", f)) for f in FN] for s in SUB], [o * scale for o in out], passed)
seed = [[x(s, "TE", f) - t[i][j] for j, f in enumerate(FN)] for i, s in enumerate(SUB)]
print("transfers by function (Σ):", dict(zip(FN, passed)), "scale", round(scale, 4))
print("most negative cell before fitting:", min(map(min, seed)))
diff = g("S13", "TE") - x("S13", "TE", "TOTAL")
rows = [max(0, v) for v in (g(s, "TE") - x(s, "TE", "TOTAL") for s in SUB)]
spend = fit([[max(0, v) for v in r] + [d] for r, d in zip(seed, rows)], direct, [x("S13", "TE", f) for f in FN] + [diff])
net = {f"{a}>{b}": paid[a, b] - paid[b, a] for a in SUB for b in SUB if a != b and paid[a, b] > paid[b, a]}
print("revenue Σ", {k: sum(revenue[s][k] for s in SUB) for k in revenue["S1311"]}, "TR+deficit", g("S13", "TR") - g("S13", "B9"))
print("direct", dict(zip(SUB, direct)), sum(direct), "TE", g("S13", "TE")); print("net transfers", net)
for s, r, sd in zip(SUB, spend, seed): print(s, [round(v / 1000, 1) for v in r], "| before last fit", [round(v / 1000, 1) for v in sd])
json.dump({"revenue": revenue, "transfers": net, "spending": {s: dict(zip(FN + ["diff"], map(round, r))) for s, r in zip(SUB, spend)}},
          open(pathlib.Path(__file__).with_name("budgets.json"), "w"), indent=1)
