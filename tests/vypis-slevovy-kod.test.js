// Box se slevovým kódem ve výpisu a karuselech (homepage, detail): „Slevový kód -25 %“, „69 990,-“, „Bez kódu
// 93 320,-“. Četl se jako akční cena bez původní – v historii se pak střídal s cenami z detailu (kód + původní)
// a hlídaný produkt „měnil stav“ při každé kontrole na pozadí
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadCore } = require("./load-core.js");

const { AlzaCore } = loadCore();
const plain = (value) => JSON.parse(JSON.stringify(value));

// Falešný DOM jako v tests/issue4-decisions.test.js: querySelector hledá podle poslední třídy každé části selektoru,
// :not(...) se ignoruje – proto se přeškrtnutá cena v testu odlišuje jen třídou --strike, kterou nonMemberPrice vynechává
function el(classes = "", text = "", children = []) {
  const names = classes.split(/\s+/).filter(Boolean);
  const node = {
    classList: { contains: (name) => names.includes(name), [Symbol.iterator]: () => names[Symbol.iterator]() },
    textContent: text,
    children,
    getAttribute: () => null,
    closest: () => null,
    querySelectorAll(selector) {
      const wanted = selector
        .split(",")
        .map((part) => part.trim().split(/\s+/).pop().replace(/:not\([^)]*\)/g, "").replace(/\[.*\]$/, ""))
        .filter((part) => part.startsWith("."))
        .map((part) => part.slice(1));
      const found = [];
      const walk = (current) =>
        current.children.forEach((child) => {
          if (wanted.some((name) => child.classList.contains(name))) found.push(child);
          walk(child);
        });
      walk(node);
      return found;
    },
    querySelector(selector) {
      return node.querySelectorAll(selector)[0] || null;
    },
  };
  return node;
}

const codeBox = (price, withoutCode, strike = null) =>
  el("item", "", [
    el("ads-pb ads-pb--small ads-pb--code ads-pb--basic", "", [
      el("ads-pb__header", "Slevový kód -25 %"),
      el("ads-pb__price-value", price),
      ...(withoutCode ? [el("ads-pb__original-price", withoutCode)] : []),
      ...(strike ? [el("ads-pb__original-price--strike", strike)] : []),
    ]),
  ]);

test("výpis: box se slevovým kódem = cena s kódem + původní cena (jako detail), ne akční cena", () => {
  assert.deepEqual(plain(AlzaCore.extractPricesFromListingItem(codeBox("69 990,-", "Bez kódu 93 320,-"))), { original: 93320, discount: 69990 });
  // Bez ceny „Bez kódu“ jen cena s kódem
  assert.deepEqual(plain(AlzaCore.extractPricesFromListingItem(codeBox("69 990,-", null))), { discount: 69990 });
});

test("výpis: kód na akční cenu – „Bez kódu“ pod přeškrtnutou je akční cena", () => {
  assert.deepEqual(plain(AlzaCore.extractPricesFromListingItem(codeBox("64 990,-", "Bez kódu 71 241,-", "93 320,-"))), { original: 93320, discount: 64990, special: 71241 });
});

test("historie: box se slevovým kódem souhlasí se záznamem z detailu – žádný nový záznam, jen posunutá kontrola", () => {
  const NOW = Date.UTC(2026, 11, 6, 20);
  const detail = { cashback: 59990, discount: 69990, original: 93320 };
  const entries = [{ t: NOW - 3600000, s: NOW - 3600000, p: { ...detail }, a: "in" }];
  const prices = AlzaCore.extractPricesFromListingItem(codeBox("69 990,-", "Bez kódu 93 320,-"));
  assert.equal(AlzaCore.appendListingObservation(entries, prices, null, { now: NOW }), true);
  assert.equal(entries.length, 1, "žádný nový záznam");
  assert.deepEqual(plain(entries[0].p), detail, "ceny z detailu (i cashback) zůstanou");
  assert.equal(entries[0].s, NOW);
});

// === Oprava uložené historie (AlzaCore.removeListingCodeEntries, úklid listingCodeBox-2026-12) ===

const H = 3600000;
const T0 = Date.UTC(2026, 11, 5, 19);
const detail = { cashback: 59990, discount: 69990, original: 93320 };
const at = (hours, p, extra = {}) => ({ t: T0 + hours * H, s: T0 + hours * H + H / 2, p: { ...p }, a: "in", ...extra });

test("removeListingCodeEntries: střídání karuselu s detailem → jeden souvislý záznam z detailu", () => {
  const before = { cashback: 47851, discount: 57851, original: 99986 };
  const entries = [
    at(-80, before),
    at(-79, { special: 57851 }), // 1. 12. – totéž s kódem 57 851
    at(-78, before),
    at(-77, detail),
    at(-76, { special: 69990 }),
    at(-75, detail),
    at(-74, { special: 69990 }),
    at(-73, { special: 69990 }), // dva po sobě – soused z detailu se hledá přes ně
    at(-72, detail),
  ];
  assert.equal(AlzaCore.removeListingCodeEntries(entries), 4);
  assert.deepEqual(plain(entries.map((entry) => entry.p)), [before, detail]);
  assert.equal(entries[1].t, T0 - 77 * H);
  assert.equal(entries[1].s, T0 - 72 * H + H / 2, "sloučený záznam končí poslední kontrolou");
});

test("removeListingCodeEntries: skutečná akční cena, jiná cena a změna názvu zůstanou", () => {
  const entries = [
    at(0, detail),
    at(1, { special: 64990 }), // jiná částka než kód – skutečná změna
    at(2, { special: 69990, original: 93320 }), // akční s přeškrtnutou – z detailu
    at(3, { special: 69990 }, { n: "Nový název" }),
    at(4, { original: 93320 }),
    at(5, { special: 50000 }), // bez souseda s kódem
  ];
  const copy = plain(entries);
  assert.equal(AlzaCore.removeListingCodeEntries(entries), 0);
  assert.deepEqual(plain(entries), copy);
  assert.equal(AlzaCore.removeListingCodeEntries(undefined), 0);
});

test("removeListingCodeEntries: přes díru ve sledování se neslučuje", () => {
  const gap = (AlzaCore.priceGapDays + 1) * 24;
  const entries = [at(0, detail), at(1, { special: 69990 }), at(1 + gap, detail)];
  assert.equal(AlzaCore.removeListingCodeEntries(entries), 1);
  assert.equal(entries.length, 2);
});

test("runCleanups listingCodeBox-2026-12: jednou vyčistí historie všech produktů", async () => {
  const { context, chrome } = loadCore({
    storage: {
      alzaHistory_alza_cz_1: [at(0, detail), at(1, { special: 69990 }), at(2, detail)],
      alzaHistory_alza_cz_2: [at(0, { original: 500 })],
      alzaPrice_alza_cz_1: { url: "https://www.alza.cz/tv-d1.htm" },
    },
    files: ["src/shared/store.js"],
  });
  const store = context.AlzaStore;
  const data = chrome.storage.local.data;
  data.alzaCleanups = Object.fromEntries(Object.keys(store.cleanups).filter((name) => name !== "listingCodeBox-2026-12").map((name) => [name, 1]));
  assert.equal(await store.runCleanups(), 1);
  assert.equal(data.alzaHistory_alza_cz_1.length, 1);
  assert.equal(data.alzaHistory_alza_cz_2.length, 1);
  data.alzaHistory_alza_cz_1.push(at(3, { special: 69990 }), at(4, detail));
  assert.equal(await store.runCleanups(), 0, "podruhé už neběží");
  assert.equal(data.alzaHistory_alza_cz_1.length, 3);
});
