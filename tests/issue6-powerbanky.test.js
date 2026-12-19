// Issue #6 (powerbanky za jednotku): nabíjecí stanice ve výpisu powerbanek dostane cenu za 1000 mAh přes 3,6 V
// (a naopak powerbanka ve výpisu stanic cenu za Wh) a řadí se s ostatními, ne za nimi. category.js je content
// script – načte se do izolovaného kontextu s jádrem a s náhradou jen těch volání DOM, která průchod potřebuje
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { loadCore } = require("./load-core");

const ROOT = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(ROOT, "src/category.js"), "utf8");
const editor = fs.readFileSync(path.join(ROOT, "src/content/unit-editor.js"), "utf8");

class Node {
  constructor(className = "") {
    Object.assign(this, { className, children: [], text: "", title: "", attributes: {}, listeners: {} });
  }
  get classList() {
    return {
      add: (name) => (this.className = `${this.className} ${name}`.trim()),
      contains: (name) => this.className.split(" ").includes(name),
    };
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  addEventListener(type, handler) {
    (this.listeners[type] ||= []).push(handler);
  }
  // Klik uživatele (isTrusted) – AlzaCore.onTrustedClick
  click() {
    const event = { isTrusted: true, preventDefault() {}, stopPropagation() {} };
    (this.listeners.click || []).forEach((handler) => handler(event));
  }
  appendChild(child) {
    this.children.push(child);
    child.parent = this;
    return child;
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this);
  }
  get textContent() {
    return this.text + this.children.map((child) => child.textContent).join("");
  }
  set textContent(value) {
    this.text = String(value);
  }
}

// Dlaždice výpisu: název (odkaz na produkt d1, d2…), popisek, cenový box (kotva štítku) a cena k zaplacení;
// from – jen cena „od …“ (množstevní sleva)
let tileId = 0;
function createTile(name, description, price, { from = false } = {}) {
  const anchor = new Node("price__price-box-wrapper");
  const texts = { "a.name": name, ".Description": description };
  const href = `/produkt-d${++tileId}.htm`;
  return {
    price,
    from,
    anchor,
    key: `alza_cz_${tileId}`,
    querySelector(selector) {
      if (selector in texts) return { textContent: texts[selector], getAttribute: (attribute) => (attribute === "href" ? href : null) };
      if (selector.includes(".ads-pb__price-value")) return { textContent: `${price},-` };
      if (selector === ".price__price-box-wrapper") return anchor;
      if (selector === ".alza-price-tracker-param-price") return anchor.children[0] || null;
      return null;
    },
    label() {
      return anchor.children[0]?.children[0] || null;
    },
  };
}

function loadCategory(tiles) {
  const { AlzaCore, context } = loadCore();
  const document = {
    querySelector: () => null,
    querySelectorAll: (selector) => (selector === ".browsingitem" ? tiles : []),
    createElement: (tag) => Object.assign(new Node(), { tag }),
    documentElement: { toggleAttribute() {} },
  };
  let scheduled = 0;
  Object.assign(context, {
    document,
    window: { location: { hostname: "www.alza.cz", origin: "https://www.alza.cz", hash: "", pathname: "/levne-powerbanky/18854166.htm" } },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    requestAnimationFrame: () => (scheduled++, 0),
  });
  vm.runInContext(editor, context, { filename: "src/content/unit-editor.js" });
  vm.runInContext(source, context, { filename: "src/category.js" });
  const category = vm.runInContext("AlzaUnitPrice", context);
  AlzaCore.hasListingQuantityDiscount = (item) => item.from;
  AlzaCore.extractPricesFromListingItem = (item) => ({ original: item.price });
  Object.assign(category.state, { enabled: true, unitEnabled: true, unitPriceOn: true, domainKey: "alza_cz", lang: "cz" });
  for (const name of ["applyFilter", "updateToolbar", "updateEnergyFetchBar"]) category[name] = () => {};
  const unitEditor = vm.runInContext("AlzaUnitEditor", context);
  return { category, scheduled: () => scheduled, unitEditor, AlzaCore };
}

const clean = (text) => text.replace(/\s/g, " ");

