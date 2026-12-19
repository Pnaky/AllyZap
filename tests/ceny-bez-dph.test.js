// Ceny bez DPH (volba „Zobrazovat ceny bez DPH“ v účtu Alzy): ceny s DPH z anonymního API Alzy. Hodnoty z alza.cz
// 2026-12-04 – stránka s volbou zapnutou, API commodity/v1 bez cookies (ucik=null) s ceníkem ze stránky
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { loadCore, loadBackground } = require("./load-core");

const { AlzaCore, context } = loadCore();
const plain = (value) => JSON.parse(JSON.stringify(value));

// Odpovědi API (jen použitá pole) – pračka AEG (kód a cashback), FINISH (AlzaPlus+, hlavní = cena bez členství),
// AlzaEco (Benefit a přeškrtnutá cena)
const apiAeg = {
  priceInfo: {
    priceWithVat: "24 279,-",
    priceNoCurrency: 24279,
    priceWithoutVatNoCurrency: 20065.2893,
    comparePrice: null,
    comparePriceValueRounded: null,
    promoPrices: [
      { priceType: 3, formattedPrice: "20 637,-", unformattedPrice: 20637.15 },
      { priceType: 1, formattedPrice: "18 137,-", unformattedPrice: 18137.15 },
    ],
  },
};
const apiFinish = {
  priceInfo: {
    priceWithVat: "349,-",
    priceNoCurrency: 349,
    priceWithoutVatNoCurrency: 288.4298,
    comparePrice: null,
    promoPrices: [{ priceType: 4, formattedPrice: "244,-", unformattedPrice: 244.3 }],
  },
};
const apiEco = {
  priceInfo: { priceWithVat: "381,-", priceNoCurrency: 381.39, priceWithoutVatNoCurrency: 315.1985, comparePrice: "449,-", comparePriceValueRounded: 449, promoPrices: [] },
};

// Dokument detailu: cenový box s adresou API (data-api-url), hlavní cena a vedlejší cena („s DPH …“)
function detailDoc({ apiUrls = [], main = null, secondary = null }) {
  const attr = (url) => ({ getAttribute: (name) => (name === "data-api-url" ? url : null) });
  const box = {
    querySelector: (selector) => {
      if (selector === ".js-secondary-price") return secondary === null ? null : { textContent: secondary };
      if (selector.includes(".js-price-box__primary-price__value")) return main === null ? null : { textContent: main };
      return null;
    },
  };
  return {
    querySelector: (selector) => {
      if (selector === ".js-price-detail__main-price-box-wrapper") return box;
      if (selector === ".js-price-detail__main-price-box-wrapper [data-api-url]") return apiUrls[0] ? attr(apiUrls[0]) : null;
      if (selector === ".js-secondary-price") return secondary === null ? null : { textContent: secondary };
      return null;
    },
    querySelectorAll: (selector) => (selector === "[data-api-url]" ? apiUrls.map(attr) : []),
  };
}

const productUrl = "https://www.alza.cz/maxi/alzaeco-all-in-1-12v1-140-ks-d5693260.htm";

