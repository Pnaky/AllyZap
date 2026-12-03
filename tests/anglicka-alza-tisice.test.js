// Anglická verze Alzy odděluje tisíce čárkou („3,439,-“). parsePrice do 2026.12.3 četl čárku jako desetinnou –
// ceny nad 1 000 se ukládaly jako tisíciny (hlášení uživatele 2026-12-03: LEGO v Mých nákupech za 1 a 3 Kč).
// Oprava uložených dat: historie a záznam ceny při další kontrole produktu, Moje nákupy jednorázovou opravou
// (ownedThousands-2026-12). node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadCore } = require("./load-core");

const plain = (value) => JSON.parse(JSON.stringify(value));
const URL_A = "https://www.alza.cz/lego-d101.htm";
const URL_B = "https://www.alza.cz/lego-d202.htm";

function setup(storage = {}) {
  const { AlzaCore, chrome, context } = loadCore({ storage, files: ["src/shared/store.js"] });
  context.AlzaStore.isWriter = true;
  return { AlzaCore, AlzaStore: context.AlzaStore, data: chrome.storage.local.data };
}

test("isThousandsMisread: tisícina nové ceny ano, skutečná cena pod 1 000 ne", () => {
  const { AlzaCore } = setup();
  assert.equal(AlzaCore.isThousandsMisread(3.439, [3439]), true);
  assert.equal(AlzaCore.isThousandsMisread(1, [1049]), true, "kulatá cena 1,000 → 1");
  assert.equal(AlzaCore.isThousandsMisread(3.199, [3439]), true, "mezitím zlevněno");
  assert.equal(AlzaCore.isThousandsMisread(999, [1049]), false, "999 Kč je skutečná cena");
  assert.equal(AlzaCore.isThousandsMisread(609, [609]), false);
  assert.equal(AlzaCore.isThousandsMisread(3.439, [609]), false, "k nové ceně nesedí");
  assert.equal(AlzaCore.isThousandsMisread(12.5, [12.9]), false);
});

test("repairThousandsHistory a repairThousandsRecord", () => {
  const { AlzaCore } = setup();
  const entries = [
    { t: 1, s: 2, p: { original: 3.539, applus: 3.439 }, a: "in" },
    { t: 3, s: 4, p: { original: 999 }, a: "in" }, // akce pod 1 000 – správně
    { t: 5, s: 6, p: { original: 3 }, a: "in" }, // „3,000,-“
  ];
  assert.equal(AlzaCore.repairThousandsHistory(entries, { original: 3539, applus: { price: 3439, icon: null } }), 3);
  assert.deepEqual(
    plain(entries.map((entry) => entry.p)),
    [{ original: 3539, applus: 3439 }, { original: 999 }, { original: 3000 }]
  );
  const record = {
    url: URL_A,
    original: 3.539,
    discount: { price: 3.239, code: "LEGO", icon: null },
    minPrice: { value: 3.239, timestamp: 1 },
    maxPrice: { value: 3.539, timestamp: 1 },
    maxLowestPrice: { value: 3.239, timestamp: 1 },
    oldLowestPrice: 3.539,
    newLowestPrice: 3.239,
    conditions: { current: "new", prices: { new: 3.539, unpacked: 2.999 } },
    quantityTiers: [[2, 5, 3.4]],
    lastUpdated: 1,
    packCount: 2,
  };
  assert.equal(AlzaCore.repairThousandsRecord(record, { original: 3539 }), 10);
  assert.equal(record.original, 3539);
  assert.equal(record.discount.price, 3239);
  assert.equal(record.minPrice.value, 3239);
  assert.equal(record.maxPrice.value, 3539);
  assert.equal(record.oldLowestPrice, 3539);
  assert.equal(record.newLowestPrice, 3239);
  assert.deepEqual(plain(record.conditions.prices), { new: 3539, unpacked: 2999 });
  assert.deepEqual(plain(record.quantityTiers), [[2, 5, 3400]]);
  assert.equal(record.lastUpdated, 1, "metaúdaje beze změny");
  assert.equal(record.packCount, 2);
  // Bez nových cen se nic neopravuje
  assert.equal(AlzaCore.repairThousandsRecord({ original: 3.5 }, {}), 0);
});

test("mergePrices: záznam se opraví dřív, než se spočítá minimum a šipka (žádné zdražení o 99 900 %)", async () => {
  const { AlzaStore, data } = setup({
    alzaPrice_alza_cz_101: { url: URL_A, original: 3.439, minPrice: { value: 3.299, timestamp: 1 }, maxPrice: { value: 3.439, timestamp: 1 }, oldLowestPrice: 3.439, lastUpdated: 1 },
  });
  const result = await AlzaStore.exclusive(() => AlzaStore.ops.mergePrices({ domain: "alza_cz", records: { [URL_A]: { original: 3439 } }, now: 10 }));
  assert.equal(result[URL_A].before.original, 3439);
  const record = data.alzaPrice_alza_cz_101;
  assert.equal(record.minPrice.value, 3299, "minimum zůstává (opravené), nové 3 439 není nižší");
  assert.equal(record.maxPrice.value, 3439);
  assert.equal(record.oldLowestPrice, 3439);
  assert.equal(record.newLowestPrice, undefined, "cena se nezměnila – bez šipky");
});

