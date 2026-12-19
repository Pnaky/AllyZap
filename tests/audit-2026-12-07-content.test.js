// Audit 2026-12-07 – content scripty na stránkách Alzy: klik jen od uživatele (isTrusted), data ze stránky před zápisem
// (sanitizeProductRef, getTileProductUrl), jedno čtení historie za průchod, chyby zápisu v dialozích, úklid po
// předchozí instanci (tmavá Alza) a mrtvý kód. Spuštění: node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { loadCore } = require("./load-core");
const { loadContent, FakeNode } = require("./load-content");
const { El, createPage, windowAt, observerStub } = require("./listing-dom");

const ROOT = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const plain = (value) => JSON.parse(JSON.stringify(value));
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const BASE = "https://www.alza.cz";

// Klik / klávesa: isTrusted = skutečná událost uživatele, jinak vyvolaná skriptem stránky
const click = (node, isTrusted) => node.dispatch("click", { isTrusted });
const findAll = (root, predicate) => [root, ...root.all()].filter(predicate);
const byClassPart = (root, part) => findAll(root, (node) => String(node.className).split(/\s+/).some((name) => name.endsWith(part)));

// === Jádro: nové pomocné metody ===

test("sanitizeProductRef: obrázek doplněný podle stránky a jen z CDN Alzy, název zkrácený, adresa jen Alzy", () => {
  const { AlzaCore } = loadCore();
  const page = `${BASE}/televize/18849604.htm`;
  const ref = (image, extra = {}) => plain(AlzaCore.sanitizeProductRef({ url: `${BASE}/tv-d1.htm`, name: "TV", image, ...extra }, page));
  assert.equal(ref("//image.alza.cz/products/A/A.jpg").image, "https://image.alza.cz/products/A/A.jpg", "bez protokolu");
  assert.equal(ref("https://image.alza.sk/x.jpg").image, "https://image.alza.sk/x.jpg");
  assert.equal(ref("/Foto/x.jpg").image, null, "relativní = www.alza.cz, ne CDN");
  assert.equal(ref("https://evil.example/x.jpg").image, null);
  assert.equal(ref("data:image/gif;base64,R0lGOD").image, null, "zástupný obrázek líného načítání");
  assert.equal(ref("http://image.alza.cz/x.jpg").image, null, "jen https");
  assert.equal(ref(null).image, null);
  assert.equal(ref("https://image.alza.cz/x.jpg", { url: "https://evil.example/tv-d1.htm" }).url, null, "adresa mimo Alzu");
  assert.equal(ref("x", { url: "javascript:alert(1)" }).url, null);
  const long = ref(null, { name: `  Samsung \n\t ${"x".repeat(5000)}` }).name;
  assert.equal(long.length, AlzaCore.productNameMaxLength);
  assert.ok(long.startsWith("Samsung x"));
  // Bez adresy stránky relativní obrázek neprojde (žádná výjimka)
  assert.equal(AlzaCore.sanitizeProductRef({ image: "//image.alza.cz/x.jpg" }).image, null);
  assert.deepEqual(plain(AlzaCore.sanitizeProductRef()), { url: null, name: "", image: null });
});

test("getTileProductUrl: nečitelný odkaz nevyhodí výjimku; adresa bez parametrů s ?dq=, jen Alza s číslem produktu", () => {
  const { AlzaCore } = loadCore();
  const tile = (href, origin = BASE) => plain(AlzaCore.getTileProductUrl(href, origin));
  assert.deepEqual(tile("/tv-d123.htm?utm_source=x&idp=5#hodnoceni"), { url: `${BASE}/tv-d123.htm`, key: "alza_cz_123" });
  assert.deepEqual(tile("/kabel-100w?dq=63364&utm_source=x"), { url: `${BASE}/kabel-100w?dq=63364`, key: "alza_cz_63364" });
  assert.deepEqual(tile("/tv-d9.htm", "https://www.alza.sk"), { url: "https://www.alza.sk/tv-d9.htm", key: "alza_sk_9" });
  assert.equal(tile("http://[::1"), null, "nečitelná adresa");
  assert.equal(tile("https://evil.example/tv-d123.htm"), null, "mimo Alzu");
  assert.equal(tile("http://www.alza.cz/tv-d123.htm"), null, "jen https");
  assert.equal(tile("/mobily/18843445.htm"), null, "bez čísla produktu");
  assert.equal(tile(""), null);
  assert.equal(tile(null), null);
  assert.equal(tile("/tv-d1.htm", null), null);
});