test("getGrossPriceApiUrl: anonymní dotaz s ceníkem ze stránky, bez osobního identifikátoru", () => {
  const doc = detailDoc({
    apiUrls: [
      "https://webapi.alza.cz/api/commodity/v1/5693260/explanationPrice/dialog?country=CZ&pgrik=p_pg2wv1_dd71c&ucik=TAJNE",
      "https://webapi.alza.cz/api/carousels/v1/commodities/5693260/bestsellers?country=CZ&pgrik=p_pg2wv1_dd71c&ucik=TAJNE",
    ],
  });
  const url = AlzaCore.getGrossPriceApiUrl(doc, "alza_cz", productUrl);
  assert.equal(url, "https://webapi.alza.cz/api/commodity/v1/5693260?country=CZ&pgrik=p_pg2wv1_dd71c&ucik=null");
  assert.ok(!url.includes("TAJNE"));
  // Jiný produkt, cizí hostitel, chybějící nebo podivný ceník, http
  assert.equal(AlzaCore.getGrossPriceApiUrl(doc, "alza_cz", "https://www.alza.cz/x-d1.htm"), null);
  assert.equal(AlzaCore.getGrossPriceApiUrl(detailDoc({ apiUrls: ["https://evil.example/api/commodity/v1/5693260?pgrik=p_1"] }), "alza_cz", productUrl), null);
  assert.equal(AlzaCore.getGrossPriceApiUrl(detailDoc({ apiUrls: ["https://webapi.alza.cz/api/commodity/v1/5693260?country=CZ"] }), "alza_cz", productUrl), null);
  assert.equal(AlzaCore.getGrossPriceApiUrl(detailDoc({ apiUrls: ["https://webapi.alza.cz/api/commodity/v1/5693260?pgrik=a%26b"] }), "alza_cz", productUrl), null);
  assert.equal(AlzaCore.getGrossPriceApiUrl(detailDoc({ apiUrls: ["http://webapi.alza.cz/api/commodity/v1/5693260?pgrik=p_1"] }), "alza_cz", productUrl), null);
  assert.equal(AlzaCore.getGrossPriceApiUrl(detailDoc({ apiUrls: ["nesmysl"] }), "alza_cz", productUrl), null);
  // SK a HU zatím ne
  assert.equal(AlzaCore.getGrossPriceApiUrl(doc, "alza_sk", productUrl), null);
  assert.equal(AlzaCore.getGrossPriceApiUrl(doc, "constructor", productUrl), null);
});

test("getVatPair: hlavní cena bez DPH a vedlejší s DPH, jen na stránce bez DPH", () => {
  assert.deepEqual(plain(AlzaCore.getVatPair(detailDoc({ main: "315,-", secondary: "s DPH 381,-" }))), { net: 315, gross: 381 });
  assert.deepEqual(plain(AlzaCore.getVatPair(detailDoc({ main: "77 124,-", secondary: "s DPH 93 320,-" }))), { net: 77124, gross: 93320 });
  assert.equal(AlzaCore.getVatPair(detailDoc({ main: "381,-", secondary: "bez DPH 315,-" })), null);
  assert.equal(AlzaCore.getVatPair(detailDoc({ main: null, secondary: "s DPH 381,-" })), null);
  assert.equal(AlzaCore.getVatPair(detailDoc({ main: "315,-", secondary: null })), null);
});

test("readGrossPrices: sazba produktu a ceny s DPH (hlavní, přeškrtnutá, akce)", () => {
  const aeg = AlzaCore.readGrossPrices(apiAeg, "alza_cz");
  assert.ok(Math.abs(aeg.rate - 1.21) < 0.0001);
  assert.deepEqual(plain(aeg.values.map(({ shown }) => shown)), [24279, 20637, 18137]);
  assert.deepEqual(plain(AlzaCore.readGrossPrices(apiEco, "alza_cz").values.map(({ shown }) => shown)), [381, 449]);
  // Bez ceny bez DPH nebo s nesmyslnou sazbou nic
  assert.equal(AlzaCore.readGrossPrices({ priceInfo: { priceNoCurrency: 100 } }, "alza_cz"), null);
  assert.equal(AlzaCore.readGrossPrices({ priceInfo: { priceNoCurrency: 200, priceWithoutVatNoCurrency: 100 } }, "alza_cz"), null);
  assert.equal(AlzaCore.readGrossPrices(null, "alza_cz"), null);
});

test("toGrossPrices: ceny stránky bez DPH → s DPH podle hodnoty, stejné typy a údaje", () => {
  const aeg = AlzaCore.readGrossPrices(apiAeg, "alza_cz");
  const pagePrices = { benefit: 20065, discount: { price: 17055, code: "ALZADNY15" }, cashback: { price: 14989, terms: "https://www.alza.cz/akce" } };
  assert.deepEqual(plain(AlzaCore.toGrossPrices(pagePrices, aeg, { net: 20065, gross: 24279 }, "alza_cz")), {
    benefit: 24279,
    discount: { price: 20637, code: "ALZADNY15" },
    cashback: { price: 18137, terms: "https://www.alza.cz/akce" },
  });
  // AlzaPlus+ člena: hlavní cena stránky je cena s A+ (API ji má jako akci typu 4)
  const finish = AlzaCore.readGrossPrices(apiFinish, "alza_cz");
  assert.deepEqual(plain(AlzaCore.toGrossPrices({ applus: 202 }, finish, { net: 202, gross: 244 }, "alza_cz")), { applus: 244 });
  // Přeškrtnutá cena – API ji dává jen zaokrouhlenou
  const eco = AlzaCore.readGrossPrices(apiEco, "alza_cz");
  assert.deepEqual(plain(AlzaCore.toGrossPrices({ original: 371, benefit: 315 }, eco, { net: 315, gross: 381 }, "alza_cz")), { original: 449, benefit: 381 });
});

