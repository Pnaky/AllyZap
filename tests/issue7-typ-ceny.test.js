// Issue #7: filtr „Typ ceny“ ve výpisu (Moje sleva, Cenová bomba, Super cena, AlzaPlus+, slevový kód…) a procento
// slevy v nadpisu boxu Super ceny a Cenové bomby. Jen z toho, co Alza na dlaždici ukazuje (třídy cenového boxu
// a kupónů ověřené na alza.cz 2026-12-09). category.js běží v izolovaném kontextu s jádrem nad napodobeným DOM
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { loadCore } = require("./load-core");
const { El, createPage, windowAt, observerStub } = require("./listing-dom");

const ROOT = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const plain = (value) => JSON.parse(JSON.stringify(value));

function loadCategory() {
  const { AlzaCore, context } = loadCore({ files: ["src/shared/store.js"] });
  const page = createPage();
  Object.assign(context, {
    document: page.document,
    window: windowAt("/notebooky/18842920.htm"),
    MutationObserver: observerStub,
    requestAnimationFrame: () => 0,
    AlzaIcons: { prepend: (element) => element },
  });
  vm.runInContext(read("src/category.js"), context, { filename: "src/category.js" });
  const category = vm.runInContext("AlzaUnitPrice", context);
  Object.assign(category.state, { domainKey: "alza_cz", discountEnabled: true });
  Object.assign(category, { loadHistories: async () => {}, getItemDiscount: () => ({ discount: null, quantity: false }) });
  return { AlzaCore, category, page };
}

const el = (tag, className, text) => {
  const element = new El(tag, className);
  if (text !== undefined) element.textContent = text;
  return element;
};

// Cenový box dlaždice jako na alza.cz: <span class="ads-pb …"><span class="ads-pb__header"><span>Cenová bomba</span></span>
// <span class="ads-pb__price-value">65 690,-</span><span class="ads-pb__original-price">Ušetříte 7 300,-</span></span>
function addBox(item, classes, { header = null, price = null, below = null, strike = null } = {}) {
  const box = item.appendChild(el("span", `ads-pb js-price-box ${classes} ads-pb--medium ads-pb--align-left`));
  if (header !== null) box.appendChild(el("span", "ads-pb__header")).appendChild(el("span", "", header));
  if (price !== null) box.appendChild(el("span", "ads-pb__price-value js-price-box__primary-price__value", price));
  if (strike !== null) box.appendChild(el("span", "ads-pb__original-price ads-pb__original-price--strike", strike));
  if (below !== null) box.appendChild(el("span", "ads-pb__original-price", below));
  return box;
}
const addCoupon = (item, type) => item.appendChild(el("div", `coupon-block coupon-block--${type}`));

test("typy ceny z tříd boxu a kupónů – jak je Alza ukazuje", () => {
  const { AlzaCore } = loadCore();
  const types = (classes, coupons = []) => plain(AlzaCore.getListingPriceTypes(classes.split(" "), coupons));
  assert.deepEqual(types("ads-pb ads-pb--benefit"), ["benefit"], "Benefit Sleva -24 %");
  assert.deepEqual(types("ads-pb ads-pb--discount ads-pb--benefit"), ["benefit"], "Benefit s přeškrtnutou cenou není Zlevněno");
  assert.deepEqual(types("ads-pb ads-pb--discount ads-pb--basic"), ["discount"], "Zlevněno");
  assert.deepEqual(types("ads-pb ads-pb--price-bomb ads-pb--basic"), ["bomb"]);
  assert.deepEqual(types("ads-pb ads-pb--super-price ads-pb--basic", ["discountcode"]), ["super", "code"]);
  assert.deepEqual(types("ads-pb ads-pb--alza-plus ads-pb--basic"), ["alzaplus"], "člen A+: Benefit sleva na kartě není");
  assert.deepEqual(types("ads-pb ads-pb--basic", ["applus", "cashback", "scrappage"]), ["alzaplus", "cashback"], "výkup není typ ceny");
  assert.deepEqual(types("ads-pb ads-pb--black-friday"), ["blackfriday"]);
  assert.deepEqual(types("ads-pb ads-pb--new ads-pb--basic"), [], "Novinka není sleva");
  assert.deepEqual(plain(AlzaCore.getListingPriceTypes(null, null)), []);
});

test("procento z „Ušetříte“ proti ceně před slevou", () => {
  const { AlzaCore } = loadCore();
  assert.equal(AlzaCore.getSavePercent(65690, 7300), 10);
  assert.equal(AlzaCore.getSavePercent(12190, 2000), 14);
  assert.equal(AlzaCore.getSavePercent(36990, 3000), 8);
  assert.equal(AlzaCore.getSavePercent(1000, 0), null);
  assert.equal(AlzaCore.getSavePercent(NaN, 100), null);
  assert.equal(AlzaCore.getSavePercent(100000, 100), null, "pod 0,5 % nic");
});

