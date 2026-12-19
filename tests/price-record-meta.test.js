// Metaúdaje záznamu ceny ze stránky produktu – cena jiného stavu (Nový / Rozbalený / Zánovní) a množstevní slevy.
// Košík a seznam je berou ze záznamu ceny. Dřív je zapisovalo jen stahování ze seznamu: kontrola na pozadí obnovila
// ceny a čas záznamu, ale cenu jiného stavu nechala starou (živě 2026-11-16: nový kus 71 241 → 74 990 Kč, rozbalený
// 69 056 → 72 690 Kč; košík dál hlásil „Levněji rozbalený: 69 056 Kč“). Teď je zapisuje i kontrola na pozadí
// (AlzaCore.getPageRecordInput) a otevřený detail produktu (AlzaStore setPageMeta).
// Spuštění: node --test "tests/*.test.js"
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { loadCore, loadBackground } = require("./load-core");
const { loadContent } = require("./load-content");

const read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const plain = (value) => JSON.parse(JSON.stringify(value));
const URL_TV = "https://www.alza.cz/77-samsung-qe77s95h-d13360942.htm";
const KEY_TV = "alzaPrice_alza_cz_13360942";
const OLD = { current: "new", prices: { new: 71241, unpacked: 69056 } };
const NEW = { current: "new", prices: { new: 74990, unpacked: 72690 } };
const TIERS = [[1, 1, 100], [2, 100000, 90]];

test("záznam ceny: ze stránky produktu se berou ceny i metaúdaje, chybějící se mažou", () => {
  const { AlzaCore } = loadCore();
  const page = { prices: { original: 74990 }, packCount: null, quantityTiers: undefined, conditions: NEW, name: "x", availability: "Skladem" };
  assert.deepEqual(plain(AlzaCore.getPageRecordInput(page)), { original: 74990, quantityTiers: null, conditions: NEW });
  assert.deepEqual(plain(AlzaCore.getPageRecordInput({ prices: { original: 10 }, packCount: 6, quantityTiers: TIERS, conditions: null })), { original: 10, packCount: 6, quantityTiers: TIERS, conditions: null });
  // Sloučení: nové ceny jiných stavů přepíšou staré, null je smaže, počet kusů bez nové hodnoty zůstane
  const record = AlzaCore.mergePriceRecord({ original: 71241, packCount: 4, quantityTiers: TIERS, conditions: OLD, lastUpdated: 1 }, AlzaCore.getPageRecordInput(page), null, 1000);
  assert.deepEqual(plain(record.conditions), NEW);
  assert.equal(record.quantityTiers, undefined);
  assert.equal(record.packCount, 4);
  assert.equal(record.lastUpdated, 1000);
});

test("ceny jiných stavů: do záznamu jen známé stavy s kladnou cenou včetně aktuálního", () => {
  const { AlzaCore } = loadCore();
  assert.deepEqual(plain(AlzaCore.sanitizeConditions({ current: "new", prices: { new: 100, unpacked: 90, used: "80", evil: 1 }, extra: "<script>" })), { current: "new", prices: { new: 100, unpacked: 90 } });
  [null, "x", { current: "new" }, { current: "other", prices: { new: 1, unpacked: 2 } }, { current: "new", prices: { unpacked: 90 } }, { current: "new", prices: { new: 100 } }, { current: "new", prices: { new: -1, unpacked: 90 } }].forEach((value) =>
    assert.equal(AlzaCore.sanitizeConditions(value), null, JSON.stringify(value))
  );
});

