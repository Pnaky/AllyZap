// Malý graf v kartě na detailu produktu (createProductSparkline v src/content/product-panel.js): cena platí jen po
// dobu, kdy byla sledovaná – díra ve sledování čáru i výplň přeruší, stejně jako ve velkém grafu historie (audit
// 2026-11-20 č. 3). Funkce běží nad náhradou SVG prvků (prosté objekty), jádro je skutečné.
// Spuštění: node --test "tests/*.test.js"
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { loadCore } = require("./load-core");

const DAY = 86400e3;
const W = 560;
const LEFT = 4;
const PLOT = W - 8; // m.l + m.r

function loadSparkline() {
  const { AlzaCore, context } = loadCore();
  const node = (name, attrs = {}) => ({ name, attrs, children: [], style: {}, textContent: "", appendChild(child) { this.children.push(child); } });
  context.document = { createElement: (name) => node(name) };
  vm.runInContext("var AlzaPriceTracker = {};", context);
  Object.assign(context.AlzaPriceTracker, {
    state: {},
    config: { historyMilestoneColors: { min: "#111", target: "#222" } },
    createSvgEl: (name, attrs) => node(name, attrs),
    createEl: (name, className) => node(name, { class: className }),
    formatPrice: (value) => `${value} Kč`,
    formatDate: (time) => String(time),
    translate: (key) => key,
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "src/content/product-panel.js"), "utf8"), context, { filename: "src/content/product-panel.js" });
  const draw = (entries, min = null, target = null) => {
    const svg = context.AlzaPriceTracker.createProductSparkline(entries, min, target).children[0];
    const paths = svg.children.filter((child) => child.name === "path");
    return {
      line: paths.find((child) => child.attrs.class === "alza-price-tracker-product-spark-line").attrs.d,
      areas: paths.filter((child) => child.attrs.class === "alza-price-tracker-product-spark-area").map((child) => child.attrs.d),
    };
  };
  return { AlzaCore, draw };
}

test("malý graf: díra ve sledování přeruší čáru i výplň – cena viděná jednou před 150 dny neplatí 150 dní", () => {
  const { AlzaCore, draw } = loadSparkline();
  const span = 152 * DAY;
  const x = (time) => LEFT + (time / span) * PLOT;
  const entries = [
    { t: 0, s: 0, p: { original: 800 }, a: "in" },
    { t: 150 * DAY, s: span, p: { original: 1000 }, a: "in" },
  ];
  const { line, areas } = draw(entries);
  // Dva samostatné úseky (dvakrát M, žádné L přes díru); první končí koncem známé ceny, ne začátkem dalšího záznamu
  assert.equal(line.split("M").length - 1, 2);
  assert.ok(!line.includes("L"), line);
  const knownEnd = AlzaCore.priceGapDays * DAY;
  assert.ok(line.startsWith(`M${x(0)},`), line);
  assert.ok(line.includes(`H${x(knownEnd)}M${x(150 * DAY)},`), `první úsek končí v ${x(knownEnd)}: ${line}`);
  assert.ok(line.endsWith(`H${x(span)}`), line);
  // Výplň zvlášť pod každým úsekem – žádná přes nesledovanou dobu
  assert.equal(areas.length, 2);
  assert.ok(areas[0].startsWith(`M${x(0)},`) && areas[0].endsWith(`H${x(0)}Z`), areas[0]);
  assert.ok(areas[1].startsWith(`M${x(150 * DAY)},`) && areas[1].endsWith(`H${x(150 * DAY)}Z`), areas[1]);
  assert.ok(!areas[0].includes(`${x(150 * DAY)}`), "první výplň nesahá k druhému záznamu");
});

test("malý graf: souvisle sledovaná historie zůstává jedna čára se schody", () => {
  const { draw } = loadSparkline();
  const entries = [
    { t: 0, s: 10 * DAY, p: { original: 100 }, a: "in" },
    { t: 10 * DAY, s: 19 * DAY, p: { original: 90 }, a: "in" },
    { t: 20 * DAY, s: 30 * DAY, p: { original: 95 }, a: "in" }, // do priceGapDays od posledního potvrzení = bez díry
  ];
  const { line, areas } = draw(entries);
  assert.equal(line.split("M").length - 1, 1);
  assert.equal(line.split("L").length - 1, 2);
  assert.equal(areas.length, 1);
});

test("malý graf: záznam bez ceny čáru přeruší, prázdná historie nespadne", () => {
  const { draw, AlzaCore } = loadSparkline();
  const entries = [
    { t: 0, s: 5 * DAY, p: { original: 100 }, a: "in" },
    { t: 5 * DAY, s: 9 * DAY, p: {}, a: "out" }, // neprodává se
    { t: 9 * DAY, s: 12 * DAY, p: { original: 120 }, a: "in" },
  ];
  assert.equal(AlzaCore.getHistoryGaps(entries).length, 0);
  const { line, areas } = draw(entries);
  assert.equal(line.split("M").length - 1, 2);
  assert.equal(areas.length, 2);
});
