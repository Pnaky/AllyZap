// Detail zboží, které není skladem (hlášení 2026-12-21: LEGO 60469 „Očekáváme“): skript Alzy dočte záložku
// Alternativy se zlevněnými dlaždicemi jiných produktů a detail do 2026.12.21 bral jejich přeškrtnutou cenu jako
// původní cenu produktu. Otevřená stránka ukládala { special: 1 949, original: 2 799 }, kontrola na pozadí (stažené
// HTML alternativy nemá) { original: 1 949 } – historie se střídala a chodily falešné změny „Původní cena: 2 799 → 1 949“.
// Oprava čtení (extractPricesFromDocument) a uložených dat (foreignComparePrice-2026-12). node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadCore } = require("./load-core");

const plain = (value) => JSON.parse(JSON.stringify(value));
const URL_A = "https://www.alza.cz/hracky/lego-city-60469-hlavni-vlakove-nadrazi-d12914511.htm";
const URL_B = "https://www.alza.cz/lego-d202.htm";
const H = 60 * 60 * 1000;
const T0 = Date.UTC(2026, 11, 21, 10);

function setup(storage = {}) {
  const { AlzaCore, chrome, context } = loadCore({ storage, files: ["src/shared/store.js"] });
  context.AlzaStore.isWriter = true;
  return { AlzaCore, AlzaStore: context.AlzaStore, data: chrome.storage.local.data };
}

// Falešný DOM: prvek s třídami, textem a potomky; querySelector hledá podle poslední třídy každé části selektoru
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

// Hlavní box bez akce a pod ním záložka Alternativy se zlevněnou dlaždicí jiného produktu
const mainBox = (children) => el("js-price-detail__main-price-box-wrapper", "", [el("ads-pb js-price-box ads-pb--basic ads-pb--big", "", children)]);
const alternatives = () =>
  el("block-alternatives", "", [
    el("box browsingitem", "", [el("ads-pb js-price-box ads-pb--discount", "", [el("ads-pb__header", "Zlevněno -11 %"), el("ads-pb__price-value", "2 489,-"), el("ads-pb__original-price ads-pb__original-price--strike js-compare-price", "2 799,-")])]),
  ]);

test("detail: přeškrtnutá cena dlaždice v Alternativách se nebere jako původní cena produktu", () => {
  const { AlzaCore } = setup();
  const doc = el("", "", [mainBox([el("ads-pb__price-value", "1 949,-")]), alternatives()]);
  assert.deepEqual(plain(AlzaCore.extractPricesFromDocument(doc)), { original: 1949 });
  // Vlastní přeškrtnutá cena v hlavním boxu platí dál
  const discounted = el("", "", [
    el("js-price-detail__main-price-box-wrapper", "", [el("ads-pb ads-pb--discount", "", [el("ads-pb__price-value", "1 949,-"), el("js-compare-price", "2 199,-")])]),
    alternatives(),
  ]);
  assert.deepEqual(plain(AlzaCore.extractPricesFromDocument(discounted)), { original: 2199, special: 1949 });
  // Starý vzhled bez hlavního boxu – přeškrtnutá cena z celé stránky jako dřív
  const legacy = el("", "", [el("price-box__compare-price", "2 199,-")]);
  assert.equal(AlzaCore.extractPricesFromDocument(legacy).original, 2199);
});

const good = (t, a = "expected") => ({ t, s: t + H - 1, p: { original: 1949 }, a });
const bad = (t, a = "expected") => ({ t, s: t, p: { special: 1949, original: 2799 }, a });

test("removeForeignCompareEntries: střídání s cizí přeškrtnutou cenou zmizí, i poslední záznam; zbytek se sloučí", () => {
  const { AlzaCore } = setup();
  const entries = [good(T0 - 40 * H, "in"), good(T0), bad(T0 + H), good(T0 + 2 * H), bad(T0 + 3 * H), good(T0 + 4 * H), bad(T0 + 5 * H)];
  assert.deepEqual(plain(AlzaCore.removeForeignCompareEntries(entries)), [2799]);
  assert.deepEqual(
    plain(entries.map(({ t, p, a }) => ({ t, p, a }))),
    [
      { t: T0 - 40 * H, p: { original: 1949 }, a: "in" },
      { t: T0, p: { original: 1949 }, a: "expected" },
    ]
  );
  assert.equal(entries[1].s, T0 + 4 * H + H - 1, "sloučený záznam končí poslední kontrolou");
  assert.deepEqual(plain(AlzaCore.removeForeignCompareEntries(entries)), [], "podruhé beze změny");
});

test("removeForeignCompareEntries: box s nadpisem (Benefit) – opravou je záznam bez původní ceny", () => {
  const { AlzaCore } = setup();
  const plainBenefit = (t) => ({ t, s: t, p: { benefit: 410 }, a: "expected" });
  const foreign = (t) => ({ t, s: t, p: { benefit: 410, original: 999 }, a: "expected" });
  const entries = [plainBenefit(T0), foreign(T0 + H), plainBenefit(T0 + 2 * H)];
  assert.deepEqual(plain(AlzaCore.removeForeignCompareEntries(entries)), [999]);
  assert.equal(entries.length, 1);
});

