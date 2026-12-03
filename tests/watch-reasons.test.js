// Důvody hlídání produktu (AlzaCore.getWatchedListIndex, getWatchReasons, formatWatchReasons) – zvoneček u položky
// seznamu (content/watch.js) a štítek „Hlídáte“ ve výpisu (listing-memory.js)
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("vm");
const { loadCore } = require("./load-core");

const { AlzaCore, context } = loadCore({ files: ["src/content/texts.js"] });
const TEXTS = vm.runInContext("AlzaPriceTrackerTexts", context);
const plain = (value) => JSON.parse(JSON.stringify(value));
const NOW = Date.UTC(2026, 10, 18, 12);
const LISTS = {
  "alza_cz|1": { domain: "alza_cz", name: "Hračky", products: { "https://www.alza.cz/lego-d100.htm": {}, "https://www.alza.cz/x?dq=200": {} } },
  "alza_cz|2": { domain: "alza_cz", name: "Táta", products: { "https://www.alza.cz/jiny-nazev-d100.htm?o=2": {} } },
  "alza_sk|3": { domain: "alza_sk", name: "Cudzí doména", products: { "https://www.alza.sk/lego-d100.htm": {} } },
  "alza_cz|4": null, // poškozená položka
};

test("getWatchedListIndex: seznamy domény podle čísla produktu, jiná doména a poškozené položky stranou", () => {
  const index = AlzaCore.getWatchedListIndex(LISTS, "alza_cz");
  assert.deepEqual(plain(index.get("100")), [
    { key: "alza_cz|1", name: "Hračky" },
    { key: "alza_cz|2", name: "Táta" },
  ]);
  assert.deepEqual(plain(index.get("200")), [{ key: "alza_cz|1", name: "Hračky" }]);
  assert.equal(AlzaCore.getWatchedListIndex(null, "alza_cz").size, 0);
});

test("getWatchReasons: samostatně, seznamy bez otevřeného, nákup jen ve lhůtě a se zapnutou volbou", () => {
  const listIndex = AlzaCore.getWatchedListIndex(LISTS, "alza_cz");
  const watchProducts = { alza_cz_100: { since: NOW - 1000 } };
  const purchases = { alza_cz_100: { returnUntil: NOW + 1000 }, alza_cz_300: { returnUntil: NOW - 1 } };
  const url = "https://www.alza.cz/lego-d100.htm";

  const all = AlzaCore.getWatchReasons(url, "alza_cz", { watchProducts, listIndex, purchases, watchPurchases: true, now: NOW });
  assert.deepEqual(plain(all), { own: { since: NOW - 1000 }, lists: ["Hračky", "Táta"], purchaseUntil: NOW + 1000, watched: true });

  const inOpenList = AlzaCore.getWatchReasons(url, "alza_cz", { listIndex, skipListKey: "alza_cz|1", now: NOW });
  assert.deepEqual(plain(inOpenList.lists), ["Táta"], "otevřený seznam ukazuje záložka");

  const onlyOpen = AlzaCore.getWatchReasons("https://www.alza.cz/x?dq=200", "alza_cz", { listIndex, skipListKey: "alza_cz|1", now: NOW });
  assert.equal(onlyOpen.watched, false);

  assert.equal(AlzaCore.getWatchReasons(url, "alza_cz", { purchases, now: NOW }).purchaseUntil, null, "bez volby watchPurchases");
  assert.equal(AlzaCore.getWatchReasons("https://www.alza.cz/a-d300.htm", "alza_cz", { purchases, watchPurchases: true, now: NOW }).watched, false, "lhůta vypršela");
  assert.deepEqual(plain(AlzaCore.getWatchReasons(url, "alza_cz", { watchProducts: { alza_cz_100: { since: "x" } } }).own), { since: null }, "záznam ze zálohy bez času");
  assert.equal(AlzaCore.getWatchReasons(url, "alza_cz").watched, false, "bez dat");
  assert.equal(AlzaCore.getWatchReasons(url, "alza_cz", { productKey: "alza_cz_100", watchProducts }).watched, true, "hotový klíč produktu");
});

test("formatWatchReasons: řádky bubliny ve všech jazycích bez nevyplněných parametrů", () => {
  const reasons = { own: { since: NOW }, lists: ["Elektro", "Táta"], purchaseUntil: NOW + 86400000, watched: true };
  for (const lang of ["cz", "sk", "hu", "en"]) {
    const translate = (key, ...params) => AlzaCore.translateFrom(TEXTS, lang, key, params);
    const lines = AlzaCore.formatWatchReasons(reasons, translate, lang);
    assert.equal(lines.length, 3, lang);
    lines.forEach((line) => assert.doesNotMatch(line, /\{\d\}|watchReason/, `${lang}: ${line}`));
    assert.match(lines[1], /Elektro, Táta/);
  }
  const cz = (key, ...params) => AlzaCore.translateFrom(TEXTS, "cz", key, params);
  assert.deepEqual(plain(AlzaCore.formatWatchReasons({ own: { since: null }, lists: ["Elektro"], purchaseUntil: null }, cz, "cz")), ["samostatně", "v seznamu Elektro"]);
});
