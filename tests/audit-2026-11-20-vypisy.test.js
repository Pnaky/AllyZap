// Audit 2026-11-20, výpisy a hlídání (č. 2, 10–18 a 35): zvoneček na dlaždici výpisu (listing-memory.js), cena dlaždice
// jako výchozí bod hlídání (browsing.js), zvoneček u položky nákupního seznamu (content/watch.js) a filtr „Jen
// hlídané“ (category.js). Skripty běží v izolovaném kontextu s jádrem, skutečným AlzaStore nad úložištěm v paměti
// a napodobeným DOM (tests/listing-dom.js): node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { loadCore } = require("./load-core");
const { El, createPage, windowAt, observerStub } = require("./listing-dom");

const ROOT = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n/g, "\n"); // Pracovní kopie může mít CRLF
const LANGUAGES = ["cz", "sk", "hu", "en"];
const DAY = 86400000;
const NL = String.fromCharCode(10);
const plain = (value) => JSON.parse(JSON.stringify(value));
const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));
const URL_OF = (id) => `https://www.alza.cz/produkt-d${id}.htm`;

const createEl = (tag, className, text) => {
  const element = new El(tag, className || "");
  if (text !== undefined) element.textContent = text;
  return element;
};
// Ikona jen jako značka na prvku (která ikona) – SVG testy nepotřebují
const iconsStub = { prepend: (element, name) => ((element.dataset.icon = name), element) };

// === Výpis: listing-memory.js (a volitelně browsing.js) nad napodobenou stránkou ===
// env = co „ukazuje“ stránka: přihlášení, DPH (true / false / null = nepoznáno), cena dlaždice a cena „od …“
function loadListing({ storage = {}, pathname = "/televize/18849604.htm", browsing = false, prepare = null } = {}) {
  const { AlzaCore, context, chrome } = loadCore({ storage, files: ["src/shared/store.js"] });
  vm.runInContext("AlzaStore.isWriter = true;", context);
  const page = createPage();
  const categoryUpdates = [];
  const env = { login: true, vat: true, quantity: false, prices: { original: 20000 } };
  Object.assign(context, {
    document: page.document,
    window: windowAt(pathname),
    MutationObserver: observerStub,
    Node: { ELEMENT_NODE: 1 },
    AlzaIcons: iconsStub,
    AlzaPriceTracker: { createEl },
    AlzaUnitPrice: { scheduleUpdate: () => categoryUpdates.push(Date.now()) },
  });
  prepare?.(page);
  vm.runInContext(read("src/content/texts.js"), context, { filename: "src/content/texts.js" });
  let browser = null;
  if (browsing) {
    Object.assign(AlzaCore, {
      getLoginState: () => env.login,
      getListingVatState: () => env.vat,
      hasListingQuantityDiscount: () => env.quantity,
      extractPricesFromListingItem: () => env.prices,
    });
    vm.runInContext(read("src/browsing.js"), context, { filename: "src/browsing.js" });
    browser = vm.runInContext("AlzaBrowsing", context);
    Object.assign(browser, { flushDelayMs: 0, scanDelayMs: 0 }); // Odložený zápis výpisu se v testu nečeká
  }
  vm.runInContext(read("src/listing-memory.js"), context, { filename: "src/listing-memory.js" });
  const memory = vm.runInContext("AlzaListingMemory", context);
  const badge = (item) => item.querySelector(".alza-price-tracker-memory");
  const chip = (item) => item.querySelector(".alza-price-tracker-memory-watch");
  // Obrysové „Hlídat“ (první tlačítko dlaždice) a tlačítka skrytí podle pořadí
  const watchAction = (item) => item.querySelector(".alza-price-tracker-memory-action--icon");
  const actions = (item) => [...item.querySelectorAll(".alza-price-tracker-memory-action")].filter((button) => !button.className.includes("--icon"));
  const bells = (item) => [...item.querySelectorAll(".alza-price-tracker-memory-watch"), ...item.querySelectorAll(".alza-price-tracker-memory-action--icon")];
  const start = async () => {
    memory.scan();
    await tick();
  };
  return { AlzaCore, context, chrome, memory, browser, page, env, categoryUpdates, badge, chip, watchAction, actions, bells, start, data: chrome.storage.local.data };
}

const historyOf = (data, id) => data[`alzaHistory_alza_cz_${id}`] || data[Object.keys(data).find((key) => /history/i.test(key) && key.endsWith(`_${id}`))];

// === č. 13: název a fotka z dlaždice ===

test("č. 13: název hlídaného a skrytého produktu je bez reklamního dovětku Alzy (popisek fotky)", async () => {
  const { page, watchAction, actions, start, data, chip } = loadListing();
  const promo = page.tile(13411334, '65" HAIER H65M92FUX + 1 500 KČ zpět za recenzi po registraci', { alt: '65" HAIER H65M92FUX - Televize' });
  const plainTile = page.tile(2, '65" Samsung QE65S90H');
  const dashed = page.tile(3, "Sony WH-1000XM5 - černá + dárek", { alt: "Sony WH-1000XM5 - černá - Sluchátka" });
  const noType = page.tile(4, "Lenovo Tab M11 + pero", { alt: "Lenovo Tab M11" });
  const other = page.tile(5, "Apple iPhone 17 256GB", { alt: "Ilustrační foto - Mobil" }); // Popisek k názvu nepatří
  const noAlt = page.tile(6, "Honor 400 + sluchátka", { alt: null });
  const noPhoto = page.tile(7, "Xiaomi Redmi 15", { photo: false });
  const similar = page.tile(8, "Samsung Galaxy S24 Ultra", { alt: "Samsung Galaxy S2 - Mobil" }); // Jen celá slova
  // Popisek kratší o variantu produktu název nezkrátí – odpadá jen dovětek „ + …“
  const variant = page.tile(9, "Samsung Galaxy S24 Ultra 512GB černý", { alt: "Samsung Galaxy S24 Ultra - Mobil" });
  const bundle = page.tile(10, "Xbox Series X + FIFA 26", { alt: "Xbox Series X + FIFA 26 - Herní konzole" });
  await start();

  assert.equal(watchAction(promo.item).getAttribute("aria-label"), 'Hlídat: 65" HAIER H65M92FUX');
  assert.equal(actions(promo.item)[0].getAttribute("aria-label"), 'Skrýt: 65" HAIER H65M92FUX');
  assert.equal(actions(promo.item)[1].textContent, "Skrýt značku HAIER", "značka se určuje z čistého názvu");
  watchAction(promo.item).click();
  await tick();
  assert.equal(data.alzaWatchProducts.alza_cz_13411334.name, '65" HAIER H65M92FUX', "dřív i s „+ 1 500 KČ zpět za recenzi po registraci“");
  assert.equal(chip(promo.item).getAttribute("aria-label"), 'Nehlídat: 65" HAIER H65M92FUX');
  actions(promo.item)[0].click();
  await tick();
  assert.equal(data.alzaHidden.alza_cz_13411334.name, '65" HAIER H65M92FUX');

  const label = (tile) => watchAction(tile.item).getAttribute("aria-label");
  assert.equal(label(plainTile), 'Hlídat: 65" Samsung QE65S90H');
  assert.equal(label(dashed), "Hlídat: Sony WH-1000XM5 - černá", "pomlčka v názvu zůstává, odpadá jen druh zboží");
  assert.equal(label(noType), "Hlídat: Lenovo Tab M11", "popisek bez druhu zboží platí celý");
  assert.equal(label(other), "Hlídat: Apple iPhone 17 256GB", "popisek, kterým název nezačíná, se nepoužije");
  assert.equal(label(noAlt), "Hlídat: Honor 400 + sluchátka", "bez popisku zůstává text odkazu");
  assert.equal(label(noPhoto), "Hlídat: Xiaomi Redmi 15");
  assert.equal(label(similar), "Hlídat: Samsung Galaxy S24 Ultra", "„Samsung Galaxy S2“ není začátek „Samsung Galaxy S24“");
  assert.equal(label(variant), "Hlídat: Samsung Galaxy S24 Ultra 512GB černý");
  assert.equal(label(bundle), "Hlídat: Xbox Series X + FIFA 26", "„+“ v názvu, který má i popisek, je součást názvu");
});

