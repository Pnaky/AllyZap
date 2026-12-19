// Audit 2026-12-07, jádro (src/shared/core.js): oprava tisícin z anglické Alzy jen pro stará data, anglické texty
// dostupnosti a DPH, jedno čtení čísel, regulární výrazy na dlouhém cizím textu, přesná doména, slučování historie,
// konec okna 30 dní, přesná shoda cen s DPH, log chyb, očištění adres a drobné úpravy výkonu.
// Spuštění: node --test "tests/*.test.js"
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { loadCore } = require("./load-core");

const { AlzaCore } = loadCore();
const plain = (value) => JSON.parse(JSON.stringify(value));
const DAY = 86400e3;
const NOW = Date.UTC(2026, 11, 7, 12);
const ago = (days) => NOW - days * DAY;

// === Tisíciny z anglické Alzy: oprava jen dat z doby před opravou čtení ===

test("tisíciny: skutečná akce za 1 Kč zůstane 1, stará tisícina se opraví dál", () => {
  const fixedAt = AlzaCore.thousandsFixedAt;
  assert.equal(fixedAt, new Date(2026, 11, 10).getTime(), "půlnoc 10. 12. 2026 místního času");
  // Záznam po opravě čtení: kód za 1 Kč je skutečná cena, ne tisícina 1 000 Kč
  const promo = [{ t: fixedAt + DAY, s: fixedAt + 2 * DAY, p: { original: 1299, discount: 1 }, a: "in" }];
  assert.equal(AlzaCore.repairThousandsHistory(promo, { original: 1299 }), 0);
  assert.equal(promo[0].p.discount, 1);
  // I starý záznam: hodnota rovná nově načtené ceně je skutečná cena
  const old = [{ t: fixedAt - DAY, s: fixedAt - DAY, p: { original: 1299, discount: 1 }, a: "in" }];
  assert.equal(AlzaCore.repairThousandsHistory(old, { original: 1299, discount: 1 }), 0);
  assert.equal(old[0].p.discount, 1);
  assert.equal(AlzaCore.isThousandsMisread(1, [1299, 1]), false);
  // Tisícina z doby před opravou se opraví i dnes
  const misread = [{ t: fixedAt - 3 * DAY, s: fixedAt - DAY, p: { original: 3.439 }, a: "in" }];
  assert.equal(AlzaCore.repairThousandsHistory(misread, { original: 3439 }), 1);
  assert.equal(misread[0].p.original, 3439);
  // Opakované volání už nic nenásobí
  assert.equal(AlzaCore.repairThousandsHistory(misread, { original: 3439 }), 0);
});

test("tisíciny: záznam ceny zapsaný po opravě čtení se znovu neopravuje", () => {
  const fixedAt = AlzaCore.thousandsFixedAt;
  const fresh = { original: 1299, discount: { price: 1, code: "X", icon: null }, lastUpdated: fixedAt + DAY };
  assert.equal(AlzaCore.repairThousandsRecord(fresh, { original: 1299 }), 0);
  assert.equal(fresh.discount.price, 1);
  const stale = { original: 3.439, lastUpdated: fixedAt - DAY };
  assert.equal(AlzaCore.repairThousandsRecord(stale, { original: 3439 }), 1);
  assert.equal(stale.original, 3439);
});

// === Anglická verze Alzy ===

test("anglická Alza: dostupnost, text DPH, kusy", () => {
  assert.equal(AlzaCore.classifyAvailability("In stock > 5 pcs", "cz"), "in");
  assert.equal(AlzaCore.classifyAvailability("Skladem > 5 ks", "cz"), "in");
  assert.equal(AlzaCore.classifyAvailability("Currently unavailable", "sk"), "out");
  assert.equal(AlzaCore.classifyAvailability("Raktáron", "hu"), "in");
  assert.equal(AlzaCore.classifyAvailability("Něco jiného", "cz"), "Něco jiného");
  const { mainWithVat, mainWithoutVat } = AlzaCore.vatTextPatterns;
  assert.ok(mainWithVat.test("without vat 19,734,-"));
  assert.ok(!mainWithoutVat.test("without vat 19,734,-"));
  ["with vat 23,879,-", "incl. vat 23,879,-", "including vat 23,879,-"].forEach((text) => assert.ok(mainWithoutVat.test(text) && !mainWithVat.test(text), text));
  assert.equal(AlzaCore.parsePositivePrice("without vat 19,734,-"), 19734);
  assert.deepEqual(plain(AlzaCore.parseVariantSize("120 pcs")), { amount: 120, unit: "ks" });
  assert.deepEqual(plain(AlzaCore.parseVariantSize("1 pc")), { amount: 1, unit: "ks" });
  assert.equal(AlzaCore.getPackCount(["Pack of 1,000 pcs"], AlzaCore.parseUnitPrice("2.00 Kč/pc"), 2000, 2000), 1000);
  assert.equal(AlzaCore.getPackCount(["(200 pcs)"], AlzaCore.parseUnitPrice("3,50 Kč/ks"), 700, 700), 200);
});