test("toGrossPrices: převod by se spletl, cena podle API ne (cashback 49 579 bez DPH = 59 990)", () => {
  const gross = AlzaCore.readGrossPrices(
    { priceInfo: { priceNoCurrency: 93320, priceWithoutVatNoCurrency: 77123.9669, promoPrices: [{ unformattedPrice: 69990 }, { unformattedPrice: 59990 }] } },
    "alza_cz"
  );
  assert.equal(Math.round(49579 * 1.21), 59991);
  assert.deepEqual(plain(AlzaCore.toGrossPrices({ special: 77124, discount: 57843, cashback: 49579 }, gross, { net: 77124, gross: 93320 }, "alza_cz")), {
    special: 93320,
    discount: 69990,
    cashback: 59990,
  });
});

test("toGrossPrices: nesedí-li cokoli, nic (raději neuložit)", () => {
  const eco = AlzaCore.readGrossPrices(apiEco, "alza_cz");
  // Hlavní cena API nesedí s vedlejší cenou stránky (jiný ceník)
  assert.equal(AlzaCore.toGrossPrices({ benefit: 315 }, eco, { net: 315, gross: 382 }, "alza_cz"), null);
  // Cena, kterou API nezná
  assert.equal(AlzaCore.toGrossPrices({ benefit: 315, discount: 290 }, eco, { net: 315, gross: 381 }, "alza_cz"), null);
  // Bez dvojice cen nebo odpovědi API
  assert.equal(AlzaCore.toGrossPrices({ benefit: 315 }, eco, null, "alza_cz"), null);
  assert.equal(AlzaCore.toGrossPrices({ benefit: 315 }, null, { net: 315, gross: 381 }, "alza_cz"), null);
  // Dvě různé ceny API stejně blízko jedné ceně stránky
  const twin = AlzaCore.readGrossPrices({ priceInfo: { priceNoCurrency: 121, priceWithoutVatNoCurrency: 100, promoPrices: [{ unformattedPrice: 60.5 }, { unformattedPrice: 61.7 }] } }, "alza_cz");
  assert.equal(AlzaCore.findGrossPrice(50.5, twin, "alza_cz"), null);
  assert.equal(AlzaCore.findGrossPrice(50, twin, "alza_cz"), 61);
});

test("toGrossMeta: ceny jiných stavů a množstevní slevy sazbou hlavní ceny", () => {
  const meta = AlzaCore.toGrossMeta({ conditions: { current: "new", prices: { new: 315, unpacked: 290 } }, quantityTiers: [[1, 2, 315], [3, 100000, 300]] }, 1.21, "alza_cz");
  assert.deepEqual(plain(meta), { conditions: { current: "new", prices: { new: 381, unpacked: 351 } }, quantityTiers: [[1, 2, 381], [3, 100000, 363]] });
  assert.deepEqual(plain(AlzaCore.toGrossMeta({}, 1.21, "alza_cz")), { conditions: null, quantityTiers: null });
});