test("č. 13: fotka hlídaného produktu je obrázek z odkazu na produkt, adresa se doplní podle stránky, jen z CDN Alzy", async () => {
  const { page, watchAction, start, data, memory } = loadListing();
  const withIcon = page.tile(1, "Samsung Galaxy S26");
  // Ikona AlzaPlus+ z image.alza.cz před fotkou – dřív se brala jako fotka (první obrázek dlaždice)
  const icon = new El("img");
  icon.attrs.src = "https://image.alza.cz/Foto/CommodityIcons/discount/alzaplus.svg";
  withIcon.item.prepend(icon);
  const protocolRelative = page.tile(2, "Honor 400", { src: "//image.alza.cz/products/H400/H400.jpg?width=230&height=230" });
  const foreign = page.tile(3, "Apple iPhone 17", { src: "https://evil.example/x.jpg" });
  const relative = page.tile(4, "Xiaomi Redmi 15", { src: "/Foto/x.jpg" }); // www.alza.cz není CDN obrázků
  const noSrc = page.tile(5, "Nokia G42", { src: null });
  const noPhoto = page.tile(6, "Motorola Edge 60", { photo: false });
  const carousel = new El("img");
  carousel.attrs.src = "https://image.alza.cz/products/M60/M60.jpg";
  noPhoto.item.prepend(carousel); // Dlaždice bez a.pc: první obrázek jako browsing.js
  await start();
  for (const tile of [withIcon, protocolRelative, foreign, relative, noSrc, noPhoto]) watchAction(tile.item).click();
  await tick();
  const image = (id) => data.alzaWatchProducts[`alza_cz_${id}`].image;
  assert.equal(image(1), "https://image.alza.cz/products/P1/P1.jpg?width=230&height=230");
  assert.equal(image(2), "https://image.alza.cz/products/H400/H400.jpg?width=230&height=230", "adresa bez protokolu (dřív žádný obrázek)");
  assert.equal(image(3), null);
  assert.equal(image(4), null);
  assert.equal(image(5), null);
  assert.equal(image(6), "https://image.alza.cz/products/M60/M60.jpg");
  assert.equal(memory.readImage(new El("div")), null, "dlaždice bez obrázku");
});

// === č. 16: klik skriptem stránky a délka názvu ===

test("č. 16: tlačítka dlaždice nepřijmou klik vyvolaný skriptem stránky; uložený název má nejvýš 300 znaků", async () => {
  const storage = { alzaWatchProducts: { alza_cz_2: { url: URL_OF(2), domain: "alza_cz", name: "Honor 400", since: 1 } } };
  const { page, watchAction, actions, chip, start, data, AlzaCore } = loadListing({ storage });
  const tile = page.tile(1, `Samsung ${"x".repeat(5000)}`, { alt: null });
  const watched = page.tile(2, "Honor 400");
  await start();

  for (const button of [watchAction(tile.item), ...actions(tile.item), chip(watched.item)]) {
    const event = button.click({ isTrusted: false });
    assert.equal(event.prevented, false, "cizí klik se ani nepohltí");
    assert.equal(button.disabled, false);
  }
  await tick();
  assert.deepEqual(Object.keys(data.alzaWatchProducts), ["alza_cz_2"], "hlídání nepřibylo ani neubylo");
  assert.equal(data.alzaHidden, undefined);
  assert.equal(data.alzaHiddenBrands, undefined);

  const trusted = watchAction(tile.item).click();
  assert.equal(trusted.prevented && trusted.stopped, true, "klik uživatele produkt neotevře");
  await tick();
  assert.equal(data.alzaWatchProducts.alza_cz_1.name.length, AlzaCore.productNameMaxLength);
  actions(tile.item)[0].click();
  await tick();
  assert.equal(data.alzaHidden.alza_cz_1.name.length, 300);
});

// === č. 10: cena dlaždice jako výchozí bod hlídání ===

test("č. 10: zapnutí hlídání z dlaždice zapíše cenu dlaždice do historie – i s vypnutým ukládáním při procházení", async () => {
  const { page, watchAction, start, data, env, browser } = loadListing({ storage: { alzaSettings: { saveBrowsing: false } }, browsing: true });
  const tile = page.tile(1, "Samsung Galaxy S26");
  await start();
  assert.equal(browser.state.enabled, false);
  assert.equal(historyOf(data, 1), undefined, "procházení nic neukládá");
  env.prices = { original: 19990, discount: 17990 };
  const before = Date.now();
  watchAction(tile.item).click();
  await tick();
  assert.equal(data.alzaWatchProducts.alza_cz_1.url, URL_OF(1));
  const history = historyOf(data, 1);
  assert.equal(history.length, 1, "výchozí bod pro první kontrolu na pozadí (dřív žádný)");
  assert.deepEqual(plain(history[0].p), { original: 19990, discount: 17990 });
  assert.ok(history[0].t >= before && history[0].t <= Date.now());
  assert.equal(data.alzaBrowsed, undefined, "přehled procházených se s vypnutým ukládáním neplní");
});

test("č. 10: se zapnutým ukládáním jde cena i do přehledu procházených; opakované hlídání historii nezdvojí", async () => {
  const { page, watchAction, chip, start, data } = loadListing({ browsing: true });
  const tile = page.tile(1, "Samsung Galaxy S26 + dárek", { alt: "Samsung Galaxy S26 - Mobil" });
  await start();
  watchAction(tile.item).click();
  await tick(20);
  assert.equal(historyOf(data, 1).length, 1);
  assert.equal(data.alzaBrowsed.alza_cz_1.url, URL_OF(1));
  chip(tile.item).click(); // Nehlídat
  await tick();
  assert.equal(data.alzaWatchProducts.alza_cz_1, undefined);
  watchAction(tile.item).click(); // A znovu hlídat při stejné ceně
  await tick(20);
  assert.equal(historyOf(data, 1).length, 1, "stejná cena jen posune poslední kontrolu");
  assert.deepEqual(plain(historyOf(data, 1)[0].p), { original: 20000 });
});

test("č. 10: pojistky zápisu platí i tady – nepřihlášený, ceny bez DPH, cena „od …“ a dlaždice bez ceny nic neuloží", async () => {
  const cases = [
    ["nepřihlášený", (env) => (env.login = false)],
    ["přihlášení nepoznáno", (env) => (env.login = null)],
    ["ceny bez DPH", (env) => (env.vat = false)],
    ["DPH nejde ověřit", (env) => (env.vat = null)],
    ["cena „od …“ (množstevní sleva)", (env) => (env.quantity = true)],
    ["dlaždice bez ceny", (env) => (env.prices = {})],
  ];
  for (const [name, change] of cases) {
    const { page, watchAction, chip, start, data, env } = loadListing({ storage: { alzaSettings: { saveBrowsing: false } }, browsing: true });
    const tile = page.tile(1, "Samsung Galaxy S26");
    await start();
    change(env);
    watchAction(tile.item).click();
    await tick();
    assert.equal(data.alzaWatchProducts.alza_cz_1.url, URL_OF(1), `${name}: hlídání se zapne i tak`);
    assert.ok(chip(tile.item), `${name}: štítek hlídání`);
    assert.equal(historyOf(data, 1), undefined, `${name}: žádná cena v historii`);
    assert.equal(data.alzaBrowsed, undefined, name);
  }
});