// === Jedno čtení čísel ===

test("čtení čísel: první údaj, tisíce s mezerou, čárkou i tečkou, znaménko", () => {
  assert.equal(AlzaCore.parsePrice("1.299 Kč"), 1299);
  assert.equal(AlzaCore.parsePrice("12.990,-"), 12990);
  assert.equal(AlzaCore.parsePrice("1 299,- Kč/1 ks"), 1299);
  assert.equal(AlzaCore.parsePrice("1 299,90 €"), 1299.9);
  assert.equal(AlzaCore.parsePrice("0.125"), 0.125);
  assert.equal(AlzaCore.toNumber("1e3"), 1000);
  assert.equal(AlzaCore.toNumber("1299.5"), 1299.5, "hodnota <input type=number>");
  assert.equal(AlzaCore.toNumber("−5"), -5);
  assert.ok(Number.isNaN(AlzaCore.toNumber("abc")));
  assert.equal(AlzaCore.parsePriceDifference("– 72,-"), -72);
  assert.equal(AlzaCore.parsePriceDifference("− 72,-"), -72);
  assert.equal(AlzaCore.parsePriceDifference("+ 105,-"), 105);
  assert.equal(AlzaCore.parsePriceDifference("nic"), 0);
  assert.deepEqual(plain(AlzaCore.parseUnitPrice("1,299 Kč/l")), { value: 1299, decimals: 0, suffix: "Kč/l", unit: "l" });
  assert.deepEqual(plain(AlzaCore.parseUnitPrice("1,299.50 Kč/l")), { value: 1299.5, decimals: 2, suffix: "Kč/l", unit: "l" });
  assert.deepEqual(plain(AlzaCore.parseUnitPrice("3,50 Kč/ks")), { value: 3.5, decimals: 2, suffix: "Kč/ks", unit: "ks" });
  assert.deepEqual(plain(AlzaCore.parseVariantSize("1 500 g")), { amount: 1.5, unit: "kg" });
  assert.deepEqual(plain(AlzaCore.parseVariantSize("2 500 ml")), { amount: 2.5, unit: "l" });
  assert.deepEqual(plain(AlzaCore.parseVariantSize("1,5 l")), { amount: 1.5, unit: "l" });
  // Kapacity a spotřeba: jediný oddělovač je desetinný
  assert.equal(AlzaCore.readNumber("268.8", { groups: false }), 268.8);
  assert.equal(AlzaCore.readNumber("1,250", { groups: false }), 1.25);
  assert.deepEqual(plain(AlzaCore.readNumberParts("1 299,90")), { value: 1299.9, decimals: 2 });
});

// === Regulární výrazy na dlouhém cizím textu ===

test("dlouhý cizí text (50 000 znaků) se zpracuje rychle", () => {
  const n = 50000;
  const template = (lang, key) => AlzaCore.getTemplateParts(lang, key).join("x".repeat(n / 4));
  const inputs = [
    "1".repeat(n),
    "1 ".repeat(n / 2),
    "1,".repeat(n / 2),
    "1.1 ".repeat(n / 4),
    "111 ".repeat(n / 4),
    ": → ".repeat(n / 4),
    "(-".repeat(n / 2),
    "a: 1 → 2 ".repeat(n / 10),
    `roční spotřeba ${"1 ".repeat(n / 2)}`,
    `${"1 ".repeat(n / 2)}kWh`,
    `${"2 × ".repeat(n / 4)}cm`,
    template("en", "suspiciousGap").slice(0, -5),
    template("cz", "notifyTargetReached").slice(0, -1),
    template("cz", "notifyNewCode") + " ",
  ];
  const run = (name, fn) => {
    inputs.forEach((text, index) => {
      const start = process.hrtime.bigint();
      fn(text);
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      assert.ok(ms < 200, `${name} (vstup ${index}): ${ms.toFixed(0)} ms`);
    });
  };
  run("getListingEnergy", (text) => AlzaCore.getListingEnergy(text));
  run("parseVariantSize", (text) => AlzaCore.parseVariantSize(text));
  run("getChangeIcon", (text) => AlzaCore.getChangeIcon(text));
  run("getChangeTone", (text) => AlzaCore.getChangeTone(text));
  run("upgradePriceDropText", (text) => AlzaCore.upgradePriceDropText(text, "https://www.alza.cz/x-d1.htm"));
  run("parsePrice", (text) => AlzaCore.parsePrice(text));
  run("toNumber", (text) => AlzaCore.toNumber(text));
  run("parseUnitPrice", (text) => AlzaCore.parseUnitPrice(text));
  run("getPackCount", (text) => AlzaCore.getPackCount([text], { value: 1, decimals: 2 }, 1, 2));
  run("getListingParameter", (text) => AlzaCore.getListingParameter(text, `Powerbanka - ${text}`));
});