test("fetchGrossPrices: dotaz bez cookies, výsledek s DPH; chyba API nebo nesoulad = null", async () => {
  const calls = [];
  context.AbortController = AbortController;
  context.fetch = async (url, options) => {
    calls.push({ url, options });
    return { ok: true, json: async () => apiEco };
  };
  const source = {
    apiUrl: "https://webapi.alza.cz/api/commodity/v1/5693260?country=CZ&pgrik=p_pg2wv1_dd71c&ucik=null",
    pair: { net: 315, gross: 381 },
    prices: { original: 371, benefit: 315 },
    conditions: null,
    quantityTiers: [[1, 2, 315]],
  };
  assert.deepEqual(plain(await AlzaCore.fetchGrossPrices(source, "alza_cz")), { prices: { original: 449, benefit: 381 }, conditions: null, quantityTiers: [[1, 2, 381]] });
  assert.equal(calls[0].options.credentials, "omit");
  assert.equal(await AlzaCore.fetchGrossPrices({ ...source, pair: null }, "alza_cz"), null);
  assert.equal(await AlzaCore.fetchGrossPrices({ ...source, apiUrl: null }, "alza_cz"), null);
  context.fetch = async () => ({ ok: false, status: 403 });
  assert.equal(await AlzaCore.fetchGrossPrices(source, "alza_cz"), null);
  context.fetch = async () => {
    throw new Error("síť");
  };
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(await AlzaCore.fetchGrossPrices(source, "alza_cz"), null);
  } finally {
    console.warn = warn;
  }
});

test("getDocumentVatRate: sazba produktu z hlavní a vedlejší ceny v obou režimech, přichycená na sazbu domény", () => {
  assert.equal(AlzaCore.getDocumentVatRate(detailDoc({ main: "381,-", secondary: "bez DPH 315,-" }), "alza_cz"), 21);
  assert.equal(AlzaCore.getDocumentVatRate(detailDoc({ main: "315,-", secondary: "s DPH 381,-" }), "alza_cz"), 21);
  assert.equal(AlzaCore.getDocumentVatRate(detailDoc({ main: "112,-", secondary: "bez DPH 100,-" }), "alza_cz"), 12);
  assert.equal(AlzaCore.getDocumentVatRate(detailDoc({ main: "244,-", secondary: "bez DPH 202,-" }), "alza_cz"), 21);
  // Knihy na alza.cz: vedlejší cena chybí
  assert.equal(AlzaCore.getDocumentVatRate(detailDoc({ main: "249,-", secondary: null }), "alza_cz"), 0);
  assert.equal(AlzaCore.getDocumentVatRate(detailDoc({ main: "24,90 €", secondary: "bez DPH 20,24 €" }), "alza_sk"), 23);
  // Nesedí na žádnou sazbu, nejde rozhodnout, bez ceny
  assert.equal(AlzaCore.getDocumentVatRate(detailDoc({ main: "400,-", secondary: "bez DPH 315,-" }), "alza_cz"), null);
  assert.equal(AlzaCore.getDocumentVatRate(detailDoc({ main: "12,-", secondary: "bez DPH 10,-" }), "alza_cz"), null);
  assert.equal(AlzaCore.getDocumentVatRate(detailDoc({ main: null, secondary: "bez DPH 315,-" }), "alza_cz"), null);
  assert.equal(AlzaCore.getDocumentVatRate(detailDoc({ main: "249,-", secondary: null }), "alza_sk"), null);
});

test("zobrazení bez DPH: formatPrice se sazbou, převod zpět pro zadanou cenu, sazba v záznamu ceny", () => {
  assert.equal(AlzaCore.formatPrice(381, "alza_cz", 21).replace(/\s/g, " "), "315 Kč");
  assert.equal(AlzaCore.formatPrice(381, "alza_cz").replace(/\s/g, " "), "381 Kč");
  assert.equal(AlzaCore.formatPrice(249, "alza_cz", 0).replace(/\s/g, " "), "249 Kč");
  assert.equal(AlzaCore.formatUnitPrice(12.1, "alza_cz", 21).replace(/\s/g, " "), "10,00 Kč");
  assert.equal(AlzaCore.toGrossPrice(1000, 21, "alza_cz"), 1210);
  assert.equal(AlzaCore.toGrossPrice(10, 23, "alza_sk"), 12.3);
  assert.equal(AlzaCore.toGrossPrice(1000, null, "alza_cz"), 1000);
  assert.equal(AlzaCore.getRecordVatRate({ vatRate: 12 }), 12);
  assert.equal(AlzaCore.getRecordVatRate({ vatRate: "12" }), null);
  assert.equal(AlzaCore.sanitizeRecordMeta("vatRate", 21), 21);
  assert.equal(AlzaCore.sanitizeRecordMeta("vatRate", 99), undefined);
  assert.equal(AlzaCore.sanitizeRecordMeta("vatRate", 1.5), undefined);
  assert.ok(AlzaCore.metaKeys.includes("vatRate"));
  assert.deepEqual(plain(AlzaCore.getPageRecordInput({ prices: { original: 381 }, vatRate: 21 })), { original: 381, vatRate: 21, quantityTiers: null, conditions: null });
  assert.deepEqual(plain(AlzaCore.getPageRecordInput({ prices: { original: 381 }, vatRate: null })), { original: 381, quantityTiers: null, conditions: null });
});

