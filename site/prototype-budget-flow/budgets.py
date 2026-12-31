"""PROTOTYPE, throwaway (issue #106). Works out variant D's flows for 2024 -> budgets.json.

Exact (published): revenue by budget; transfers between budgets, by payer and receiver.
ESTIMATED: spending by function and budget WITHOUT transfers. Eurostat publishes it with
them, so money passed on is counted twice. Known: how much each budget passes on in all, how
much is passed on per function in all, and the most each budget can have passed on per
function (its published D4 + D7 + D9). Unknown for Germany: the cells. (Eurostat has codes for
them, D7_S1314 etc., but Germany's values are missing.) `capped_fit` fills them in within
those limits; `cell_range` gives the lowest and highest value the limits allow.
"""
import itertools, json, math, pathlib, urllib.request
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

def solve(f, target):
    """The x where the rising function f reaches target."""
    lo, hi = -80.0, 80.0
    for _ in range(100):
        mid = (lo + hi) / 2
        lo, hi = (mid, hi) if f(mid) < target else (lo, mid)
    return (lo + hi) / 2

def capped_fit(cap, rows, cols, rounds=3000):
    """Cells between 0 and cap that add up to rows and cols: each is the same kind of share
    of its cap, share = 1 / (1 + exp(-(a_row + b_col)))."""
    sh = lambda z: 1 / (1 + math.exp(-max(-700, min(700, z))))
    a, b = [0.0] * len(rows), [0.0] * len(cols)
    for _ in range(rounds):
        a = [solve(lambda z: sum(c * sh(z + b[j]) for j, c in enumerate(cap[i])), r) for i, r in enumerate(rows)]
        b = [solve(lambda z: sum(cap[i][j] * sh(a[i] + z) for i in range(len(rows))), c) for j, c in enumerate(cols)]
    return [[c * sh(a[i] + b[j]) for j, c in enumerate(r)] for i, r in enumerate(cap)]

def possible(cap, rows, cols):
    """Whether cells within 0..cap can add up to rows and cols (min cut over sets of rows)."""
    if min(rows) < -1e-6 or min(cols) < -1e-6: return False
    n = range(len(rows))
    return all(sum(rows[i] for i in n if not m >> i & 1) + sum(min(c, sum(cap[i][j] for i in n if m >> i & 1)) for j, c in enumerate(cols))
               >= sum(rows) - 0.01 for m in range(1 << len(rows)))

def cell_range(cap, rows, cols, i, j, inside):
    """Lowest and highest value of one cell, searched outwards from a value that works."""
    def ok(v):
        c = [[0 if (y, x) == (i, j) else k for x, k in enumerate(r)] for y, r in enumerate(cap)]
        return possible(c, [r - v * (y == i) for y, r in enumerate(rows)], [k - v * (x == j) for x, k in enumerate(cols)])
    ends = []
    for end in (0, cap[i][j]):
        good, bad = inside, end
        if ok(end): good = end
        else:
            for _ in range(60):
                mid = (good + bad) / 2
                good, bad = (mid, bad) if ok(mid) else (good, mid)
        ends.append(good)
    return ends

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
cap = [[min(x(s, "TE", f), max(0, x(s, "D4", f) + x(s, "D7", f) + x(s, "D9", f))) for f in FN] for s in SUB]
trows = [o * scale for o in out]
assert possible(cap, trows, passed)
t = capped_fit(cap, trows, passed)
ranges = {s: {f: [round(x(s, "TE", f) - v) for v in reversed(cell_range(cap, trows, passed, i, j, t[i][j]))] for j, f in enumerate(FN)} for i, s in enumerate(SUB)}
seed = [[x(s, "TE", f) - t[i][j] for j, f in enumerate(FN)] for i, s in enumerate(SUB)]
print("transfers by function (Σ):", dict(zip(FN, passed)), "scale", round(scale, 4))
print("most negative cell before fitting:", min(map(min, seed)))
diff = g("S13", "TE") - x("S13", "TE", "TOTAL")
rows = [max(0, v) for v in (g(s, "TE") - x(s, "TE", "TOTAL") for s in SUB)]
spend = fit([[max(0, v) for v in r] + [d] for r, d in zip(seed, rows)], direct, [x("S13", "TE", f) for f in FN] + [diff])
for s, r in zip(SUB, spend):  # the last fit spreads the statistical difference; it must not leave the limits
    for f, v in zip(FN, r):
        lo, hi = ranges[s][f]
        assert lo - 150 <= v <= hi + 150, (s, f, v, lo, hi)
        ranges[s][f] = [min(lo, round(v)), max(hi, round(v))]
net = {f"{a}>{b}": paid[a, b] - paid[b, a] for a in SUB for b in SUB if a != b and paid[a, b] > paid[b, a]}
print("revenue Σ", {k: sum(revenue[s][k] for s in SUB) for k in revenue["S1311"]}, "TR+deficit", g("S13", "TR") - g("S13", "B9"))
print("direct", dict(zip(SUB, direct)), sum(direct), "TE", g("S13", "TE")); print("net transfers", net)
for s, r in zip(SUB, spend): print(s, *(f"{f} {v / 1000:.1f} ({ranges[s][f][0] / 1000:.1f}-{ranges[s][f][1] / 1000:.1f})" for f, v in zip(FN, r)), sep="\n  ")
json.dump({"revenue": revenue, "transfers": net, "ranges": ranges, "spending": {s: dict(zip(FN + ["diff"], map(round, r))) for s, r in zip(SUB, spend)}},
          open(pathlib.Path(__file__).with_name("budgets.json"), "w"), indent=1)
