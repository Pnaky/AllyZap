// Audit 2026-12-07, stránky rozšíření (nastavení, průvodce, AllyZap Extra): import zálohy po dávkách (strop zprávy
// v Chromiu 64 MiB), kontrola historie a hlídaných seznamů ze zálohy, jeden export CSV pro historii, deník i faktury,
// rozbalení odkazu na příběh po kouscích, produkty hlídaných seznamů ve Srovnání cen a € bez zaokrouhlení na celé.
// Spuštění: node --test "tests/*.test.js"
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { loadCore } = require("./load-core");

const ROOT = path.resolve(__dirname, "..");
// Konce řádků sjednotit – pracovní kopie na Windows (core.autocrlf) má CRLF, regexy počítají s LF
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n/g, "\n");
const DAY = 24 * 60 * 60 * 1000;
// Objekty z vm kontextu mají jiné prototypy – deepEqual porovnává obsah přes JSON
const plain = (value) => JSON.parse(JSON.stringify(value));

const { context } = loadCore({ files: ["src/options/options-backup.js"] });
const OptionsData = vm.runInContext("OptionsData", context);

// === Import po dávkách ===

test("import zálohy: dávky – nastavení a mapy napřed, historie se záznamem ceny spolu, starý formát cen na konci", () => {
  const history = (count) => Array.from({ length: count }, (_, index) => ({ t: index + 1, s: index + 2, p: { original: 1000 + index } }));
  const items = {
    alzaPrices_alza_cz: { "https://www.alza.cz/a-d1.htm": { original: 10 } },
    alzaHistory_alza_cz_1: history(200),
    alzaPrice_alza_cz_1: { original: 1000 },
    alzaWatchLists: { "alza_cz|1": { domain: "alza_cz", listId: 1, products: {} } },
    alzaHistory_alza_cz_2: history(200),
    alzaSettings: { minDropPercent: 5 },
    alzaHistory_alza_sk_3: history(200),
    alzaPrice_alza_sk_3: { original: 50 },
  };
  const max = JSON.stringify(history(200)).length * 2; // Vejdou se nejvýš dvě historie
  const batches = plain(OptionsData.splitImportBatches(items, max));
  assert.ok(batches.length > 1, "velká záloha jde po víc zprávách");
  const order = batches.flatMap((batch) => Object.keys(batch));
  assert.deepEqual([...order].sort(), Object.keys(items).sort(), "každý klíč právě jednou");
  assert.deepEqual(order.slice(0, 2), ["alzaWatchLists", "alzaSettings"], "nastavení a mapy první");
  assert.equal(order.at(-1), "alzaPrices_alza_cz", "záznamy cen starého formátu až za historiemi");
  const batchOf = (key) => batches.findIndex((batch) => Object.hasOwn(batch, key));
  assert.equal(batchOf("alzaHistory_alza_cz_1"), batchOf("alzaPrice_alza_cz_1"), "historie a záznam ceny produktu spolu");
  assert.equal(batchOf("alzaHistory_alza_sk_3"), batchOf("alzaPrice_alza_sk_3"));
  batches.forEach((batch) => assert.ok(JSON.stringify(batch).length <= max + 100, "dávka nepřesáhne limit"));

  // Produkt větší než limit jde sám; malá záloha zůstane v jedné zprávě
  const huge = plain(OptionsData.splitImportBatches({ alzaSettings: {}, alzaHistory_alza_cz_9: history(500) }, 1000));
  assert.deepEqual(huge.map((batch) => Object.keys(batch)), [["alzaSettings"], ["alzaHistory_alza_cz_9"]]);
  assert.equal(OptionsData.splitImportBatches(items).length, 1);
  assert.equal(OptionsData.IMPORT_BATCH_BYTES, 8 * 1024 * 1024);
  assert.deepEqual(plain(OptionsData.splitImportBatches({})), []);
});