test("č. 10: operace recordBrowsing – produkt jen do historie (historyOnly) přehled procházených nemění, ostatní ano", async () => {
  const { AlzaCore, context, chrome } = loadCore({ storage: { alzaBrowsed: { alza_cz_9: { url: URL_OF(9), domain: "alza_cz", name: "Starý", seenAt: 1 } } }, files: ["src/shared/store.js"] });
  vm.runInContext("AlzaStore.isWriter = true;", context);
  const store = vm.runInContext("AlzaStore", context);
  const product = (id, extra = {}) => ({ url: URL_OF(id), name: `Produkt ${id}`, image: null, prices: { original: 1000 * id }, availability: null, ...extra });
  const { data } = chrome.storage.local;
  await store.run({ type: "recordBrowsing", domain: "alza_cz", lang: "cz", products: [product(1, { historyOnly: true }), product(2)], now: 5000 });
  assert.deepEqual(Object.keys(data.alzaBrowsed).sort(), ["alza_cz_2", "alza_cz_9"], "hlídaný produkt s vypnutým ukládáním v přehledu není");
  assert.equal(data.alzaBrowsed.alza_cz_2.seenAt, 5000);
  for (const id of [1, 2]) assert.deepEqual(plain(data[AlzaCore.getHistoryKey("alza_cz", URL_OF(id))].map((entry) => entry.p)), [{ original: 1000 * id }], `historie produktu ${id}`);
  // Jen produkty mimo přehled: přehled se vůbec nezapisuje (žádná zbytečná změna úložiště)
  const changed = [];
  chrome.storage.onChanged.addListener((changes) => changed.push(...Object.keys(changes)));
  await store.run({ type: "recordBrowsing", domain: "alza_cz", lang: "cz", products: [product(3, { historyOnly: true })], now: 6000 });
  assert.deepEqual(changed, [AlzaCore.getHistoryKey("alza_cz", URL_OF(3))]);
  await store.run({ type: "recordBrowsing", domain: "alza_cz", lang: "cz", products: [], now: 7000 });
  assert.equal(changed.length, 1, "prázdná dávka nic nezapíše");
});

test("č. 10: bez skriptu procházení (jiné pořadí skriptů) hlídání funguje, jen bez výchozí ceny; zápis jde povolenou operací", async () => {
  const { page, watchAction, start, data, context } = loadListing();
  const tile = page.tile(1, "Samsung Galaxy S26");
  await start();
  watchAction(tile.item).click();
  await tick();
  assert.equal(data.alzaWatchProducts.alza_cz_1.url, URL_OF(1));
  const store = vm.runInContext("AlzaStore", context);
  assert.equal(store.allowsContent({ type: "recordBrowsing" }), true);
  const source = read("src/browsing.js");
  const record = source.slice(source.indexOf("  recordWatched(item) {"), source.indexOf("  scheduleFlush() {"));
  assert.match(record, /this\.readItem\(item\)/, "stejné čtení dlaždice jako při procházení");
  assert.match(record, /this\.write\(batch\)/, "stejný zápis (přihlášení, DPH)");
});

// === č. 11 a 12: jeden zvoneček, který dělá totéž co u položky seznamu ===

test("č. 11: produkt hlídaný jen po nákupu má na dlaždici jediný zvoneček – plný, klik přidá samostatné hlídání", async () => {
  const until = Date.now() + 5 * DAY;
  const storage = { alzaPurchases: { alza_cz_4: { url: URL_OF(4), domain: "alza_cz", returnUntil: until } } };
  const { page, bells, chip, watchAction, actions, start, data } = loadListing({ storage });
  const bought = page.tile(4, "Apple iPhone 17");
  const plainTile = page.tile(5, "Honor 400");
  await start();
  assert.equal(bells(bought.item).length, 1, "dřív plný štítek a ještě obrysové „Hlídat“");
  const bell = chip(bought.item);
  assert.equal(bell.tag, "button");
  assert.equal(bell.dataset.icon, "bell", "plný zvoneček");
  assert.equal(bell.getAttribute("aria-label"), "Hlídat: Apple iPhone 17");
  assert.match(bell.title, /^Hlídáte\npo nákupu – do .*\nKliknutím zapnete hlídání na pozadí$/);
  assert.match(bell.className, /memory-watch--button/);
  assert.match(bell.className, /memory-watch--icon/);
  assert.equal(actions(bought.item).length, 2, "Skrýt a Skrýt značku zůstávají");
  assert.equal(bells(plainTile.item).length, 1);
  assert.equal(watchAction(plainTile.item).dataset.icon, "bell-outline", "nehlídaný produkt beze změny");

  bell.click();
  await tick();
  assert.equal(data.alzaWatchProducts.alza_cz_4.url, URL_OF(4), "samostatné hlídání přibylo");
  assert.equal(bells(bought.item).length, 1);
  assert.equal(chip(bought.item).getAttribute("aria-label"), "Nehlídat: Apple iPhone 17");
  assert.match(chip(bought.item).title, /samostatně.*\npo nákupu/);
  chip(bought.item).click();
  await tick();
  assert.equal(data.alzaWatchProducts.alza_cz_4, undefined);
  assert.equal(chip(bought.item).getAttribute("aria-label"), "Hlídat: Apple iPhone 17", "zpět jen hlídání po nákupu");
});

test("č. 11: jen cílová cena beze změny – terč a obrysové „Hlídat“; mimo výpis se hlídání po nákupu nezapíná", async () => {
  const storage = {
    alzaTargets: { alza_cz_1: { price: 5000, url: URL_OF(1), domain: "alza_cz" } },
    alzaPurchases: { alza_cz_2: { url: URL_OF(2), domain: "alza_cz", returnUntil: Date.now() + DAY } },
  };
  const { page, bells, chip, watchAction, start } = loadListing({ storage });
  const target = page.tile(1, "Xiaomi Redmi 15");
  const carousel = page.body.appendChild(new El("div", "carousel"));
  const outside = page.tile(2, "Apple iPhone 17", { parent: carousel });
  await start();
  assert.ok(target.item.querySelector(".alza-price-tracker-memory-target"));
  assert.equal(bells(target.item).length, 1);
  assert.equal(watchAction(target.item).getAttribute("aria-label"), "Hlídat: Xiaomi Redmi 15");
  assert.equal(chip(outside.item).tag, "span", "v karuselu štítek jen ukazuje důvody");
  assert.equal(chip(outside.item).textContent, "Hlídáte");
  assert.doesNotMatch(chip(outside.item).title, /Kliknutím/);
});

test("č. 12: produkt hlídaný samostatně i v jiném seznamu – zvoneček dlaždice vypne samostatné hlídání, seznam hlídá dál", async () => {
  const storage = {
    alzaWatchProducts: { alza_cz_1: { url: URL_OF(1), domain: "alza_cz", name: "Honor 400", since: Date.UTC(2026, 10, 12, 12) } },
    alzaWatchLists: { "alza_cz|9": { domain: "alza_cz", name: "Elektro", products: { "https://www.alza.cz/jiny-slug-d1.htm": { name: "Honor 400" } } } },
  };
  const { page, bells, chip, watchAction, start, data } = loadListing({ storage });
  const tile = page.tile(1, "Honor 400");
  await start();
  const bell = chip(tile.item);
  assert.equal(bell.tag, "button", "dřív nešel kliknout");
  assert.equal(bell.getAttribute("aria-label"), "Nehlídat: Honor 400");
  assert.equal(bell.title, ["Hlídáte", "samostatně (od 12. 11.)", "v seznamu Elektro", "Kliknutím vypnete samostatné hlídání (v seznamu se hlídá dál)"].join(NL));
  bell.click();
  await tick();
  assert.equal(data.alzaWatchProducts.alza_cz_1, undefined, "samostatné hlídání pryč");
  assert.equal(Object.keys(data.alzaWatchLists["alza_cz|9"].products).length, 1, "seznam beze změny");
  const rest = chip(tile.item);
  assert.equal(rest.tag, "span", "hlídání přes seznam se vypíná u seznamu");
  assert.equal(rest.title, ["Hlídáte", "v seznamu Elektro"].join(NL));
  assert.equal(bells(tile.item).length, 1);
  assert.equal(watchAction(tile.item), null, "hlídaný seznamem nemá obrysové „Hlídat“");
  assert.equal(tile.item.hasAttribute("data-alza-price-tracker-watched"), true, "pro filtr Jen hlídané pořád hlídaný");
});

test("č. 12: nový text bubliny je ve všech jazycích, bez parametrů a jiný než obecné „hlídání vypnete“", () => {
  const { context } = loadListing();
  const texts = vm.runInContext("AlzaPriceTrackerTexts", context);
  LANGUAGES.forEach((lang) => {
    const text = texts[lang].watchMarkerStopOwn;
    assert.equal(typeof text, "string", `${lang}: chybí watchMarkerStopOwn`);
    assert.doesNotMatch(text, /\{\d\}/, lang);
    assert.notEqual(text, texts[lang].watchMarkerStop, lang);
    if (lang !== "cz") assert.notEqual(text, texts.cz.watchMarkerStopOwn, `${lang}: nepřeloženo`);
    const keys = Object.keys(texts[lang]);
    assert.equal(keys[keys.indexOf("watchMarkerStop") + 1], "watchMarkerStopOwn", `${lang}: klíč hned za příbuzným`);
  });
});