test("store: setPageMeta přepíše cenu jiného stavu v existujícím záznamu, čas ani ceny nemění, zapisuje jen při změně", async () => {
  const { AlzaCore, chrome, context } = loadCore({ storage: { [KEY_TV]: { original: 74990, lastUpdated: 5, packCount: 2, conditions: OLD } }, files: ["src/shared/store.js"] });
  const AlzaStore = context.AlzaStore;
  AlzaStore.isWriter = true;
  const data = chrome.storage.local.data;
  let writes = 0;
  chrome.storage.onChanged.addListener(() => writes++);

  await AlzaStore.run({ type: "setPageMeta", domain: "alza_cz", url: URL_TV, conditions: NEW, quantityTiers: TIERS });
  assert.deepEqual(plain(data[KEY_TV]), { original: 74990, lastUpdated: 5, packCount: 2, conditions: NEW, quantityTiers: TIERS });
  assert.equal(writes, 1);
  // Stejné údaje podruhé – žádný zápis
  await AlzaStore.run({ type: "setPageMeta", domain: "alza_cz", url: URL_TV, conditions: NEW, quantityTiers: TIERS });
  assert.equal(writes, 1);
  // Detail už přepínač stavů ani množstevní slevy nemá → smazat; neplatný tvar se bere jako „nemá“
  await AlzaStore.run({ type: "setPageMeta", domain: "alza_cz", url: URL_TV, conditions: { current: "evil", prices: {} }, quantityTiers: [[1, 2]] });
  assert.deepEqual(plain(data[KEY_TV]), { original: 74990, lastUpdated: 5, packCount: 2 });
  // Produkt bez záznamu ceny (ceny se neukládají) a neznámá doména nic nevytvoří
  await AlzaStore.run({ type: "setPageMeta", domain: "alza_cz", url: "https://www.alza.cz/jiny-d99.htm", conditions: NEW });
  await AlzaStore.run({ type: "setPageMeta", domain: "evil", url: URL_TV, conditions: NEW });
  assert.equal("alzaPrice_alza_cz_99" in data, false);
  assert.equal(data[KEY_TV].conditions, undefined);
  // Volá ji content script na detailu produktu
  assert.equal(AlzaStore.allowsContent({ type: "setPageMeta" }), true);
  assert.equal(AlzaCore.metaKeys.includes("conditions") && AlzaCore.metaKeys.includes("quantityTiers"), true);
  // Ze stránky, v režimu bez DPH převedené na ceny s DPH (loadGrossPrices)
  assert.match(
    read("src/content/product-panel.js"),
    /type: "setPageMeta",\s+domain: this\.getAlzaDomain\(\),\s+url,\s+conditions: gross \? gross\.conditions : AlzaCore\.getDocumentConditions\(document, window\.location\.href\),\s+quantityTiers: gross \? gross\.quantityTiers : AlzaCore\.getDocumentQuantityTiers\(document\),/
  );
});

test("kontrola na pozadí: s cenou přepíše v záznamu i cenu jiného stavu – košík pak neukáže starou", async () => {
  const watched = { [URL_TV]: { url: URL_TV, name: "TV", domain: "alza_cz", image: null } };
  const bg = loadBackground({
    storage: {
      alzaSettings: { quietHours: false, watchPurchases: false, ownedItems: false },
      alzaWatchProducts: watched,
      [KEY_TV]: { original: 93320, special: 71241, lastUpdated: 1, packCount: 4, quantityTiers: TIERS, conditions: OLD },
    },
  });
  let page = { ok: true, saveProblem: null, vatSignMissing: false, isProduct: true, name: "TV", image: null, prices: { original: 93320, special: 74990 }, availability: "Skladem", packCount: null, quantityTiers: null, conditions: NEW };
  bg.context.ProductPages.fetch = async () => page;
  Object.assign(bg.get("config"), { delayBetweenProductsMs: 0, fetchRetryDelayMs: 0 });
  bg.chrome.alarms.create = async () => {};
  await bg.ready;

  await bg.context.runWatch({ force: true, trigger: "manual" });
  const record = plain(bg.data[KEY_TV]);
  assert.equal(record.special, 74990);
  assert.deepEqual(record.conditions, NEW, "cena rozbaleného z dnešní stránky, ne 69 056 Kč z dřívějška");
  assert.equal(record.quantityTiers, undefined, "množstevní slevy, které stránka už nemá, zmizí");
  assert.equal(record.packCount, 4, "počet kusů bez nové hodnoty zůstává");
  assert.ok(record.lastUpdated > 1);
  // Košík z takového záznamu: rozbalený za 72 690 Kč, tedy o 2 300 Kč levněji než placených 74 990 Kč
  assert.deepEqual(plain(bg.AlzaCore.getCheaperConditions(record.conditions, 74990)), [{ condition: "unpacked", price: 72690, diff: 2300, percent: 3 }]);

  // Rozbalený kus se prodal – přepínač stavů ze stránky zmizel a ze záznamu také
  page = { ...page, conditions: null };
  await bg.context.runWatch({ force: true, trigger: "manual" });
  assert.equal(bg.data[KEY_TV].conditions, undefined);
  assert.deepEqual(bg.errors, []);
});