test("shoda se šablonou textu bez regulárního výrazu: stejné výsledky jako dřív", () => {
  const parts = AlzaCore.getTemplateParts("en", "notifyTargetReached"); // "Target price {0} – now {1}"
  assert.ok(AlzaCore.matchesTemplate("Target price 900 Kč – now 899 Kč", parts));
  assert.ok(!AlzaCore.matchesTemplate("Target price  – now 899 Kč", parts), "parametr nesmí být prázdný");
  assert.ok(!AlzaCore.matchesTemplate("Target price 900 Kč – now ", parts));
  assert.equal(AlzaCore.getChangeIcon("Target price 900 Kč – now 899 Kč"), "target");
  assert.equal(AlzaCore.getChangeTone("Target price 900 Kč – now 899 Kč"), "down");
  assert.equal(AlzaCore.getChangeTone(AlzaCore.translate("cz", "suspiciousGap", "Akce", "100 Kč", "900 Kč")), "warning");
  assert.equal(AlzaCore.getChangeTone(AlzaCore.translate("cz", "notifyNewCode", "SLEVA", "900 Kč")), "down");
});

// === Doména jen přesně ===

test("getDomainKey: jen domény Alzy, jinak null", () => {
  assert.equal(AlzaCore.getDomainKey("www.alza.cz"), "alza_cz");
  assert.equal(AlzaCore.getDomainKey("alza.sk"), "alza_sk");
  assert.equal(AlzaCore.getDomainKey("WWW.ALZA.HU"), "alza_hu");
  assert.equal(AlzaCore.getDomainKey("example.org"), null);
  assert.equal(AlzaCore.getDomainKey("www.alza.sk.evil.com"), null);
  assert.equal(AlzaCore.getDomainKey("evilalza.cz"), null);
  assert.equal(AlzaCore.getDomainKey("image.alza.cz"), null);
  assert.equal(AlzaCore.getDomainKey(undefined), null);
});

// === Slučování historie ===

test("slučování historie: pozdější potvrzení vyhrává a přes díru se neslučuje", () => {
  const entries = [
    { t: ago(10), s: ago(2), p: { original: 100 }, a: "in" },
    { t: ago(9), s: ago(8), p: { original: 100 }, a: "in" }, // starší data: kratší s než předchozí
  ];
  const normalized = AlzaCore.normalizeHistory(entries, "cz");
  assert.equal(normalized.length, 1);
  assert.equal(normalized[0].s, ago(2), "s se nezkrátí");
  const gap = [
    { t: ago(60), s: ago(50), p: { original: 100 }, a: "in" },
    { t: ago(5), s: ago(1), p: { original: 100 }, a: "in" },
  ];
  assert.equal(AlzaCore.normalizeHistory(structuredClone(gap), "cz").length, 2);
  assert.equal(AlzaCore.getPriceChangeHistory(gap).length, 2);
  // Oprava množstevních slev: po smazání chybného záznamu se přes díru nesloučí
  const tiers = [[1, 1, 100], [2, 100000, 76]];
  const quantity = [
    { t: Date.UTC(2026, 8, 1), s: Date.UTC(2026, 8, 2), p: { original: 100 }, a: "in" },
    { t: Date.UTC(2026, 9, 1), s: Date.UTC(2026, 9, 1), p: { original: 76 }, a: "in" },
    { t: Date.UTC(2026, 10, 1), s: Date.UTC(2026, 10, 2), p: { original: 100 }, a: "in" },
  ];
  assert.equal(AlzaCore.removeQuantityTierEntries(quantity, tiers), 1);
  assert.equal(quantity.length, 2, "měsíc bez pozorování – dva záznamy");
  // Zobrazení: kopie, uložená historie se nemění
  const shown = [{ t: ago(3), s: ago(2), p: { original: 1 }, a: "in" }, { t: ago(2), s: ago(1), p: { original: 1 }, a: "in", n: "X" }];
  const merged = AlzaCore.getPriceChangeHistory(shown);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].s, ago(1));
  assert.equal(shown[0].s, ago(2));
});