// === č. 18: fokus klávesnice a přístupné názvy na dlaždici ===

test("č. 18: po přepnutí zvonečku klávesnicí zůstává fokus na novém zvonečku dlaždice", async () => {
  const { page, chip, watchAction, actions, start, data, memory } = loadListing();
  const tile = page.tile(1, "Honor 400");
  const other = page.tile(2, "Xiaomi Redmi 15");
  await start();
  const { document } = page;

  const outline = watchAction(tile.item);
  outline.focusBy(true);
  outline.click(); // Enter na tlačítku s fokusem
  await tick();
  assert.equal(outline.isConnected, false, "štítek se vykreslil znovu");
  assert.equal(document.activeElement, chip(tile.item), "fokus na novém „Nehlídat“ (dřív spadl na stránku)");
  chip(tile.item).click();
  await tick();
  assert.equal(data.alzaWatchProducts.alza_cz_1, undefined);
  assert.equal(document.activeElement, watchAction(tile.item), "a zpět na „Hlídat“");
  assert.equal(memory.state.refocus, null);

  // Změna jiné dlaždice fokus nepřesouvá
  watchAction(other.item).click();
  await tick();
  assert.equal(document.activeElement, watchAction(tile.item));

  // Klik myší fokus klávesnice není – tlačítka dlaždice by kvůli němu zůstala vidět i po odjetí myši
  const hide = actions(other.item)[0];
  hide.focusBy(false);
  hide.click();
  await tick();
  assert.equal(memory.state.refocus, null);
  assert.equal(document.activeElement, page.body);
});

test("č. 18: fokus klávesnice po „Znovu ukazovat“ a když se úložiště nezmění (tlačítko nezůstane vypnuté)", async () => {
  const storage = { alzaHidden: { alza_cz_1: { url: URL_OF(1), domain: "alza_cz", name: "Honor 400", at: 1 } } };
  const { page, actions, watchAction, start, memory, context } = loadListing({ storage });
  const tile = page.tile(1, "Honor 400");
  const plainTile = page.tile(2, "Xiaomi Redmi 15");
  await start();
  memory.refocusMs = 0;
  const show = actions(tile.item)[0];
  assert.equal(show.textContent, "Znovu ukazovat");
  show.focusBy(true);
  show.click();
  await tick();
  assert.equal(page.document.activeElement, actions(tile.item)[0], "fokus na tlačítku téhož druhu („Skrýt“)");
  assert.equal(actions(tile.item)[0].textContent, "Skrýt");

  // Zápis, který nic nezmění (a štítek se proto nepřekreslí): tlačítko se vrátí do hry a fokus si nikdo nepamatuje
  const store = vm.runInContext("AlzaStore", context);
  const run = store.run.bind(store);
  store.run = async () => ({});
  const outline = watchAction(plainTile.item);
  outline.focusBy(true);
  outline.click();
  assert.equal(outline.disabled, true, "během zápisu vypnuté");
  await tick(20);
  assert.equal(outline.isConnected, true);
  assert.equal(outline.disabled, false, "dřív zůstalo vypnuté, dokud se úložiště nezměnilo");
  assert.equal(memory.state.refocus, null);

  // Zápis selže: totéž, chyba jde do konzole
  const errors = [];
  context.console = { ...console, error: (...args) => errors.push(args.join(" ")) };
  store.run = async () => {
    throw new Error("test: služba na pozadí neodpověděla");
  };
  outline.click();
  await tick(20);
  assert.equal(outline.disabled, false);
  assert.equal(errors.length, 1);
  store.run = run;
});

test("č. 18: štítek hlídání přes seznam má přístupný název, který říká, co ikona znamená", async () => {
  const storage = {
    alzaWatchLists: {
      "alza_cz|9": { domain: "alza_cz", name: "Elektro", products: { [URL_OF(1)]: {}, [URL_OF(2)]: {} } },
      "alza_cz|8": { domain: "alza_cz", name: "Vánoce", products: { [URL_OF(2)]: {} } },
    },
  };
  for (const lang of LANGUAGES) {
    const { page, chip, start, memory } = loadListing({ storage });
    const one = page.tile(1, "Honor 400");
    const two = page.tile(2, "Xiaomi Redmi 15");
    await start();
    memory.state.lang = lang;
    memory.state.version++;
    memory.scan();
    const title = memory.translate("watchMarkerTitle");
    assert.equal(chip(one.item).getAttribute("role"), "img");
    assert.equal(chip(one.item).getAttribute("aria-label"), `${title} – ${memory.translate("watchReasonList", "Elektro")}`, lang);
    assert.equal(chip(two.item).getAttribute("aria-label"), `${title} – ${memory.translate("watchReasonLists", "Elektro, Vánoce")}`, lang);
    assert.doesNotMatch(chip(one.item).getAttribute("aria-label"), /\{\d\}/);
    if (lang === "cz") assert.equal(chip(one.item).getAttribute("aria-label"), "Hlídáte – v seznamu Elektro", "dřív jen „Elektro“");
  }
});

// === č. 17 a 35: filtr „Značka“ a značka dlaždice ===

test("č. 35: readProducers čte značky filtru výpisu – selektor, prázdné názvy, změna zvedne verzi dat jen jednou", async () => {
  const { page, memory, start } = loadListing({ prepare: (prepared) => prepared.setProducers(["Samsung", "  LG ", "", null, "Mobile  Origin"]) });
  page.tile(1, '65" LG OLED65C64LA');
  await start();
  assert.equal(memory.selectors.producer, "#producers .parameterValue.producer[title]");
  assert.deepEqual(plain(memory.state.producers), [{ key: "samsung", name: "Samsung" }, { key: "lg", name: "LG" }, { key: "mobile origin", name: "Mobile Origin" }]);
  assert.equal(memory.state.producersSignature, ["Samsung", "LG", "Mobile  Origin"].join(NL), "prázdný a chybějící title se nepočítá");
  const { version, producers } = memory.state;
  memory.readProducers();
  memory.scan();
  assert.equal(memory.state.version, version, "beze změny filtru se nic nepřepočítává");
  assert.equal(memory.state.producers, producers);

  // Prvek mimo #producers nebo bez třídy producer značka není
  const stray = page.body.appendChild(new El("div", "parameterValue producer"));
  stray.attrs.title = "Sony";
  const otherValue = page.html.querySelector("#producers").appendChild(new El("div", "parameterValue"));
  otherValue.attrs.title = "Do 10 000 Kč";
  memory.readProducers();
  assert.equal(memory.state.version, version);

  page.setProducers(["Samsung", "LG", "TCL"]); // Alza filtr překreslila (jiná kategorie, dokreslení)
  memory.readProducers();
  assert.equal(memory.state.version, version + 1);
  assert.equal(memory.state.producers.length, 3);
  page.setProducers(null); // Stránka bez filtru
  memory.readProducers();
  assert.equal(memory.state.version, version + 2);
  assert.deepEqual(plain(memory.state.producers), []);
  assert.equal(memory.state.producersSignature, "");
});