test("appendHistory a recordBrowsing opraví uloženou historii", async () => {
  const { AlzaStore, data } = setup({
    alzaHistory_alza_cz_101: [{ t: 1, s: 2, p: { original: 3.439 }, a: "in" }],
    alzaHistory_alza_cz_202: [{ t: 1, s: 2, p: { original: 1.149 }, a: "in" }],
  });
  await AlzaStore.exclusive(() => AlzaStore.ops.appendHistory({ domain: "alza_cz", lang: "cz", url: URL_A, prices: { original: 3439 }, availability: "in", now: 10 }));
  assert.deepEqual(plain(data.alzaHistory_alza_cz_101), [{ t: 1, s: 10, p: { original: 3439 }, a: "in" }], "stejná cena = jen prodloužený záznam");
  await AlzaStore.exclusive(() => AlzaStore.ops.recordBrowsing({ domain: "alza_cz", lang: "cz", products: [{ url: URL_B, name: "LEGO", prices: { original: 1149 }, availability: "in" }], now: 10 }));
  assert.equal(data.alzaHistory_alza_cz_202[0].p.original, 1149);
});

test("getThousandsMisreadOwnedDomains: anglické částky ano, české ceny (i po slevě na haléře) ne", () => {
  const { AlzaCore } = setup();
  const buys = (domain, p) => ({ x: { domain, buys: [{ t: 1, n: 3, o: "1", p, at: 2, dv: 2 }] } });
  assert.deepEqual(plain(AlzaCore.getThousandsMisreadOwnedDomains({}, { alza_cz: { 1: [1, 4.108] } })), ["alza_cz"]);
  assert.deepEqual(plain(AlzaCore.getThousandsMisreadOwnedDomains(buys("alza_cz", 3.499), {})), ["alza_cz"]);
  assert.deepEqual(plain(AlzaCore.getThousandsMisreadOwnedDomains({}, { alza_sk: { 1: [1, 1.299] } })), ["alza_sk"]);
  assert.deepEqual(plain(AlzaCore.getThousandsMisreadOwnedDomains(buys("alza_cz", 33.33), { alza_cz: { 1: [1, 4108], 2: [1, 999] } })), []);
  assert.deepEqual(plain(AlzaCore.getThousandsMisreadOwnedDomains({}, { alza_sk: { 1: [1, 12.5] } })), []);
});

test("oprava ownedThousands-2026-12: archiv i detaily postižené domény znovu, zjevné tisíciny hned", async () => {
  const { AlzaCore, AlzaStore, data } = setup({
    alzaOwned: {
      alza_cz_101: { url: URL_A, domain: "alza_cz", buys: [{ t: 1, n: 1, o: "11", p: 3.499, at: 2, dv: 2 }] },
      alza_cz_202: { url: URL_B, domain: "alza_cz", buys: [{ t: 1, n: 1, o: "12", p: 609, at: 2, dv: 2 }, { t: 3, n: 1, o: "13" }] },
      alza_sk_303: { url: "https://www.alza.sk/x-d303.htm", domain: "alza_sk", buys: [{ t: 1, n: 1, o: "21", p: 49.9, at: 2, dv: 2 }] },
    },
    alzaOwnedOrders: { alza_cz: { 11: [1, 3.499], 12: [1, 609] }, alza_sk: { 21: [1, 49.9] } },
    alzaOwnedSync: { alza_cz: { at: 5, done: true, offset: 0, total: 3, account: "abcd" }, alza_sk: { at: 5, done: true, offset: 0, total: 1 } },
    alzaCleanups: { "quantityTierListingPrices-2026-11": 1, "payNowMinPrice-2026-11": 1 },
  });
  assert.ok((await AlzaStore.exclusive(() => AlzaStore.runCleanups())) > 0);
  const owned = data.alzaOwned;
  assert.equal(owned.alza_cz_101.buys[0].p, 3499);
  assert.equal(owned.alza_cz_101.buys[0].dv, 1, "detail znovu");
  assert.equal(owned.alza_cz_202.buys[0].p, 609);
  assert.equal(owned.alza_cz_202.buys[0].dv, 1);
  assert.equal(owned.alza_cz_202.buys[1].dv, undefined, "nákup bez detailu je ve frontě tak jako tak");
  assert.equal(owned.alza_sk_303.buys[0].dv, 2, "jiná doména beze změny");
  assert.deepEqual(plain(data.alzaOwnedSync.alza_cz), { at: 5, done: false, offset: 0, total: 3, account: "abcd" });
  assert.equal(data.alzaOwnedSync.alza_sk.done, true);
  assert.ok(data[AlzaCore.storageKeys.cleanups]["ownedThousands-2026-12"] > 0);
});

test("oprava ownedThousands-2026-12 bez anglických částek nic nemění", async () => {
  const owned = { alza_cz_101: { url: URL_A, domain: "alza_cz", buys: [{ t: 1, n: 3, o: "11", p: 33.33, at: 2, dv: 2 }] } };
  const { AlzaStore, data } = setup({
    alzaOwned: structuredClone(owned),
    alzaOwnedOrders: { alza_cz: { 11: [1, 100] } },
    alzaOwnedSync: { alza_cz: { at: 5, done: true, offset: 0 } },
    alzaCleanups: { "quantityTierListingPrices-2026-11": 1, "payNowMinPrice-2026-11": 1 },
  });
  assert.equal(await AlzaStore.exclusive(() => AlzaStore.runCleanups()), 0);
  assert.deepEqual(plain(data.alzaOwned), owned);
  assert.equal(data.alzaOwnedSync.alza_cz.done, true);
});
