// Audit 2026-11-20, stránky rozšíření a texty: titulek záložky prohlížeče podle pohledu i po změně jazyka (č. 24),
// záložka Skryté ve výpisech v nápovědě a mezera před čárkou (č. 25), dva maďarské texty (č. 26), řazení tabulek
// z klávesnice (č. 18), odkazy Ohodnotit podle obchodu (č. 35) a prosba o hodnocení, která se ve verzi pro Mac App
// Store neukazuje (rozhodnutí k pravidlu 5.6.1). Záložka Skryté ve výpisech má testy v options-hidden.test.js.
// Skutečné funkce stránek běží nad náhradou dokumentu – prvky jsou prosté objekty podle značek v HTML.
// Spuštění: node --test "tests/*.test.js"
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { loadCore } = require("./load-core");

const ROOT = path.resolve(__dirname, "..");
const LANGUAGES = ["cz", "sk", "hu", "en"];
// Konce řádků sjednotit – pracovní kopie na Windows (core.autocrlf) má CRLF, regexy počítají s LF
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n/g, "\n");
const optionsHtml = read("src/options/options.html");
const optionsScript = read("src/options/options.js");
const welcomeHtml = read("src/welcome/welcome.html");
const welcomeScript = read("src/welcome/welcome.js");
const HELP_FILES = { cz: "src/help/help.html", sk: "src/help/help-sk.html", hu: "src/help/help-hu.html", en: "src/help/help-en.html" };

// Funkce nejvyšší úrovně ze zdrojáku (končí „}“ na začátku řádku)
const functionSource = (script, name) => script.match(new RegExp(`\\n(?:async )?function ${name}\\([\\s\\S]*?\\n\\}\\n`))[0];
// Značka prvku s daným id (bez komentářů – zmínka v komentáři není prvek) a její atributy
const withoutComments = (html) => html.replace(/<!--[\s\S]*?-->/g, "");
const tagById = (html, id) => withoutComments(html).match(new RegExp(`<\\w+\\b[^>]*\\sid="${id}"[^>]*>`))?.[0] || "";
const attribute = (tag, name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1] ?? null;

const STORE_PAGES = { chrome: "chrome-extension://abc/", firefox: "moz-extension://abc/", safari: "safari-web-extension://abc/" };

// === Stránka nastavení: skutečné t, setText, applyStaticTexts, applyLanguage, showView a updatePageTitle ===
// Prvky s data-i18n jsou ty z options.html; <title> zapisuje do document.title jako v prohlížeči
function loadOptionsPage({ base = STORE_PAGES.chrome, browserLanguage = "cs-CZ" } = {}) {
  const { AlzaCore, chrome, context } = loadCore({ files: ["src/options/options-texts.js"] });
  chrome.runtime.getURL = (file) => `${base}${file}`;
  chrome.i18n.getUILanguage = () => browserLanguage;
  const document = { title: withoutComments(optionsHtml).match(/<title[^>]*>([^<]*)<\/title>/)[1], documentElement: { lang: "cs" } };
  const translated = [...withoutComments(optionsHtml).matchAll(/<(\w+)\b[^>]*?\sdata-i18n="([^"]+)"/g)].map(([, tag, key]) => {
    const element = { tagName: tag.toUpperCase(), dataset: { i18n: key }, text: "" };
    Object.defineProperty(element, "textContent", {
      get: () => element.text,
      set(value) {
        element.text = value;
        if (tag === "title") document.title = value;
      },
    });
    return element;
  });
  const rateTag = tagById(optionsHtml, "rateLink");
  const rateLink = { target: attribute(rateTag, "target"), rel: attribute(rateTag, "rel"), href: attribute(rateTag, "href") };
  document.querySelectorAll = (selector) => (selector === "[data-i18n]" ? translated : []);
  document.getElementById = (id) => (id === "rateLink" ? rateLink : null);
  const done = async () => {};
  Object.assign(context, {
    document,
    form: { hidden: false },
    dataViewBox: { hidden: false },
    OPTIONS_ICONS: {},
    renderNotificationTest() {},
    renderVersion() {},
    updateWipeButton() {},
    updatePanelTitle() {},
    renderProducts: done,
    renderLists: done,
    renderLog: done,
    renderErrorSummary: done,
    refreshStoredProducts: done,
  });
  const source = [
    optionsScript.match(/\nconst UI_LANGUAGES = \{[\s\S]*?\n\};\n/)[0],
    "let ui = UI_LANGUAGES[AlzaCore.getUiLanguage()];",
    'let currentView = "data";',
    ...["t", "setText", "applyStaticTexts", "applyLanguage", "showView", "updatePageTitle"].map((name) => functionSource(optionsScript, name)),
  ].join("\n");
  vm.runInContext(source, context, { filename: "src/options/options.js" });
  // Načtení stránky: statické texty v jazyce prohlížeče, pak pohled podle adresy (applyHash → showTab → showView)
  context.applyStaticTexts();
  context.showView("data");
  return { AlzaCore, context, document, rateLink, texts: vm.runInContext("OPTIONS_TEXTS", context) };
}