// === Okno 30 dní: konec po posledním potvrzení je neznámý ===

test("getLowestInWindow: produkt naposledy viděný před 20 dny nemá 30 známých dní", () => {
  const entries = [{ t: ago(100), s: ago(20), p: { original: 1000 }, a: "in" }];
  const result = AlzaCore.getLowestInWindow(entries, 30, NOW);
  assert.equal(result.complete, false);
  assert.equal(result.days, 30 - 20 + AlzaCore.priceGapDays);
  // Hlídaný produkt potvrzený před hodinou: okno úplné
  const watched = [{ t: ago(100), s: NOW - 3600e3, p: { original: 1000 }, a: "in" }];
  assert.deepEqual(plain(AlzaCore.getLowestInWindow(watched, 30, NOW)), { value: 1000, at: NOW - 3600e3, days: 30, complete: true });
});

// === DPH z uložených cen: přesná shoda vyhrává ===

test("getVatFromKnownPrices: produkt zlevněný o poměr DPH nepřehlasuje přesné shody", () => {
  const entries = (price) => [{ t: NOW - DAY, s: NOW - 3600e3, p: { original: price }, a: "in" }];
  const pairs = [1000, 2000, 3000].map((price) => ({ prices: { original: price }, entries: entries(price) }));
  pairs.push({ prices: { original: 1000 }, entries: entries(1210) }); // zlevnění 1 210 → 1 000 (poměr 21 %)
  assert.equal(AlzaCore.getVatFromKnownPrices(pairs, "alza_cz", NOW), true);
  assert.equal(AlzaCore.getVatFromKnownPrices([pairs[3]], "alza_cz", NOW), false);
});

// === Log chyb ===

test("installErrorLog: zneplatněný kontext rozšíření ani chyba v logu nevyhodí chybu z posluchače", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "src/shared/core.js"), "utf8");
  const load = (chrome) => {
    const listeners = {};
    const context = vm.createContext({ chrome, console: { ...console, error: () => {} }, setTimeout, clearTimeout, URL, addEventListener: (type, fn) => (listeners[type] = fn) });
    context.globalThis = context;
    vm.runInContext(source, context, { filename: "src/shared/core.js" });
    return listeners;
  };
  const storage = { local: {} };
  assert.doesNotThrow(() =>
    load({
      storage,
      runtime: {
        getURL: () => {
          throw new Error("Extension context invalidated");
        },
      },
    })
  );
  const listeners = load({
    storage,
    runtime: {
      getURL: (file) => `chrome-extension://abc/${file}`,
      getManifest: () => {
        throw new Error("Extension context invalidated");
      },
    },
  });
  assert.doesNotThrow(() => listeners.error({ filename: "chrome-extension://abc/src/content.js", error: new Error("x") }));
  assert.doesNotThrow(() => listeners.unhandledrejection({ reason: { stack: "at chrome-extension://abc/src/content.js:1:1" } }));
});

test("localizeError: neznámý tvar detailu objednávky ve 4 jazycích", () => {
  ["cz", "sk", "hu", "en"].forEach((lang) => assert.notEqual(AlzaCore.localizeError(lang, "detail objednávky má neznámý tvar"), lang === "cz" ? "" : "detail objednávky má neznámý tvar"));
  assert.equal(AlzaCore.localizeError("en", "detail objednávky má neznámý tvar"), "the order detail has an unknown format");
});

// === Očištění adres: kopie jen změněných větví, historie se neprochází ===

test("cleanStoredUrls: beze změny stejné objekty, změněná větev zkopírovaná, historie nedotčená", () => {
  const dirty = "https://www.alza.cz/x-d1.htm?utm_source=x";
  const history = [{ t: 1, s: 2, p: { original: 100 }, a: "in" }];
  const untouched = { name: "A", list: [1, 2] };
  const value = { products: { [dirty]: { url: dirty } }, other: untouched, history };
  const { value: cleaned, changed } = AlzaCore.cleanStoredUrls(value);
  assert.equal(changed, true);
  assert.deepEqual(Object.keys(cleaned.products), ["https://www.alza.cz/x-d1.htm"]);
  assert.equal(cleaned.products["https://www.alza.cz/x-d1.htm"].url, "https://www.alza.cz/x-d1.htm");
  assert.equal(cleaned.other, untouched, "nezměněná větev je původní objekt");
  assert.equal(cleaned.history, history);
  assert.equal(value.products[dirty].url, dirty, "původní data beze změny");
  const same = { a: { b: ["https://example.com/?utm_source=x", "http://www.alza.cz/?utm_source=x"] } };
  assert.equal(AlzaCore.cleanStoredUrls(same).value, same);
  // Klíč „__proto__“ z dat nezmění prototyp kopie
  const proto = JSON.parse(`{"__proto__": {"x": 1}, "u": "${dirty}"}`);
  const { value: safe } = AlzaCore.cleanStoredUrls(proto);
  assert.equal(safe.x, undefined, "prototyp kopie se nezměnil");
  assert.ok(Object.hasOwn(safe, "__proto__"));
  assert.equal(safe.u, "https://www.alza.cz/x-d1.htm");
});

