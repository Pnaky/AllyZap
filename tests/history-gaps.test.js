// Díra ve sledování v grafu a tabulce historie: doba, kdy cenu nikdo neviděl (déle než priceGapDays po posledním
// potvrzení), se kreslí jako pás „nesledováno“ a čára přes ni nevede. Kde díry jsou, určuje AlzaCore.getHistoryGaps
// (staví na getEntryEnd); vykreslení (src/content/history-chart.js) se tu pouští nad náhradou DOM (tests/load-content.js)
// – polohy čar, pásů a řádků tabulky; vzhled se zkouší v prohlížeči.
// Spuštění: node --test "tests/*.test.js"
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { loadCore } = require("./load-core");
const { loadContent } = require("./load-content");

const ROOT = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const { AlzaCore } = loadCore();
const DAY = 86400e3;
const GAP = AlzaCore.priceGapDays * DAY;
const start = Date.UTC(2026, 3, 1);
const plain = (value) => JSON.parse(JSON.stringify(value));

test("díry ve sledování: od konce známé ceny do dalšího záznamu, navazující záznamy díru nemají", () => {
  const entries = [
    { t: start, s: start + 50 * DAY, p: { original: 100 }, a: "in" },
    { t: start + 50 * DAY, s: start + 88 * DAY, p: { original: 90 }, a: "in" }, // navazuje na první
    { t: start + 170 * DAY, s: start + 190 * DAY, p: { original: 95 }, a: "in" }, // 82 dní nikdo nic neviděl
    { t: start + 191 * DAY, s: start + 200 * DAY, p: { original: 95 }, a: "order" }, // do priceGapDays = bez díry
  ];
  assert.deepEqual(plain(AlzaCore.getHistoryGaps(entries)), [{ index: 1, from: start + 88 * DAY + GAP, to: start + 170 * DAY }]);
  assert.deepEqual(plain(AlzaCore.getHistoryGaps(entries.slice(0, 2))), [], "poslední záznam díru za sebou nemá");
  assert.deepEqual(plain(AlzaCore.getHistoryGaps([])), []);
});

test("díry ve sledování: stejná cena viděná po dlouhé pauze je nový záznam a mezi nimi díra", () => {
  const now = start + 150 * DAY;
  const entries = [{ t: start, s: start, p: { original: 1000 }, a: "in" }];
  AlzaCore.appendHistory(entries, { original: 1000 }, "in", null, { now });
  assert.equal(entries.length, 2);
  assert.deepEqual(plain(AlzaCore.getHistoryGaps(entries)), [{ index: 0, from: start + GAP, to: now }]);
});

// === Vykreslení (src/content/history-chart.js) nad náhradou DOM ===

const loadHistory = () => loadContent({ files: ["src/content/insights.js", "src/content/targets.js", "src/content/history.js", "src/content/history-chart.js"] });
// 1 000 Kč → po 10 dnech 900 Kč (navazuje) → díra → 800 Kč → díra → 800 Kč (stejná cena po pauze)
const CHART_ENTRIES = [
  { t: start, s: start + 10 * DAY, p: { original: 1000 }, a: "in" },
  { t: start + 10 * DAY, s: start + 20 * DAY, p: { original: 900 }, a: "in" },
  { t: start + 60 * DAY, s: start + 70 * DAY, p: { original: 800 }, a: "order" },
  { t: start + 100 * DAY, s: start + 100 * DAY, p: { original: 800 }, a: "order" },
];
const number = (node, name) => Number(node.getAttribute(name));
const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-6, `${message}: ${actual} ≠ ${expected}`);

// Graf a jeho kreslicí plocha (podle průhledné vrstvy pro myš): at(t) = vodorovná poloha času t při zobrazení celé historie
function renderChart(entries = CHART_ENTRIES) {
  const { tracker } = loadHistory();
  const box = tracker.createHistoryChart(entries, null, null);
  const overlay = box.byClass("alza-price-tracker-history-overlay")[0];
  const plot = { x: number(overlay, "x"), y: number(overlay, "y"), width: number(overlay, "width"), height: number(overlay, "height") };
  const at = (t) => plot.x + ((t - entries[0].t) / (entries[entries.length - 1].s - entries[0].t)) * plot.width;
  return { tracker, box, overlay, plot, at };
}