test("createWatchEntry: jeden záznam samostatného hlídání pro kartu, seznam i výpis", () => {
  const { AlzaCore } = loadCore();
  const entry = AlzaCore.createWatchEntry({ url: `${BASE}/tv-d1.htm`, name: " TV  55\" ", image: "//image.alza.cz/a.jpg" }, "alza_cz", `${BASE}/`, 1000);
  assert.deepEqual(plain(entry), { url: `${BASE}/tv-d1.htm`, domain: "alza_cz", name: 'TV 55"', image: "https://image.alza.cz/a.jpg", since: 1000 });
  assert.equal(AlzaCore.createWatchEntry({ url: "https://evil.example/tv-d1.htm", name: "x" }, "alza_cz", BASE), null);
  // Všichni tři zapisovatelé ho používají
  for (const file of ["src/content/product-panel.js", "src/content/watch.js", "src/listing-memory.js"]) {
    assert.match(read(file), /AlzaCore\.createWatchEntry\(/, file);
  }
});

test("onTrustedClick: klik vyvolaný skriptem stránky se ignoruje, klik uživatele projde", () => {
  const { AlzaCore } = loadCore();
  const button = new FakeNode("button");
  const calls = [];
  assert.equal(AlzaCore.onTrustedClick(button, (event) => calls.push(event.isTrusted)), button);
  click(button, false);
  button.dispatch("click");
  click(button, true);
  assert.deepEqual(calls, [true]);
});

test("getPageFetch: ve Firefoxu content.fetch stránky, jinde obyčejný fetch; content.fetch jen z jádra", () => {
  const { AlzaCore, context } = loadCore();
  const plainFetch = () => "fetch";
  context.fetch = plainFetch;
  assert.equal(AlzaCore.getPageFetch(), plainFetch);
  context.content = { fetch() { return this === context.content ? "content" : "jiný this"; } };
  assert.equal(AlzaCore.getPageFetch()(), "content");
  delete context.content;
  for (const file of ["src/purchases.js", "src/content/cart-warning.js", "src/content/product-panel.js"]) {
    const source = read(file);
    assert.match(source, /AlzaCore\.getPageFetch\(\)/, file);
    assert.doesNotMatch(source, /content\.fetch\.bind\(content\)/, file);
  }
});

// === č. 1–2: tlačítka, která zapisují nebo ukazují data – jen klik uživatele ===

function loadVouchers(vouchers) {
  const loaded = loadContent({ storage: { alzaVouchers: vouchers }, files: ["src/content/history.js", "src/content/basket-codes.js", "src/content/basket-vouchers.js"] });
  const runs = [];
  loaded.context.AlzaStore.run = async (op) => runs.push(plain(op));
  const inserted = [];
  loaded.tracker.insertBasketCode = (code) => inserted.push(code);
  loaded.tracker.state.basketVouchers = vouchers;
  return { ...loaded, runs, inserted };
}

test("č. 1: peněženka v košíku – „Vložit“ a „Uložit“ nepřijmou klik vyvolaný skriptem stránky", async () => {
  const voucher = { code: "9NZW83KFPE", domain: "alza_cz", kind: "amount", value: 100 };
  const { tracker, runs, inserted } = loadVouchers({ alza_cz_9NZW83KFPE: voucher });
  const box = tracker.createBasketVoucherBox("alza_cz", [{ voucher, daysLeft: 9, inCart: false, shortfall: 0 }], [{ code: "GIFT2000XY", amount: "2 000 Kč", validity: "", condition: "" }]);
  const [insert, save] = byClassPart(box, "-insert");
  click(insert, false);
  assert.deepEqual(inserted, [], "skript stránky by si celý kód přečetl z pole Alzy");
  assert.equal(insert.disabled, undefined);
  click(save, false);
  await tick();
  assert.deepEqual(runs, []);
  click(insert, true);
  assert.deepEqual(inserted, ["9NZW83KFPE"]);
  click(save, true);
  await tick();
  assert.equal(runs.length, 1);
  assert.equal(runs[0].type, "patchMap");
  assert.ok(runs[0].set.alza_cz_GIFT2000XY);
});

function loadTargets({ storeRun = async () => ({}) } = {}) {
  const loaded = loadContent({ files: ["src/content/history.js", "src/content/targets.js"] });
  const { tracker, context, AlzaCore } = loaded;
  AlzaCore.isContextAlive = () => true;
  tracker.showUpdateNotice = () => {
    throw new Error("upozornění jen na osiřelé stránce");
  };
  const runs = [];
  context.AlzaStore.run = async (op) => {
    runs.push(plain(op));
    return storeRun(op);
  };
  const reopened = [];
  Object.assign(tracker, { getProductPackCount: () => null, openHistoryDialog: (product) => reopened.push(product.url) });
  return { ...loaded, runs, reopened };
}

const targetForm = (section) => ({
  input: byClassPart(section, "-target-input")[0],
  buttons: byClassPart(section, "-target-button"),
  status: byClassPart(section, "-target-status")[0],
});

test("č. 2 a 10: cílová cena – klik i Enter jen od uživatele, Enter ukládá přímo; chyba zápisu zůstane v dialogu", async () => {
  let fail = true;
  const { tracker, runs, reopened, context } = loadTargets({
    storeRun: async () => {
      if (fail) throw new Error("Služba na pozadí neodpověděla");
      return {};
    },
  });
  const errors = [];
  context.console = { ...console, error: (...args) => errors.push(args.join(" ")) };
  vm.runInContext("console = globalThis.console", context);
  const product = { url: `${BASE}/tv-d7.htm`, name: `  Televize ${"x".repeat(500)}`, image: "//image.alza.cz/products/T/T.jpg" };
  const section = tracker.createTargetSection(product, [], { original: 1000 });
  const { input, buttons, status } = targetForm(section);
  input.value = "900";
  click(buttons[0], false);
  input.dispatch("keydown", { key: "Enter", isTrusted: false });
  await tick();
  assert.deepEqual(runs, [], "klik ani Enter skriptem stránky nic nezapíší");

  // Zápis selže: hláška v řádku stavu, dialog se znovu neotevře (zadaná cena zůstává)
  input.dispatch("keydown", { key: "Enter", isTrusted: true });
  await tick();
  assert.equal(runs.length, 1, "Enter uloží přímo (ne syntetickým klikem na tlačítko)");
  assert.equal(status.textContent, "Cílovou cenu se nepodařilo uložit, zkuste to znovu.");
  assert.ok(status.classList.contains("alza-price-tracker-history-target-status--error"));
  assert.deepEqual(reopened, []);
  assert.equal(errors.length, 1);

  // Druhý pokus projde – uložený záznam má ověřenou adresu, zkrácený název a obrázek z CDN
  fail = false;
  click(buttons[0], true);
  await tick();
  assert.deepEqual(reopened, [product.url]);
  const saved = runs[1].set.alza_cz_7;
  assert.equal(saved.url, product.url);
  assert.equal(saved.name.length, 300);
  assert.equal(saved.image, "https://image.alza.cz/products/T/T.jpg");
});

test("č. 10: zrušení cílové ceny – chyba v dialogu; osiřelá stránka ukáže upozornění s obnovením", async () => {
  const { tracker, runs, reopened, AlzaCore, context } = loadTargets({
    storeRun: async () => {
      throw new Error("Extension context invalidated.");
    },
  });
  context.console = { ...console, error: () => {} };
  vm.runInContext("console = globalThis.console", context);
  tracker.state.targets = { alza_cz_7: { price: 800, url: `${BASE}/tv-d7.htm` } };
  let notices = 0;
  tracker.showUpdateNotice = () => notices++;
  AlzaCore.isContextAlive = () => false;
  const section = tracker.createTargetSection({ url: `${BASE}/tv-d7.htm`, name: "TV", image: null }, [], { original: 1000 });
  const { buttons, status } = targetForm(section);
  assert.equal(buttons.length, 2);
  click(buttons[1], false);
  await tick();
  assert.equal(runs.length, 0);
  click(buttons[1], true);
  await tick();
  assert.equal(runs.length, 1);
  assert.equal(notices, 1);
  assert.equal(status.textContent, "Cílovou cenu se nepodařilo zrušit, zkuste to znovu.");
  assert.deepEqual(reopened, []);
});

test("č. 10: rozpočet seznamu – nepovedený zápis dialog nezavře a ukáže hlášku; uložení projde až pak", async () => {
  const loaded = loadContent({ files: ["src/content/history.js", "src/content/list-toolbar.js"] });
  const { tracker, context, document, AlzaCore } = loaded;
  AlzaCore.isContextAlive = () => true;
  let fail = true;
  const runs = [];
  context.AlzaStore.run = async (op) => {
    runs.push(plain(op));
    if (fail) throw new Error("zápis selhal");
    return {};
  };
  context.console = { ...console, error: () => {} };
  vm.runInContext("console = globalThis.console", context);
  // Dialog a pole: showModal / close, fokus a výběr textu
  Object.assign(FakeNode.prototype, { showModal() {}, focus() {}, select() {} });
  FakeNode.prototype.close = function () {
    this.closed = true;
  };
  document.querySelector = () => null;
  tracker.state.listBudgets = { alza_cz_5: { amount: 1000 } };
  tracker.openBudgetDialog("alza_cz_5", (value) => String(value));
  const dialog = document.body.children.at(-1);
  const form = dialog.byTag("form")[0];
  const input = dialog.byTag("input")[0];
  const status = byClassPart(dialog, "-target-status")[0];
  input.value = "15 000";
  form.dispatch("submit", { preventDefault() {} });
  await tick();
  assert.equal(runs.length, 1);
  assert.equal(dialog.closed, undefined, "dialog zůstává otevřený");
  assert.equal(status.textContent, "Rozpočet se nepodařilo uložit, zkuste to znovu.");
  assert.ok(status.classList.contains("alza-price-tracker-history-target-status--error"));
  // Zrušit rozpočet: klik skriptem nic, klik uživatele zapíše; povedený zápis dialog zavře
  const remove = byClassPart(dialog, "--secondary")[0];
  click(remove, false);
  await tick();
  assert.equal(runs.length, 1);
  fail = false;
  click(remove, true);
  await tick();
  assert.deepEqual(runs[1].remove, ["alza_cz_5"]);
  assert.equal(dialog.closed, true);
  // saveListBudget chybu nepolyká
  fail = true;
  await assert.rejects(tracker.saveListBudget("alza_cz_5", 10));
  delete FakeNode.prototype.showModal;
  delete FakeNode.prototype.focus;
  delete FakeNode.prototype.select;
  delete FakeNode.prototype.close;
});

test("č. 2: karta detailu – hlídání, poznámka, historie a cíl jen na klik uživatele (zdroj)", () => {
  const source = read("src/content/product-panel.js");
  ["watchButton", "chart", "historyButton", "targetButton", "save", "remove"].forEach((name) => {
    assert.match(source, new RegExp(`AlzaCore\\.onTrustedClick\\(${name}, `), name);
    assert.doesNotMatch(source, new RegExp(`\\b${name}\\.addEventListener\\("click"`), name);
  });
  assert.match(read("src/content/history.js"), /AlzaCore\.onTrustedClick\(element, \(event\) => \{\s*\/\/ Po aktualizaci rozšíření/);
});

test("č. 2: karta ceny – jen na skutečný pohyb myši; termíny cashbacku z paměti rozšíření, ne z atributů stránky", () => {
  const { tracker, document, AlzaCore } = loadContent({ files: ["src/content/history.js", "src/content/price-card.js"] });
  document.createTextNode = (text) => String(text);
  const listeners = {};
  document.addEventListener = (type, listener) => (listeners[type] = listener);
  tracker.state.priceCardsReady = false;
  const shown = [];
  tracker.showPriceCard = (anchor) => shown.push(anchor);
  // Prázdné window.addEventListener z load-content stačí (posun stránky)
  tracker.setupPriceCards();
  const anchor = new FakeNode("span");
  anchor.closest = (selector) => (selector === tracker.tooltipSelector ? anchor : null);
  listeners.mouseover({ isTrusted: false, target: anchor });
  assert.deepEqual(shown, []);
  listeners.mouseover({ isTrusted: true, target: anchor });
  assert.deepEqual(shown, [anchor]);

  AlzaCore.resolveCashbackTerms = (terms) => (terms ? `${BASE}/akce/${terms}.htm` : null);
  tracker.createIconElement = () => null;
  const price = tracker.createPriceDisplayElement({ type: "cashback", price: 900, terms: "cb", title: "Akce" }, false);
  assert.equal(Object.keys(price.dataset).some((name) => /cashback/i.test(name)), false, "adresa akce není v atributech");
  assert.deepEqual(plain(tracker.state.cashbackLinks.get(price)), { url: `${BASE}/akce/cb.htm`, title: "Akce" });
  // Karta ceny čte adresu z mapy – podvržený atribut nic nezmění
  price.dataset.cashbackTerms = "https://evil.example/";
  const blocks = [];
  tracker.createCashbackTermsBlock = (url, title) => (blocks.push([url, title]), new FakeNode("div"));
  price.matches = () => true;
  price.parentElement = null;
  tracker.buildPriceCard(price, "", null);
  assert.deepEqual(blocks, [[`${BASE}/akce/cb.htm`, "Akce"]]);
});

// === č. 3: data ze stránky před zápisem ===

test("č. 3: hlídaný seznam bere z řádků jen adresy Alzy, zkrácený název a obrázek z CDN (ne zástupný data:)", () => {
  const { tracker, document } = loadContent({ files: ["src/content/history.js", "src/content/watch.js"] });
  const rows = [
    { url: `${BASE}/a-d1.htm`, name: `A ${"x".repeat(400)}`, image: "data:image/gif;base64,R0lGOD" },
    { url: `${BASE}/b-d2.htm`, name: "B", image: "https://image.alza.cz/b.jpg" },
    { url: "https://evil.example/c-d3.htm", name: "C", image: null },
  ];
  document.querySelectorAll = () => rows;
  tracker.getProductInfo = (item) => item;
  const products = plain(tracker.getWatchedListProducts());
  assert.deepEqual(Object.keys(products), [`${BASE}/a-d1.htm`, `${BASE}/b-d2.htm`]);
  assert.equal(products[`${BASE}/a-d1.htm`].name.length, 300);
  assert.equal(products[`${BASE}/a-d1.htm`].image, null);
  assert.equal(products[`${BASE}/b-d2.htm`].image, "https://image.alza.cz/b.jpg");
});

// === č. 4: historie řádků jedním čtením a z mezipaměti ===

test("č. 4: historie řádků – jedno čtení storage za průchod, pak z mezipaměti; změna historie mezipaměť obnoví", async () => {
  const history = (...prices) => prices.map((price, index) => ({ t: 1000 + index * 10, s: 1005 + index * 10, p: { original: price }, a: "in" }));
  const storage = { alzaHistory_alza_cz_1: history(100), alzaHistory_alza_cz_2: history(200, 180) };
  const { tracker, chrome } = loadContent({ storage, files: ["src/content/history.js", "src/content/targets.js"] });
  const original = chrome.storage.local.get;
  const gets = [];
  chrome.storage.local.get = async (keys) => (gets.push(keys), original(keys));
  const url = (id) => `${BASE}/produkt-d${id}.htm`;

  // Řádky vykreslené najednou (každý zvlášť) → jedno čtení všech klíčů
  const [first, rest] = await Promise.all([tracker.getDisplayHistories([url(1)]), tracker.getDisplayHistories([url(2), url(3)])]);
  assert.equal(gets.length, 1);
  assert.deepEqual([...gets[0]].sort(), ["alzaHistory_alza_cz_1", "alzaHistory_alza_cz_2", "alzaHistory_alza_cz_3"]);
  assert.equal(first.get(url(1)).length, 1);
  assert.equal(rest.get(url(2)).length, 2);
  assert.deepEqual(plain(rest.get(url(3))), []);

  // Další vykreslení storage nečte
  await tracker.getDisplayHistories([url(1), url(2), url(3)]);
  assert.equal(gets.length, 1);

  // Zápis historie (kontrola na pozadí, jiná záložka) → jen ten produkt se přečte znovu
  await chrome.storage.local.set({ alzaHistory_alza_cz_1: history(100, 90) });
  const again = await tracker.getDisplayHistories([url(1), url(2)]);
  assert.equal(gets.length, 2);
  assert.deepEqual(plain(gets[1]), ["alzaHistory_alza_cz_1"]);
  assert.equal(again.get(url(1)).length, 2);

  // Změna během čtení: přečtená (možná stará) historie se do mezipaměti nezapíše
  chrome.storage.local.get = async (keys) => {
    gets.push(keys);
    const data = await original(keys);
    await chrome.storage.local.set({ alzaHistory_alza_cz_3: history(50) });
    return data;
  };
  await chrome.storage.local.set({ alzaHistory_alza_cz_3: history(60) });
  await tracker.getDisplayHistories([url(3)]);
  chrome.storage.local.get = async (keys) => (gets.push(keys), original(keys));
  const fresh = await tracker.getDisplayHistories([url(3)]);
  assert.equal(gets.length, 4, "po změně během čtení se čte znovu");
  assert.equal(fresh.get(url(3))[0].p.original, 50);

  // Seznam i košík berou historii odtud; komentář u historie už netvrdí, že seznam historii nečte
  assert.match(read("src/content/insights.js"), /await this\.getDisplayHistories\(\[productUrl\]\)/);
  assert.match(read("src/content/basket-insights.js"), /await this\.getDisplayHistories\(/);
  assert.doesNotMatch(read("src/content/basket-insights.js"), /getDisplayHistory\(url\)/);
  assert.doesNotMatch(read("src/content/history.js"), /historii vůbec nečte/);
});

// === č. 5: lišta seznamu, observer adresy, zvonečky ===

// Nákupní seznam: kontejner s řádky, v každém položka s odkazem a cenou (data-testid jako na alza.cz)
function listPage(context, count) {
  const page = createPage();
  // Snímky (scheduleFrame) se v testu nespouštějí; adresa seznamu bez listId
  Object.assign(context, { document: page.document, URLSearchParams, requestAnimationFrame: () => 0 });
  const container = page.boxes.appendChild(new El("div", "list"));
  const items = [];
  for (let id = 1; id <= count; id++) {
    const row = container.appendChild(new El("div", "row"));
    const item = row.appendChild(new El("div"));
    item.attrs["data-testid"] = "shoppingListItem";
    const link = item.appendChild(new El("a"));
    link.attrs["data-testid"] = "shoppingListItem_name";
    link.attrs.href = `/produkt-d${id}.htm`;
    link.textContent = `Produkt ${id}`;
    const price = item.appendChild(new El("div"));
    price.attrs["data-testid"] = "shoppingListItem_price";
    items.push(item);
  }
  return { page, container, items };
}

test("č. 5: lišta seznamu čte data řádku jednou za vykreslení (souhrn, filtr i řazení)", () => {
  const { tracker, context } = loadContent({ files: ["src/content/history.js", "src/content/targets.js", "src/content/watch.js", "src/content/list-toolbar.js"] });
  const { items } = listPage(context, 4);
  items.forEach((item, index) => tracker.state.itemData.set(item, { url: `${BASE}/produkt-d${index + 1}.htm`, priceMap: { original: 100 * (index + 1) }, change: 0 }));
  tracker.state.listView = { filter: "all", sort: "cheapest" };
  const original = tracker.getItemData;
  let calls = 0;
  tracker.getItemData = function (item) {
    calls++;
    return original.call(this, item);
  };
  tracker.renderListToolbar();
  assert.equal(calls, items.length);
  assert.match(tracker.state.toolbarElement.textContent, /4/);
});

test("č. 5: zvonečky – řádek bez zvonečku v hlídaném seznamu se po každé změně stránky nepočítá znovu", () => {
  const { tracker, context, AlzaCore } = loadContent({ files: ["src/content/history.js", "src/content/targets.js", "src/content/watch.js"] });
  const { items } = listPage(context, 3);
  Object.assign(tracker.state, { itemWatchReady: true, listId: "5", watchLists: { "alza_cz|5": { domain: "alza_cz", name: "Elektro", products: {} } } });
  const original = AlzaCore.getWatchReasons;
  let calls = 0;
  AlzaCore.getWatchReasons = function (...args) {
    calls++;
    return original.apply(this, args);
  };
  tracker.addMissingWatchMarkers();
  assert.equal(calls, items.length);
  tracker.addMissingWatchMarkers();
  tracker.addMissingWatchMarkers();
  assert.equal(calls, items.length, "beze změny hlídání se nic nepočítá");
  // Změna hlídání (storage.onChanged) → znovu, a samostatně hlídaný produkt zvoneček dostane
  tracker.state.watchProducts = { alza_cz_2: { since: 1 } };
  tracker.state.watchVersion++;
  tracker.addMissingWatchMarkers();
  assert.equal(calls, items.length * 2);
  assert.equal(items.map((item) => Boolean(item.querySelector(".alza-price-tracker-watch-marker"))).join(), "false,true,false");
  tracker.addMissingWatchMarkers();
  assert.equal(calls, items.length * 2, "řádek se zvonečkem se nepřekresluje");
});

test("č. 5: observer seznamu čte položky a záložku až v příštím snímku, ne po každé dávce změn", () => {
  const source = read("src/content.js");
  const observer = source.slice(source.indexOf("const observer = AlzaCore.createObserver(() => {"), source.indexOf("observer.observe(document.body"));
  assert.match(observer, /this\.scheduleFrame\("listSignature", \(\) => \{[\s\S]*this\.getSelectedListName\(\)[\s\S]*this\.getListSignature\(\)/);
  assert.equal((observer.match(/getListSignature\(\)/g) || []).length, 1);
});

// === č. 6: nečitelný odkaz nevyhodí výjimku ===

test("č. 6: řádek košíku s nečitelným odkazem se vynechá; adresa bez parametrů", () => {
  const { tracker } = loadContent({ files: ["src/content/history.js", "src/content/basket-codes.js"] });
  const row = (href) => {
    const link = { textContent: "  Televize \n 55\" ", getAttribute: () => href };
    return { querySelector: (selector) => (selector === ".countInput input" ? { value: "2" } : null), querySelectorAll: () => [link] };
  };
  assert.equal(tracker.readBasketRow(row("http://[::1")), null);
  assert.equal(tracker.readBasketRow(row("https://evil.example/tv-d1.htm")), null);
  const read$ = tracker.readBasketRow(row("/televize-d123.htm?utm_source=x"));
  assert.deepEqual(plain({ url: read$.url, name: read$.name, count: read$.count }), { url: `${BASE}/televize-d123.htm`, name: 'Televize 55"', count: 2 });
  for (const file of ["src/listing-memory.js", "src/category.js", "src/browsing.js", "src/content/basket-codes.js", "src/content/basket-insights.js"]) {
    assert.doesNotMatch(read(file), /new URL\(href, window\.location\.origin\)|new URL\(link\.getAttribute\("href"\)/, file);
  }
});

// === č. 6 a 7: paměť výpisu – nečitelný odkaz, nepovedené čtení úložiště ===

const createEl = (tag, className, text) => {
  const element = new El(tag, className || "");
  if (text !== undefined) element.textContent = text;
  return element;
};

test("č. 7: paměť výpisu – po nepovedeném čtení úložiště to další průchod zkusí znovu, posluchač změn jen jednou", async () => {
  const { context, chrome } = loadCore({ files: ["src/shared/store.js"] });
  const page = createPage();
  Object.assign(context, {
    document: page.document,
    window: windowAt("/televize/18849604.htm"),
    MutationObserver: observerStub,
    Node: { ELEMENT_NODE: 1 },
    AlzaIcons: { prepend: (element) => element },
    AlzaPriceTracker: { createEl },
  });
  let failing = true;
  const original = chrome.storage.local.get;
  chrome.storage.local.get = async (keys) => {
    if (failing && Array.isArray(keys)) throw new Error("Extension context invalidated.");
    return original(keys);
  };
  let listeners = 0;
  const addListener = chrome.storage.onChanged.addListener;
  chrome.storage.onChanged.addListener = (listener) => (listeners++, addListener(listener));
  vm.runInContext(read("src/content/texts.js"), context);
  vm.runInContext(read("src/listing-memory.js"), context);
  const memory = vm.runInContext("AlzaListingMemory", context);
  const broken = page.tile(1, "Samsung");
  broken.link.attrs.href = "http://[::1"; // Nečitelný odkaz – průchod nesmí spadnout
  const tile = page.tile(2, "LG OLED");
  await assert.rejects(memory.load());
  assert.equal(memory.state.loading, false, "nepovedené čtení nenechá load zamčený");
  assert.equal(memory.state.loaded, false);
  failing = false;
  memory.scan();
  await tick();
  await tick();
  assert.equal(memory.state.loaded, true);
  assert.equal(listeners, 1);
  assert.equal(memory.readItem(broken.item), null);
  assert.notEqual(tile.item.querySelector(".alza-price-tracker-memory"), null, "dlaždice dostala štítek");
});

// === č. 8: změna produktu bez načtení stránky ===

test("č. 8: jiný produkt v adrese – bublina množstevních slev se zruší i s observerem, spotřeba se zapíše i pro nový", async () => {
  const { tracker, context, document } = loadContent({ pathname: "/prvni-d111.htm", files: ["src/content/history.js", "src/content/targets.js", "src/content/product-panel.js"] });
  document.querySelector = () => null;
  document.querySelectorAll = () => [];
  const runs = [];
  context.AlzaStore.run = async (op) => (runs.push(plain(op)), {});
  tracker.state.product = { url: `${BASE}/prvni-d111.htm`, name: "První", image: null };
  const events = [];
  tracker.state.quantityTiers = { url: tracker.state.product.url, observer: { disconnect: () => events.push("disconnect") }, schedule: () => {}, frame: 0, remove: () => events.push("remove") };
  context.window.removeEventListener = (type) => events.push(`window:${type}`);

  await tracker.rememberEnergy({ per: "hours", kwh: 50 });
  await tracker.rememberEnergy({ per: "hours", kwh: 50 });
  assert.equal(runs.length, 1, "jednou za produkt");

  context.window.location.pathname = "/druhy-d222.htm";
  assert.equal(await tracker.syncProductPage(), true);
  assert.deepEqual(events, ["disconnect", "window:resize", "remove"]);
  assert.equal(tracker.state.quantityTiers, null);
  await tracker.rememberEnergy({ per: "hours", kwh: 70 });
  assert.equal(runs.length, 2);
  assert.ok(runs[1].set.alza_cz_222);
});

// === č. 9: tmavá Alza po opětovném vložení skriptu ===

test("č. 9: tmavá Alza – nová instance uklidí inline barvy, příznaky a styl pseudo-prvků po předchozí", () => {
  const style = (props) => ({
    props,
    getPropertyPriority: (name) => props[name]?.[1] || "",
    getPropertyValue: (name) => props[name]?.[0] || "",
    removeProperty: (name) => delete props[name],
    setProperty: (name, value, priority = "") => (props[name] = [value, priority]),
  });
  const element = (attrs, props) => ({
    attrs: new Map(Object.entries(attrs)),
    style: style(props),
    shadowRoot: null,
    hasAttribute(name) {
      return this.attrs.has(name);
    },
    removeAttribute(name) {
      this.attrs.delete(name);
    },
  });
  const off = ["background-color", "background-image", "color", "border-top-color", "border-right-color", "border-bottom-color", "border-left-color", "fill", "stroke", "-webkit-text-fill-color"]
    .map((prop) => `${prop} 0s`)
    .join(", ");
  const marked = element({ "data-azd": "", "data-azd-p": "3" }, { color: ["rgb(230, 230, 230)", "important"], "background-color": ["red", ""], transition: [`opacity 1s, ${off}`, "important"] });
  const pseudoOnly = element({ "data-azd-p": "4" }, {});
  const alzaOwn = element({}, { color: ["blue", "important"] });
  let styleRemoved = false;
  const root = { classList: { toggle() {} }, querySelectorAll: () => [marked, pseudoOnly, alzaOwn], append() {} };
  const document = {
    documentElement: root,
    readyState: "complete",
    getElementById: (id) => (id === "allyzap-dark-pseudo" ? { remove: () => (styleRemoved = true) } : null),
    querySelector: () => marked,
    addEventListener() {},
  };
  const context = vm.createContext({ document, window: { localStorage: { getItem: () => null }, addEventListener() {} }, console });
  context.globalThis = context;
  vm.runInContext(read("src/dark-alza.js"), context);
  assert.equal(styleRemoved, true);
  assert.deepEqual(plain(marked.style.props), { "background-color": ["red", ""], transition: ["opacity 1s", ""] }, "naše !important barvy pryč, styl Alzy zůstává");
  assert.deepEqual([...marked.attrs.keys()], []);
  assert.deepEqual([...pseudoOnly.attrs.keys()], []);
  assert.deepEqual(plain(alzaOwn.style.props), { color: ["blue", "important"] }, "prvek bez data-azd se nemění");
  assert.equal(context.AllyZapDark.isOn(), false);
});

// === č. 11: kopírování přes dočasné pole ===

test("č. 11: kopírování bez schránky – dočasné pole zmizí i po chybě a fokus se vrátí", async () => {
  const { tracker, context, document } = loadContent({ files: ["src/content/history.js", "src/content/price-card.js"] });
  context.navigator = { clipboard: { writeText: async () => Promise.reject(new Error("NotAllowedError")) } };
  FakeNode.prototype.select = function () {};
  const button = new FakeNode("button");
  document.body.appendChild(button);
  Object.defineProperty(button, "isConnected", { value: true });
  const focused = [];
  button.focus = (options) => focused.push(options);
  document.activeElement = button;
  document.execCommand = () => true;
  assert.equal(await tracker.copyText("KOD123"), true);
  assert.equal(document.body.byTag("textarea").length, 0);
  document.execCommand = () => {
    throw new Error("execCommand nejde");
  };
  assert.equal(await tracker.copyText("KOD123"), false);
  assert.equal(document.body.byTag("textarea").length, 0);
  assert.equal(focused.length, 2);
  delete FakeNode.prototype.select;
});

// === č. 12: společná okna upozornění ===

test("č. 12: okno upozornění – jedno záhlaví a zavírání (křížek, klik mimo, Esc) pro seznam i košík", () => {
  const { tracker, document } = loadContent({ files: ["src/content/history.js", "src/content/cart-warning.js"] });
  const listeners = new Map();
  document.addEventListener = (type, listener) => listeners.set(type, listener);
  document.removeEventListener = (type, listener) => listeners.get(type) === listener && listeners.delete(type);
  const placed = [];
  tracker.placePopover = (box, button) => (document.body.appendChild(box), placed.push(button));
  const { box, header, close, open } = tracker.createPopover("Pozor");
  assert.equal(box.getAttribute("aria-label"), "Pozor");
  assert.equal(header.byClass("alza-price-tracker-cart-warning-title")[0].textContent, "Pozor");
  assert.equal(tracker.state.closeCartWarning, close);
  open("tlačítko");
  assert.deepEqual(placed, ["tlačítko"]);
  assert.deepEqual([...listeners.keys()].sort(), ["keydown", "mousedown"]);
  listeners.get("keydown")({ key: "Escape" });
  assert.equal(listeners.size, 0);
  assert.equal(box.parentNode, null);
  assert.equal(tracker.state.closeCartWarning, null);
  for (const file of ["src/content/cart-warning.js", "src/content/basket-codes.js"]) assert.match(read(file), /this\.createPopover\(this\.translate\(/, file);
  assert.doesNotMatch(read("src/content/basket-codes.js"), /addEventListener\("mousedown"/);
  // Řádek košíku čte jedna metoda (kódy i hodnocení)
  assert.match(read("src/content/basket-insights.js"), /this\.readBasketRow\(element\)/);
  assert.match(read("src/content/basket-codes.js"), /this\.readBasketRow\(element\)/);
});

// === č. 13: mrtvý kód, nové texty ===

test("č. 13: bez nepoužívaného textu productSetTarget a úklidu neexistujícího oznámení; nové texty ve 4 jazycích", () => {
  assert.doesNotMatch(read("src/content/texts.js"), /productSetTarget/);
  assert.doesNotMatch(read("src/content.js"), /alza-price-tracker-notification\b/);
  const { context } = loadContent();
  const texts = vm.runInContext("AlzaPriceTrackerTexts", context);
  for (const lang of ["cz", "sk", "hu", "en"]) {
    for (const key of ["targetSaveFailed", "targetRemoveFailed", "budgetSaveFailed", "budgetRemoveFailed"]) {
      assert.equal(typeof texts[lang][key], "string", `${lang}.${key}`);
      if (lang !== "cz") assert.notEqual(texts[lang][key], texts.cz[key], `${lang}.${key} nepřeloženo`);
    }
  }
});