test("convertPageToGross: kontrola na pozadí – hlavní cena ze stránky, ostatní sazbou, o krok jiná než uložená = uložená", () => {
  const page = {
    prices: { benefit: 315, discount: { price: 290, code: "KOD" }, original: 371 },
    grossSource: { pair: { net: 315, gross: 381 } },
    vatRate: 21,
    conditions: null,
    quantityTiers: null,
  };
  // 290 × 1,21 = 350,9 → 351; uložená 350 se liší o krok → zůstane 350. 371 × 1,21 = 448,91 → 449
  assert.deepEqual(plain(AlzaCore.convertPageToGross(page, { benefit: 381, discount: 350, original: 455 }, "alza_cz")), {
    prices: { benefit: 381, discount: { price: 350, code: "KOD" }, original: 449 },
    conditions: null,
    quantityTiers: null,
  });
  // Bez dvojice cen, bez sazby nebo když sazba nesedí na dvojici – nic
  assert.equal(AlzaCore.convertPageToGross({ ...page, grossSource: null }, null, "alza_cz"), null);
  assert.equal(AlzaCore.convertPageToGross({ ...page, vatRate: null }, null, "alza_cz"), null);
  assert.equal(AlzaCore.convertPageToGross({ ...page, vatRate: 12 }, null, "alza_cz"), null);
});

test("getNetDisplayRate a loadNetDisplayRates: popup a nastavení podle posledního ověření DPH a sazby v záznamu", async () => {
  const checks = { alza_cz: { withVat: false, at: 1 }, alza_sk: { withVat: true, at: 1 } };
  assert.equal(AlzaCore.getNetDisplayRate(checks, "alza_cz", { vatRate: 12 }), 12);
  assert.equal(AlzaCore.getNetDisplayRate(checks, "alza_cz", null), 21);
  assert.equal(AlzaCore.getNetDisplayRate(checks, "alza_sk", { vatRate: 23 }), null);
  assert.equal(AlzaCore.getNetDisplayRate(null, "alza_cz"), null);
  const url = "https://www.alza.cz/kava-d1.htm";
  const loaded = loadCore({ storage: { alzaVatCheck: checks, [`alzaPrice_alza_cz_1`]: { original: 112, vatRate: 12 } } }).AlzaCore;
  assert.equal(loaded.getPriceKey("alza_cz", url), "alzaPrice_alza_cz_1");
  const rateFor = await loaded.loadNetDisplayRates([{ domain: "alza_cz", url }]);
  assert.equal(rateFor("alza_cz", url), 12);
  assert.equal(rateFor("alza_cz"), 21);
  assert.equal(rateFor("alza_sk", "https://www.alza.sk/x-d2.htm"), null);
});