test("graf historie: čára končí koncem známé ceny a přes díru nevede ani svislým skokem", () => {
  const { box, at } = renderChart();
  const lines = box.byClass("alza-price-tracker-history-line");
  assert.equal(lines.length, 1, "jeden typ ceny = jedna čára");
  // Úseky „M x,y H x2“ a případný svislý skok „V y2“ na cenu dalšího záznamu
  const segments = lines[0].getAttribute("d").split("M").filter(Boolean).map((part) => {
    const [, x1, y, x2, jump] = part.match(/^([\d.]+),([\d.]+)H([\d.]+)(?:V([\d.]+))?$/);
    return { x1: Number(x1), y: Number(y), x2: Number(x2), jump: jump === undefined ? null : Number(jump) };
  });
  assert.equal(segments.length, 4);
  near(segments[0].x1, at(start), "první úsek začíná prvním záznamem");
  near(segments[0].x2, at(start + 10 * DAY), "a končí změnou ceny");
  near(segments[0].jump, segments[1].y, "navazující záznam: svislý skok na novou cenu");
  near(segments[1].x1, at(start + 10 * DAY), "druhý úsek");
  near(segments[1].x2, at(start + 20 * DAY + GAP), "končí priceGapDays po posledním potvrzení, ne dalším záznamem");
  assert.ok(segments[1].x2 < at(start + 60 * DAY) - 100, "do dalšího záznamu čára nevede");
  assert.equal(segments[1].jump, null, "přes díru žádný svislý skok");
  near(segments[2].x1, at(start + 60 * DAY), "třetí úsek začíná až dalším pozorováním");
  near(segments[2].x2, at(start + 70 * DAY + GAP), "třetí úsek končí koncem známé ceny");
  assert.equal(segments[2].jump, null);
  near(segments[3].x1, at(start + 100 * DAY), "poslední záznam");
  near(segments[3].x2, at(start + 100 * DAY), "poslední záznam končí posledním potvrzením");
  assert.ok(segments[0].y < segments[1].y && segments[1].y < segments[2].y, "nižší cena je níž");
  assert.equal(segments[2].y, segments[3].y);

  // Body: první záznam, změny ceny a nový začátek sledování po díře (i se stejnou cenou)
  const points = box.byTag("circle").map((circle) => number(circle, "cx"));
  assert.equal(points.length, 4);
  [0, 10, 60, 100].forEach((day, index) => near(points[index], at(start + day * DAY), `bod ${index}`));
  const steady = renderChart([CHART_ENTRIES[0], { ...CHART_ENTRIES[1], p: { original: 1000 }, a: "order" }]);
  assert.equal(steady.box.byTag("circle").length, 1, "stejná cena v navazujícím záznamu (změna dostupnosti) bod nemá");
});

