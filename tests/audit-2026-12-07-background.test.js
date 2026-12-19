// Regresní testy oprav z auditu 2026-12-07, balík „služba na pozadí, úložiště, objednávky“: úklid přehledu
// procházených, neúplný přehled objednávek, návrh čistky po běhu, výsledky mergePrices pod adresami volajícího, akce
// jen pro stránky rozšíření, detail objednávky (rozestup, jistič), přehled roku z jednoho čtení, záruky z API,
// zápis detailů objednávek jen při změně, offscreen dokument s odkladem zavření, odložené notifikace až po doručení
// a měsíční souhrn. API Alzy a notifikace nahrazují podstrčené funkce: node --test "tests/*.test.js"
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("node:vm");
const { loadCore, loadBackground } = require("./load-core");

const ROOT = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n/g, "\n");
const plain = (value) => JSON.parse(JSON.stringify(value));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (condition, label = "podmínka") => {
  for (let i = 0; i < 400; i++) {
    if (await condition()) return;
    await sleep(5);
  }
  assert.fail(`nedočkali jsme se: ${label}`);
};
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const CZ = "https://www.alza.cz";
const BASE_SETTINGS = { quietHours: false, watchPurchases: false, ownedItems: false };
const CONTENT_SENDER = { tab: { id: 5 }, url: `${CZ}/televize/18849604.htm`, id: "test" };
const sendMessage = (bg, message, sender = {}) => new Promise((resolve) => bg.chrome.runtime.onMessage.list[0](message, sender, resolve) || resolve(undefined));

function setupStore(storage = {}) {
  const { AlzaCore, chrome, context } = loadCore({ storage, files: ["src/shared/store.js", "src/shared/orders.js", "src/shared/year.js"] });
  context.AlzaStore.isWriter = true;
  const written = [];
  chrome.storage.onChanged.addListener((changes) => written.push(...Object.keys(changes)));
  return { AlzaCore, AlzaStore: context.AlzaStore, chrome, context, data: chrome.storage.local.data, written, get: (name) => vm.runInContext(name, context) };
}

// === 1. Přehled procházených: úklid a zápis jen při změně ===

test("recordBrowsing: neotevřené staré záznamy pryč, otevřené zůstanou, strop počtu, jen posunutý čas se nezapisuje", async () => {
  const now = Date.UTC(2026, 11, 7, 12);
  const { AlzaCore, AlzaStore, data, written } = setupStore({
    alzaBrowsed: {
      alza_cz_1: { url: `${CZ}/a-d1.htm`, domain: "alza_cz", name: "A", image: null, seenAt: now - 400 * DAY },
      alza_cz_2: { url: `${CZ}/b-d2.htm`, domain: "alza_cz", name: "B", image: null, seenAt: now - 400 * DAY, openedAt: now - 400 * DAY },
      alza_cz_3: { url: `${CZ}/c-d3.htm`, domain: "alza_cz", name: "C", image: null, seenAt: now - DAY },
    },
  });
  assert.ok(AlzaCore.staleBrowsedDays < 400);
  const browse = (products, at) => AlzaStore.run({ type: "recordBrowsing", domain: "alza_cz", lang: "cz", products, now: at });
  await browse([{ url: `${CZ}/d-d4.htm`, name: "D" }], now);
  assert.deepEqual(Object.keys(data.alzaBrowsed).sort(), ["alza_cz_2", "alza_cz_3", "alza_cz_4"], "neotevřený neviděný déle než staleBrowsedDays pryč");

  // Týž produkt za hodinu beze změny: nic se nepřepisuje; za 7 hodin ano (čas posledního vidění)
  written.length = 0;
  await browse([{ url: `${CZ}/d-d4.htm`, name: "D" }], now + HOUR);
  assert.deepEqual(written, [], "jen posunutý čas do browsedTouchMs se nezapisuje");
  assert.equal(data.alzaBrowsed.alza_cz_4.seenAt, now);
  await browse([{ url: `${CZ}/d-d4.htm`, name: "D – nový název" }], now + 2 * HOUR);
  assert.deepEqual(written, ["alzaBrowsed"], "změna názvu se zapíše hned");
  written.length = 0;
  await browse([{ url: `${CZ}/d-d4.htm`, name: "D – nový název", opened: true }], now + 3 * HOUR);
  assert.equal(data.alzaBrowsed.alza_cz_4.openedAt, now + 3 * HOUR, "otevření detailu se zapíše hned");
  written.length = 0;
  await browse([{ url: `${CZ}/d-d4.htm`, name: "D – nový název" }], now + 10 * HOUR);
  assert.deepEqual(written, ["alzaBrowsed"]);
  assert.equal(data.alzaBrowsed.alza_cz_4.seenAt, now + 10 * HOUR);

  // Strop počtu: nejdéle neviděný pryč (i otevřený)
  AlzaStore.browsedMaxEntries = 3;
  await browse([{ url: `${CZ}/e-d5.htm`, name: "E" }], now + 11 * HOUR);
  assert.deepEqual(Object.keys(data.alzaBrowsed).sort(), ["alza_cz_3", "alza_cz_4", "alza_cz_5"]);
});