// === Audit 2026-11-20 č. 23 a č. 35 ===

test("seznam: produkt, který se přestal prodávat, dostane nový čas záznamu bez starých cen jiných stavů a množstevních slev", async () => {
  const { tracker, data } = loadContent({
    storage: { [KEY_TV]: { original: 74990, lastUpdated: 5, packCount: 2, quantityTiers: TIERS, conditions: OLD, minPrice: { value: 71241, timestamp: 3 } } },
    files: ["src/content/targets.js"],
  });
  Object.assign(tracker, { removeSpinnerFromItem() {}, updateLoadingNotification() {} });
  tracker.fetchProductPage = async () => ({ ok: true, isProduct: true, saveProblem: null, vatSignMissing: false, name: "TV", prices: {}, availability: "Prodej skončil", packCount: null, quantityTiers: null, conditions: null });
  const history = [];
  tracker.recordPriceHistory = async (...args) => history.push(args);

  const result = await tracker.fetchOriginalPrice(URL_TV, { querySelector: () => null }, "42");
  assert.deepEqual(plain(result), { noPrice: true });
  const record = plain(data[KEY_TV]);
  assert.equal(record.noPrice, true);
  assert.ok(record.lastUpdated > 5, "záznam vypadá čerstvě");
  assert.equal(record.conditions, undefined, "„Levněji rozbalený“ z doby, kdy se produkt prodával, v čerstvém záznamu nezůstane");
  assert.equal(record.quantityTiers, undefined);
  // Ceny mizí, historické minimum a počet kusů zůstávají
  assert.deepEqual(record, { noPrice: true, lastUpdated: record.lastUpdated, listId: "42", packCount: 2, minPrice: { value: 71241, timestamp: 3 }, url: URL_TV });
  assert.equal(history.length, 1, "prázdný stav se zapíše do historie");
});

test("záznam ceny: sloučení bere metaúdaje jen ve správném tvaru – stejně jako setPageMeta", async () => {
  const { AlzaCore, chrome, context } = loadCore({ storage: { [KEY_TV]: { original: 74990, lastUpdated: 5, packCount: 2, quantityTiers: TIERS, conditions: OLD, warranty: { m: 24, b: false } } }, files: ["src/shared/store.js"] });
  const merge = (record, incoming) => plain(AlzaCore.mergePriceRecord(structuredClone(record), incoming, null, 1000));
  const stored = { original: 100, packCount: 4, quantityTiers: TIERS, conditions: OLD, warranty: { m: 24, b: false } };

  // Ceny jiných stavů: cizí klíče pryč, jen známé stavy s kladnou cenou; neplatný tvar = produkt je nemá
  assert.deepEqual(merge(stored, { original: 100, conditions: { current: "new", prices: { new: 100, unpacked: 90, used: "80", evil: 1 }, extra: "<script>" } }).conditions, { current: "new", prices: { new: 100, unpacked: 90 } });
  [{ current: "evil", prices: {} }, "x", 5, [], { current: "new", prices: { new: 100 } }].forEach((conditions) => assert.equal(merge(stored, { original: 100, conditions }).conditions, undefined, JSON.stringify(conditions)));
  // Množstevní slevy: jen platná tabulka stupňů
  assert.deepEqual(merge(stored, { original: 100, quantityTiers: [[1, 2, 50], [3, 100000, 40]] }).quantityTiers, [[1, 2, 50], [3, 100000, 40]]);
  [[[1, 2]], "x", {}, [[1, 1, 100]], [[1, 1, "100"], [2, 5, 90]]].forEach((quantityTiers) => assert.equal(merge(stored, { original: 100, quantityTiers }).quantityTiers, undefined, JSON.stringify(quantityTiers)));
  // Počet kusů a záruka: neplatná hodnota se nepřevezme (původní zůstává), null maže, platná přepíše
  [0, -3, 2.5, "6", {}, true].forEach((packCount) => assert.equal(merge(stored, { original: 100, packCount }).packCount, 4, JSON.stringify(packCount)));
  assert.equal(merge(stored, { original: 100, packCount: 6 }).packCount, 6);
  assert.equal(merge(stored, { original: 100, packCount: null }).packCount, undefined);
  [{ m: 0 }, { m: "24" }, { m: 1000 }, "24", 24, { b: true }].forEach((warranty) => assert.deepEqual(merge(stored, { original: 100, warranty }).warranty, { m: 24, b: false }, JSON.stringify(warranty)));
  assert.deepEqual(merge(stored, { original: 100, warranty: { m: 36, b: 1, extra: "x" } }).warranty, { m: 36, b: true });
  // Jen neplatné metaúdaje nejsou nové načtení – čas záznamu se nemění
  assert.equal(merge({ ...stored, lastUpdated: 5 }, { packCount: "6", conditions: "x" }).lastUpdated, 5);
  assert.equal(merge({ ...stored, lastUpdated: 5 }, { original: 100, packCount: "6" }).lastUpdated, 1000);

  // Totéž přes úložiště (mergePrices smí volat content script)
  const AlzaStore = context.AlzaStore;
  AlzaStore.isWriter = true;
  await AlzaStore.run({ type: "mergePrices", domain: "alza_cz", records: { [URL_TV]: { original: 74990, packCount: "x", warranty: "x", quantityTiers: "<img>", conditions: { current: "new", prices: { new: 74990, unpacked: 72690, evil: "<img>" } } } } });
  const record = plain(chrome.storage.local.data[KEY_TV]);
  assert.deepEqual(record.conditions, NEW);
  assert.equal(record.quantityTiers, undefined);
  assert.equal(record.packCount, 2);
  assert.deepEqual(record.warranty, { m: 24, b: false });
});