// Přepnutí „Zobrazovat ceny bez DPH“ se projeví i u změn zjištěných dřív: kontrola na pozadí píše texty v obou
// verzích, popup a notifikace vyberou podle posledního ověření DPH v okamžiku zobrazení
test("přehled změn a notifikace: texty v obou režimech DPH, výběr podle režimu při zobrazení", async () => {
  const bg = loadBackground({ storage: { alzaVatCheck: { alza_cz: { withVat: true, at: 1 } } } });
  const { describeChanges, filterNotifications, addRecentChanges, mergeNotifications, notifyChanges } = bg.context;
  const url = "https://www.alza.cz/zebra-d4847655.htm";
  const product = { domain: "alza_cz", lang: "cz", textLang: "cz", netRate: null, vatRate: 21 };
  const changes = describeChanges({ p: { benefit: 2392 }, a: "in" }, { benefit: 2389 }, "in", product);
  assert.equal(changes.length, 1);
  const sp = (text) => String(text).replace(/[\u00a0\u202f]/g, " "); // Formát ceny má nezlomitelné mezery
  assert.match(sp(changes[0].textGross), /2 392 Kč → 2 389 Kč/);
  // 2 392 / 1,21 = 1 976,9 → 1 977; 2 389 / 1,21 = 1 974,4 → 1 974
  assert.match(sp(changes[0].textNet), /1 977 Kč → 1 974 Kč/);
  assert.equal(changes[0].text, changes[0].textGross, "log běhu v režimu při kontrole");
  assert.equal(describeChanges({ p: { benefit: 2392 }, a: "in" }, { benefit: 2389 }, "in", { ...product, netRate: 21 })[0].text, changes[0].textNet);

  const item = { ...product, name: "Zebra", url, price: 2389, changes };
  const [shown] = filterNotifications([item], { notifyDrops: true, minDropPercent: 0 }, { withRises: true });
  assert.deepEqual(plain(shown.linesGross), [changes[0].textGross]);
  assert.deepEqual(plain(shown.linesNet), [changes[0].textNet]);
  const [recent] = addRecentChanges([], [shown], [], 1);
  assert.equal(recent.domain, "alza_cz");
  assert.equal(sp(recent.priceGross), "2 389 Kč");
  assert.equal(sp(recent.priceNet), "1 974 Kč");

  // Popup: režim domény teď
  const net = { alza_cz: { withVat: false, at: 2 } };
  assert.deepEqual(plain(AlzaCore.getVatLines(recent, net)), [changes[0].textNet]);
  assert.deepEqual(plain(AlzaCore.getVatLines(recent, { alza_cz: { withVat: true, at: 2 } })), [changes[0].textGross]);
  assert.equal(sp(AlzaCore.getVatPrice(recent, net)), "1 974 Kč");
  assert.equal(sp(AlzaCore.getVatPrice(recent, null)), "2 389 Kč");
  // Rozdíl v závorce z ukázaných cen bez DPH (1 977 − 1 974 = 3), ne převodem rozdílu s DPH (3 / 1,21 → 2)
  assert.match(sp(changes[0].textNet), /\(-3 Kč, -0,1 %\)/);
  // Záznam starší verze (jen lines, price – s DPH) i bez domény: doména z adresy, bez DPH převodem částek v textu
  const old = { url, lines: ["Benefit: 2 392 Kč → 2 389 Kč (-3 Kč, -0,1 %)", "Nedostupné → Skladem"], price: "2 389 Kč" };
  assert.deepEqual(plain(AlzaCore.getVatLines(old, net).map(sp)), ["Benefit: 1 977 Kč → 1 974 Kč (-3 Kč, -0,1 %)", "Nedostupné → Skladem"]);
  assert.equal(sp(AlzaCore.getVatPrice(old, net)), "1 974 Kč");
  assert.deepEqual(plain(AlzaCore.getVatLines(old, null)), old.lines, "s DPH, jak je");
  assert.equal(AlzaCore.getVatPrice(old, null), old.price);
  assert.equal(sp(AlzaCore.getVatPrice(old, net, 12)), "2 133 Kč", "sazba produktu");
  assert.equal(AlzaCore.isNetDisplay(net, old), true);

  // Neviděná předchozí změna se přidá v obou verzích; sloučení odložených notifikací také
  const [again] = addRecentChanges([recent], [{ ...shown, linesGross: ["G2"], linesNet: ["N2"], lines: ["G2"] }], [recent.key], 2);
  assert.deepEqual(plain(again.linesNet), [changes[0].textNet, "N2"]);
  assert.deepEqual(plain(again.linesGross), [changes[0].textGross, "G2"]);
  const [merged] = mergeNotifications([shown, { ...shown, lines: ["G2"], linesGross: ["G2"], linesNet: ["N2"] }]);
  assert.deepEqual(plain(merged.linesNet), [changes[0].textNet, "N2"]);

  // Notifikace v režimu domény v okamžiku odeslání
  await bg.chrome.storage.local.set({ alzaVatCheck: net });
  assert.deepEqual(plain(await notifyChanges([shown])), []);
  assert.equal(bg.notifications.created.at(-1).options.message, changes[0].textNet);
  await bg.chrome.storage.local.set({ alzaVatCheck: { alza_cz: { withVat: true, at: 3 } } });
  await notifyChanges([shown]);
  assert.equal(bg.notifications.created.at(-1).options.message, changes[0].textGross);
});