test("č. 35: značka dlaždice podle filtru – tlačítko „Skrýt značku“, po dokreslení filtru se přepočítá", async () => {
  const { page, memory, actions, start, data } = loadListing();
  const glass = page.tile(1, "Tvrzené sklo AlzaGuard 2.5D pro Apple iPhone 16", { type: "Ochranné sklo" });
  const cover = page.tile(2, "Kryt na mobil Samsung Galaxy S24 Spigen Liquid Air", { type: "Kryt na mobil" });
  const book = page.tile(3, "Harry Potter Interaktivní sova", { type: "Hračka" });
  await start();
  assert.equal(actions(glass.item)[1].textContent, "Skrýt značku Tvrzené", "bez filtru odhad ze začátku názvu");
  page.setProducers(["AlzaGuard", "Apple", "Samsung", "Spigen"]);
  memory.scan(); // Jako po změně DOM (observer)
  assert.equal(actions(glass.item)[1].textContent, "Skrýt značku AlzaGuard");
  assert.equal(actions(cover.item)[1].textContent, "Skrýt značku Spigen", "č. 2: Samsung je značka zařízení");
  assert.equal(actions(book.item).length, 1, "filtr žádnou značku z názvu nezná – jen Skrýt");

  actions(cover.item)[1].click();
  await tick();
  assert.deepEqual(plain(data.alzaHiddenBrands.spigen).name, "Spigen");
  assert.equal(cover.item.getAttribute(memory.hiddenAttribute), "brand");
  assert.equal(glass.item.hasAttribute(memory.hiddenAttribute), false);
  // č. 2 (a): skrytí platí dál i bez filtru (jiná stránka, filtr ještě nedokreslený)
  page.setProducers(null);
  memory.scan();
  assert.equal(cover.item.getAttribute(memory.hiddenAttribute), "brand", "dřív se bez filtru přestala skrývat");
  assert.equal(actions(cover.item)[0].textContent, "Znovu ukazovat Spigen");
});

test("č. 17: značka se pro dlaždici počítá jednou – znovu jen po změně filtru, skrytých značek nebo názvu", async () => {
  const { page, memory, start, AlzaCore, chrome } = loadListing({ prepare: (prepared) => prepared.setProducers(["Samsung", "Honor", "Apple"]) });
  const tiles = [];
  for (let id = 1; id <= 40; id++) tiles.push(page.tile(id, `Samsung Galaxy A${id}`, { type: "Mobil" }));
  const carousel = page.body.appendChild(new El("div", "carousel"));
  page.tile(99, "Honor 400", { parent: carousel });
  await start();
  const counts = { brand: 0, hidden: 0, key: 0 };
  const original = { getBrandFromName: AlzaCore.getBrandFromName, getHiddenBrand: AlzaCore.getHiddenBrand, getBrandKey: AlzaCore.getBrandKey };
  AlzaCore.getBrandKey = function (...args) {
    counts.key++;
    return original.getBrandKey.apply(this, args);
  };
  AlzaCore.getBrandFromName = function (...args) {
    counts.brand++;
    return original.getBrandFromName.apply(this, args);
  };
  AlzaCore.getHiddenBrand = function (...args) {
    counts.hidden++;
    return original.getHiddenBrand.apply(this, args);
  };
  const reset = () => Object.assign(counts, { brand: 0, hidden: 0, key: 0 });

  // Změny, které se značkou nesouvisí (poznámky, hlídání, cílové ceny, prohlédnuto): nic se nepočítá
  await chrome.storage.local.set({ alzaNotes: { alza_cz_7: { text: "poznámka", at: 1 } } });
  await chrome.storage.local.set({ alzaWatchProducts: { alza_cz_8: { url: URL_OF(8), domain: "alza_cz", name: "x", since: 1 } } });
  await chrome.storage.local.set({ alzaTargets: { alza_cz_9: { price: 100, url: URL_OF(9), domain: "alza_cz" } } });
  assert.deepEqual(counts, { brand: 0, hidden: 0, key: 0 }, "dřív dvě určení značky na dlaždici při každé změně");
  assert.match(tiles[6].item.querySelector(".alza-price-tracker-memory").textContent, /poznámka/, "popis dlaždic se přitom přepočítal");

  // Skryté značky: jen skrytá značka, značka dlaždice ne; klíče značek filtru se nepočítají znovu
  await chrome.storage.local.set({ alzaHiddenBrands: { honor: { name: "Honor", at: 1 } } });
  assert.equal(counts.brand, 0);
  assert.equal(counts.hidden, 40, "jen dlaždice výpisu (karusel se neskrývá)");
  assert.ok(counts.key <= 45, `klíče: názvy uložených značek a odhad, ne ${counts.key} (40 dlaždic × 3 značky filtru × 2 dřív)`);
  reset();

  // Filtr se změnil: obojí znovu, klíče značek filtru jednou
  page.setProducers(["Samsung", "Honor", "Apple", "Xiaomi"]);
  memory.scan();
  assert.equal(counts.brand, 40);
  assert.equal(counts.hidden, 40);
  reset();
  memory.scan();
  memory.scan();
  assert.deepEqual(counts, { brand: 0, hidden: 0, key: 0 }, "průchod beze změny");

  // Alza dlaždici přepsala jiným produktem: jen ta jedna
  tiles[0].link.textContent = "Honor 400 Lite";
  tiles[0].image.attrs.alt = "Honor 400 Lite - Mobil";
  memory.scan();
  assert.equal(counts.brand, 1);
  assert.equal(counts.hidden, 1);
  assert.equal(tiles[0].item.getAttribute(memory.hiddenAttribute), "brand", "nový produkt je skryté značky Honor");
  Object.assign(AlzaCore, original);
});

// === č. 35: filtr „Jen hlídané“ – atribut dlaždice a průchod výpisu ===

test("č. 35: změna hlídání dlaždice změní atribut pro „Jen hlídané“ a dá vědět výpisu (AlzaUnitPrice.scheduleUpdate)", async () => {
  const storage = { alzaTargets: { alza_cz_3: { price: 5000, url: URL_OF(3), domain: "alza_cz" } } };
  const { page, memory, watchAction, chip, start, categoryUpdates, chrome } = loadListing({ storage });
  const tiles = [1, 2, 3].map((id) => page.tile(id, `Samsung Galaxy A${id}`));
  await start();
  const flags = () => tiles.map(({ item }) => item.hasAttribute(memory.watchedAttribute));
  assert.deepEqual(flags(), [false, false, true], "cílová cena se počítá jako hlídání");
  assert.equal(categoryUpdates.length, 1, "první průchod atribut nastavil");

  watchAction(tiles[0].item).click();
  await tick();
  assert.deepEqual(flags(), [true, false, true]);
  assert.equal(categoryUpdates.length, 2, "zapnutí hlídání");
  memory.scan();
  await chrome.storage.local.set({ alzaNotes: { alza_cz_2: { text: "poznámka", at: 1 } } });
  assert.equal(categoryUpdates.length, 2, "změna bez vlivu na hlídání výpis nebudí");
  chip(tiles[0].item).click();
  await tick();
  assert.deepEqual(flags(), [false, false, true]);
  assert.equal(categoryUpdates.length, 3, "vypnutí hlídání");
  // Hlídání z jiného místa (popup, hlídaný seznam, nákup)
  await chrome.storage.local.set({ alzaWatchLists: { "alza_cz|9": { domain: "alza_cz", name: "Elektro", products: { [URL_OF(2)]: {} } } } });
  assert.deepEqual(flags(), [false, true, true]);
  assert.equal(categoryUpdates.length, 4);
  await chrome.storage.local.set({ alzaTargets: {} });
  assert.deepEqual(flags(), [false, true, false]);
  assert.equal(categoryUpdates.length, 5);
});