test("graf historie: pás „nesledováno“ přesně vyplní díru, pás dostupnosti končí se známou cenou", () => {
  const { box, plot, at } = renderChart();
  const hatch = box.byTag("pattern")[0].getAttribute("id");
  const bands = box.byClass("alza-price-tracker-history-gap");
  assert.equal(bands.length, 2);
  [
    [start + 20 * DAY + GAP, start + 60 * DAY],
    [start + 70 * DAY + GAP, start + 100 * DAY],
  ].forEach(([from, to], index) => {
    const band = bands[index];
    near(number(band, "x"), at(from), `pás ${index} začíná koncem známé ceny`);
    near(number(band, "x") + number(band, "width"), at(to), `pás ${index} končí dalším záznamem`);
    assert.equal(number(band, "y"), plot.y);
    assert.equal(number(band, "height"), plot.height, "přes celou výšku grafu i pásu dostupnosti");
    assert.equal(band.getAttribute("fill"), `url(#${hatch})`);
  });
  const labels = box.byClass("alza-price-tracker-history-gap-label");
  assert.deepEqual(labels.map((label) => label.textContent), ["nesledováno", "nesledováno"]);
  near(number(labels[0], "x"), (at(start + 20 * DAY + GAP) + at(start + 60 * DAY)) / 2, "popisek uprostřed pásu");
  // Úzký pás popisek nemá (nevešel by se)
  const narrow = renderChart([CHART_ENTRIES[0], CHART_ENTRIES[1], { ...CHART_ENTRIES[2], t: start + 30 * DAY, s: start + 100 * DAY }]);
  assert.equal(narrow.box.byClass("alza-price-tracker-history-gap").length, 1);
  assert.equal(narrow.box.byClass("alza-price-tracker-history-gap-label").length, 0);

  // Pás dostupnosti (zaoblené obdélníky pod grafem)
  const availability = box.byTag("rect").filter((rect) => rect.getAttribute("rx") === "2");
  assert.equal(availability.length, 4);
  near(number(availability[1], "x"), at(start + 10 * DAY), "dostupnost druhého záznamu");
  near(number(availability[1], "x") + number(availability[1], "width"), at(start + 20 * DAY + GAP), "končí se známou cenou, ne dalším záznamem");
  assert.equal(number(availability[3], "width"), 2, "poslední záznam bez trvání má nejmenší šířku");
  assert.notEqual(availability[1].getAttribute("fill"), availability[2].getAttribute("fill"), "skladem a na objednávku jinou barvou");

  // Styly všech tříd díry, které graf opravdu vykreslil
  const css = read("css/main.css");
  const classes = box.all().flatMap((node) => (node.getAttribute("class") || "").split(/\s+/)).filter((name) => name.startsWith("alza-price-tracker-history-gap"));
  assert.deepEqual([...new Set(classes)].sort(), ["alza-price-tracker-history-gap", "alza-price-tracker-history-gap-bg", "alza-price-tracker-history-gap-hatch", "alza-price-tracker-history-gap-label"]);
  [...new Set(classes), "alza-price-tracker-history-gap-row"].forEach((name) => assert.ok(css.includes(`.${name}`), `styl .${name}`));
});

test("graf historie: bublina nad dírou říká „nesledováno“, jinde ukazuje cenu záznamu", () => {
  const { tracker, box, overlay, at } = renderChart();
  const svg = box.byTag("svg")[0];
  const wrap = box.byClass("alza-price-tracker-history-chart")[0];
  const tooltip = box.byClass("alza-price-tracker-history-tooltip")[0];
  // Graf vykreslený v měřítku 1 : 1 – poloha myši = souřadnice v grafu
  const width = Number(svg.getAttribute("viewBox").split(" ")[2]);
  svg.rect = wrap.rect = { left: 0, top: 0, width, height: 300, right: width, bottom: 300 };
  const hover = (t) => {
    overlay.dispatch("mousemove", { clientX: at(t) });
    return tooltip.textContent;
  };

  const inGap = hover(start + 40 * DAY);
  assert.equal(tooltip.style.display, "block");
  assert.ok(inGap.includes("Cena nebyla sledována"), inGap);
  assert.ok(inGap.includes(`${tracker.formatDateTime(start + 20 * DAY + GAP)} – ${tracker.formatDateTime(start + 60 * DAY)}`), "od kdy do kdy");
  assert.ok(!inGap.includes(tracker.formatPrice(900)), "cena posledního záznamu v díře neplatí");

  const tracked = hover(start + 15 * DAY);
  assert.ok(tracked.includes(tracker.formatPrice(900)) && tracked.includes("Skladem"), tracked);
  assert.ok(!tracked.includes("Cena nebyla sledována"));
  // Hranice díry: do priceGapDays po posledním potvrzení cena ještě platí, hned potom už ne
  assert.ok(hover(start + 20 * DAY + GAP - DAY / 2).includes(tracker.formatPrice(900)));
  assert.ok(hover(start + 20 * DAY + GAP + DAY / 2).includes("Cena nebyla sledována"));
  assert.ok(hover(start + 60 * DAY + DAY / 2).includes(tracker.formatPrice(800)), "po díře cena dalšího záznamu");
  assert.ok(hover(start + 99 * DAY).includes("Cena nebyla sledována"), "druhá díra");

  overlay.dispatch("mouseleave");
  assert.equal(tooltip.style.display, "none");
});

