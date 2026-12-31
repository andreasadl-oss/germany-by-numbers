// PROTOTYPE, throwaway (issue #106). Four variants of a Sankey chart of government revenue
// and spending, on the Economy page, switchable via ?variant=A|B|C|D (plus ?lang= and ?phone=1).
// Questions: how much detail to show, and which layout works on a phone?
//   A  every flow at once; on a phone two stacked halves
//   B  groups only; tap a group to split it
//   C  a river running down the page; rows join it, then leave it
//   D  alluvial: the four budgets in the middle, before and after they pay each other
//      (window.__BUDGETS__ from budgets.json; which budget pays for what is ESTIMATED)
// Figures: Eurostat, Germany, S13, MIO_EUR, 2024, copied from issue #106. Not refreshed.
(() => {
  const F = (id, de, en, v) => ({ id, name: { de, en }, v: v / 1000 });
  const G = (id, de, en, parts, kind) => ({ id, name: { de, en }, parts, kind, v: d3.sum(parts, (p) => p.v) });
  const one = (id, de, en, v, kind) => G(id, de, en, [F(id + "_", de, en, v)], kind);
  const IN = [
    G("contrib", "Sozialbeiträge", "Social contributions", [
      F("D613", "Beiträge der Versicherten", "Paid by the insured", 406246),
      F("D611", "Beiträge der Arbeitgeber", "Paid by employers", 302350),
      F("D612", "Unterstellte Beiträge (v. a. Beamte)", "Imputed (mainly civil servants)", 48153)]),
    G("inctax", "Steuern auf Einkommen & Vermögen", "Taxes on income & wealth", [
      F("D51A", "Einkommensteuer (inkl. Lohnsteuer)", "Personal income tax", 396530),
      F("D51B", "Unternehmensteuern", "Corporate income taxes", 125073),
      F("D5x", "Übrige Steuern dieser Art", "Other taxes of this kind", 31849)]),
    G("prodtax", "Produktions- & Importabgaben", "Taxes on production & imports", [
      F("D211", "Mehrwertsteuer", "VAT", 298764),
      F("D2x", "Energie-, Grund-, Tabaksteuer u. a.", "Energy, property, tobacco tax etc.", 144938)]),
    G("otherrev", "Sonstige Einnahmen", "Other revenue", [
      F("P1", "Gebühren & Verkäufe", "Fees & sales", 187119),
      F("Dx", "Zinsen, Dividenden, Transfers", "Interest, dividends, transfers", 77327),
      F("D91", "Erbschaftsteuer u. a.", "Inheritance tax etc.", 9991)]),
    one("borrow", "Neue Schulden (Defizit)", "Borrowing (deficit)", 119146, "borrow"),
  ];
  const OUT = [
    G("GF10", "Soziale Sicherung", "Social protection", [
      F("GF1002", "Alter (Renten, Pensionen)", "Old age (pensions)", 427228),
      F("GF1001", "Krankheit & Behinderung", "Sickness & disability", 143927),
      F("GF1004", "Familien & Kinder", "Families & children", 83763),
      F("GF1003", "Hinterbliebene", "Survivors' pensions", 80844),
      F("GF1005", "Arbeitslosigkeit", "Unemployment", 71737),
      F("GF10x", "Übrige soziale Sicherung", "Other social protection", 75680)]),
    one("GF07", "Gesundheit", "Health", 329254),
    G("GF01", "Allgemeine Verwaltung", "General public services", [
      F("GF01x", "Verwaltung, Forschung, Ausland", "Administration, research, foreign aid", 228610),
      F("GF0107", "Zinsen auf Schulden", "Debt interest", 49280)]),
    G("GF04", "Wirtschaft & Verkehr", "Economy & transport", [
      F("GF0405", "Verkehr", "Transport", 115692),
      F("GF04x", "Wirtschaft, Energie, Arbeit", "Business, energy, labour", 118864)]),
    G("GF09", "Bildung", "Education", [
      F("GF0912", "Schulen & vorschulische Bildung", "Schools & pre-primary", 131980),
      F("GF0904", "Hochschulen", "Universities", 33864),
      F("GF09x", "Übrige Bildung", "Other education", 28740)]),
    one("GF03", "Öffentliche Sicherheit", "Public order & safety", 70657),
    one("GF02", "Verteidigung", "Defence", 58583),
    one("GF08", "Kultur, Sport & Religion", "Culture, sport & religion", 45985),
    one("GF05", "Umweltschutz", "Environment", 24526),
    one("GF06", "Wohnungswesen", "Housing & amenities", 20503),
    one("diff", "Statistische Differenz", "Statistical difference", 7769, "diff"),
  ];
  const TOTAL = d3.sum(IN, (g) => g.v);
  if (Math.abs(TOTAL - d3.sum(OUT, (g) => g.v)) > 0.001) throw new Error("the two sides don't add up");
  const T = {
    de: { title: "Größte Einnahme des Staates sind Sozialbeiträge, größte Ausgabe ist die soziale Sicherung",
      sub: "Einnahmen und Ausgaben des Gesamtstaats (Bund, Länder, Gemeinden, Sozialversicherung) in Milliarden Euro, 2024. Alles fließt durch einen gemeinsamen Haushalt: Die Daten zeigen nicht, welche Einnahme welche Ausgabe bezahlt.",
      hub: "Gesamtstaat", unit: "Mrd. €", share: "Anteil", income: "Einnahmen", spend: "Ausgaben", table: "Alle Werte als Tabelle",
      source: "Quelle: Eurostat (gov_10a_taxag, gov_10a_main, gov_10a_exp) · Stand 2024",
      diff: "Statistische Differenz: Eurostats zwei Datensätze nennen für 2024 leicht verschiedene Gesamtausgaben.",
      A: "Alles auf einmal", B: "Gruppen zum Antippen", C: "Fluss nach unten", D: "Wer bekommt was", keeps: "gibt selbst aus", est: "geschätzt",
      cols: ["Einnahmen", "Wer nimmt ein", "Wer gibt aus", "Wofür (geschätzt)"], steps: ["Wer nimmt das Geld ein?", "Wer gibt etwas weiter?", "Wofür wird es ausgegeben? (geschätzt)"],
      range: "Möglich", estTable: "Geschätzte Ausgaben je Haushalt, mit möglicher Spanne (Mrd. €)",
      dnote: "Geschätzt ist nur der letzte Schritt: welcher Haushalt wie viel für welchen Bereich ausgibt. Eurostats Werte dazu enthalten auch Geld, das ein Haushalt an einen anderen weitergibt. Wie viel davon auf welchen Bereich entfällt, haben wir für Deutschland nicht veröffentlicht gefunden. Die Schätzung passt zu allen veröffentlichten Summen; die mögliche Spanne steht in der Tabelle. Alle anderen Werte sind veröffentlicht oder direkt daraus berechnet.",
      dsub: "Einnahmen und Ausgaben von Bund, Ländern, Gemeinden und Sozialversicherung in Milliarden Euro, 2024.", hint: "Tippe auf eine Gruppe mit +, um sie aufzuteilen.", phone: "Handy", wide: "Breit" },
    en: { title: "Social contributions are the state's largest source of money, social protection its largest expense", sub: "General government revenue and spending (federal government, Länder, municipalities and social security) in billions of euros, 2024. Everything flows through one shared budget: the data don't show which revenue pays for what.",
      hub: "General government", unit: "bn €", share: "Share", income: "Revenue", spend: "Spending", table: "All values as a table",
      source: "Source: Eurostat (gov_10a_taxag, gov_10a_main, gov_10a_exp) · 2024 figures",
      diff: "Statistical difference: Eurostat's two datasets give slightly different total spending for 2024.",
      A: "Everything at once", B: "Groups you can tap", C: "River down the page", D: "Who gets what", keeps: "spends itself", est: "estimated",
      cols: ["Revenue", "Who collects", "Who spends", "On what (estimated)"], steps: ["Who collects the money?", "Who passes some on?", "What is it spent on? (estimated)"],
      range: "Possible", estTable: "Estimated spending per budget, with the possible range (bn €)",
      dnote: "Only the last step is estimated: how much each budget spends on each area. Eurostat's figures for it include money one budget passes on to another. We found no published figures for Germany on how much of that belongs to which area. The estimate fits every published total; the possible range is in the table. All other figures are published or worked out directly from published ones.",
      dsub: "Revenue and spending of the federal government, Länder, municipalities and social security in billions of euros, 2024.", hint: "Tap a group marked + to split it.", phone: "Phone", wide: "Wide" },
  };

  const q = new URLSearchParams(location.search);
  const state = { variant: "ABCD".includes(q.get("variant") || "-") ? q.get("variant") : "D",
    lang: q.get("lang") || window.__LANG__ || "de", phone: q.get("phone") === "1", open: { in: null, out: null } };
  const root = document.getElementById("budget-flow-prototype");
  const L = () => T[state.lang];
  const nm = (d) => d.name[state.lang];
  const bn = (v) => v.toLocaleString(state.lang === "de" ? "de-DE" : "en-GB", { minimumFractionDigits: v < 100 ? 1 : 0, maximumFractionDigits: v < 100 ? 1 : 0 });
  const pct = (v) => (v / TOTAL * 100).toLocaleString(state.lang === "de" ? "de-DE" : "en-GB", { maximumFractionDigits: 1 }) + " %";
  const rng = ([lo, hi]) => bn(lo / 1000) === bn(hi / 1000) ? bn(lo / 1000) : `${bn(lo / 1000)}–${bn(hi / 1000)}`;
  // Variant D's estimated table: each budget's spending per area, with the possible range.
  const estTable = () => { const B = window.__BUDGETS__, i = state.lang === "de" ? 0 : 1, bs = ["S1314", "S1311", "S1312", "S1313"];
    return `<details><summary>${L().estTable}</summary><div class="table-scroll" style="max-height:none"><table class="data-table"><tbody><tr><th></th>${bs.map((b) => `<th>${BUD[b][i]}</th>`).join("")}</tr>${OUT.filter((g) => g.id !== "diff").map((g) => `<tr><td>${nm(g)}</td>${bs.map((b) => { const v = B.spending[b][g.id]; return `<td class="num">${v ? `${bn(v / 1000)}<br><span class="muted">${rng(B.ranges[b][g.id])}</span>` : "–"}</td>`; }).join("")}</tr>`).join("")}</tbody></table></div></details>`; };
  const color = (side, kind) => kind === "borrow" ? "var(--series-4)" : kind === "diff" ? "var(--text-muted)" : side === "in" ? "var(--series-1)" : "var(--series-2)";

  function tip(sel, get) {
    const box = root.querySelector(".tooltip"), plot = root.querySelector(".plot");
    sel.on("pointerenter pointermove", (e, d) => {
      const x = get(d); if (!x) return;
      box.hidden = false;
      box.innerHTML = `<strong></strong><div class="tip-row">${L().unit}<span class="tip-val">${bn(x.v)}</span></div><div class="tip-row">${L().share}<span class="tip-val">${pct(x.v)}</span></div>${x.range ? `<div class="tip-row">${L().range}<span class="tip-val">${rng(x.range)}</span></div>` : ""}`;
      box.firstChild.textContent = x.name;
      const r = plot.getBoundingClientRect(), w = box.offsetWidth;
      box.style.left = Math.max(0, Math.min(r.width - w, e.clientX - r.left + 14)) + "px";
      box.style.top = e.clientY - r.top + 14 + "px";
    }).on("pointerleave", () => { box.hidden = true; });
  }
  const svgIn = (w, h) => d3.select(root.querySelector(".plot")).append("svg").attr("viewBox", `0 0 ${w} ${h}`).attr("width", w).attr("height", h);
  function label(g, x, y, anchor, name, v, { bold = false, two = false } = {}) {
    const t = g.append("text").attr("class", "bf-label" + (bold ? " bold" : "")).attr("x", x).attr("y", y).attr("text-anchor", anchor).attr("dy", two ? "-0.2em" : "0.35em");
    t.append("tspan").text(name);
    t.append("tspan").attr("class", "bf-val").text((two ? "" : "  ") + bn(v) + (two ? " " + L().unit : ""));
    if (two) t.select(".bf-val").attr("x", x).attr("dy", "1.2em");
    return t;
  }

  // One d3-sankey drawing. columns: arrays of { id, name, v, side, kind }.
  function sankey(nodes, links, { w, h, pad, left = 0, right = 0, top = 8 }) {
    const graph = d3.sankey().nodeId((d) => d.id).nodeWidth(10).nodePadding(pad).nodeSort(null).linkSort(null)
      .nodeAlign((d) => d.col).extent([[left, top], [w - right, h - 8]])({ nodes: nodes.map((d) => ({ ...d })), links: links.map((d) => ({ ...d })) });
    const svg = svgIn(w, h);
    const link = svg.append("g").attr("fill", "none").selectAll("path").data(graph.links).join("path")
      .attr("class", "bf-link").attr("d", d3.sankeyLinkHorizontal()).attr("stroke", (d) => d.color).attr("stroke-width", (d) => Math.max(1, d.width));
    const node = svg.append("g").selectAll("rect").data(graph.nodes).join("rect")
      .attr("x", (d) => d.x0).attr("y", (d) => d.y0).attr("width", (d) => d.x1 - d.x0).attr("height", (d) => Math.max(1, d.y1 - d.y0)).attr("fill", (d) => d.color);
    tip(link, (d) => ({ name: d.label, v: d.value, range: d.range }));
    tip(node, (d) => ({ name: d.name, v: d.value }));
    return { svg, graph };
  }
  const hubNode = (col) => ({ id: "hub", name: L().hub, col, color: "var(--text-secondary)" });
  const mid = (d) => (d.y0 + d.y1) / 2;
  const hubLabel = (svg, hub, anchor = "middle", x = (hub.x0 + hub.x1) / 2) => {
    const t = svg.append("text").attr("class", "bf-label bold").attr("x", x).attr("y", hub.y0 - 10).attr("text-anchor", anchor);
    t.text(`${L().hub} ${bn(TOTAL)} ${L().unit}`);
  };

  // ---- A: every flow at once
  function VariantA(w) {
    if (w < 640) return VariantAStacked(w);
    const nodes = [], links = [];
    const add = (groups, side) => groups.forEach((g) => {
      const c = color(side, g.kind);
      nodes.push({ id: g.id, name: nm(g), col: side === "in" ? 1 : 3, color: c, group: g });
      g.parts.forEach((p) => {
        nodes.push({ id: p.id, name: nm(p), col: side === "in" ? 0 : 4, color: c });
        links.push({ source: side === "in" ? p.id : g.id, target: side === "in" ? g.id : p.id, value: p.v, color: c, label: nm(p) });
      });
      links.push({ source: side === "in" ? g.id : "hub", target: side === "in" ? "hub" : g.id, value: g.v, color: c, label: nm(g) });
    });
    add(IN, "in"); nodes.push(hubNode(2)); add(OUT, "out");
    const m = Math.min(270, w * 0.27);
    const { svg, graph } = sankey(nodes, links, { w, h: 800, pad: 15, left: m, right: m, top: 34 });
    for (const d of graph.nodes) {
      if (d.id === "hub") hubLabel(svg, d);
      else if (d.col === 0) label(svg, d.x0 - 8, mid(d), "end", d.name, d.value);
      else if (d.col === 4) label(svg, d.x1 + 8, mid(d), "start", d.name, d.value);
      else if (d.group.parts.length > 1) {
        const t = label(svg, d.col === 1 ? d.x1 + 6 : d.x0 - 6, mid(d), d.col === 1 ? "start" : "end", "", d.value, { bold: true });
        t.selectAll("tspan").remove();
        const words = d.name.split(/ (?=&)|(?<=auf) |(?<=^(?:Social|Soziale|Allgemeine|General|Economy|Sonstige|Other)) /), x = t.attr("x");
        [...words, bn(d.value)].forEach((s, i, all) => t.append("tspan").attr("x", x).attr("dy", i ? "1.15em" : `${-(all.length - 1) * 0.575}em`).text(s));
      }
    }
  }
  function VariantAStacked(w) {
    for (const [groups, side] of [[IN, "in"], [OUT, "out"]]) {
      d3.select(root.querySelector(".plot")).append("h4").attr("class", "bf-half").text(`${L()[side === "in" ? "income" : "spend"]}`);
      const nodes = [], links = [];
      if (side === "out") nodes.push(hubNode(0));
      groups.forEach((g) => g.parts.forEach((p) => {
        const c = color(side, g.kind);
        nodes.push({ id: p.id, name: nm(p), col: side === "in" ? 0 : 1, color: c });
        links.push({ source: side === "in" ? p.id : "hub", target: side === "in" ? "hub" : p.id, value: p.v, color: c, label: nm(p) });
      }));
      if (side === "in") nodes.push(hubNode(1));
      const { svg, graph } = sankey(nodes, links, { w, h: side === "in" ? 460 : 720, pad: 17, top: 30 });
      for (const d of graph.nodes) {
        if (d.id === "hub") hubLabel(svg, d, side === "in" ? "end" : "start", side === "in" ? d.x1 : d.x0);
        else label(svg, side === "in" ? d.x1 + 6 : d.x0 - 6, mid(d), side === "in" ? "start" : "end", d.name, d.value);
      }
    }
  }

  // ---- B: groups only, one group per side can be split
  function VariantB(w) {
    const narrow = w < 640, nodes = [], links = [];
    const add = (groups, side) => groups.forEach((g) => {
      const c = color(side, g.kind), open = state.open[side] === g.id;
      (open ? g.parts : [g]).forEach((p) => {
        nodes.push({ id: p.id, name: nm(p), col: side === "in" ? 0 : 2, color: c, group: g, side, open, can: g.parts.length > 1 });
        links.push({ source: side === "in" ? p.id : "hub", target: side === "in" ? "hub" : p.id, value: p.v, color: c, label: nm(p), group: g, side });
      });
    });
    add(IN, "in"); nodes.push(hubNode(1)); add(OUT, "out");
    d3.select(root.querySelector(".plot")).append("p").attr("class", "bf-hint").text(L().hint);
    const m = narrow ? 0 : Math.min(290, w * 0.3);
    const { svg, graph } = sankey(nodes, links, { w, h: narrow ? 700 : 600, pad: narrow ? 26 : 18, left: m, right: m, top: 34 });
    const toggle = (d) => { state.open[d.side] = state.open[d.side] === d.group.id ? null : d.group.id; render(); };
    for (const d of graph.nodes) {
      if (d.id === "hub") { hubLabel(svg, d); continue; }
      const left = d.side === "in", mark = !d.can ? "" : d.open ? "− " : "+ ";
      const x = narrow ? (left ? d.x1 + 5 : d.x0 - 5) : left ? d.x0 - 8 : d.x1 + 8;
      const anchor = narrow === left ? "start" : "end";
      let t;
      if (narrow) {
        // Half the width per side: wrap the name, put the value on the last line.
        t = svg.append("text").attr("class", "bf-label").attr("text-anchor", anchor);
        const lines = [[]]; for (const s of (mark + d.name).split(" ")) { if ([...lines.at(-1), s].join(" ").length > 19 && lines.at(-1).length) lines.push([]); lines.at(-1).push(s); }
        const all = [...lines.map((l) => l.join(" "))]; 
        if ((all.at(-1) + bn(d.value)).length < 17) all[all.length - 1] += "  " + bn(d.value); else all.push(bn(d.value));
        all.forEach((s, i) => t.append("tspan").attr("x", x).attr("y", mid(d)).attr("dy", `${0.35 + (i - (all.length - 1) / 2) * 1.1}em`).text(s));
      } else t = label(svg, x, mid(d), anchor, mark + d.name, d.value);
      if (d.can) t.classed("tap", true).attr("tabindex", 0).attr("role", "button").attr("aria-expanded", d.open)
        .on("click", () => toggle(d)).on("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(d); } });
    }
    svg.selectAll(".bf-link").filter((d) => d.group.parts.length > 1).style("cursor", "pointer").on("click", (e, d) => toggle(d));
  }

  // ---- C: a river. Rows join a trunk from the side, then leave it further down.
  function VariantC(w) {
    const narrow = w < 640, trunk = narrow ? Math.min(110, w * 0.28) : 300, k = trunk / TOTAL;
    const x0 = narrow ? 0 : (w - trunk) / 2, x1 = x0 + trunk, reach = narrow ? 14 : 60, row = 25, head = 30;
    // Wrap a label to the space beside the trunk; the value follows the last word.
    const ctx = document.createElement("canvas").getContext("2d");
    const wrap = (name, v, bold) => {
      if (!narrow) return null;
      ctx.font = `${bold ? 650 : 500} 13px ${getComputedStyle(root).fontFamily}`;
      const lines = [], words = [...name.split(" "), bn(v)];
      for (const word of words) { const next = lines.length ? lines.at(-1) + " " + word : word; if (lines.length && ctx.measureText(next).width <= w - x1 - reach - 14) lines[lines.length - 1] = next; else lines.push(word); }
      return lines;
    };
    const items = []; let y = 26;
    for (const [groups, side] of [[IN, "in"], [OUT, "out"]]) {
      if (side === "out") y += 74;
      for (const g of groups) {
        if (g.parts.length > 1) { const lines = wrap(nm(g), g.v, true), t = head + 15 * ((lines?.length ?? 1) - 1); items.push({ head: true, g, side, lines, y: y + t / 2 }); y += t; } else y += 5;
        for (const p of g.parts) { const lines = wrap(nm(p), p.v, g.parts.length === 1), t = Math.max(row + 15 * ((lines?.length ?? 1) - 1), p.v * k + 7); items.push({ p, g, side, lines, y: y + t / 2 }); y += t; }
        y += 6;
      }
    }
    const h = y + 10, svg = svgIn(w, h), hubY = d3.mean([d3.max(items.filter((d) => d.side === "in"), (d) => d.y), d3.min(items.filter((d) => d.side === "out"), (d) => d.y)]) + 4;
    let used = 0, left = 0;
    const flows = items.filter((d) => d.p).map((d) => {
      const t = d.p.v * k, inn = d.side === "in", fromLeft = inn && !narrow; let cx, d0;
      if (inn) { cx = fromLeft ? x1 - used - t / 2 : x0 + used + t / 2; used += t; } else { cx = x1 - left - t / 2; left += t; }
      const edge = fromLeft ? x0 - reach : x1 + reach, s = fromLeft ? -1 : 1, r = Math.min(Math.abs(edge - cx), 16 + t / 2);
      d0 = inn ? `M${edge},${d.y}H${cx + s * r}Q${cx},${d.y} ${cx},${d.y + r}V${Math.max(hubY, d.y + r)}` : `M${cx},${hubY}V${d.y - r}Q${cx},${d.y} ${cx + r},${d.y}H${edge}`;
      return { ...d, t, path: d0, edge, s };
    });
    tip(svg.append("g").attr("fill", "none").selectAll("path").data(flows).join("path").attr("class", "bf-link").attr("d", (d) => d.path)
      .attr("stroke", (d) => color(d.side, d.g.kind)).attr("stroke-width", (d) => Math.max(1, d.t)), (d) => ({ name: nm(d.p), v: d.p.v }));
    svg.append("rect").attr("x", x0).attr("width", trunk).attr("y", hubY - 5).attr("height", 10).attr("fill", "var(--text-secondary)");
    svg.append("text").attr("class", "bf-label bold").attr("x", narrow ? x1 + 8 : x1 + 12).attr("y", hubY).attr("dy", "0.35em").text(`${L().hub} ${bn(TOTAL)} ${L().unit}`);
    for (const d of items) {
      const left = d.side === "in" && !narrow, x = left ? x0 - reach - 8 : x1 + reach + 6;
      const bold = d.head || d.g.parts.length === 1, yy = d.y + (d.head ? 3 : 0);
      if (!d.lines) label(svg, x, yy, left ? "end" : "start", nm(d.p ?? d.g), (d.p ?? d.g).v, { bold });
      else {
        const t = svg.append("text").attr("class", "bf-label" + (bold ? " bold" : ""));
        d.lines.forEach((s, i, all) => t.append("tspan").attr("x", x).attr("y", yy + (i - (all.length - 1) / 2) * 15).attr("dy", "0.35em").text(s));
      }
    }
  }

  // ---- D: the four budgets in the middle, twice: what each collects, then what each spends
  const BUD = { S1311: ["Bund", "Federal", 1], S1312: ["Länder", "Länder", 2], S1313: ["Gemeinden", "Municipalities", 3], S1314: ["Sozialversicherung", "Social security", 4] };
  function VariantD(w) {
    const narrow = w < 640, B = window.__BUDGETS__, order = ["S1314", "S1311", "S1312", "S1313"], i = state.lang === "de" ? 0 : 1;
    const c = (b) => `var(--series-${BUD[b][2]})`, grey = "var(--text-muted)", links = [], nodes = [];
    IN.forEach((g) => nodes.push({ id: g.id, name: nm(g), col: 0, color: grey }));
    order.forEach((b) => nodes.push({ id: "a" + b, name: BUD[b][i], col: 1, color: c(b) }));
    order.forEach((b) => nodes.push({ id: "z" + b, name: BUD[b][i], col: 2, color: c(b) }));
    OUT.forEach((g) => nodes.push({ id: g.id, name: nm(g), col: 3, color: grey }));
    const add = (source, target, v, b, label, range) => v > 0 && links.push({ source, target, value: v / 1000, color: c(b), label, range });
    const out = Object.fromEntries(order.map((b) => [b, 0]));
    const has = Object.fromEntries(order.map((b) => [b, d3.sum(Object.values(B.revenue[b]))]));
    for (const [k, v] of Object.entries(B.transfers)) out[k.split(">")[0]] += v;
    IN.forEach((g) => order.forEach((b) => add(g.id, "a" + b, B.revenue[b][g.id], b, `${nm(g)} → ${BUD[b][i]}`)));
    order.forEach((a) => order.forEach((b) => add("a" + a, "z" + b, a === b ? has[a] - out[a] : B.transfers[`${a}>${b}`] || 0, a, a === b ? `${BUD[a][i]}: ${L().keeps}` : `${BUD[a][i]} → ${BUD[b][i]}`)));
    order.forEach((b) => OUT.forEach((g) => add("z" + b, g.id, B.spending[b][g.id], b, `${BUD[b][i]} → ${nm(g)} (${L().est})`, B.ranges[b][g.id])));
    const plot = d3.select(root.querySelector(".plot"));
    if (!narrow) {
      const m = Math.min(280, w * 0.27);
      const { svg, graph } = sankey(nodes, links, { w, h: 720, pad: 17, left: m, right: m, top: 40 });
      for (const d of graph.nodes) {
        if (d.col === 0) label(svg, d.x0 - 8, mid(d), "end", d.name, d.value);
        else if (d.col === 3) label(svg, d.x1 + 8, mid(d), "start", d.name, d.value);
        else label(svg, d.x1 + 5, mid(d), "start", d.name, d.value, { bold: true, two: true });
      }
      const xs = [0, 1, 2, 3].map((k) => graph.nodes.find((d) => d.col === k));
      L().cols.forEach((t, k) => svg.append("text").attr("class", "bf-label bf-col").attr("y", 14).attr("x", k === 0 ? xs[k].x1 : xs[k].x0).attr("text-anchor", k === 0 ? "end" : "start").text(t));
      return;
    }
    // Phone: the same four columns as three charts, one step each.
    L().steps.forEach((t, k) => {
      plot.append("h4").attr("class", "bf-half").text(`${k + 1}. ${t}`);
      const { svg, graph } = sankey(nodes.filter((d) => d.col === k || d.col === k + 1).map((d) => ({ ...d, col: d.col - k })),
        links.filter((l) => nodes.find((n) => n.id === l.source).col === k), { w, h: [430, 380, 560][k], pad: k === 1 ? 24 : k === 2 ? 26 : 30 });
      for (const d of graph.nodes) {
        const a = d.col === 0, x = a ? d.x1 + 5 : d.x0 - 5, words = d.name.replace("Sozialversicherung", "Sozial- versicherung").split(" "), lines = [""];
        for (const s of words) { if (lines.at(-1) && (lines.at(-1) + " " + s).length > 17) lines.push(s); else lines[lines.length - 1] = (lines.at(-1) + " " + s).trim(); }
        if ((lines.at(-1) + bn(d.value)).length < 16) lines[lines.length - 1] += "  " + bn(d.value); else lines.push(bn(d.value));
        const t = svg.append("text").attr("class", "bf-label" + (d.id.length === 6 && /^[az]S/.test(d.id) ? " bold" : "")).attr("text-anchor", a ? "start" : "end");
        lines.forEach((s, j) => t.append("tspan").attr("x", x).attr("y", mid(d) + (j - (lines.length - 1) / 2) * 14).attr("dy", "0.35em").text(s));
      }
    });
  }

  const VARIANTS = { D: VariantD,  A: VariantA, B: VariantB, C: VariantC };
  function render() {
    const t = L();
    root.style.maxWidth = state.phone ? "362px" : "";
    root.style.marginInline = state.phone ? "auto" : "";
    root.innerHTML = `<figcaption><h3>${t.title}</h3><p class="subtitle">${state.variant === "D" ? t.dsub : t.sub}</p></figcaption>
      <div class="legend">${state.variant === "D" ? Object.values(BUD).map((b) => `<span class="item"><i class="sw" style="background:var(--series-${b[2]})"></i>${b[state.lang === "de" ? 0 : 1]}</span>`).join("") : `<span class="item"><i class="sw" style="background:var(--series-1)"></i>${t.income}</span><span class="item"><i class="sw" style="background:var(--series-4)"></i>${IN.at(-1).name[state.lang]}</span><span class="item"><i class="sw" style="background:var(--series-2)"></i>${t.spend}</span>`}</div>
      <div class="plot"><div class="tooltip" hidden></div></div>
      <p class="bf-hint">${state.variant === "D" ? t.dnote + "<br>" : ""}${t.diff}</p>
      <details><summary>${t.table}</summary><div class="table-scroll" style="max-height:none"><table class="data-table"><tbody>${[[IN, t.income], [OUT, t.spend]].map(([gs, n]) => `<tr><th>${n}</th><th>${t.unit}</th><th>${t.share}</th></tr>` + gs.map((g) => `<tr><td><b>${nm(g)}</b></td><td class="num"><b>${bn(g.v)}</b></td><td class="num">${pct(g.v)}</td></tr>` + (g.parts.length > 1 ? g.parts.map((p) => `<tr><td style="padding-left:24px;white-space:normal">${nm(p)}</td><td class="num">${bn(p.v)}</td><td class="num">${pct(p.v)}</td></tr>`).join("") : "")).join("")).join("")}</tbody></table></div></details>
      ${state.variant === "D" ? estTable() : ""}
      <div class="card-foot"><p class="source">${t.source}</p></div>`;
    VARIANTS[state.variant](Math.max(270, Math.floor(root.querySelector(".plot").clientWidth)));
    bar.querySelector("b").textContent = `${state.variant} · ${t[state.variant]}`;
    bar.querySelector("[data-a=phone]").textContent = state.phone ? t.wide : t.phone;
    bar.querySelector("[data-a=lang]").textContent = state.lang === "de" ? "EN" : "DE";
    const p = new URLSearchParams({ variant: state.variant, lang: state.lang, ...(state.phone ? { phone: "1" } : {}) });
    try { history.replaceState(null, "", "?" + p + location.hash); } catch {}
  }
  const bar = document.createElement("div");
  bar.className = "bf-bar";
  bar.innerHTML = `<button data-a="prev" aria-label="Previous variant">←</button><b aria-live="polite"></b><button data-a="next" aria-label="Next variant">→</button><button data-a="phone" class="bf-phone"></button><button data-a="lang"></button>`;
  document.body.append(bar);
  const step = (n) => { state.variant = "ABCD"[("ABCD".indexOf(state.variant) + n + 4) % 4]; render(); };
  bar.addEventListener("click", (e) => {
    const a = e.target.dataset?.a; if (!a) return;
    if (a === "prev") return step(-1); if (a === "next") return step(1);
    if (a === "phone") state.phone = !state.phone; else state.lang = state.lang === "de" ? "en" : "de";
    render();
  });
  addEventListener("keydown", (e) => { if (e.target.closest?.("input,textarea,[contenteditable]")) return; if (e.key === "ArrowLeft") step(-1); if (e.key === "ArrowRight") step(1); });
  let lastW = innerWidth; addEventListener("resize", () => { if (innerWidth !== lastW) { lastW = innerWidth; render(); } });
  render();
})();