test("č. 35: „Jen hlídané“ se skutečným výpisem – zvoneček na dlaždici hned změní, co filtr ukazuje", async () => {
  const { AlzaCore, context, chrome } = loadCore({ files: ["src/shared/store.js"] });
  vm.runInContext("AlzaStore.isWriter = true;", context);
  const page = createPage();
  Object.assign(context, {
    document: page.document,
    window: windowAt("/televize/18849604.htm"),
    MutationObserver: observerStub,
    Node: { ELEMENT_NODE: 1 },
    requestAnimationFrame: (callback) => (setTimeout(callback, 0), 0),
    AlzaIcons: iconsStub,
    AlzaPriceTracker: { createEl },
  });
  Object.assign(AlzaCore, { hasListingQuantityDiscount: () => false, extractPricesFromListingItem: () => ({ original: 20000 }) });
  vm.runInContext(read("src/category.js"), context, { filename: "src/category.js" });
  const category = vm.runInContext("AlzaUnitPrice", context);
  const tiles = [1, 2, 3, 4].map((id) => page.tile(id, `Samsung Galaxy A${id}`));
  vm.runInContext(read("src/content/texts.js"), context, { filename: "src/content/texts.js" });
  vm.runInContext(read("src/listing-memory.js"), context, { filename: "src/listing-memory.js" });
  const memory = vm.runInContext("AlzaListingMemory", context);
  assert.equal(category.watchedAttribute, memory.watchedAttribute, "výpis i paměť čtou stejný atribut");
  // Výpis: jen filtr (bez lišty a dočítání stránek – ty tu nejsou předmětem)
  Object.assign(category, { updateToolbar() {}, updateEnergyFetchBar() {}, autoLoadForFilter: async () => {}, loadHistories: async () => {}, getItemDiscount: () => ({ discount: null, quantity: false }) });
  Object.assign(category.state, { domainKey: "alza_cz", enabled: true, discountEnabled: true });
  category.state.filter.watched = true;
  let passes = 0;
  const update = category.update.bind(category);
  category.update = () => (passes++, update());
  memory.scan();
  await tick(20);
  const shown = () => tiles.map(({ item }) => !item.hasAttribute(category.filteredAttribute));
  category.update();
  assert.deepEqual(shown(), [false, false, false, false], "nic hlídaného");
  assert.deepEqual(plain(category.state.filterCounts), { shown: 0, total: 4 });

  passes = 0;
  tiles[1].item.querySelector(".alza-price-tracker-memory-action--icon").click();
  await tick(20);
  assert.equal(chrome.storage.local.data.alzaWatchProducts.alza_cz_2.url, URL_OF(2));
  assert.ok(passes >= 1, "změna atributu naplánovala průchod výpisu");
  assert.deepEqual(shown(), [false, true, false, false], "hlídaná dlaždice se ve filtru hned objeví");
  assert.deepEqual(plain(category.state.filterCounts), { shown: 1, total: 4 });

  tiles[1].item.querySelector(".alza-price-tracker-memory-watch").click();
  await tick(20);
  assert.deepEqual(shown(), [false, false, false, false], "a po vypnutí zmizí");
});

// === Položky nákupního seznamu: content/watch.js se skutečnými history.js a targets.js ===

function loadRows({ storage = {}, listId = "111" } = {}) {
  const { AlzaCore, context, chrome } = loadCore({ storage, files: ["src/shared/store.js", "src/content/texts.js"] });
  chrome.runtime.id = "test"; // AlzaCore.isContextAlive
  const page = createPage();
  const frames = new Map();
  const observers = [];
  const calls = { hideCard: 0, fit: 0 };
  Object.assign(context, {
    document: page.document,
    window: { ...windowAt("/Order1.htm"), addEventListener() {} },
    Node: { ELEMENT_NODE: 1 },
    AlzaIcons: iconsStub,
    MutationObserver: class {
      constructor(callback) {
        observers.push(callback);
      }
      observe() {}
      disconnect() {}
    },
  });
  // Selektory ze skutečného content.js (ať test nezastará), zbytek AlzaPriceTracker jen to, co zvoneček potřebuje
  const selectors = read("src/content.js").match(/\n {2}selectors: (\{\n[\s\S]*?\n {2}\}),\n/)[1];
  vm.runInContext(
    `AlzaStore.isWriter = true;
     var AlzaPriceTracker = {
       translations: AlzaPriceTrackerTexts,
       selectors: ${selectors},
       config: { watchBell: { right: 8, size: 16, tolerance: 4 } },
       state: { listId: null, uiLanguage: "cz", watchLists: {}, watchProducts: {}, purchases: {}, watchPurchases: true, itemWatchReady: false, watchIndex: null, watchIndexSource: null, itemData: new WeakMap(), historyTriggers: new WeakSet(), scheduledFrames: new Set(), targets: {} },
       getAlzaDomain: () => "alza_cz",
       getStorageData: (keys) => chrome.storage.local.get(keys),
       translate(key, ...params) { return AlzaCore.translateFrom(this.translations, this.state.uiLanguage, key, params); },
     };`,
    context
  );
  for (const file of ["src/content/history.js", "src/content/targets.js", "src/content/watch.js"]) vm.runInContext(read(file), context, { filename: file });
  const tracker = context.AlzaPriceTracker;
  tracker.state.listId = listId;
  Object.assign(tracker, {
    scheduleFrame: (key, task) => frames.set(key, task), // Snímek spouští test (runFrames)
    fitQuantityTotals: () => calls.fit++,
    hidePriceCard: () => calls.hideCard++,
  });
  const runFrames = () => {
    const tasks = [...frames.values()];
    frames.clear();
    tasks.forEach((task) => task());
  };
  // Řádek seznamu jako na alza.cz: odkaz na produkt a buňka ceny (prázdná = produkt se neprodává)
  const row = (id, name, { priced = true } = {}) => {
    const item = page.boxes.appendChild(new El("div"));
    item.attrs["data-testid"] = "shoppingListItem";
    const link = item.appendChild(new El("a"));
    link.attrs["data-testid"] = "shoppingListItem_name";
    link.attrs.href = `/produkt-d${id}.htm`;
    link.textContent = name;
    const price = item.appendChild(new El("div"));
    price.attrs["data-testid"] = "shoppingListItem_price";
    // Vykreslená cena (content.js displayAllPrices): data řádku + náš prvek s cenou
    if (priced) {
      tracker.state.itemData.set(item, { url: link.href, priceMap: { original: 1000 } });
      price.appendChild(new El("span", "alza-price-tracker-price")).textContent = "1 000 Kč";
    }
    return { item, link, price };
  };
  const marker = (item) => item.querySelector(".alza-price-tracker-watch-marker");
  const markers = (item) => item.querySelectorAll(".alza-price-tracker-watch-marker");
  // Start jako na stránce seznamu: načtení hlídaných seznamů a produktů, pak zvonečky
  const start = async () => {
    tracker.setupWatchBells();
    tracker.setupItemWatch();
    await tick();
    runFrames();
  };
  // Změna stránky (React překreslil řádky) – záznam, který observer nepovažuje za vlastní
  const mutate = (target = page.boxes, added = []) => observers.forEach((callback) => callback([{ type: "childList", target, addedNodes: added, removedNodes: [] }]));
  return { AlzaCore, context, chrome, tracker, page, row, marker, markers, start, runFrames, mutate, calls, data: chrome.storage.local.data };
}

const OWN = (id, name = "x") => ({ [`alza_cz_${id}`]: { url: URL_OF(id), domain: "alza_cz", name, since: Date.UTC(2026, 10, 12, 12) } });
const OTHER_LIST = (...ids) => ({ "alza_cz|9": { domain: "alza_cz", listId: "9", name: "Elektro", products: Object.fromEntries(ids.map((id) => [URL_OF(id), {}])) } });
const OPEN_LIST = (...ids) => ({ "alza_cz|111": { domain: "alza_cz", listId: "111", name: "Vánoce", products: Object.fromEntries(ids.map((id) => [URL_OF(id), {}])) } });