test("removeForeignCompareEntries: skutečná změna přeškrtnuté ceny (bez střídání) zůstane", () => {
  const { AlzaCore } = setup();
  // Alza přidá přeškrtnutou cenu a ta platí dál
  const once = [good(T0), bad(T0 + H), { ...bad(T0 + 2 * H), a: "in" }];
  assert.deepEqual(plain(AlzaCore.removeForeignCompareEntries(once)), []);
  assert.equal(once.length, 3);
  // Jediná původní cena mezi záznamy bez ceny (prodej na chvíli obnoven) – oprava neexistuje
  const noPrice = [{ t: T0, s: T0, p: {}, a: "out" }, { t: T0 + H, s: T0 + H, p: { original: 2799 }, a: "in" }, { t: T0 + 2 * H, s: T0 + 2 * H, p: {}, a: "out" }];
  assert.deepEqual(plain(AlzaCore.removeForeignCompareEntries(noPrice)), []);
  // Záznam se změnou názvu se nemaže
  const named = [good(T0), { ...bad(T0 + H), n: "LEGO City" }, good(T0 + 2 * H)];
  assert.deepEqual(plain(AlzaCore.removeForeignCompareEntries(named)), []);
});

test("oprava foreignComparePrice-2026-12: historie, záznam ceny i přehled změn v popupu", async () => {
  const { AlzaCore, AlzaStore, data } = setup();
  const historyKey = AlzaCore.getHistoryKey("alza_cz", URL_A);
  const priceKey = AlzaCore.getPriceKey("alza_cz", URL_A);
  const otherHistoryKey = AlzaCore.getHistoryKey("alza_cz", URL_B);
  const productKey = AlzaCore.getProductKey("alza_cz", URL_A);
  const otherKey = AlzaCore.getProductKey("alza_cz", URL_B);
  const otherHistory = [good(T0), bad(T0 + H)]; // bez střídání – beze změny
  const line = AlzaCore.formatPriceDrop("cs", "Původní cena", 2799, 1949, "alza_cz");
  const done = Object.fromEntries(Object.keys(AlzaStore.cleanups).filter((name) => name !== "foreignComparePrice-2026-12").map((name) => [name, 1]));
  Object.assign(data, {
    [historyKey]: [good(T0 - 30 * 24 * H, "in"), good(T0), bad(T0 + H), good(T0 + 2 * H), bad(T0 + 3 * H)],
    [priceKey]: { url: URL_A, special: 1949, original: 2799, minPrice: { value: 1799, timestamp: T0 - 29 * 24 * H }, maxPrice: { value: 2799, timestamp: T0 + H }, maxLowestPrice: { value: 1949, timestamp: T0 }, oldLowestPrice: 1949, lastUpdated: T0 + 3 * H },
    [otherHistoryKey]: otherHistory,
    alzaWatchState: {
      recent: [
        { key: productKey, at: T0 + 2 * H, lines: [line], linesGross: [line], linesNet: ["Původní cena: 2 313 Kč → 1 611 Kč"] },
        { key: otherKey, at: T0, lines: ["Akční cena: 500 Kč → 450 Kč (-50 Kč, -10 %)"] },
      ],
      unseen: [productKey, otherKey],
    },
    alzaCleanups: done,
  });
  assert.ok((await AlzaStore.exclusive(() => AlzaStore.runCleanups())) > 0);
  assert.deepEqual(plain(data[historyKey].map((entry) => entry.p)), [{ original: 1949 }, { original: 1949 }]);
  const record = data[priceKey];
  assert.equal(record.original, 1949);
  assert.equal(record.special, undefined);
  assert.deepEqual(plain(record.maxPrice), { value: 1949, timestamp: T0 - 30 * 24 * H });
  assert.deepEqual(plain(record.minPrice), { value: 1799, timestamp: T0 - 29 * 24 * H }, "minimum beze změny");
  assert.deepEqual(plain(data[otherHistoryKey]), plain(otherHistory));
  assert.deepEqual(plain(data.alzaWatchState.recent.map((item) => item.key)), [otherKey]);
  assert.deepEqual(plain(data.alzaWatchState.unseen), [otherKey]);
  assert.ok(data.alzaCleanups["foreignComparePrice-2026-12"] > 0);
  // Podruhé se neběží
  assert.equal(await AlzaStore.exclusive(() => AlzaStore.runCleanups()), 0);
});

test("repairForeignCompareRecord: maximum z doby před historií ani skutečná původní cena se nemění", () => {
  const { AlzaCore } = setup();
  const entries = [good(T0)];
  const before = { original: 1949, maxPrice: { value: 2799, timestamp: T0 - H } };
  assert.equal(AlzaCore.repairForeignCompareRecord(before, entries, [2799]), false, "historie dobu maxima nepokrývá");
  const real = [{ t: T0, s: T0, p: { special: 1949, original: 2799 }, a: "in" }];
  assert.equal(AlzaCore.repairForeignCompareRecord({ special: 1949, original: 2799, maxPrice: { value: 2799, timestamp: T0 } }, real, [2799]), false);
});