test("import zálohy: nastavení posílá dávky po jedné a při chybě řekne, kolik položek už je uložených", () => {
  const script = read("src/options/options.js");
  assert.match(script, /for \(const batch of splitImportBatches\(valid\)\) \{\n\s+await AlzaStore\.run\(\{ type: "importData", items: batch \}\);/);
  assert.match(script, /t\("importFailed", error\.message\) \+ t\("importedPartial", done, count\)/);
  assert.doesNotMatch(script, /items: valid \}/, "celá záloha jednou zprávou už ne");
  const texts = vm.runInContext(read("src/options/options-texts.js") + "\nOPTIONS_TEXTS", vm.createContext({}));
  for (const lang of ["cz", "sk", "hu", "en"]) assert.match(texts[lang].importedPartial, /\{0\}[\s\S]*\{1\}|\{1\}[\s\S]*\{0\}/, lang);
});

// === Kontrola zálohy ===

test("import zálohy: historie jen s časy 0 < od ≤ naposledy ≤ teď + den a kladnými cenami", () => {
  const now = Date.now();
  const entry = (patch = {}) => ({ t: now - 5 * DAY, s: now - DAY, p: { original: 100, special: 89.9 }, ...patch });
  const { isHistory } = OptionsData;
  assert.equal(isHistory([entry(), entry({ a: "in", n: "Název" })], now), true);
  assert.equal(isHistory([], now), true);
  assert.equal(isHistory([entry({ t: 0 })], now), false, "nulový čas");
  assert.equal(isHistory([entry({ t: now - DAY, s: now - 5 * DAY })], now), false, "od po naposledy");
  assert.equal(isHistory([entry({ s: now + 2 * DAY })], now), false, "čas v budoucnosti");
  assert.equal(isHistory([entry({ s: now + DAY / 2 })], now), true, "posunuté hodiny do dne projdou");
  assert.equal(isHistory([entry({ p: { original: 0 } })], now), false, "nulová cena");
  assert.equal(isHistory([entry({ p: { original: -5 } })], now), false, "záporná cena");
  assert.equal(isHistory([entry({ p: { "x y": 5 } })], now), false, "typ ceny jen \\w");
  assert.equal(isHistory({ 0: entry() }, now), false);
});

test("import zálohy: hlídaný seznam – klíč doména|číslo, produkty a adresa jen z Alzy domény seznamu, jen název a obrázek", () => {
  const clean = plain(
    OptionsData.sanitizeWatchLists({
      podvrh: {
        domain: "alza_cz",
        listId: 42,
        name: "Elektro",
        url: "https://www.alza.sk/zoznam",
        since: 1000,
        products: {
          "https://www.alza.cz/mys-d1.htm": { name: `  Myš   ${"x".repeat(400)}`, image: "https://image.alza.cz/products/M/M.jpg", price: 1, evil: "<b>" },
          "https://www.alza.sk/klavesnica-d2.htm": { name: "Klávesnice" },
          "https://evil.example/x-d3.htm": { name: "Cizí" },
          "https://www.alza.cz/kabel-d4.htm": { name: "Kabel", image: "https://evil.example/pixel.gif" },
        },
      },
      sk: { domain: "alza_sk", listId: "abc", products: { "https://www.alza.sk/a-d5.htm": {} } },
      bad: { domain: "alza_xx", listId: 1, products: {} },
    })
  );
  assert.deepEqual(Object.keys(clean), ["alza_cz|42", "alza_sk|abc"], "klíč jako content/watch.js, neznámá doména pryč");
  const list = clean["alza_cz|42"];
  assert.equal(list.url, null, "adresa seznamu z jiné Alzy");
  assert.deepEqual(Object.keys(list.products), ["https://www.alza.cz/mys-d1.htm", "https://www.alza.cz/kabel-d4.htm"]);
  const mouse = list.products["https://www.alza.cz/mys-d1.htm"];
  assert.deepEqual(Object.keys(mouse), ["name", "image"], "jen název a obrázek");
  assert.ok(mouse.name.startsWith("Myš x") && mouse.name.length <= 300, "název zkrácený a bez mezer navíc");
  assert.equal(list.products["https://www.alza.cz/kabel-d4.htm"].image, null, "obrázek jen z Alzy");
  assert.deepEqual(clean["alza_sk|abc"].products["https://www.alza.sk/a-d5.htm"], { name: null, image: null });
});