test("č. 24 – titulek záložky prohlížeče odpovídá pohledu i po načtení jiného jazyka, než má prohlížeč", () => {
  const page = loadOptionsPage({ browserLanguage: "cs-CZ" });
  const { texts, document, context } = page;
  assert.equal(document.title, texts.cz.pageTitleData, "po otevření je vidět pohled Moje data");
  // loadSettings: jazyk rozšíření je jiný než jazyk prohlížeče → applyLanguage přepíše statické texty
  context.applyLanguage({ uiLanguage: "en" });
  assert.equal(document.documentElement.lang, "en");
  assert.equal(document.title, texts.en.pageTitleData, "Moje data nesmí po změně jazyka hlásit „Settings“");
  context.showView("settings");
  assert.equal(document.title, texts.en.pageTitle);
  context.applyLanguage({ uiLanguage: "hu" });
  assert.equal(document.title, texts.hu.pageTitle, "změna jazyka v pohledu Nastavení");
  context.showView("data");
  assert.equal(document.title, texts.hu.pageTitleData);
  context.applyLanguage({ uiLanguage: "sk" });
  assert.equal(document.title, texts.sk.pageTitleData);
  // Všechny jazyky mají pro oba pohledy jiný titulek
  LANGUAGES.forEach((lang) => assert.notEqual(texts[lang].pageTitle, texts[lang].pageTitleData, lang));
  // <title> nesmí mít data-i18n – applyStaticTexts by ho přepsal bez ohledu na pohled. Text do spuštění skriptu je
  // český titulek ze slovníku (bez data-i18n ho už nehlídá options-i18n.test.js)
  assert.doesNotMatch(withoutComments(optionsHtml), /<title[^>]*\sdata-i18n/);
  assert.equal(withoutComments(optionsHtml).match(/<title>([^<]*)<\/title>/)?.[1], texts.cz.pageTitle);
  assert.match(functionSource(optionsScript, "applyLanguage"), /applyStaticTexts\(\);\n\s*updatePageTitle\(\);/);
});

// === č. 25: nápověda ===

test("č. 25 – nápověda jmenuje všechny záložky Mých dat ve stejném pořadí jako boční panel (4 jazyky)", () => {
  const { texts } = loadOptionsPage();
  // Pořadí záložek na stránce: tlačítka .tab[data-tab] a jejich popisky
  const tabKeys = [...optionsHtml.matchAll(/<button type="button" class="tab" role="tab"[^>]*data-tab="\w+">\s*<span data-i18n="(\w+)">/g)].map(([, key]) => key);
  assert.deepEqual(tabKeys, ["tabLists", "tabProducts", "tabOwned", "tabCodes", "tabHidden", "tabData"]);
  Object.entries(HELP_FILES).forEach(([lang, file]) => {
    const list = tabKeys.map((key) => texts[lang][key]).join(", ");
    assert.ok(read(file).includes(`<strong>${texts[lang].viewData}</strong> (${list})`), `${file}: „${texts[lang].viewData} (${list})“`);
  });
});

test("č. 25 – v nápovědě není mezera před čárkou", () => {
  Object.values(HELP_FILES).forEach((file) => {
    const found = read(file).match(/[^\s>] ,.{0,30}/g) || [];
    assert.deepEqual(found, [], file);
  });
});

// === č. 26: maďarské texty ===