// === 2. Hlídání po nákupu: objednávka, kterou nejde přečíst, nesmí smazat nákupy ===

test("AlzaOrders.sync: objednávka s nečitelným časem nebo bez adresy detailu = neúplný přehled, nákupy zůstanou", async () => {
  const now = Date.now();
  const base = `${CZ}/api/users/1/v1/orders`;
  const purchase = { domain: "alza_cz", url: `${CZ}/x-d5.htm`, name: "X", price: 100, boughtAt: now - 2 * DAY, returnUntil: now + 10 * DAY };
  const run = async (archive) => {
    const { context, data } = setupStore({ alzaPurchases: { alza_cz_5: purchase } });
    const AlzaOrders = vm.runInContext("AlzaOrders", context);
    AlzaOrders.detailDelayMs = 0;
    const getJson = async (url) => (url.includes("/archive?") ? { value: archive } : assert.fail(`nečekaný dotaz ${url}`));
    const result = await AlzaOrders.sync({ domainKey: "alza_cz", origin: CZ, base, getJson, active: { groups: [] }, days: 14 });
    return { result: plain(result), purchases: plain(data.alzaPurchases) };
  };
  // Kontrola: úplný přehled bez objednávek nákup smaže (stažená objednávka)
  const empty = await run([]);
  assert.deepEqual(empty.purchases, {});
  assert.equal(empty.result.failed, false);
  assert.equal(Object.hasOwn(empty.result, "complete"), false, "complete volající nepoužívá");
  for (const broken of [
    { orderId: "1", created: "nesmysl", state: "Vyřízena", self: { href: `${base}/1/` } },
    { orderId: "2", created: new Date(now - DAY).toISOString(), state: "Vyřízena" },
  ]) {
    const { result, purchases } = await run([broken]);
    assert.equal(result.failed, true, JSON.stringify(broken));
    assert.ok(purchases.alza_cz_5, "nákup zůstal");
  }
  // Zrušená objednávka bez adresy se nepočítá
  const cancelled = await run([{ orderId: "3", created: new Date(now - DAY).toISOString(), state: "Zrušena" }]);
  assert.equal(cancelled.result.failed, false);
});

// === 3. Návrh čistky po běhu ===