// === Výkon: rytmus akcí z hotového hodnocení, úklid přehledů jednou za dávku ===

test("getSaleCycle s předaným getPriceAnalysis dává totéž", () => {
  const entries = [];
  for (let i = 0; i < 6; i++) {
    entries.push({ t: ago(170 - i * 28), s: ago(170 - i * 28 - 21), p: { original: 1000 }, a: "in" });
    entries.push({ t: ago(170 - i * 28 - 21), s: ago(170 - i * 28 - 27), p: { original: 800 }, a: "in" });
  }
  entries.push({ t: ago(2), s: NOW, p: { original: 1000 }, a: "in" });
  const analysis = AlzaCore.getPriceAnalysis(entries, 1000, NOW);
  assert.deepEqual(plain(analysis.verdict), plain(AlzaCore.getPriceVerdict(entries, 1000, NOW)));
  assert.deepEqual(plain(AlzaCore.getSaleCycle(entries, 1000, NOW, analysis)), plain(AlzaCore.getSaleCycle(entries, 1000, NOW)));
  assert.ok(AlzaCore.getSaleCycle(entries, 1000, NOW));
  assert.equal(AlzaCore.getSaleCycle(entries, 1000, NOW, null), null, "null = málo historie");
});

test("updateCodeRegistry / updateCashbackRegistry: prune false nechá úklid na volajícím", () => {
  const old = () => ({ stale: { code: "A", seenAt: ago(400) } });
  const codes = old();
  AlzaCore.updateCodeRegistry(codes, "k", { discount: { price: 1, code: "B" } }, "https://www.alza.cz/x-d1.htm", "alza_cz", NOW, { prune: false });
  assert.ok(codes.stale && codes.k);
  const pruned = old();
  AlzaCore.updateCodeRegistry(pruned, "k", { discount: { price: 1, code: "B" } }, "https://www.alza.cz/x-d1.htm", "alza_cz", NOW);
  assert.equal(pruned.stale, undefined);
  const cashbacks = old();
  assert.equal(AlzaCore.updateCashbackRegistry(cashbacks, "k", {}, "alza_cz", NOW, { prune: false }), false);
  assert.ok(cashbacks.stale);
});

// === Drobnosti ===

test("isPlainObject, getNumericPrice, getCurrencyStep, getOrderItemUrl v parseOrderPurchases", () => {
  assert.equal(AlzaCore.isPlainObject({}), true);
  [null, [], "x", 1, undefined].forEach((value) => assert.equal(AlzaCore.isPlainObject(value), false));
  assert.equal(AlzaCore.getNumericPrice(5), 5);
  assert.equal(AlzaCore.getNumericPrice({ price: 7, icon: null }), 7);
  assert.equal(AlzaCore.getNumericPrice({ price: "7" }), null);
  assert.equal(AlzaCore.getCurrencyStep("alza_sk"), 0.01);
  assert.equal(AlzaCore.getCurrencyStep("alza_cz"), 1);
  const detail = {
    created: "2026-11-29T10:00:00",
    parts: [
      {
        items: [
          { commodityId: 5, commodityUrl: "/x-d5.htm", commodityName: "A", pricePerItem: "100 Kč", count: 1 },
          { commodityId: 6, commodityUrl: "/x.htm?dq=6", commodityName: "B", pricePerItem: "200 Kč", count: 1 },
          { commodityId: 7, commodityUrl: "/jine-d8.htm", commodityName: "C", pricePerItem: "300 Kč", count: 1 },
        ],
      },
    ],
  };
  const urls = AlzaCore.parseOrderPurchases(detail, "alza_cz").map((item) => item.url);
  assert.deepEqual(plain(urls), ["https://www.alza.cz/x-d5.htm", "https://www.alza.cz/x.htm?dq=6"]);
  assert.equal(typeof AlzaCore.isHiddenListing, "function", "zůstává pro listing-memory.js");
  assert.equal(AlzaCore.parseVoucherAmount, undefined);
});