test("store: setPageMeta nezapisuje, když se metaúdaje liší jen pořadím klíčů", async () => {
  // Úložiště pořadí klíčů objektu nezaručuje – uložený záznam je má obráceně než sanitizeConditions
  const reordered = { prices: { unpacked: 72690, new: 74990 }, current: "new" };
  const { AlzaCore, chrome, context } = loadCore({ storage: { [KEY_TV]: { original: 74990, lastUpdated: 5, quantityTiers: TIERS, conditions: reordered } }, files: ["src/shared/store.js"] });
  context.AlzaStore.isWriter = true;
  let writes = 0;
  chrome.storage.onChanged.addListener(() => writes++);
  await context.AlzaStore.run({ type: "setPageMeta", domain: "alza_cz", url: URL_TV, conditions: NEW, quantityTiers: TIERS });
  assert.equal(writes, 0);
  // Skutečná změna (cena, počet stupňů) se dál zapíše
  await context.AlzaStore.run({ type: "setPageMeta", domain: "alza_cz", url: URL_TV, conditions: { ...NEW, prices: { ...NEW.prices, unpacked: 72000 } }, quantityTiers: TIERS });
  assert.equal(writes, 1);
  await context.AlzaStore.run({ type: "setPageMeta", domain: "alza_cz", url: URL_TV, conditions: { ...NEW, prices: { ...NEW.prices, unpacked: 72000 } }, quantityTiers: [...TIERS.slice(0, 1), [2, 5, 90], [6, 100000, 80]] });
  assert.equal(writes, 2);

  assert.equal(AlzaCore.isSameData({ a: 1, b: [1, { c: 2, d: 3 }] }, { b: [1, { d: 3, c: 2 }], a: 1 }), true);
  [
    [{ a: 1 }, { a: 1, b: undefined }],
    [{ a: 1 }, { a: 2 }],
    [[1, 2], [2, 1]],
    [[1, 2], { 0: 1, 1: 2 }],
    [null, {}],
    [{ a: null }, { a: {} }],
    [1, "1"],
  ].forEach(([a, b]) => assert.equal(AlzaCore.isSameData(a, b), false, JSON.stringify([a, b])));
  assert.equal(AlzaCore.isSameData(null, null), true);
});