test("tabulka historie: řádek „Nesledováno“ leží mezi záznamy, které díra odděluje", () => {
  const { tracker } = loadHistory();
  const table = tracker.createHistoryTable(CHART_ENTRIES);
  assert.deepEqual(table.byTag("th").map((cell) => cell.textContent), ["Od", "Do", "Původní cena", "Dostupnost"]);
  const rows = table.byTag("tbody")[0].children;
  const isGap = (row) => row.className === "alza-price-tracker-history-gap-row";
  // Nejnovější nahoře: 4. záznam, díra, 3. záznam, díra, 2. a 1. záznam (navazují – bez díry)
  assert.deepEqual(rows.map((row) => (isGap(row) ? "díra" : row.children[0].textContent)), [
    tracker.formatDateTime(start + 100 * DAY),
    "díra",
    tracker.formatDateTime(start + 60 * DAY),
    "díra",
    tracker.formatDateTime(start + 10 * DAY),
    tracker.formatDateTime(start),
  ]);
  const range = (from, to) => `Nesledováno ${tracker.formatDateTime(from)} – ${tracker.formatDateTime(to)}`;
  assert.equal(rows[1].textContent, `${range(start + 70 * DAY + GAP, start + 100 * DAY)} (28 dní)`);
  assert.equal(rows[3].textContent, `${range(start + 20 * DAY + GAP, start + 60 * DAY)} (38 dní)`);
  assert.equal(rows[1].children.length, 1);
  assert.equal(rows[1].children[0].colSpan, 4, "přes všechny sloupce (od, do, cena, dostupnost)");
  // Řádek po díře ukazuje změnu proti poslednímu známému stavu
  assert.equal(rows[2].children[2].textContent, `▼ ${tracker.formatPrice(800)}`);
  assert.equal(rows[0].children[2].textContent, tracker.formatPrice(800), "stejná cena po pauze bez šipky");
});

test("tabulka historie: délka díry pod jeden den v hodinách, jinak v celých dnech dolů (audit 2026-11-20 č. 20)", () => {
  const HOUR = 3600e3;
  const { tracker } = loadHistory();
  // Dva záznamy, mezi nimiž je díra dané délky (začíná priceGapDays po prvním)
  const gapText = (length) => {
    const entries = [
      { t: start, s: start, p: { original: 100 }, a: "in" },
      { t: start + GAP + length, s: start + GAP + length, p: { original: 100 }, a: "in" },
    ];
    const row = tracker.createHistoryTable(entries).byClass("alza-price-tracker-history-gap-row")[0];
    const prefix = `Nesledováno ${tracker.formatDateTime(start + GAP)} – ${tracker.formatDateTime(start + GAP + length)}`;
    assert.ok(row.textContent.startsWith(prefix), row.textContent);
    return row.textContent.slice(prefix.length);
  };
  assert.equal(gapText(18 * HOUR), " (18 h)", "dřív „(1 den)“");
  assert.equal(gapText(12 * HOUR), " (12 h)");
  assert.equal(gapText(23.9 * HOUR), " (23 h)");
  assert.equal(gapText(HOUR), " (1 h)");
  assert.equal(gapText(40 * 60e3), "", "pod hodinu jen časy od–do");
  assert.equal(gapText(24 * HOUR), " (1 den)");
  assert.equal(gapText(36 * HOUR), " (1 den)", "dřív zaokrouhleno na „2 dny“");
  assert.equal(gapText(47 * HOUR), " (1 den)");
  assert.equal(gapText(48 * HOUR), " (2 dny)");
  assert.equal(gapText(5.6 * DAY), " (5 dní)");
  tracker.state.uiLanguage = "hu";
  const hu = tracker.createHistoryTable([{ t: start, s: start, p: { original: 100 }, a: "in" }, { t: start + GAP + 18 * HOUR, s: start + GAP + 18 * HOUR, p: { original: 100 }, a: "in" }]);
  assert.ok(hu.byClass("alza-price-tracker-history-gap-row")[0].textContent.endsWith(" (18 h)"), "jednotka „h“ ve všech jazycích");
});