test("č. 35: zvoneček u položky seznamu – nehlídaná, samostatně, po nákupu, jen v jiném seznamu, v hlídaném otevřeném seznamu", async () => {
  const storage = {
    alzaWatchProducts: OWN(2, "Honor 400"),
    alzaPurchases: { alza_cz_3: { url: URL_OF(3), domain: "alza_cz", returnUntil: Date.now() + 5 * DAY } },
    alzaWatchLists: OTHER_LIST(4),
  };
  const { row, marker, start, calls } = loadRows({ storage });
  const off = row(1, "Xiaomi Redmi 15");
  const own = row(2, "Honor 400");
  const bought = row(3, "Apple iPhone 17");
  const listed = row(4, "Samsung Galaxy S26");
  assert.equal(marker(off.item), null, "před načtením hlídání nic");
  await start();

  const offBell = marker(off.item);
  assert.equal(offBell.tag, "button");
  assert.match(offBell.className, /watch-marker--off/);
  assert.equal(offBell.dataset.icon, "bell-outline");
  assert.equal(offBell.getAttribute("aria-label"), "Hlídat na pozadí: Xiaomi Redmi 15");
  assert.match(offBell.title, /^Hlídat na pozadí\nRozšíření bude cenu pravidelně kontrolovat/);

  const ownBell = marker(own.item);
  assert.match(ownBell.className, /watch-marker--on/);
  assert.equal(ownBell.dataset.icon, "bell");
  assert.equal(ownBell.getAttribute("aria-label"), "Nehlídat: Honor 400");
  assert.equal(ownBell.title, ["Hlídáte", "samostatně (od 12. 11.)", "Kliknutím hlídání vypnete"].join(NL));

  const boughtBell = marker(bought.item);
  assert.equal(boughtBell.tag, "button");
  assert.equal(boughtBell.dataset.icon, "bell");
  assert.equal(boughtBell.getAttribute("aria-label"), "Hlídat na pozadí: Apple iPhone 17");
  assert.match(boughtBell.title, /^Hlídáte\npo nákupu – do .*\nKliknutím zapnete hlídání na pozadí$/);

  const listMark = marker(listed.item);
  assert.equal(listMark.tag, "span", "hlídání jen přes jiný seznam se tu nevypíná");
  assert.equal(listMark.title, ["Hlídáte", "v seznamu Elektro", "Vypnete ho u seznamu (zvoneček v záložce)"].join(NL));
  // Zvoneček je v pruhu ikon u ceny (před ostatními ikonami) a nechá přeměřit sloupec součtu
  const indicators = off.price.querySelector(".alza-price-tracker-indicators");
  assert.equal(indicators.children[0], offBell);
  assert.equal(off.price.children[0], indicators, "pruh ikon na začátku buňky ceny");
  assert.ok(calls.fit >= 1);
});

test("č. 35: přepínání zvonečku položky seznamu – zapnout, vypnout, záznam jako z karty produktu", async () => {
  const { row, marker, markers, start, data, calls } = loadRows();
  const one = row(1, `Xiaomi Redmi 15 ${"y".repeat(400)}`);
  const two = row(2, "Honor 400");
  await start();
  const before = Date.now();
  const event = marker(one.item).click();
  assert.equal(event.prevented && event.stopped, true, "klik neotevře produkt ani historii");
  assert.equal(calls.hideCard, 1, "bublina zvonečku se zavře");
  await tick();
  const entry = data.alzaWatchProducts.alza_cz_1;
  assert.equal(entry.url, URL_OF(1));
  assert.equal(entry.domain, "alza_cz");
  assert.equal(entry.name.length, 300, "č. 16: název nejvýš 300 znaků");
  assert.equal(entry.image, null);
  assert.ok(entry.since >= before);
  assert.equal(markers(one.item).length, 1, "jeden zvoneček");
  assert.match(marker(one.item).className, /watch-marker--on/);
  assert.match(marker(two.item).className, /watch-marker--off/, "ostatní řádky beze změny");

  marker(one.item).click();
  await tick();
  assert.equal(data.alzaWatchProducts.alza_cz_1, undefined);
  assert.match(marker(one.item).className, /watch-marker--off/);
});

test("č. 16: zvoneček položky seznamu nepřijme klik vyvolaný skriptem stránky; po aktualizaci rozšíření klik nepohltí", async () => {
  const { row, marker, start, data, chrome } = loadRows({ storage: { alzaWatchProducts: OWN(2) } });
  const off = row(1, "Xiaomi Redmi 15");
  const own = row(2, "Honor 400");
  await start();
  for (const bell of [marker(off.item), marker(own.item)]) {
    const event = bell.click({ isTrusted: false });
    assert.equal(event.prevented, false);
    assert.equal(bell.disabled, false);
  }
  await tick();
  assert.deepEqual(Object.keys(data.alzaWatchProducts), ["alza_cz_2"], "skript stránky hlídání nepřidá ani nezruší");
  delete chrome.runtime.id; // Osiřelá stránka
  assert.equal(marker(off.item).click().prevented, false);
  await tick();
  assert.deepEqual(Object.keys(data.alzaWatchProducts), ["alza_cz_2"]);
});

test("č. 14: řádek bez ceny (produkt se neprodává) zvoneček má – hlídání jde zapnout i vypnout", async () => {
  const { row, marker, start, data, tracker } = loadRows({ storage: { alzaWatchProducts: OWN(1, "Honor 400") } });
  const unsold = row(1, "Honor 400", { priced: false });
  const unsoldOff = row(2, "Nokia G42", { priced: false });
  await start();
  assert.equal(tracker.getItemData(unsold.item), null, "data vykreslené ceny řádek nemá");
  const bell = marker(unsold.item);
  assert.ok(bell, "dřív žádný zvoneček – samostatné hlídání nešlo vypnout");
  assert.equal(bell.getAttribute("aria-label"), "Nehlídat: Honor 400");
  assert.match(marker(unsoldOff.item).className, /watch-marker--off/);
  assert.equal(unsold.price.textContent.trim(), "", "buňka ceny zůstává bez textu (neprodávaný produkt se dál nedotahuje)");
  bell.click();
  await tick();
  assert.equal(data.alzaWatchProducts.alza_cz_1, undefined);
  assert.match(marker(unsold.item).className, /watch-marker--off/);
  marker(unsoldOff.item).click();
  await tick();
  assert.equal(data.alzaWatchProducts.alza_cz_2.url, URL_OF(2));
  // Řádek bez odkazu na produkt nebo bez buňky ceny: nic (a žádná chyba)
  const broken = row(3, "Bez ceny", { priced: false });
  broken.price.remove();
  const noLink = row(4, "Bez odkazu", { priced: false });
  noLink.link.remove();
  assert.doesNotThrow(() => tracker.updateWatchMarkers());
  assert.equal(marker(broken.item), null);
  assert.equal(marker(noLink.item), null);
});

test("č. 14: řádek, který React vykreslil znovu, zvoneček dostane při změně stránky; řádky se zvonečkem se nepřekreslují", async () => {
  const { row, marker, start, mutate, runFrames, tracker } = loadRows({ storage: { alzaWatchProducts: OWN(1) } });
  const first = row(1, "Honor 400", { priced: false });
  await start();
  const kept = marker(first.item);
  // React přidal řádek a u jiného přepsal buňku ceny (zvoneček zmizel)
  const added = row(2, "Nokia G42", { priced: false });
  const rewritten = row(3, "Xiaomi Redmi 15");
  tracker.updateWatchMarker(rewritten.item);
  marker(rewritten.item).remove();
  assert.equal(marker(added.item), null);
  mutate(undefined, [added.item]);
  assert.equal(marker(added.item), null, "až v dalším snímku (sloučené změny)");
  runFrames();
  assert.ok(marker(added.item));
  assert.ok(marker(rewritten.item));
  assert.equal(marker(first.item), kept, "existující zvoneček zůstal (žádné překreslování při každé změně stránky)");
  // Vlastní změny (vložený zvoneček) průchod znovu nespouští
  mutate(marker(added.item).parentElement, [marker(added.item)]);
  let ran = 0;
  tracker.addMissingWatchMarkers = () => ran++;
  runFrames();
  assert.equal(ran, 0);
});

test("č. 14: v hlídaném otevřeném seznamu nehlídaná položka zvoneček nemá (ani po změnách stránky)", async () => {
  const storage = { alzaWatchLists: OPEN_LIST(1, 2), alzaWatchProducts: OWN(2, "Honor 400") };
  const { row, marker, start, mutate, runFrames } = loadRows({ storage });
  const inList = row(1, "Xiaomi Redmi 15");
  const ownToo = row(2, "Honor 400");
  await start();
  assert.equal(marker(inList.item), null, "seznam ji už hlídá – „Hlídat“ by mátlo");
  assert.equal(marker(ownToo.item).title, ["Hlídáte", "samostatně (od 12. 11.)", "Kliknutím vypnete samostatné hlídání (v seznamu se hlídá dál)"].join(NL), "č. 12: otevřený seznam hlídá dál");
  mutate(undefined, [inList.item]);
  runFrames();
  assert.equal(marker(inList.item), null);
});

