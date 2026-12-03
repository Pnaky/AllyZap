// Záložka „Skryté ve výpisech“ (src/options/options-hidden.js): přehled skrytých značek a produktů s tlačítkem
// Znovu ukazovat. Skript běží nad náhradou stránky – prvky jsou prosté objekty, tabulka si pamatuje řádky a buňky,
// AlzaStore.run zapisuje do úložiště v paměti (jeho změna tabulku překreslí jako v prohlížeči). sortItems a
// nameFromUrl jsou skutečné funkce z options.js. Fokus klávesnice: focus() prvku ho zapíše do document.activeElement.
// Spuštění: node --test "tests/*.test.js"
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { loadCore } = require("./load-core");

const ROOT = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n/g, "\n");
const DAY = 86400e3;
const now = Date.UTC(2026, 10, 16, 12);
const day = (daysAgo) => new Date(now - daysAgo * DAY).toISOString().slice(0, 10);

async function loadHiddenPage(storage = {}) {
  const { chrome, context } = loadCore({ storage });
  const elements = {};
  const document = { activeElement: null };
  const focusable = (node) =>
    Object.assign(node, {
      focus() {
        document.activeElement = this;
      },
    });
  const element = (id) =>
    (elements[id] ??= focusable({
      id,
      hidden: false,
      textContent: "",
      table: null,
      replaceChildren(table) {
        // Tlačítko staré tabulky zmizí ze stránky – prohlížeč fokus vrátí na <body> (tady null)
        if (this.table?.rows.some((row) => row.cells.includes(document.activeElement))) document.activeElement = null;
        this.table = table;
      },
    }));
  document.getElementById = element;
  const page = { elements, document, chrome, errors: [], counts: {}, runs: [], data: chrome.storage.local.data };
  const options = read("src/options/options.js");
  const source = (name) => options.match(new RegExp(`\\nfunction ${name}\\([\\s\\S]*?\\n\\}\\n`))[0];
  Object.assign(context, {
    document,
    ui: { lang: "cz", locale: "cs-CZ" },
    t: (key, ...params) => [key, ...params].join("|"),
    formatDate: (time) => new Date(time).toISOString().slice(0, 10),
    setTabCount: (id, count) => (page.counts[id] = count),
    showActionError: (error) => page.errors.push(error),
    cell: (row, content) => {
      const td = { title: "" };
      row.cells.push(content);
      row.tds.push(td);
      return td;
    },
    productLink: (url, name) => ({ link: url, name }),
    smallButton: (text, title, onClick) =>
      focusable({
        text,
        title,
        onClick,
        attributes: {},
        setAttribute(name, value) {
          this.attributes[name] = value;
        },
      }),
    createSortableTable: (columns, view) => {
      const table = { columns, view, rows: [] };
      table.createTBody = () => ({
        insertRow: () => {
          const row = { cells: [], tds: [] };
          table.rows.push(row);
          return row;
        },
      });
      return table;
    },
    AlzaIcons: { prepend: (node, icon) => Object.assign(node, { icon }) },
    AlzaStore: {
      run: async ({ type, key, remove }) => {
        page.runs.push({ type, key, remove: [...remove] });
        const map = { ...page.data[key] };
        remove.forEach((id) => delete map[id]);
        await chrome.storage.local.set({ [key]: map });
      },
    },
  });
  vm.runInContext(`${source("sortItems")}${source("nameFromUrl")}`, context, { filename: "src/options/options.js" });
  vm.runInContext(read("src/options/options-hidden.js"), context, { filename: "src/options/options-hidden.js" });
  page.tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  await page.tick();
  page.rows = (id) => elements[id].table.rows.map((row) => row.cells);
  page.titles = (id) => elements[id].table.rows.map((row) => row.tds[0].title);
  // Tlačítko Znovu ukazovat na řádku (poslední buňka)
  page.button = (id, index) => page.rows(id)[index].at(-1);
  return page;
}

const STORED = {
  alzaHidden: {
    alza_sk_13: { url: "https://www.alza.sk/xiaomi-redmi-note-14-d13.htm", domain: "alza_sk", name: null, at: now - 20 * DAY },
    alza_cz_11: { url: "https://www.alza.cz/hisense-65e7q-d11.htm", domain: "alza_cz", name: '65" Hisense 65E7Q PRO', at: now - 2 * DAY },
    alza_cz_12: { at: now - 9 * DAY }, // bez adresy a názvu – skrývá už sám klíč, proto se ukáže a jde vrátit
    alza_cz_14: "x", // poškozená hodnota – výpis podle klíče skrývá i tak (test níže)
  },
  alzaHiddenBrands: { tcl: { name: "TCL", at: now - 15 * DAY }, "new baby": { name: "New Baby", at: now - 3 * DAY }, bad: null },
};

