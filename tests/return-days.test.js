// Lhůta pro vrácení v nastavení (volba purchaseReturnDays – 14 dní, s Alza Premium 30, nebo vlastní): výpočet
// konce lhůty z objednávek, úplné načtení po změně lhůty a přepočet už načtených nákupů (operace
// setPurchaseReturnDays). Bez sítě – API objednávek nahrazuje getJson: node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { loadCore } = require("./load-core");

const plain = (value) => JSON.parse(JSON.stringify(value));
const DAY = 24 * 60 * 60 * 1000;
const USER = "987654321";
const ORIGIN = "https://www.alza.cz";
const BASE = `${ORIGIN}/api/users/${USER}/v1/orders`;
const iso = (daysAgo) => new Date(Date.now() - daysAgo * DAY).toISOString();

function setup(storage = {}) {
  const { AlzaCore, chrome, context } = loadCore({ storage, files: ["src/shared/store.js", "src/shared/orders.js"] });
  context.AlzaStore.isWriter = true;
  context.crypto = require("crypto").webcrypto;
  context.TextEncoder = TextEncoder;
  const AlzaOrders = vm.runInContext("AlzaOrders", context);
  AlzaOrders.detailDelayMs = 0;
  return { AlzaCore, AlzaOrders, AlzaStore: context.AlzaStore, data: chrome.storage.local.data };
}

const order = (id, daysAgo) => ({ orderId: String(id), created: iso(daysAgo), state: "Vyřízena", self: { href: `${BASE}/${id}/` } });
const item = (id, price) => ({ commodityId: id, commodityUrl: `/zbozi-d${id}.htm`, commodityName: `Zboží ${id}`, pricePerItem: price, count: 1, status: "Vyzvednuto" });
const detail = (daysAgo, items) => ({ created: iso(daysAgo), parts: [{ created: iso(daysAgo), items }] });

// Objednávky před 3 a 20 dny – ta starší je jen v lhůtě 30 dní
function api() {
  const details = { 1001: detail(3, [item(111, "428 Kč/ks")]), 1002: detail(20, [item(222, "999 Kč/ks")]) };
  const calls = [];
  return {
    calls,
    args: {
      domainKey: "alza_cz",
      origin: ORIGIN,
      always: true,
      getUserId: async () => USER,
      getJson: async (url) => {
        const rest = url.slice(BASE.length);
        calls.push(rest);
        if (rest.startsWith("/active?")) return { groups: [{ orders: [] }] };
        if (rest.startsWith("/archive?")) return { value: [order(1001, 3), order(1002, 20)] };
        const id = rest.match(/^\/(\d+)\/$/)?.[1];
        if (!details[id]) throw new Error("HTTP 404");
        return details[id];
      },
    },
  };
}

test("getPurchaseReturnDays: lhůta z nastavení, neplatná = zákonných 14 dní", () => {
  const { AlzaCore } = loadCore();
  assert.equal(AlzaCore.defaultSettings.purchaseReturnDays, 14);
  assert.deepEqual(plain(AlzaCore.purchaseReturnPresets), [14, 30]);
  assert.equal(AlzaCore.getPurchaseReturnDays({ purchaseReturnDays: 30 }), 30);
  assert.equal(AlzaCore.getPurchaseReturnDays({ purchaseReturnDays: 45 }), 45, "vlastní");
  [0, 91, 2.5, "x", null, undefined, Number.NaN].forEach((value) => assert.equal(AlzaCore.getPurchaseReturnDays({ purchaseReturnDays: value }), 14, String(value)));
  assert.equal(AlzaCore.getPurchaseReturnDays(null), 14);
});

test("parseOrderPurchases: konec lhůty podle returnDays", () => {
  const { AlzaCore } = loadCore();
  const [bought] = AlzaCore.parseOrderPurchases(detail(3, [item(111, "428 Kč/ks")]), "alza_cz", { returnDays: 30 });
  assert.equal(bought.returnUntil - bought.boughtAt, 30 * DAY);
  const [legal] = AlzaCore.parseOrderPurchases(detail(3, [item(111, "428 Kč/ks")]), "alza_cz");
  assert.equal(legal.returnUntil - legal.boughtAt, 14 * DAY, "bez returnDays zákonná lhůta");
});

test("AlzaOrders.check: s lhůtou 30 dní načte i starší objednávku a lhůtu si zapamatuje", async () => {
  const { AlzaOrders, data } = setup({ alzaSettings: { purchaseReturnDays: 30 } });
  const shop = api();
  const result = await AlzaOrders.check(shop.args);
  assert.equal(result.status, "synced");
  assert.deepEqual(Object.keys(data.alzaPurchases).sort(), ["alza_cz_111", "alza_cz_222"]);
  const older = data.alzaPurchases.alza_cz_222;
  assert.equal(older.returnUntil - older.boughtAt, 30 * DAY);
  assert.equal(data.alzaPurchasesSync["alza_cz:days"], 30);
});