test("č. 12: položka hlídaná samostatně i v jiném seznamu – zvoneček vypne samostatné hlídání, seznam hlídá dál", async () => {
  const storage = { alzaWatchProducts: OWN(1, "Honor 400"), alzaWatchLists: OTHER_LIST(1) };
  for (const lang of LANGUAGES) {
    const { row, marker, start, data, tracker } = loadRows({ storage });
    tracker.state.uiLanguage = lang;
    const item = row(1, "Honor 400");
    await start();
    const bell = marker(item.item);
    assert.equal(bell.tag, "button", `${lang}: dřív nešel kliknout`);
    assert.equal(bell.title.split(NL).at(-1), tracker.translate("watchMarkerStopOwn"), lang);
    assert.equal(bell.getAttribute("aria-label"), `${tracker.translate("productUnwatch")}: Honor 400`);
    if (lang === "cz") assert.equal(bell.title, ["Hlídáte", "samostatně (od 12. 11.)", "v seznamu Elektro", "Kliknutím vypnete samostatné hlídání (v seznamu se hlídá dál)"].join(NL));
    bell.click();
    await tick();
    assert.equal(data.alzaWatchProducts.alza_cz_1, undefined);
    assert.equal(Object.keys(data.alzaWatchLists["alza_cz|9"].products).length, 1, "hlídaný seznam beze změny");
    const mark = marker(item.item);
    assert.equal(mark.tag, "span");
    assert.equal(mark.title.split(NL).at(-1), tracker.translate("watchMarkerListOnly"));
  }
});

test("č. 15: směr přepnutí zvonečku se bere ze stavu při kliknutí, ne z doby vykreslení", async () => {
  const { row, marker, start, data, tracker, chrome } = loadRows();
  const item = row(1, "Honor 400");
  const reused = row(2, "Xiaomi Redmi 15");
  await start();
  // Zvoneček vykreslený jako „Hlídat“; hlídání mezitím zapnulo jiné okno a překreslení ještě neproběhlo
  const stale = marker(item.item);
  assert.match(stale.className, /watch-marker--off/);
  const update = tracker.updateWatchMarkers;
  tracker.updateWatchMarkers = () => {};
  await chrome.storage.local.set({ alzaWatchProducts: OWN(1, "Honor 400") });
  tracker.updateWatchMarkers = update;
  assert.equal(marker(item.item), stale, "starý zvoneček ještě na stránce");
  stale.click();
  await tick();
  assert.equal(data.alzaWatchProducts.alza_cz_1, undefined, "klik hlídání vypnul (dřív by ho „zapnul“ podruhé a nic se nestalo)");
  assert.match(marker(item.item).className, /watch-marker--off/);

  // React řádek použil pro jiný produkt: klik platí produktu, který řádek ukazuje teď
  await chrome.storage.local.set({ alzaWatchProducts: OWN(7, "Nokia G42") });
  const bell = marker(reused.item);
  assert.match(bell.className, /watch-marker--off/);
  reused.link.attrs.href = "/produkt-d7.htm";
  reused.link.textContent = "Nokia G42";
  bell.click();
  await tick();
  assert.equal(data.alzaWatchProducts.alza_cz_7, undefined, "produkt v řádku je hlídaný – klik hlídání vypne");
  assert.equal(data.alzaWatchProducts.alza_cz_2, undefined, "původní produkt řádku se nezačal hlídat");
});

test("č. 15: když se úložiště nezmění nebo zápis selže, zvoneček nezůstane vypnutý", async () => {
  const { row, marker, start, tracker, context, data } = loadRows({ storage: { alzaWatchProducts: OWN(1, "Honor 400") } });
  const item = row(1, "Honor 400");
  await start();
  const store = vm.runInContext("AlzaStore", context);
  const run = store.run.bind(store);

  // Mazání záznamu, který už neexistuje (smazalo ho jiné okno, stav stránky je ještě starý): úložiště se nezmění
  const first = marker(item.item);
  delete data.alzaWatchProducts.alza_cz_1; // Bez události storage.onChanged
  first.click();
  assert.equal(first.disabled, true, "během zápisu vypnutý");
  await tick();
  const second = marker(item.item);
  assert.notEqual(second, first, "zvoneček se překreslil podle dnešního stavu");
  assert.equal(second.disabled, false, "dřív zůstal vypnutý, dokud se úložiště nezměnilo");

  // Zápis selže
  const errors = [];
  context.console = { ...console, error: (...args) => errors.push(args.join(" ")) };
  store.run = async () => {
    throw new Error("test: služba na pozadí neodpověděla");
  };
  second.click();
  await tick();
  assert.equal(errors.length, 1);
  assert.equal(marker(item.item).disabled, false);
  assert.equal(marker(item.item).isConnected, true);
  store.run = run;

  // Druhý klik během zápisu nic dalšího nespustí
  let writes = 0;
  store.run = async (op) => (writes++, run(op));
  tracker.state.watchProducts = {};
  tracker.updateWatchMarkers();
  const bell = marker(item.item);
  bell.click();
  bell.click();
  await tick();
  assert.equal(writes, 1);
  store.run = run;
});

test("č. 18: fokus klávesnice zůstává na zvonečku položky seznamu i po překreslení", async () => {
  const { row, marker, start, page, chrome, tracker } = loadRows({ storage: { alzaWatchProducts: OWN(3, "Nokia G42"), alzaWatchLists: OTHER_LIST(3) } });
  const item = row(1, "Honor 400");
  const other = row(2, "Xiaomi Redmi 15");
  const both = row(3, "Nokia G42");
  await start();
  const { document } = page;
  const bell = marker(item.item);
  bell.focusBy(true);
  bell.click();
  await tick();
  assert.equal(bell.isConnected, false);
  assert.equal(document.activeElement, marker(item.item), "fokus na novém zvonečku (dřív spadl na stránku)");
  assert.match(marker(item.item).className, /watch-marker--on/);
  assert.equal(tracker.state.watchMarkerFocus, null);
  // Překreslení z jiného důvodu (změna hlídání jinde) fokus také drží
  await chrome.storage.local.set({ alzaWatchLists: {} });
  assert.equal(document.activeElement, marker(item.item));
  marker(other.item).click(); // Jiný řádek bez fokusu klávesnice fokus nepřebírá
  await tick();
  assert.equal(document.activeElement, marker(item.item));

  // Po vypnutí samostatného hlídání zbude jen značka „hlídá jiný seznam“ – fokus dostane ona
  await chrome.storage.local.set({ alzaWatchLists: OTHER_LIST(3) });
  marker(both.item).focusBy(true);
  marker(both.item).click();
  await tick();
  const mark = marker(both.item);
  assert.equal(mark.tag, "span");
  assert.equal(mark.tabIndex, -1);
  assert.equal(document.activeElement, mark);
});

test("č. 18: značka „hlídáno v jiném seznamu“ u položky má přístupný název (title bublina při najetí myší odebírá)", async () => {
  const lists = { ...OTHER_LIST(1, 2), "alza_cz|8": { domain: "alza_cz", listId: "8", name: "Vánoce", products: { [URL_OF(2)]: {} } } };
  for (const lang of LANGUAGES) {
    const { row, marker, start, tracker } = loadRows({ storage: { alzaWatchLists: lists } });
    tracker.state.uiLanguage = lang;
    const one = row(1, "Honor 400");
    const two = row(2, "Xiaomi Redmi 15");
    const off = row(3, "Nokia G42");
    await start();
    const title = tracker.translate("watchMarkerTitle");
    assert.equal(marker(one.item).getAttribute("role"), "img", lang);
    assert.equal(marker(one.item).getAttribute("aria-label"), `${title} – ${tracker.translate("watchReasonList", "Elektro")}`, lang);
    assert.equal(marker(two.item).getAttribute("aria-label"), `${title} – ${tracker.translate("watchReasonLists", "Elektro, Vánoce")}`, lang);
    assert.equal(marker(off.item).getAttribute("role"), null, "tlačítko roli obrázku nemá");
    // Bublina (price-card.js) title po dobu zobrazení odebere – název musí zůstat
    marker(one.item).removeAttribute("title");
    marker(one.item).title = "";
    assert.ok(marker(one.item).getAttribute("aria-label"));
    if (lang === "cz") assert.equal(marker(one.item).getAttribute("aria-label"), "Hlídáte – v seznamu Elektro");
  }
  assert.match(read("src/content/price-card.js"), /price\.removeAttribute\("title"\)/, "bublina title opravdu odebírá");
});