test("č. 26 – maďarsky: hodnocení „({0})“ místo „itt: {0} segít“ a lhůta po nákupu bez přípony za tečkou data", () => {
  const { AlzaCore, context } = loadCore({ files: ["src/content/texts.js", "src/welcome/welcome-texts.js"] });
  const welcome = vm.runInContext("WELCOME_TEXTS", context);
  const content = vm.runInContext("AlzaPriceTrackerTexts", context);
  assert.equal(welcome.hu.newsRateText, "Egy rövid értékelés ({0}) segít másoknak megtalálni.");
  assert.equal(content.hu.watchReasonPurchase, "vásárlás után – eddig: {0} (elállási idő)");
  // Maďarské datum končí tečkou („11. 30.“) – přípona „-ig“ by za ní dala „11. 30.-ig“
  const until = Date.UTC(2026, 10, 30, 12);
  const date = AlzaCore.formatTextDate(until, "hu");
  assert.match(date, /\.$/, `maďarské datum končí tečkou: ${date}`);
  const [line] = AlzaCore.formatWatchReasons({ own: null, lists: [], purchaseUntil: until }, (key, ...params) => AlzaCore.fillTemplate(content.hu[key], params), "hu");
  assert.equal(line, `vásárlás után – eddig: ${date} (elállási idő)`);
  assert.doesNotMatch(line, /\.-/);
});

// === č. 18: záhlaví řaditelných tabulek z klávesnice ===

// Náhrada tabulky pro createSortableTable: záhlaví si pamatuje atributy a posluchače
function loadSortableTable() {
  const { context } = loadCore();
  const headers = [];
  const timers = [];
  const element = (tag) => {
    const node = { tag, attributes: {}, listeners: {}, className: "", textContent: "", title: "", tabIndex: -1, focused: 0 };
    node.setAttribute = (name, value) => (node.attributes[name] = value);
    node.addEventListener = (type, listener) => (node.listeners[type] = listener);
    node.focus = () => {
      node.focused += 1;
      document.activeElement = node;
    };
    return node;
  };
  const document = {
    body: { tag: "body" },
    activeElement: null,
    createElement: (tag) =>
      tag === "table" ? { createTHead: () => ({ insertRow: () => ({ appendChild: (th) => headers.push(th) }) }), headers } : element(tag),
    // Záhlaví ve stránce = záhlaví naposledy vložené tabulky (page.attach)
    querySelectorAll: (selector) => (selector === "th.sortable" ? document.attached.filter((th) => th.className.includes("sortable")) : []),
    attached: [],
  };
  Object.assign(context, { document, t: (key) => key, setTimeout: (callback) => timers.push(callback) });
  vm.runInContext(functionSource(optionsScript, "createSortableTable"), context, { filename: "src/options/options.js" });
  const page = { document, sorts: 0 };
  // Vykreslení jako na stránce: nová tabulka nahradí starou (fokus ze starého záhlaví spadne na <body>)
  page.render = (columns, view) => {
    headers.length = 0;
    context.createSortableTable(columns, view, () => (page.sorts += 1));
    if (document.attached.includes(document.activeElement)) document.activeElement = document.body;
    document.attached = [...headers];
    timers.splice(0).forEach((callback) => callback());
    return document.attached;
  };
  return page;
}

const keyEvent = (name, extra = {}) => {
  const event = { key: name, prevented: 0, stopped: 0, preventDefault: () => (event.prevented += 1), stopPropagation: () => (event.stopped += 1), ...extra };
  return event;
};

test("č. 18 – záhlaví tabulky jde řadit z klávesnice: pořadí tabulátoru, Enter a mezerník, aria-sort", () => {
  const page = loadSortableTable();
  const columns = [{ label: "colProduct", key: "name", text: true }, { label: "colHiddenAt", key: "at" }, { label: "" }];
  const view = { sort: "at", desc: true };
  let [name, at, actions] = page.render(columns, view);

  // Řaditelná záhlaví jsou v pořadí tabulátoru, sloupec s tlačítky ne; vzhled (třídy, šipka, bublina) se nemění
  assert.deepEqual([name.tabIndex, at.tabIndex, actions.tabIndex], [0, 0, -1]);
  assert.deepEqual([name.className, at.className, actions.className], ["sortable", "sortable sorted", ""]);
  assert.deepEqual([name.textContent, at.textContent], ["colProduct", "colHiddenAt ▼"]);
  assert.equal(name.title, "sortTitle");
  assert.deepEqual([name.attributes["aria-sort"], at.attributes["aria-sort"]], [undefined, "descending"]);
  assert.equal(actions.listeners.keydown, undefined);

  // Enter na jiném sloupci: text od A, mezerník stránku neposune a směr se čtečce řekne
  let event = keyEvent("Enter", { target: name });
  name.focus();
  name.listeners.keydown(event);
  assert.deepEqual({ ...view }, { sort: "name", desc: false, focus: 0 });
  assert.deepEqual([page.sorts, event.prevented], [1, 1]);
  [name, at] = page.render(columns, view);
  assert.deepEqual([name.attributes["aria-sort"], at.attributes["aria-sort"]], ["ascending", undefined]);
  assert.equal(page.document.activeElement, name, "fokus zůstal na záhlaví nové tabulky");
  assert.equal(view.focus, undefined, "jednorázové – další překreslení fokus nebere");

  // Mezerník na stejném sloupci obrátí směr
  event = keyEvent(" ", { target: name });
  name.listeners.keydown(event);
  assert.deepEqual({ ...view }, { sort: "name", desc: true, focus: 0 });
  assert.equal(event.prevented, 1);
  [name, at] = page.render(columns, view);
  assert.equal(name.attributes["aria-sort"], "descending");
  assert.equal(page.document.activeElement, name);

  // Jiné klávesy, klávesa s Ctrl / Alt / Cmd a klávesa z prvku uvnitř záhlaví neřadí
  [keyEvent("Tab", { target: at }), keyEvent("a", { target: at }), keyEvent("Enter", { target: at, ctrlKey: true }), keyEvent(" ", { target: at, altKey: true }), keyEvent("Enter", { target: {} })].forEach(
    (other) => {
      at.listeners.keydown(other);
      assert.equal(other.prevented, 0);
    }
  );
  assert.equal(page.sorts, 2);

  // Kliknutí myší řadí dál (čísla a data od největšího) a fokus nikam nepřesouvá
  page.document.activeElement = page.document.body;
  event = keyEvent(undefined);
  at.listeners.click(event);
  assert.deepEqual({ ...view }, { sort: "at", desc: true });
  assert.deepEqual([page.sorts, event.stopped], [3, 1]);
  [name, at] = page.render(columns, view);
  assert.deepEqual([name.focused, at.focused], [0, 0]);
});