test("finishRun: běh offline celé úložiště nečte, přepočet čistky nejvýš jednou za cleanupRecountMs, ikona vždy", async () => {
  const bg = loadBackground({ storage: { alzaSettings: BASE_SETTINGS, alzaWatchProducts: { a: { url: `${CZ}/p-d1.htm`, name: "P1", domain: "alza_cz" } } } });
  await bg.ready;
  assert.ok(bg.data.alzaCleanup.checkedAt > 0, "start služby čistku spočítal");
  let fullReads = 0;
  const get = bg.chrome.storage.local.get;
  bg.chrome.storage.local.get = (keys) => {
    if (keys === null) fullReads++;
    return get(keys);
  };
  let badges = 0;
  bg.chrome.action.setBadgeText = async () => void badges++;
  bg.context.navigator.onLine = false;
  await bg.context.runWatch({ force: true, trigger: "manual" });
  assert.equal(bg.data.alzaWatchLog[0].offline, true);
  assert.equal(fullReads, 0, "offline běh nečte celé úložiště");
  assert.ok(badges > 0, "číslo na ikoně se srovná");
  await bg.context.updateCleanup({ ifDue: true });
  assert.equal(fullReads, 0, "nedávno spočítaný návrh se nepřepočítává");
  bg.data.alzaCleanup.checkedAt = Date.now() - 2 * HOUR;
  await bg.context.updateCleanup({ ifDue: true });
  assert.equal(fullReads, 1);
  await bg.context.updateCleanup();
  assert.equal(fullReads, 2, "na vyžádání vždy");
});

// === 4. mergePrices vrací výsledky pod adresami volajícího ===

test("mergePrices: výsledek pod původním klíčem (utm_* i #…), uloží se pod očištěnou adresou", async () => {
  const { AlzaCore, AlzaStore, data } = setupStore();
  const raw = `${CZ}/mobil-d7.htm?utm_source=x#foo`;
  const plainUrl = `${CZ}/mobil-d8.htm`;
  const clean = AlzaCore.cleanUrl(raw);
  assert.notEqual(clean, raw);
  const result = await AlzaStore.run({ type: "mergePrices", domain: "alza_cz", records: { [raw]: { original: 100 }, [plainUrl]: { original: 50 } }, now: 10 });
  assert.deepEqual(Object.keys(result).sort(), [plainUrl, raw].sort());
  assert.equal(result[raw].record.url, clean);
  assert.equal(result[raw].before, null);
  assert.equal(data[AlzaCore.getPriceKey("alza_cz", clean)].url, clean);
});

// === 5. Akce jen pro stránky rozšíření, stav načítání objednávek ze stránky Alzy jen po polích ===

test("zprávy: akce stránek rozšíření ze stránky Alzy odmítnuté, content scripty fungují dál", async () => {
  const bg = loadBackground({ storage: { alzaSettings: BASE_SETTINGS } });
  await bg.ready;
  for (const action of ["watchRunNow", "ownedSync", "watchTestNotifications", "cleanupRefresh", "orderPlace", "orderDocuments", "ownedInvoice"]) {
    const reply = await sendMessage(bg, { action, domain: "alza_cz", order: "1" }, CONTENT_SENDER);
    assert.match(String(reply?.error), /není ze stránky Alzy povolená/, action);
  }
  assert.equal(bg.get("running"), false, "kontrola se ze stránky Alzy nespustila");
  assert.equal(bg.notifications.created.length, 0);
  // Content scripty: viděné změny i operace úložiště dál projdou
  assert.equal((await sendMessage(bg, { action: "watchSeen", keys: [] }, CONTENT_SENDER)), undefined);
  // Zdroják: content scripty žádnou z odmítnutých akcí neposílají
  const scripts = JSON.parse(read("manifest.json")).content_scripts.flatMap((entry) => entry.js);
  const blocked = bg.get("EXTENSION_PAGE_ACTIONS");
  for (const file of scripts) {
    for (const [, action] of read(file).matchAll(/action:\s*"(\w+)"/g)) assert.ok(!blocked.has(action), `${file} posílá ${action}`);
  }
});

test("úložiště: stránka Alzy smí do purchasesSync zapsat jen pole kontroly objednávek", () => {
  const { AlzaStore } = setupStore();
  const assign = (values) => AlzaStore.allowsContent({ type: "assign", key: "alzaPurchasesSync", values });
  assert.equal(assign({ "alza_cz:probe": 1, alza_cz: 5, "alza_sk:mark": "abc", "alza_hu:days": 14, "alza_cz:fails": 1, "alza_cz:otherProbe": 2 }), true);
  assert.equal(assign(undefined), true, "bez values se nic nezapíše");
  for (const values of [{ salt: "0".repeat(32) }, { "alza_cz:account": "abcd" }, { "alza_cz:accountAt": 1 }, { "alza_cz:accountBy": "page" }, { alza_xx: 1 }, { "alza_cz:probe": { x: 1 } }, null, []]) {
    assert.equal(assign(values), false, JSON.stringify(values));
  }
  assert.equal(AlzaStore.allowsContent({ type: "assign", key: "alzaSettings", values: {} }), false);
});