test("skryté ve výpisech: značky a produkty s počty, nejnověji skryté nahoře", async () => {
  const page = await loadHiddenPage(STORED);
  assert.deepEqual(page.errors, []);
  assert.equal(page.counts.countHidden, 7);
  assert.equal(page.elements.hiddenEmpty.hidden, true);
  assert.equal(page.elements.hiddenBrands.hidden, false);
  assert.equal(page.elements.hiddenProducts.hidden, false);
  assert.equal(page.elements.hiddenBrandsTitle.textContent, "hiddenBrandsTitle|3");
  assert.equal(page.elements.hiddenProductsTitle.textContent, "hiddenProductsTitle|4");

  // Záznam bez data (poškozený) je na konci
  const brands = page.rows("hiddenBrandsTable");
  assert.deepEqual(brands.map(([name, date]) => [name, date]), [["New Baby", day(3)], ["TCL", day(15)], ["bad", "–"]]);
  const button = brands[0][2];
  assert.equal(button.text, "hiddenShow");
  assert.equal(button.title, "hiddenShowTitle|New Baby", "bublina říká celou větou, čeho se tlačítko týká");
  assert.equal(button.attributes["aria-label"], "hiddenShowLabel|New Baby", "přístupný název: viditelný text + čeho se týká");
  assert.equal(button.icon, "visibility");

  const products = page.rows("hiddenProductsTable");
  assert.deepEqual(products.map(([name, site, date]) => [name, site, date]), [
    [{ link: "https://www.alza.cz/hisense-65e7q-d11.htm", name: '65" Hisense 65E7Q PRO' }, "alza.cz", day(2)],
    ["alza_cz_12", "–", day(9)],
    [{ link: "https://www.alza.sk/xiaomi-redmi-note-14-d13.htm", name: "Xiaomi redmi note 14" }, "alza.sk", day(20)],
    ["alza_cz_14", "–", "–"],
  ]);
  // Název je v úzkém sloupci oříznutý – celý je v bublině buňky
  assert.deepEqual(page.titles("hiddenBrandsTable"), ["New Baby", "TCL", "bad"]);
  assert.deepEqual(page.titles("hiddenProductsTable"), ['65" Hisense 65E7Q PRO', "alza_cz_12", "Xiaomi redmi note 14", "alza_cz_14"]);
});

// Audit 2026-11-20 č. 27: výpis skrývá podle klíče, ne podle hodnoty – co skrývá, musí být v přehledu vidět a jít vrátit
test("skryté ve výpisech: záznam s poškozenou hodnotou výpis skrývá, proto je v přehledu a jde vrátit", async () => {
  const page = await loadHiddenPage(STORED);
  const { AlzaCore } = loadCore();
  assert.equal(AlzaCore.isHiddenListing(STORED.alzaHidden, {}, "alza_cz_14", "Cokoli"), "product");
  assert.equal(AlzaCore.isHiddenListing({}, STORED.alzaHiddenBrands, "alza_cz_99", "Bad Company 2"), "brand");

  const product = page.rows("hiddenProductsTable").findIndex(([name]) => name === "alza_cz_14");
  await page.button("hiddenProductsTable", product).onClick();
  await page.tick();
  const brand = page.rows("hiddenBrandsTable").findIndex(([name]) => name === "bad");
  await page.button("hiddenBrandsTable", brand).onClick();
  await page.tick();
  assert.deepEqual(page.runs, [
    { type: "patchMap", key: "alzaHidden", remove: ["alza_cz_14"] },
    { type: "patchMap", key: "alzaHiddenBrands", remove: ["bad"] },
  ]);
  assert.deepEqual(page.errors, []);
  assert.equal(page.counts.countHidden, 5);
  assert.equal(AlzaCore.isHiddenListing(page.data.alzaHidden, page.data.alzaHiddenBrands, "alza_cz_14", "Bad Company 2"), null);

  // Pole místo mapy (poškozená data) nic neskrývá – přehled je prázdný, žádné řádky „0“, „1“
  const arrays = await loadHiddenPage({ alzaHidden: ["x", { at: now }], alzaHiddenBrands: [{ name: "TCL" }] });
  assert.equal(AlzaCore.isHiddenListing(["x", { at: now }], [{ name: "TCL" }], "alza_cz_1", "TCL 55C6K"), null);
  assert.equal(arrays.counts.countHidden, 0);
  assert.equal(arrays.elements.hiddenEmpty.hidden, false);
});

test("skryté ve výpisech: Znovu ukazovat smaže jen ten záznam a tabulka se překreslí", async () => {
  const page = await loadHiddenPage(STORED);
  await page.rows("hiddenBrandsTable")[0][2].onClick();
  await page.tick();
  await page.rows("hiddenProductsTable")[0][3].onClick();
  await page.tick();
  assert.deepEqual(page.runs, [
    { type: "patchMap", key: "alzaHiddenBrands", remove: ["new baby"] },
    { type: "patchMap", key: "alzaHidden", remove: ["alza_cz_11"] },
  ]);
  assert.deepEqual(page.errors, []);
  assert.equal(page.counts.countHidden, 5);
  assert.deepEqual(page.rows("hiddenBrandsTable").map(([name]) => name), ["TCL", "bad"]);
  assert.equal(page.rows("hiddenProductsTable").length, 3);
  assert.equal(page.elements.hiddenProductsTitle.textContent, "hiddenProductsTitle|3");
});