test("č. 18 – po řazení z klávesnice se fokus nevrací, když mezitím odešel jinam", () => {
  const page = loadSortableTable();
  const columns = [{ label: "colProduct", key: "name", text: true }];
  const view = { sort: "name", desc: false };
  const [name] = page.render(columns, view);
  name.focus();
  name.listeners.keydown(keyEvent("Enter", { target: name }));
  // Uživatel mezitím přešel tabulátorem na jiný prvek stránky
  const elsewhere = { tag: "button" };
  page.document.attached = [];
  page.document.activeElement = elsewhere;
  const [next] = page.render(columns, view);
  assert.equal(next.focused, 0);
  assert.equal(page.document.activeElement, elsewhere);
});

test("č. 18 – rámeček fokusu záhlaví je uvnitř buňky a řazení nemění vzhled záhlaví", () => {
  const rule = optionsHtml.match(/th\.sortable:focus-visible \{([^}]*)\}/)?.[1] || "";
  assert.match(rule, /outline: 2px solid rgba\(38, 63, 106, 0\.35\);/, "stejný rámeček jako u tlačítek");
  assert.match(rule, /outline-offset: -2px;/);
  assert.doesNotMatch(optionsHtml, /th\.sortable:focus[^-]/, "jen :focus-visible – kliknutí myší rámeček neukáže");
});

// === č. 35 a rozhodnutí k App Storu: odkazy Ohodnotit ===