test("issue #6: stanice ve výpisu powerbanek v Kč/1000 mAh přes 3,6 V a řazení v jedné skupině", () => {
  const station = createTile("Anker SOLIX C300X DC + PS60", "Nabíjecí stanice - baterie LiFePo4 o kapacitě 288 Wh, nabíjecí výkon ze sítě 330 W", 6730);
  const tiles = [
    createTile("Swissten 20000mAh", "Powerbanka 20000 mAh - celkový výkon 20 W", 1000),
    createTile("AlzaPower Onyx Gen2 10000mAh Power Delivery (22,5W) černá", "Powerbanka - s podporou rychlonabíjení, 2× USB-C a 1× USB-A", 399),
    station,
  ];
  const { category, scheduled } = loadCategory(tiles);

  // První průchod: jednotka většiny ještě není známá – stanice v Kč/Wh, průchod si vyžádá další
  category.update();
  assert.equal(clean(station.label().textContent), "23,37 Kč/Wh");
  assert.equal(category.state.batteryUnit, "1000 mAh");
  assert.equal(scheduled(), 1);

  // Další průchod: stanice v jednotce většiny, výpočet v tooltipu
  category.update();
  assert.equal(clean(station.label().textContent), "84,13 Kč/1000 mAh");
  assert.match(clean(station.label().title), /6 730 Kč \/ 80 000 mAh \(288 Wh při 3,6 V\) = 84,13 Kč\/1000 mAh/);
  assert.equal(station.anchor.children.length, 1, "starý štítek pryč");
  assert.equal(clean(tiles[1].label().textContent), "39,90 Kč/1000 mAh", "AlzaPower s kapacitou jen v názvu");
  assert.equal(scheduled(), 1, "jednotka se nezměnila – žádný další průchod");

  // Řazení: všechny ve skupině powerbanek a stanic, pořadí podle ceny za kapacitu
  const keys = tiles.map((tile) => category.state.rendered.get(tile).sortKey);
  assert.deepEqual(new Set(keys.map((key) => key.suffix)), new Set(["battery"]));
  const order = [...tiles].sort((a, b) => category.state.rendered.get(a).sortKey.value - category.state.rendered.get(b).sortKey.value);
  assert.deepEqual(order, [tiles[1], tiles[0], station]);
});

test("issue #6: powerbanka ve výpisu nabíjecích stanic v Kč/Wh", () => {
  const powerBank = createTile("Swissten 20000mAh", "Powerbanka 20000 mAh - celkový výkon 20 W", 1000);
  const tiles = [
    createTile("Anker SOLIX C300X", "Nabíjecí stanice - baterie LiFePo4 o kapacitě 288 Wh", 6730),
    createTile("EcoFlow RIVER 3", "Nabíjecí stanice - baterie LiFePO4 245 Wh, výkon 300 W", 4990),
    powerBank,
  ];
  const { category } = loadCategory(tiles);
  category.update();
  category.update();
  assert.equal(category.state.batteryUnit, "Wh");
  assert.equal(clean(powerBank.label().textContent), "13,89 Kč/Wh");
  assert.match(clean(powerBank.label().title), /1 000 Kč \/ 72 Wh \(20 000 mAh při 3,6 V\)/);
});

test("issue #6 (2. kolo): sada s poznámkou, cena „od …“ i v řazení, baterie 12 V přes Wh", () => {
  const set = createTile("AlzaPower Travel Buddy US bílá", "Set - obsahuje powerbanku (Li-pol, 20 000 mAh (75 Wh), displej), nabíječku (GaN, 65 W)", 990);
  const from = createTile("AlzaPower Parade 20000mAh Power Delivery (22,5W) černá", "Powerbanka - s podporou rychlonabíjení QC 3.0 + PD 3.0", 727, { from: true });
  const tool = createTile("BLACK+DECKER USB baterie 12V (1,5 Ah)", "Powerbanka 1,5 Ah - 1 výstup: 1× USB-A", 449);
  const tiles = [createTile("Swissten 20000mAh", "Powerbanka 20000 mAh - celkový výkon 20 W", 1000), set, from, tool];
  const { category } = loadCategory(tiles);
  category.update();
  category.update();

  assert.equal(clean(set.label().textContent), "49,50 Kč/1000 mAh");
  assert.match(clean(set.label().title), /Cena za celou sadu/);
  assert.equal(clean(from.label().textContent), "od 36,35 Kč/1000 mAh");
  // clean() mění i konec řádku tooltipu na mezeru
  assert.match(clean(from.label().title), /727 Kč \/ 20 000 mAh = 36,35 Kč\/1000 mAh Cena „od …“ je cena za kus při množstevní slevě/);
  assert.equal(clean(tool.label().textContent), "89,80 Kč/1000 mAh");
  assert.match(clean(tool.label().title), /449 Kč \/ 5 000 mAh \(1,5 Ah při 12 V\) = 89,80 Kč\/1000 mAh/);

  // Všechny v jedné skupině řazení; cena „od …“ se řadí podle sebe
  const keys = tiles.map((tile) => category.state.rendered.get(tile).sortKey);
  assert.deepEqual(new Set(keys.map((key) => key.suffix)), new Set(["battery"]));
  const order = [...tiles].sort((a, b) => category.state.rendered.get(a).sortKey.value - category.state.rendered.get(b).sortKey.value);
  assert.deepEqual(order, [from, set, tiles[0], tool]);
});