test("detail produktu: „teď stojí“ podle cen stránky, ne podle staršího záznamu ceny", () => {
  const context = vm.createContext({ AlzaPriceTracker: {}, AlzaCore, console });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "src", "content", "targets.js"), "utf8"), context);
  const tracker = context.AlzaPriceTracker;
  const url = "https://www.alza.cz/maxi/jar-platinum-plus-lemon-65-ks-d13234454.htm";
  const record = { benefit: 520, discount: { price: 416, code: "KOD" }, original: 528, url };
  const entries = [{ t: 1, s: 2, p: { benefit: 521, discount: 417, original: 528 }, a: "in" }];
  const self = (product, pagePrices) => Object.assign(Object.create(tracker), { state: { product }, getProductPagePrices: () => pagePrices });
  const page = { benefit: 521, discount: { price: 417, code: "KOD" }, original: 528 };
  // Detail téhož produktu – ceny stránky (s DPH)
  assert.deepEqual(plain(self({ url }, page).getCurrentPriceMap(entries, record)), { benefit: 521, discount: 417, original: 528 });
  // Ceny s DPH ještě nejsou (stránka bez DPH čeká na API) – uložený záznam
  assert.deepEqual(plain(self({ url }, {}).getCurrentPriceMap(entries, record)), { benefit: 520, discount: 416, original: 528 });
  // Jiný produkt nebo mimo detail – uložený záznam
  assert.deepEqual(plain(self({ url: "https://www.alza.cz/jiny-d1.htm" }, page).getCurrentPriceMap(entries, record)), { benefit: 520, discount: 416, original: 528 });
  assert.deepEqual(plain(self(null, page).getCurrentPriceMap(entries, record)), { benefit: 520, discount: 416, original: 528 });
});

test("toNetChangeText: částky textu starší verze bez DPH – dvojice se rozdílem, cena za kus s desetinami, € na centy", () => {
  const sp = (text) => String(text).replace(/[\u00a0\u202f]/g, " ");
  const nb = (text) => text.replace(/(\d) (\d{3})/g, "$1\u00a0$2");
  assert.equal(sp(AlzaCore.toNetChangeText(nb("Benefit: 3 671 Kč → 3 674 Kč (+3 Kč, +0,08 %)"), "alza_cz", 21)), "Benefit: 3 034 Kč → 3 036 Kč (+2 Kč, +0,08 %)");
  assert.equal(sp(AlzaCore.toNetChangeText("Cílová cena 2,50 Kč/ks (900 Kč) dosažena", "alza_cz", 21)), "Cílová cena 2,07 Kč/ks (744 Kč) dosažena");
  assert.equal(sp(AlzaCore.toNetChangeText(nb("Akcia: 1 234,56 € → 1 200,00 € (-34,56 €, -2,8 %)"), "alza_sk", 23)), "Akcia: 1 003,71 € → 975,61 € (-28,10 €, -2,8 %)");
  assert.equal(AlzaCore.toNetChangeText("Nedostupné → Skladem", "alza_cz", 21), "Nedostupné → Skladem");
  assert.equal(AlzaCore.toNetChangeText("Benefit: 100 Kč", "alza_cz", null), "Benefit: 100 Kč", "bez sazby beze změny");
  // Rozdíl dvou cen z ukázaných (jádro i stránka – getPriceChangeText, podezřelá sleva, chybějící částka k cíli)
  assert.equal(sp(AlzaCore.formatPriceDifference(2392, 2389, "alza_cz", 21)), "3 Kč");
  assert.equal(sp(AlzaCore.formatPriceDifference(417, 380, "alza_cz", 21)), "31 Kč");
  assert.equal(sp(AlzaCore.formatPriceDifference(417, 380, "alza_cz")), "37 Kč");
});