// === 6. Detail objednávky pro stránky rozšíření: rozestup, jistič, tvar odpovědi ===

function orderApi(bg, details) {
  const calls = [];
  bg.context.fetch = async (url) => {
    const json = (status, body) => ({ ok: status === 200, status, url, headers: { get: () => "application/json" }, json: async () => body, text: async () => "" });
    if (url === `${CZ}/`) return { ok: true, status: 200, url, headers: { get: () => "text/html" }, text: async () => '{"user_se_id":"123456"}' };
    const order = url.match(/\/orders\/(\d+)\/$/)?.[1];
    calls.push({ order, at: Date.now() });
    const detail = details[order];
    return typeof detail === "number" ? json(detail, null) : json(200, detail);
  };
  return calls;
}

test("detail objednávky: rozestup dotazů, kontrola tvaru a jistič po 403 pro všechny tři akce", async () => {
  const bg = loadBackground({ storage: { alzaSettings: BASE_SETTINGS } });
  await bg.ready;
  bg.get("config").orderDetailSpacingMs = 60;
  const calls = orderApi(bg, { 1: { parts: [] }, 2: { parts: [] }, 3: { orderId: 3 }, 4: 403, 5: { parts: [] } });
  const ask = (action, order) => sendMessage(bg, { action, domain: "alza_cz", order, product: "alza_cz_1" });
  const [first, second] = await Promise.all([ask("orderDocuments", "1"), ask("ownedInvoice", "2")]);
  assert.deepEqual(plain(first), { invoice: null, withVat: 0, withoutVat: 0 });
  assert.deepEqual(plain(second), { url: null });
  assert.ok(calls[1].at - calls[0].at >= 55, `rozestup ${calls[1].at - calls[0].at} ms`);
  // Detail bez parts: faktury za rok dřív vracely „bez faktury“, teď chyba
  assert.deepEqual(plain(await ask("orderDocuments", "3")), { error: "detail objednávky má neznámý tvar" });
  // Odmítnutí: blocked a další dotazy se na Alzu vůbec neposílají
  assert.deepEqual(plain(await ask("orderPlace", "4")), { error: "HTTP 403", blocked: true });
  const before = calls.length;
  assert.deepEqual(plain(await ask("orderDocuments", "5")), { error: "HTTP 403", blocked: true });
  const invoice = plain(await ask("ownedInvoice", "5"));
  assert.equal(invoice.blocked, true);
  assert.equal(calls.length, before, "jistič drží");
  // Po orderDetailBlockMs se zkusí znovu
  bg.get("orderDetailGate").blockedUntil = Date.now() - 1;
  assert.deepEqual(plain(await ask("orderDocuments", "5")), { invoice: null, withVat: 0, withoutVat: 0 });
});

// === 7. Přehled roku: jedno čtení, výpočet po rozsazích, popup a souhrn bez zaokrouhlení eur ===