test("detail produktu: metaúdaje stránky se do záznamu zapíšou, jen když se ceny smí ukládat a stránka patří produktu", async () => {
  // Skutečný recordProductPageVisit a úložiště; čtení stránky (přihlášení, DPH, ceny, přepínač stavů) nahrazené
  const visit = async ({ problem = null, pathname = "/77-samsung-qe77s95h-d13360942.htm", gross = null } = {}) => {
    const loaded = loadContent({
      storage: { [KEY_TV]: { original: 71241, lastUpdated: 5, conditions: OLD } },
      files: ["src/content/insights.js", "src/content/history.js", "src/content/product-panel.js"],
      pathname,
    });
    const { tracker, AlzaCore, chrome } = loaded;
    Object.assign(AlzaCore, {
      getSaveProblem: () => problem,
      isVatSignMissing: () => false,
      getDocumentConditions: () => NEW,
      getDocumentQuantityTiers: () => TIERS,
      getDocumentVatRate: () => null, // Sazba DPH ze stránky neznámá – uložená zůstane
      extractAvailabilityFromDocument: () => "Skladem",
    });
    tracker.readProductPagePrices = () => ({ original: 74990 });
    let redraws = 0;
    tracker.scheduleProductPanel = () => redraws++;
    tracker.state.product = { url: URL_TV, name: "TV", image: null };
    tracker.state.grossPrices = gross && { url: URL_TV, ...gross };
    tracker.state.productData = structuredClone(chrome.storage.local.data[KEY_TV]);
    const ops = [];
    const run = loaded.AlzaStore.run.bind(loaded.AlzaStore);
    loaded.AlzaStore.run = (op) => (ops.push(op.type), run(op));
    await tracker.recordProductPageVisit(true);
    return { record: plain(loaded.data[KEY_TV]), history: loaded.data["alzaHistory_alza_cz_13360942"], ops, redraws, state: tracker.state };
  };

  // V pořádku: cena jiného stavu a množstevní slevy z dnešní stránky, čas záznamu beze změny, historie zapsaná
  const ok = await visit();
  assert.deepEqual(ok.ops, ["setPageMeta", "appendHistory"]);
  assert.deepEqual(ok.record, { original: 71241, lastUpdated: 5, conditions: NEW, quantityTiers: TIERS });
  assert.ok(Array.isArray(ok.history) && ok.history.length > 0);
  assert.equal(ok.state.productSaveProblem, null);

  // Nepřihlášen / ceny bez DPH, k nimž se ceny s DPH nepodařilo zjistit: nic se nezapíše (ani metaúdaje), karta
  // ukáže důvod
  for (const [problem, shown] of [
    ["notifyProblemNotLogged", "notifyProblemNotLogged"],
    ["notifyProblemWithoutVat", "grossPriceFailed"],
  ]) {
    const blocked = await visit({ problem });
    assert.deepEqual(blocked.ops, [], problem);
    assert.deepEqual(blocked.record, { original: 71241, lastUpdated: 5, conditions: OLD }, problem);
    assert.equal(blocked.history, undefined);
    assert.equal(blocked.state.productSaveProblem, shown);
    assert.equal(blocked.redraws, 1);
  }

  // Ceny bez DPH s cenami s DPH z API: zapíšou se ty s DPH, metaúdaje také převedené
  const grossMeta = { current: "new", prices: { new: 74990, unpacked: 69990 } };
  const converted = await visit({ problem: "notifyProblemWithoutVat", gross: { prices: { original: 74990 }, conditions: grossMeta, quantityTiers: null } });
  assert.deepEqual(converted.ops, ["setPageMeta", "appendHistory"]);
  assert.deepEqual(converted.record, { original: 71241, lastUpdated: 5, conditions: grossMeta });
  assert.equal(converted.history.at(-1).p.original, 74990);
  assert.equal(converted.state.productSaveProblem, null);

  // Alza vyměnila detail bez načtení stránky – adresa už patří jinému produktu, jeho přepínač stavů sem nepatří
  const moved = await visit({ pathname: "/jiny-produkt-d99.htm" });
  assert.equal(moved.ops.includes("setPageMeta"), false);
  assert.deepEqual(moved.record, { original: 71241, lastUpdated: 5, conditions: OLD });
});