test("popup: štítek s DPH / bez DPH v záhlaví přehledu změn ve 4 jazycích", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "src", "popup", "popup.js"), "utf8");
  const html = fs.readFileSync(path.join(__dirname, "..", "src", "popup", "popup.html"), "utf8");
  assert.ok(html.includes('<span id="changesVat" class="changes-vat" hidden></span>'));
  for (const key of ["vatGross", "vatNet", "vatModeHint"]) assert.equal([...source.matchAll(new RegExp(`^    ${key}: "`, "gm"))].length, 4, key);
  assert.ok(source.includes("AlzaCore.getVatLines(item, vatChecks, rate)"));
  assert.ok(source.includes("AlzaCore.getVatPrice(item, vatChecks, rate)"));
});

test("ceny bez DPH je vidět všude: poznámka v nabídce a v popupu, štítek v nastavení, export s DPH i bez DPH", () => {
  const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
  // Domény v režimu bez DPH pro poznámku
  assert.deepEqual(plain(AlzaCore.getNetDisplayHosts({ alza_cz: { withVat: false }, alza_sk: { withVat: true } })), ["alza.cz"]);
  assert.deepEqual(plain(AlzaCore.getNetDisplayHosts(null)), []);
  // Kopírovat nabídku: řádek „Ceny jsou bez DPH“ (4 jazyky), jen v režimu bez DPH
  assert.equal([...read("src/content/texts.js").matchAll(/^    offerNetNote: "/gm)].length, 4);
  assert.ok(read("src/content/product-panel.js").includes('if (this.getDisplayVatRate() !== null) lines.push(this.translate("offerNetNote"));'));
  // Popup (stav kontroly) a nastavení (nad záložkami Mých dat)
  assert.equal([...read("src/popup/popup.js").matchAll(/^    vatNetNote: "/gm)].length, 4);
  assert.equal([...read("src/popup/popup.js").matchAll(/^    vatGrossNote: "/gm)].length, 4, "popup – i výchozí s DPH");
  assert.equal([...read("src/options/options-texts.js").matchAll(/^    vatNetNote: "/gm)].length, 4);
  assert.equal([...read("src/options/options-texts.js").matchAll(/^    vatNetChip: "/gm)].length, 4);
  for (const key of ["vatGrossChip", "vatGrossNote"]) assert.equal([...read("src/options/options-texts.js").matchAll(new RegExp(`^    ${key}: "`, "gm"))].length, 4, key);
  assert.ok(read("src/options/options.js").includes('className: "panel-vat", textContent: t(net ? "vatNetChip" : "vatGrossChip")'), "štítek vždy – i výchozí s DPH");
  assert.ok(!read("src/options/options.html").includes('id="vatNote"'), "bez pruhu nad záložkami");
  // Export: sloupce s DPH, sazba a bez DPH (zaokrouhlené jako ceny Alzy)
  assert.ok(read("src/options/options.js").includes('"typ_ceny", "cena_s_dph", "sazba_dph", "cena_bez_dph"'));
  assert.equal(AlzaCore.toShownPrice(521, 21, "alza_cz"), 431);
  assert.equal(AlzaCore.toShownPrice(12.9, 23, "alza_sk"), 10.49);
  // Režim i z výpisu (patičky boxů „s DPH 1 234,-“) – přepnutí volby se pozná i na stránce kategorie
  assert.ok(read("src/content.js").includes("AlzaCore.getListingVatState(document)"));
  // Moje nákupy: řádek produktu sazbou ze záznamu ceny
  const owned = read("src/options/options-owned.js");
  assert.ok(owned.includes("ownedItemNetRate(product.domain, item.key)"));
  assert.ok(owned.includes("ownedItemNetRate(product.domain, key)"));
});