test("AlzaOrders.check: změna lhůty v nastavení = hned úplné načtení, i když se objednávky nezměnily", async () => {
  const { AlzaOrders, data } = setup({ alzaSettings: {} });
  const shop = api();
  assert.equal((await AlzaOrders.check(shop.args)).status, "synced");
  assert.deepEqual(Object.keys(data.alzaPurchases), ["alza_cz_111"], "zákonná lhůta: jen objednávka před 3 dny");
  assert.equal(data.alzaPurchasesSync["alza_cz:days"], 14);
  assert.equal((await AlzaOrders.check(shop.args)).status, "unchanged", "bez změny jen seznam aktivních");

  data.alzaSettings = { purchaseReturnDays: 30 };
  const result = await AlzaOrders.check(shop.args);
  assert.equal(result.status, "synced");
  assert.deepEqual(plain(result.added), ["Zboží 222"]);
  assert.equal(data.alzaPurchases.alza_cz_111.returnUntil - data.alzaPurchases.alza_cz_111.boughtAt, 30 * DAY, "i dřív načtený nákup má novou lhůtu");

  // Zpátky na 14: starší nákup po úplném načtení pryč
  data.alzaSettings = { purchaseReturnDays: 14 };
  assert.equal((await AlzaOrders.check(shop.args)).status, "synced");
  assert.deepEqual(Object.keys(data.alzaPurchases), ["alza_cz_111"]);
});

test("AlzaOrders.check: stav bez uložené lhůty (před aktualizací) platí jako 14 dní – žádné načtení navíc", async () => {
  const { AlzaOrders, data } = setup({ alzaSettings: {} });
  const shop = api();
  await AlzaOrders.check(shop.args);
  delete data.alzaPurchasesSync["alza_cz:days"];
  assert.equal((await AlzaOrders.check(shop.args)).status, "unchanged");
});

test("setPurchaseReturnDays: přepočítá lhůtu načtených nákupů a prošlé odstraní", async () => {
  const now = Date.now();
  const recent = now - 5 * DAY;
  const old = now - 20 * DAY;
  const { AlzaStore, data } = setup({
    alzaPurchases: {
      alza_cz_1: { url: `${ORIGIN}/a-d1.htm`, domain: "alza_cz", price: 100, boughtAt: recent, returnUntil: recent + 14 * DAY, notifiedPrice: 90 },
      alza_cz_2: { url: `${ORIGIN}/a-d2.htm`, domain: "alza_cz", price: 200, boughtAt: old, returnUntil: old + 30 * DAY },
      // Dva nákupy: lhůta od novějšího, každý v buys svou
      alza_cz_3: {
        url: `${ORIGIN}/a-d3.htm`,
        domain: "alza_cz",
        price: 300,
        boughtAt: old,
        lastBoughtAt: recent,
        returnUntil: recent + 14 * DAY,
        buys: [
          { price: 300, boughtAt: old, returnUntil: old + 14 * DAY, count: 1 },
          { price: 350, boughtAt: recent, returnUntil: recent + 14 * DAY, count: 1 },
        ],
      },
    },
  });
  assert.equal(await AlzaStore.run({ type: "setPurchaseReturnDays", days: 30, now }), 3);
  assert.equal(data.alzaPurchases.alza_cz_1.returnUntil, recent + 30 * DAY);
  assert.equal(data.alzaPurchases.alza_cz_1.notifiedPrice, 90, "ostatní údaje zůstanou");
  assert.equal(data.alzaPurchases.alza_cz_3.returnUntil, recent + 30 * DAY);
  assert.deepEqual(data.alzaPurchases.alza_cz_3.buys.map((buy) => buy.returnUntil), [old + 30 * DAY, recent + 30 * DAY]);

  await AlzaStore.run({ type: "setPurchaseReturnDays", days: 14, now });
  assert.deepEqual(Object.keys(data.alzaPurchases).sort(), ["alza_cz_1", "alza_cz_3"], "nákup před 20 dny už vrátit nejde");
  assert.equal(data.alzaPurchases.alza_cz_1.returnUntil, recent + 14 * DAY);

  await AlzaStore.run({ type: "setPurchaseReturnDays", days: "nesmysl", now });
  assert.equal(data.alzaPurchases.alza_cz_1.returnUntil, recent + 14 * DAY, "neplatná lhůta = 14 dní");
});

test("setPurchaseReturnDays: ze stránky Alzy se poslat nedá", () => {
  const { AlzaStore } = setup();
  assert.equal(AlzaStore.allowsContent({ type: "setPurchaseReturnDays", days: 90 }), false);
});

test("služba na pozadí: změna lhůty v nastavení spustí přepočet nákupů", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "src", "background.js"), "utf8");
  assert.match(source, /getPurchaseReturnDays\(before\) !== days[\s\S]{0,200}type: "setPurchaseReturnDays", days/);
});