test("filtr „Typ ceny“: počty pro zaškrtávátka, stačí kterýkoli typ, se slevou se kombinuje", () => {
  const { category, page } = loadCategory();
  const bomb = page.tile(1, "Lenovo V15");
  addBox(bomb.item, "ads-pb--price-bomb ads-pb--basic", { header: "Cenová bomba", price: "12 190,-", below: "Ušetříte 2 000,-" });
  addCoupon(bomb.item, "discountcode");
  const benefit = page.tile(2, "Acer Nitro");
  addBox(benefit.item, "ads-pb--discount ads-pb--benefit", { header: "Benefit Sleva -1 %", price: "27 029,-", strike: "27 363,-" });
  const plainTile = page.tile(3, "MacBook Pro");
  addBox(plainTile.item, "ads-pb--basic", { price: "31 990,-" });
  const hidden = page.tile(4, "HP 255");
  addBox(hidden.item, "ads-pb--benefit", { header: "Benefit Sleva -5 %", price: "9 990,-" });
  hidden.item.setAttribute(category.memoryHiddenAttribute, "product");
  const shown = () => [bomb, benefit, plainTile, hidden].map(({ item }) => !item.hasAttribute(category.filteredAttribute));

  category.applyFilter();
  assert.deepEqual(plain(category.state.typeCounts), { bomb: 1, code: 1, benefit: 1 }, "skrytý uživatelem se nepočítá");
  assert.equal(category.isFilterActive(), false);
  assert.deepEqual(shown(), [true, true, true, true]);

  category.state.filter.types = ["benefit", "bomb"];
  assert.equal(category.isFilterActive(), true);
  category.applyFilter();
  assert.deepEqual(shown(), [true, true, false, true]);
  assert.deepEqual(plain(category.state.filterCounts), { shown: 2, total: 3 });

  // Sleva aspoň 10 %: jen dlaždice, kde ji filtr spočítal (tady Cenová bomba)
  category.getItemDiscount = (item) => ({ discount: item.attrs["data-id"] === "1" ? { percent: 14, coupon: false } : null, quantity: false });
  category.state.filter.min = 10;
  category.applyFilter();
  assert.deepEqual(shown(), [true, false, false, false]);

  category.state.filter.min = 0;
  category.state.filter.types = [];
  category.applyFilter();
  assert.deepEqual(shown(), [true, true, true, true], "bez typů a slevy filtr nic neskrývá");
  assert.equal(Object.hasOwn(category.state.filter, "coupon"), false, "„Jen s kupónem“ nahradily typy AlzaPlus+ a Slevový kód");
});

test("zaškrtávátka „Typ ceny“: jen typy výpisu s počtem, zaškrtnutý zůstává i bez produktů", async () => {
  const { category, page } = loadCategory();
  const bomb = page.tile(1, "Lenovo V15");
  addBox(bomb.item, "ads-pb--price-bomb ads-pb--basic", { header: "Cenová bomba", price: "12 190,-", below: "Ušetříte 2 000,-" });
  category.createToolbar();
  const { discount } = category.state.ui;
  const check = (type) => discount.querySelector(`.alza-price-tracker-price-type-${type}`);
  const visible = () => ["benefit", "bomb", "super", "code"].filter((type) => !check(type).classList.contains("alza-price-tracker-hidden"));

  category.applyFilter();
  category.updatePriceTypeChecks(discount, false);
  assert.deepEqual(visible(), ["bomb"]);
  assert.equal(check("bomb").querySelector("span").textContent, "Cenová bomba");
  assert.equal(check("bomb").querySelector(".alza-price-tracker-price-type-count").textContent, "(1)");
  assert.equal(discount.querySelector(".alza-price-tracker-unit-toolbar-types-name").textContent, "Typ ceny");
  assert.equal(discount.querySelector(".alza-price-tracker-unit-toolbar-coupon"), null, "„Jen s kupónem“ už není");

  // Zaškrtnutí přes zaškrtávátko; typ, který výpis přestal mít, zůstane vidět, ať jde odškrtnout
  category.update = () => {};
  category.autoLoadForFilter = async () => {};
  const input = check("bomb").querySelector("input");
  input.checked = true;
  input.listeners.change.forEach((handler) => handler());
  assert.deepEqual(plain(category.state.filter.types), ["bomb"]);
  bomb.item.remove();
  category.applyFilter();
  category.updatePriceTypeChecks(discount, false);
  assert.deepEqual(visible(), ["bomb"]);
  assert.equal(check("bomb").querySelector(".alza-price-tracker-price-type-count").textContent, "(0)");

  await category.setPriceType("bomb", false);
  category.applyFilter();
  category.updatePriceTypeChecks(discount, false);
  assert.deepEqual(visible(), []);
  assert.equal(discount.querySelector(".alza-price-tracker-unit-toolbar-types").classList.contains("alza-price-tracker-hidden"), true);
});