// === CSV ===

test("CSV: jeden formát pro historii, deník i faktury – uvozovky, ochrana před vzorci, desetinná čárka, BOM", () => {
  const { csvCell, toCsv } = OptionsData;
  assert.equal(csvCell("Myš"), '"Myš"');
  assert.equal(csvCell('Kabel 2" ; HDMI'), '"Kabel 2"" ; HDMI"');
  assert.equal(csvCell("=HYPERLINK(1)"), `"'=HYPERLINK(1)"`);
  for (const start of ["+", "-", "@", "\t"]) assert.equal(csvCell(`${start}x`), `"'${start}x"`);
  assert.equal(csvCell(12.5), '"12,5"');
  assert.equal(csvCell(-3.25), '"-3,25"', "záporné číslo je číslo, ne vzorec");
  assert.equal(csvCell(NaN), '""');
  assert.equal(csvCell(null), '""');
  assert.equal(toCsv([["a", 1.5], ["b", 2]]), '﻿"a";"1,5"\r\n"b";"2"');

  const extra = read("src/options/options-extra.js");
  const invoices = read("src/options/options-invoices.js");
  const options = read("src/options/options.js");
  assert.match(extra, /toCsv\(\[t\("journalCsvHeader"\)\.split\(";"\), \.\.\.rows\]\)/);
  assert.match(invoices, /toCsv\(\[t\("invoicesCsvHeader"\)\.split\(";"\), \.\.\.rows\]\)/);
  assert.match(options, /download\(`allyzap-historie-\$\{today\(\)\}\.csv`, toCsv\(rows\)/);
  for (const source of [extra, invoices, options]) assert.doesNotMatch(source, /const (cell|quote) = \(value\)/, "vlastní buňky CSV už ne");
  assert.match(extra, /allyzap-denik-\$\{today\(\)\}\.csv/, "datum v názvu místní jako u ostatních exportů");
  assert.doesNotMatch(extra, /toISOString/);
});

// === Odkaz na příběh ===

test("odkaz na příběh: rozbalení po kouscích – velká data skončí dřív, než se nafouknou, dlouhá adresa hned", async () => {
  const { Blob } = require("buffer");
  const { CompressionStream, DecompressionStream } = require("stream/web");
  const story = vm.createContext({ URL, Blob, Response, TextEncoder, TextDecoder, CompressionStream, DecompressionStream, btoa, atob, Uint8Array });
  story.globalThis = story;
  vm.runInContext(read("src/extra/story.js"), story);
  const { encode, decode } = story.AllyZapStory;
  const payload = { v: 2, l: "cs", d: { y: 2026, o: 12, n: "Myš" } };
  assert.deepEqual(plain(await decode(await encode(payload))), payload);
  // „Zip bomba“: 5 MB stejných znaků se zkomprimuje na pár kB
  const bomb = await encode({ x: "a".repeat(5 * 1024 * 1024) });
  assert.ok(bomb.length < 280000, "adresa je krátká – projde první kontrolou");
  await assert.rejects(decode(bomb), /too large/);
  await assert.rejects(decode("A".repeat(300000)), /too large/, "příliš dlouhá adresa se nerozbaluje");
  const source = read("src/extra/story.js");
  assert.match(source, /getReader\(\)/);
  assert.match(source, /await reader\.cancel\(\)/);
});

// === Srovnání cen, přehled roku, Moje nákupy ===

test("Srovnání cen: produkty hlídaných seznamů z klíčů (adresa), jen adresy Alzy, jen klíče storage", () => {
  const prices = read("src/extra/prices.js");
  assert.match(prices, /Object\.entries\(list\?\.products \|\| \{\}\)\.forEach\(\(\[url, product\]\) => \{\n\s+if \(!AlzaCore\.isAlzaUrl\(url\)\) return;/);
  assert.doesNotMatch(prices, /product\.url/);
  assert.match(prices, /typeof chrome\.storage\.local\.getKeys === "function" \? await chrome\.storage\.local\.getKeys\(\)/);
  // Po prvním produktu jen stejná Alza – jedna měna na ose
  assert.match(prices, /const isComparable = \(product\) => selected\.length === 0 \|\| product\.domain === selected\[0\]\.domain;/);
  assert.match(prices, /products\.filter\(\(product\) => isComparable\(product\) &&/);
});

test("€ se dvěma desetinnými místy: formatPrice bez Math.round v přehledu roku, srovnání cen a fakturách", () => {
  for (const file of ["src/extra/year.js", "src/extra/prices.js", "src/options/options-invoices.js"]) {
    assert.doesNotMatch(read(file), /formatPrice\(Math\.round\(/, file);
  }
  const { AlzaCore } = loadCore();
  assert.equal(AlzaCore.formatPrice(12.5, "alza_sk").replace(/\s/g, " "), "12,50 €");
});

test("přehled roku: načítání míst doručení – jeden běh, konec při změně roku, odchodu ze stránky i odmítnutí Alzou", () => {
  const year = read("src/extra/year.js");
  const load = year.match(/async function loadDelivery\(body\) \{[\s\S]*?\n\}\n/)[0];
  assert.match(load, /const run = \+\+deliveryRun;/);
  assert.match(load, /run !== deliveryRun \|\| runYear !== year \|\| !body\.isConnected/);
  assert.match(load, /if \(reply\?\.blocked === true\) break;/);
  assert.equal((load.match(/if \(stopped\(\)\) return;/g) || []).length, 2, "před dotazem i po něm");
  // Odkaz produktu jen na Alzu, chyby nahlas (zapnutí Mých nákupů, kopírování odkazu, obrázek)
  assert.match(year, /const isLink = AlzaCore\.isAlzaUrl\(item\.url\);/);
  assert.match(year, /t\(copied \? "linkCopied" : "linkCopyFailed"\)/);
  assert.match(year, /text\.textContent = t\("enableFailed"/);
  assert.doesNotMatch(year, /Image\(\)\.catch\(console\.error\)/);
  const texts = vm.runInContext(read("src/extra/year-texts.js") + "\nYEAR_TEXTS", vm.createContext({}));
  for (const lang of ["cz", "sk", "hu", "en"]) {
    for (const key of ["enableFailed", "linkCopyFailed", "imageFailed"]) assert.equal(typeof texts[lang][key], "string", `${lang}.${key}`);
    assert.equal(texts[lang].statBest, undefined, "nepoužitý text pryč");
  }
});

test("nastavení: hledání v Mých nákupech po pauze, faktury s úklidem po chybě a konec zavřením dialogu", () => {
  const owned = read("src/options/options-owned.js");
  assert.match(owned, /ownedSearchTimeout = setTimeout\(renderOwnedFirstPage, 150\);/);
  assert.doesNotMatch(owned, /\nfunction getOwnedSpending\(/);
  const invoices = read("src/options/options-invoices.js");
  assert.match(invoices, /try \{\n\s+await downloadInvoices\(\);\n\s+\} catch \(error\) \{/);
  assert.match(invoices, /\} finally \{\n\s+start\.disabled = orders\.length === 0;/);
  assert.equal((invoices.match(/if \(!dialog\.isConnected\) return;/g) || []).length, 2, "v cyklu i před uložením");
  assert.doesNotMatch(read("src/options/options.html"), /id="extraYearRow"/);
  // Vyzkoušet notifikace – jedna funkce pro nastavení i průvodce
  assert.match(read("src/options/options.js"), /const renderNotificationTest = setupNotificationTest\(t\);/);
  assert.match(read("src/welcome/welcome.js"), /const renderNotificationTest = setupNotificationTest\(/);
});