test("č. 35 – Ohodnotit v nastavení vede do obchodu podle prohlížeče a otevírá se v nové záložce (noopener)", () => {
  const tag = tagById(optionsHtml, "rateLink");
  assert.match(tag, /^<a\b/);
  assert.equal(attribute(tag, "target"), "_blank");
  assert.equal(attribute(tag, "rel"), "noopener");
  assert.equal(attribute(tag, "href"), null, "adresu dává jen AlzaCore.getReviewStore – pevná by v jiném obchodě vedla jinam");
  Object.entries(STORE_PAGES).forEach(([store, base]) => {
    const { AlzaCore, rateLink, texts } = loadOptionsPage({ base });
    assert.equal(rateLink.href, AlzaCore.reviewStores[store].url, store);
    assert.equal(rateLink.title, AlzaCore.fillTemplate(texts.cz.rateLinkTitle, [AlzaCore.reviewStores[store].name]), store);
    assert.deepEqual([rateLink.target, rateLink.rel], ["_blank", "noopener"], `${store}: skript target a rel nemění`);
  });
  // Odkaz v nastavení zůstává i ve verzi pro Mac App Store (uživatel ho otevírá sám)
  assert.match(loadOptionsPage({ base: STORE_PAGES.safari }).rateLink.href, /^https:\/\/apps\.apple\.com\//);
});

// Stránka novinek: skutečná renderNewsTexts nad prvky podle welcome.html
function loadNewsPage({ base, packageStore = null }) {
  const { AlzaCore, chrome, context } = loadCore({ files: ["src/welcome/welcome-texts.js"] });
  chrome.runtime.getURL = (file) => `${base}${file}`;
  AlzaCore.packageStore = packageStore;
  const fromTag = (id) => {
    const tag = tagById(welcomeHtml, id);
    assert.ok(tag, `#${id} je ve welcome.html`);
    return { id, hidden: /\shidden(?=[\s>])/.test(tag), target: attribute(tag, "target"), rel: attribute(tag, "rel"), href: attribute(tag, "href"), textContent: "", replaceChildren() {} };
  };
  const elements = Object.fromEntries(["newsLead", "newsReleases", "newsRate", "newsRateText", "newsRateLink"].map((id) => [id, fromTag(id)]));
  const icons = [];
  Object.assign(context, {
    document: { getElementById: (id) => elements[id], querySelector: (selector) => ({ selector }), createElement: () => ({ append() {} }) },
    AlzaIcons: { prepend: (element, icon) => icons.push([element.selector, icon]) },
    DICTIONARY_LANG: { cs: "cz" },
    uiLanguage: "cs",
    newsReleases: [],
    t: (key, ...params) => [key, ...params].join("|"),
  });
  vm.runInContext(functionSource(welcomeScript, "renderNewsTexts"), context, { filename: "src/welcome/welcome.js" });
  context.renderNewsTexts();
  return { AlzaCore, elements, icons };
}

test("č. 35 – Ohodnotit v novinkách vede do obchodu podle prohlížeče (Chrome, Firefox, balíček pro Edge)", () => {
  const tag = tagById(welcomeHtml, "newsRateLink");
  assert.match(tag, /^<a\b/);
  assert.equal(attribute(tag, "target"), "_blank");
  assert.equal(attribute(tag, "rel"), "noopener");
  assert.equal(attribute(tag, "href"), null, "adresu dává jen AlzaCore.getReviewStore");
  [
    ["chrome", { base: STORE_PAGES.chrome }],
    ["firefox", { base: STORE_PAGES.firefox }],
    ["edge", { base: STORE_PAGES.chrome, packageStore: "edge" }],
  ].forEach(([store, options]) => {
    const { AlzaCore, elements, icons } = loadNewsPage(options);
    const { newsRate, newsRateLink, newsRateText } = elements;
    assert.equal(newsRate.hidden, false, `${store}: prosba je vidět`);
    assert.equal(newsRateLink.href, AlzaCore.reviewStores[store].url, store);
    assert.deepEqual([newsRateLink.target, newsRateLink.rel], ["_blank", "noopener"], `${store}: skript target a rel nemění`);
    assert.equal(newsRateText.textContent, `newsRateText|${AlzaCore.reviewStores[store].name}`, store);
    assert.deepEqual(icons, [[".rate-star", "star"]]);
  });
});

// Pravidlo 5.6.1 App Storu nedovoluje vlastní výzvy k hodnocení – stránka novinek se po aktualizaci otevírá sama
test("Safari (Mac App Store): prosba o hodnocení na stránce novinek se neukáže, odkaz v nastavení zůstává", () => {
  // Ve stránce je prosba skrytá, dokud ji skript neukáže – ani při chybě skriptu není v Safari vidět
  const box = tagById(welcomeHtml, "newsRate");
  assert.match(box, /^<div class="rate" id="newsRate" hidden>$/);
  const boxContent = withoutComments(welcomeHtml).slice(withoutComments(welcomeHtml).indexOf(box));
  assert.ok(boxContent.indexOf('id="newsRateLink"') < boxContent.indexOf("</div>"), "tlačítko Ohodnotit je uvnitř skrývaného boxu");
  assert.ok(boxContent.indexOf('id="newsRateText"') < boxContent.indexOf("</div>"), "text prosby je uvnitř skrývaného boxu");
  // Atribut hidden box skryje, i když mu styl stránky nastavuje display
  assert.match(welcomeHtml, /<link rel="stylesheet" href="\.\.\/shared\/page\.css" \/>/);

  const { elements, icons } = loadNewsPage({ base: STORE_PAGES.safari });
  assert.equal(elements.newsRate.hidden, true);
  assert.equal(elements.newsRateLink.href, null, "bez adresy do App Storu");
  assert.equal(elements.newsRateText.textContent, "");
  assert.deepEqual(icons, []);
  // Zbytek stránky novinek se vykreslí i v Safari
  assert.equal(elements.newsLead.textContent, "newsLead|test");
});