test("procento slevy v nadpisu Super ceny a Cenové bomby – jednou, s vysvětlením, pryč se změnou boxu", () => {
  const { category, page } = loadCategory();
  const bomb = page.tile(1, "Notebook");
  const box = addBox(bomb.item, "ads-pb--price-bomb ads-pb--basic", { header: "Cenová bomba", price: "65 690,-", below: "Ušetříte 7 300,-" });
  const member = page.tile(2, "AlzaPower X550");
  addBox(member.item, "ads-pb--super-price ads-pb--alza-plus", { header: "-30 % S ALZAPLUS+", price: "378,-", below: "Bez členství: 540,-" });
  const benefit = page.tile(3, "Acer");
  addBox(benefit.item, "ads-pb--benefit", { header: "Benefit Sleva -1 %", price: "27 029,-" });

  [bomb, member, benefit].forEach(({ item }) => category.updateSavePercent(item));
  const percent = (item) => item.querySelector(`.${category.savePercentClass}`);
  assert.equal(percent(bomb.item).textContent, " -10 %");
  assert.equal(box.querySelector(".ads-pb__header").textContent, "Cenová bomba -10 %");
  assert.match(percent(bomb.item).title, /^AllyZap: .*7\s300.*72\s990/);
  assert.equal(percent(member.item), null, "„Bez členství“ u AlzaPlus+ není úspora");
  assert.equal(percent(benefit.item), null, "Benefit má procento od Alzy");

  category.updateSavePercent(bomb.item);
  assert.equal(bomb.item.querySelectorAll(`.${category.savePercentClass}`).length, 1, "opakovaný průchod nepřidá druhé");

  box.className = "ads-pb js-price-box ads-pb--basic"; // Akce skončila
  category.updateSavePercent(bomb.item);
  assert.equal(percent(bomb.item), null);

  // Ukládání cen z výpisu nadpis s procentem čte stejně (typ akční ceny se nemění)
  box.className = "ads-pb js-price-box ads-pb--price-bomb ads-pb--basic";
  category.updateSavePercent(bomb.item);
  const { AlzaCore } = loadCore();
  assert.equal(AlzaCore.processSpecialPrice(65690, box.querySelector(".ads-pb__header").textContent.toLowerCase(), null, null).special, 65690);
});

test("stav filtru: výsledek v textu, vysvětlení v ikonce (i), počty s oddělovačem tisíců", () => {
  const { category } = loadCategory();
  category.createToolbar();
  const { status } = category.state.ui;
  const parts = category.getStatusParts({ loading: false, failed: false, active: false, filterActive: true, counts: { shown: 2, total: 24 }, loaded: 24, total: 4116, hasMore: true, small: false, energyListing: false });
  category.updateStatus(status, parts);
  assert.equal(status.children[0].textContent, "Vyhovuje 2 z 24 načtených");
  assert.equal(status.children[1].title, "Výpis má 4 116 produktů. Pro výběr ze všech zužte výpis filtry Alzy (do 500 produktů).");
  assert.equal(status.children[1].classList.contains("alza-price-tracker-hidden"), false);

  // Celý načtený výpis: jen výsledek, ikonka skrytá; opakovaný průchod prvky nepřidává
  category.updateStatus(status, [["filterStatus", 2, 24]]);
  assert.equal(status.children.length, 2);
  assert.equal(status.textContent, "Vyhovuje 2 z 24i");
  assert.equal(status.children[1].classList.contains("alza-price-tracker-hidden"), true);
  category.updateStatus(status, [["sortDone", 3000]]);
  assert.equal(status.children[0].textContent, "Seřazeno 3 000 produktů podle skutečné ceny za jednotku");
});

test("texty filtru „Typ ceny“ a procenta ve všech jazycích", () => {
  const { AlzaCore, category } = loadCategory();
  for (const lang of ["cz", "sk", "hu", "en"]) {
    const texts = category.translations[lang];
    for (const key of ["priceTypes", "priceTypesHint", "savePercent", "savePercentHint"]) assert.ok(texts[key], `${lang}.${key}`);
    for (const type of AlzaCore.listingPriceTypes) {
      assert.ok(texts[`priceType_${type}`], `${lang}.priceType_${type}`);
      assert.ok(texts[`priceTypeHint_${type}`], `${lang}.priceTypeHint_${type}`);
    }
    assert.equal(texts.couponOnly, undefined, lang);
  }
});