// Issue #6 (3. kolo): ruční kapacita – štítek ze zadané kapacity se značkou „ručně“, dlaždice bez údaje ve výpisu,
// kde ho má většina, dostane „+ doplnit kapacitu“, klik na štítek otevře dialog s údaji produktu
test("issue #6 (3. kolo): ruční kapacita přepíše údaj z popisku, „+ doplnit kapacitu“ jen ve výpisu, kde ji má většina", () => {
  const pump = createTile("Paddleboardguru PBG X 4000", "Akumulátor - přenosná baterie a powerbanka k elektrickým pumpám, kapacita 4 000 mAh, výstup v podobě autozásuvky 12 V", 1816);
  const unknown = createTile("Neznámá baterie", "Příslušenství - bez kapacity", 500);
  const tiles = [createTile("Swissten 20000mAh", "Powerbanka 20000 mAh - celkový výkon 20 W", 1000), pump, unknown];
  const { category, unitEditor } = loadCategory(tiles);
  const opened = [];
  unitEditor.open = (options) => opened.push(options);
  category.update();
  category.update();

  // Akumulátor-powerbanka přes 12 V z popisku: 48 Wh = 13 333 mAh
  assert.equal(clean(pump.label().textContent), "136 Kč/1000 mAh");
  assert.match(clean(pump.label().title), /13 333 mAh \(4 000 mAh při 12 V\).*Kliknutím kapacitu upravíte\./);
  // Výpis powerbanek: dlaždice bez kapacity dostane odkaz, klik otevře dialog druhu battery
  const add = unknown.anchor.children[0];
  assert.equal(add.className, "alza-price-tracker-param-price alza-price-tracker-param-price--add");
  assert.equal(add.children[0].textContent, "+ doplnit kapacitu");
  add.children[0].click();
  assert.equal(opened.length, 1);
  assert.deepEqual(
    { key: opened[0].key, family: opened[0].family, price: opened[0].price, url: opened[0].url, entry: opened[0].entry },
    { key: unknown.key, family: "battery", price: 500, url: `https://www.alza.cz/produkt-d${unknown.key.split("_").pop()}.htm`, entry: null }
  );

  // Ručně zadané 11,1 V: 44,4 Wh = 12 333 mAh, značka „ručně“, klik na štítek otevře dialog s uloženým údajem
  const entry = { amount: 4000, unit: "mAh", voltage: 11.1, url: "https://www.alza.cz/x", domain: "alza_cz", name: "Paddleboardguru", at: 1 };
  category.state.overrides = { [pump.key]: entry, [unknown.key]: { amount: 5, unit: "Ah", url: "https://www.alza.cz/y", domain: "alza_cz", at: 1 } };
  category.update();
  assert.equal(clean(pump.label().textContent), "147 Kč/1000 mAhručně");
  assert.match(clean(pump.label().title), /12 333 mAh \(4 000 mAh při 11,1 V\).*Kapacitu jste zadali ručně/);
  assert.equal(clean(unknown.label().textContent), "100 Kč/1000 mAhručně", "5 Ah bez napětí = 5 000 mAh");
  pump.label().click();
  assert.equal(opened.at(-1).entry, entry);
  assert.equal(opened.at(-1).auto.amount, 4000, "výchozí údaj z Alzy pro tlačítko Vrátit");
  // Řadí se podle ruční kapacity se všemi powerbankami
  assert.deepEqual(new Set(tiles.map((tile) => category.state.rendered.get(tile).sortKey.suffix)), new Set(["battery"]));
});

test("issue #6 (3. kolo): odkaz „+ doplnit“ se neukáže, když údaj nemá aspoň polovina výpisu", () => {
  const tiles = [
    createTile("Swissten 20000mAh", "Powerbanka 20000 mAh - celkový výkon 20 W", 1000),
    createTile("Kabel", "Kabel - USB-C", 100),
    createTile("Nabíječka", "Nabíječka - 65 W", 600),
  ];
  const { category } = loadCategory(tiles);
  category.update();
  category.update();
  assert.equal(category.state.listFamily, null);
  assert.equal(tiles[1].anchor.children.length, 0);
});