// Audit 2026-11-20 č. 18: tlačítko po kliknutí zmizí s překreslenou tabulkou – fokus klávesnice nesmí spadnout na stránku
test("skryté ve výpisech: po Znovu ukazovat zůstane fokus na stejném řádku, bez tabulky na položce panelu", async () => {
  const page = await loadHiddenPage(STORED);
  const names = () => page.rows("hiddenProductsTable").map(([name]) => name.name || name);
  const press = async (id, index) => {
    const button = page.button(id, index);
    button.focus();
    await button.onClick();
    await page.tick();
  };

  // První řádek pryč → fokus na tlačítku řádku, který se posunul na jeho místo
  await press("hiddenProductsTable", 0);
  assert.deepEqual(names(), ["alza_cz_12", "Xiaomi redmi note 14", "alza_cz_14"]);
  assert.equal(page.document.activeElement, page.button("hiddenProductsTable", 0));
  // Poslední řádek pryč → tlačítko nad ním
  await press("hiddenProductsTable", 2);
  assert.equal(page.document.activeElement, page.button("hiddenProductsTable", 1));
  assert.equal(page.document.activeElement.attributes["aria-label"], "hiddenShowLabel|Xiaomi redmi note 14");
  // Překreslení z jiného důvodu (skryto v jiné záložce): fokus zůstane u téhož záznamu, i když se řádek posunul
  await page.chrome.storage.local.set({ alzaHidden: { ...page.data.alzaHidden, alza_cz_20: { at: now } } });
  await page.tick();
  assert.deepEqual(names(), ["alza_cz_20", "alza_cz_12", "Xiaomi redmi note 14"]);
  assert.equal(page.document.activeElement, page.button("hiddenProductsTable", 2));
  // Tabulka zmizí celá → položka Skryté ve výpisech v bočním panelu
  await press("hiddenProductsTable", 2);
  await press("hiddenProductsTable", 1);
  await press("hiddenProductsTable", 0);
  assert.equal(page.elements.hiddenProducts.hidden, true);
  assert.equal(page.document.activeElement, page.elements["tab-hidden-button"]);
  assert.deepEqual(page.errors, []);

  // Kliknutí myší tam, kde tlačítko fokus nedostane (Safari): fokus se nikam nepřesouvá
  const mouse = await loadHiddenPage(STORED);
  await mouse.button("hiddenBrandsTable", 0).onClick();
  await mouse.tick();
  assert.equal(mouse.document.activeElement, null);
});

test("skryté ve výpisech: přístupný název tlačítka začíná jeho viditelným textem (4 jazyky), bublina je delší věta", () => {
  const texts = vm.createContext({});
  vm.runInContext(read("src/options/options-texts.js"), texts);
  const OPTIONS = vm.runInContext("OPTIONS_TEXTS", texts);
  ["cz", "sk", "hu", "en"].forEach((lang) => {
    const { hiddenShow, hiddenShowLabel, hiddenShowTitle } = OPTIONS[lang];
    assert.equal(hiddenShowLabel, `${hiddenShow}: {0}`, lang);
    assert.ok(hiddenShowTitle.includes("{0}") && hiddenShowTitle !== hiddenShowLabel, lang);
  });
  // Položka panelu, na kterou se fokus vrací, když tabulka zmizí
  assert.match(read("src/options/options.html"), /<button type="button" class="tab" role="tab" id="tab-hidden-button"[^>]*data-tab="hidden">/);
});

test("skryté ve výpisech: nic skrytého = jen vysvětlení; prázdná skupina se schová", async () => {
  const empty = await loadHiddenPage();
  assert.equal(empty.counts.countHidden, 0);
  assert.equal(empty.elements.hiddenEmpty.hidden, false);
  assert.equal(empty.elements.hiddenBrands.hidden, true);
  assert.equal(empty.elements.hiddenProducts.hidden, true);

  const onlyBrand = await loadHiddenPage({ alzaHiddenBrands: { tcl: { name: "TCL", at: now } } });
  assert.equal(onlyBrand.counts.countHidden, 1);
  assert.equal(onlyBrand.elements.hiddenEmpty.hidden, true);
  assert.equal(onlyBrand.elements.hiddenBrands.hidden, false);
  assert.equal(onlyBrand.elements.hiddenProducts.hidden, true);
});

test("skryté ve výpisech: záložka je na stránce, skript se načítá za options.js a jazyk ji překreslí", () => {
  const html = read("src/options/options.html");
  const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(([, src]) => src);
  assert.ok(scripts.indexOf("options-hidden.js") > scripts.indexOf("options.js"), "za options.js");
  ["countHidden", "hiddenEmpty", "hiddenBrands", "hiddenBrandsTitle", "hiddenBrandsTable", "hiddenProducts", "hiddenProductsTitle", "hiddenProductsTable"].forEach((id) =>
    assert.ok(html.includes(`id="${id}"`), `#${id}`)
  );
  assert.match(read("src/options/options.js"), /if \(typeof renderHidden === "function"\) renderHidden\(\)\.catch\(logError\);/);
});