test("AlzaYear.read + compute: stejný výsledek jako load, facts: false bez ročních údajů; popup čte jednou", async () => {
  const year = 2026;
  const at = (month, day) => new Date(year, month, day, 12).getTime();
  const { context } = setupStore({
    alzaOwned: { alza_cz_1: { domain: "alza_cz", name: "A", buys: [{ o: "1", t: at(10, 5), p: 1000, n: 1 }] } },
    alzaOwnedOrders: { alza_cz: { 1: [at(10, 5), 1000] } },
    alzaHistory_alza_cz_1: [{ t: at(9, 1), s: at(9, 1), p: { original: 1200 }, a: "in" }],
    alzaJournal: { v: 1, opened: { "|alza_cz_1": at(9, 1) }, carts: [], notes: [], clicks: [] },
  });
  const AlzaYear = context.AlzaYear;
  const range = AlzaYear.yearRange(year);
  const loaded = await AlzaYear.load({ ...range, domain: "alza_cz" });
  const data = await AlzaYear.read({ domain: "alza_cz", from: AlzaYear.yearRange(year - 1).from, to: range.to });
  const yearStats = AlzaYear.compute({ ...data, ...range }, { facts: false });
  assert.equal(yearStats.saved.total, loaded.saved.total);
  assert.ok(yearStats.saved.total > 0);
  assert.equal(yearStats.orders, loaded.orders);
  assert.equal(yearStats.facts, null);
  assert.equal(yearStats.spend.months, null);
  assert.ok(loaded.facts && Array.isArray(loaded.spend.months), "load počítá roční údaje jako dřív");
  const november = AlzaYear.compute({ ...data, ...AlzaYear.monthRange(year, 10) }, { facts: false });
  assert.equal(november.orders, 1);
  assert.equal(AlzaYear.compute({ ...data, ...AlzaYear.monthRange(year, 9) }, { facts: false }).orders, 0);

  const popup = read("src/popup/popup.js");
  assert.equal((popup.match(/AlzaYear\.read\(/g) || []).length, 1, "popup čte data přehledu jednou");
  assert.doesNotMatch(popup, /AlzaYear\.load\(/);
  for (const file of ["src/popup/popup.js", "src/background.js"]) assert.doesNotMatch(read(file), /formatPrice\(Math\.round\(stats\.saved\.total\)/, file);
});

// === 8. Záruky z API produktu ===

test("syncWarranties: přechodná chyba se nezapíše jako „ptali jsme se“, 404 ano; přehled nákupů se před dotazy nečte", async () => {
  const now = Date.now();
  const owned = Object.fromEntries([1, 2, 3, 4].map((id) => [`alza_cz_${id}`, { domain: "alza_cz", url: `${CZ}/p-d${id}.htm`, buys: [{ t: now - id * 10 * DAY, n: 1, o: String(id) }] }]));
  const { context, chrome, data } = setupStore({ alzaSettings: { ownedItems: true }, alzaOwned: owned, alzaOwnedSync: { alza_cz: { at: now - DAY } } });
  const AlzaOwned = vm.runInContext("AlzaOwned", context);
  AlzaOwned.pageDelayMs = 0;
  const reads = [];
  const get = chrome.storage.local.get;
  chrome.storage.local.get = (keys) => {
    reads.push([keys].flat());
    return get(keys);
  };
  const replies = { 1: new Error("HTTP 503"), 2: new Error("timeout"), 3: new Error("HTTP 404"), 4: { err: 0, data: { warranty: "24 měsíců" } } };
  const getJson = async (url) => {
    const reply = replies[url.match(/product\/(\d+)$/)[1]];
    if (reply instanceof Error) throw reply;
    return reply;
  };
  const result = plain(await AlzaOwned.syncWarranties({ domainKey: "alza_cz", getJson }));
  assert.deepEqual(result, { count: 2, pending: 2 });
  assert.deepEqual([1, 2, 3, 4].map((id) => Boolean(data.alzaOwned[`alza_cz_${id}`].wa)), [false, false, true, true]);
  assert.equal(data.alzaOwned.alza_cz_4.buys[0].w, 24);
  assert.equal(reads.filter((keys) => keys.includes("alzaOwned")).length, 2, "přehled nákupů jen na začátku a v operaci zápisu");
  // Nákupy smazané během dávky (nastavení maže i stav načítání) ji zastaví – bez zápisu
  [1, 2].forEach((id) => (replies[id] = { err: 0, data: {} }));
  let asked = 0;
  const deleting = async (url) => {
    if (asked++ === 0) delete data.alzaOwnedSync;
    return getJson(url);
  };
  assert.deepEqual(plain(await AlzaOwned.syncWarranties({ domainKey: "alza_cz", getJson: deleting })), { count: 0, pending: 0 });
  assert.equal(asked, 1);
  assert.equal(data.alzaOwned.alza_cz_1.wa, undefined);
});

// === 9. Detaily objednávek: přehled nákupů jen při změně ===

test("applyOwnedDetails: bez změny se přehled nákupů nepřepisuje", async () => {
  const { AlzaStore, written, data } = setupStore({ alzaOwned: { alza_cz_1: { domain: "alza_cz", url: `${CZ}/p-d1.htm`, buys: [{ o: "5", t: 1 }] } } });
  const apply = (order, now, extra = {}) => AlzaStore.run({ type: "applyOwnedDetails", domain: "alza_cz", results: [{ order, details: {}, ...extra }], now });
  await apply("9", 1000);
  assert.deepEqual(written, [], "objednávka bez nákupu v přehledu");
  await apply("5", 1000);
  assert.deepEqual(written, ["alzaOwned"]);
  assert.equal(data.alzaOwned.alza_cz_1.buys[0].at, 1000);
  written.length = 0;
  await apply("5", 1000);
  assert.deepEqual(written, [], "stejný detail podruhé");
});

// === 10. Offscreen dokument v Chromu: zavření až po chvíli nečinnosti ===

test("chrome/product-pages: dokument se zavře až po nečinnosti, další použití ho převezme", async () => {
  const timers = [];
  let open = false;
  let created = 0;
  let closed = 0;
  const context = vm.createContext({
    chrome: {
      runtime: { getContexts: async () => (open ? [{}] : []), sendMessage: async () => ({ ok: true }) },
      offscreen: {
        createDocument: async () => void ((open = true), created++),
        closeDocument: async () => void ((open = false), closed++),
      },
    },
    setTimeout: (fn, ms) => timers.push({ fn, ms, cleared: false }),
    clearTimeout: (id) => id && (timers[id - 1].cleared = true),
  });
  vm.runInContext(read("src/chrome/product-pages.js"), context);
  const ProductPages = vm.runInContext("ProductPages", context);
  await ProductPages.open();
  await ProductPages.close();
  assert.equal(closed, 0, "nezavře se hned");
  assert.ok(timers[0].ms < 30000, "stihne to před ukončením nečinného service workeru");
  await ProductPages.open();
  assert.equal(timers[0].cleared, true);
  assert.equal(created, 1, "další použití převezme otevřený dokument");
  await ProductPages.close();
  timers[1].fn();
  await sleep(0);
  assert.equal(closed, 1);
  await ProductPages.open();
  assert.equal(created, 2);
});

// === 11. Odložené notifikace až po doručení, měsíční souhrn ===

test("finishRun: notifikace zůstane v odložených, dokud ji prohlížeč nepřijme – po restartu služby se doručí", async () => {
  const url = `${CZ}/p-d1.htm`;
  const bg = loadBackground({
    storage: {
      alzaSettings: BASE_SETTINGS,
      alzaWatchProducts: { [url]: { url, name: "P1", domain: "alza_cz", image: null } },
      alzaHistory_alza_cz_1: [{ t: Date.now() - DAY, s: Date.now() - DAY, p: { original: 100 }, a: "in" }],
    },
  });
  await bg.ready;
  bg.context.ProductPages.fetch = async () => ({ ok: true, saveProblem: null, vatSignMissing: false, isProduct: true, name: "P1", image: null, prices: { original: 80 }, availability: "Skladem" });
  Object.assign(bg.get("config"), { delayBetweenProductsMs: 0, fetchRetryDelayMs: 0 });
  let release = null;
  const create = bg.chrome.notifications.create;
  bg.chrome.notifications.create = async (id, options) => {
    await new Promise((resolve) => (release = resolve));
    return create(id, options);
  };
  const run = bg.context.runWatch({ force: true, trigger: "manual" });
  await until(() => release, "odesílání notifikace");
  const during = plain(bg.data);
  assert.deepEqual(during.alzaWatchState.pendingNotifications.map(({ name }) => name), ["P1"], "během odesílání je ve stavu");
  assert.equal(during.alzaWatchState.journal, undefined);
  // Prohlížeč službu uprostřed odesílání ukončil: nový start ji doručí
  const restarted = loadBackground({ storage: during });
  await restarted.ready;
  assert.deepEqual(restarted.notifications.created.map(({ options }) => options.title), ["P1"]);
  assert.deepEqual(plain(restarted.data.alzaWatchState.pendingNotifications), []);
  // Původní služba dokončí odeslání: odložené prázdné, žádná notifikace navíc
  release();
  await run;
  assert.deepEqual(bg.notifications.created.map(({ options }) => options.title), ["P1"]);
  assert.deepEqual(plain(bg.data.alzaWatchState.pendingNotifications), []);
  assert.deepEqual(bg.errors, []);
});

test("měsíční souhrn: měsíc vyřízený až po doručení notifikace, nejvýš notifyMaxAttempts pokusů", async () => {
  const now = new Date();
  const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 10, 12).getTime();
  const bg = loadBackground({
    storage: {
      alzaSettings: { ...BASE_SETTINGS, ownedItems: true, extraEnabled: true, monthlySummary: true },
      alzaOwned: { alza_cz_1: { domain: "alza_cz", name: "A", buys: [{ o: "1", t: lastMonth, p: 1000, n: 1 }] } },
      alzaOwnedOrders: { alza_cz: { 1: [lastMonth, 1000] } },
    },
  });
  await bg.ready;
  bg.context.AlzaExtra.comingSoon = false; // Funkce Extra jako po vydání
  const current = bg.context.AlzaExtra.monthKey(Date.now());
  const state = () => plain(bg.data.alzaExtraState || {});
  bg.notifications.fail = () => true;
  await bg.context.sendMonthlySummary();
  assert.equal(state().monthShown, undefined, "nedoručený souhrn se zkusí znovu");
  assert.deepEqual(state().monthTries, { month: current, count: 1 });
  bg.notifications.fail = null;
  await bg.context.sendMonthlySummary();
  assert.equal(bg.notifications.created.length, 1);
  assert.equal(state().monthShown, current);
  assert.equal(state().monthTries, null);
  assert.ok(state().monthCard);
  await bg.context.sendMonthlySummary();
  assert.equal(bg.notifications.created.length, 1, "podruhé už ne");
  // Trvale odmítané notifikace: po notifyMaxAttempts pokusech je měsíc vyřízený
  bg.data.alzaExtraState = {};
  bg.notifications.fail = () => true;
  for (let i = 0; i < bg.get("config.notifyMaxAttempts"); i++) await bg.context.sendMonthlySummary();
  assert.equal(state().monthShown, current);
});

// === 12. Duplicity ===

test("úklid duplicit: jedna fronta pro připomínky, jeden pomocník stahování stránek, keep-alive jen stayAwake", async () => {
  const background = read("src/background.js");
  assert.equal((background.match(/Promise\.resolve\(\);\nfunction process\w+Reminders/g) || []).length, 0);
  for (const name of ["processWarrantyReminders", "processVoucherReminders", "processCashbackReminders", "sendMonthlySummary", "deliverPending"]) {
    assert.match(background, new RegExp(`function ${name}\\(\\) \\{\\n\\s+return runSerial\\(`), name);
  }
  assert.doesNotMatch(read("src/firefox/product-pages.js"), /setInterval/);
  assert.match(background, /function withProductPages\(task\) \{\n\s+return stayAwake\(/);
  // Stránka mimo Alzu se nestahuje (společný fetchAlzaPage)
  const { context } = loadCore({ files: ["src/shared/product-page.js"] });
  context.AbortController = AbortController;
  context.fetch = () => assert.fail("nestahuje se");
  assert.deepEqual(plain(await context.fetchProductPage("https://example.com/x-d1.htm")), { ok: false, status: 0, offsite: true, error: "URL mimo Alzu" });
  assert.deepEqual(plain(await context.fetchTermsPage("https://example.com/akce")), { ok: false, status: 0, offsite: true, error: "URL mimo Alzu" });
});
