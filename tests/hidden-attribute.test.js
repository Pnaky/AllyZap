// Atribut hidden musí prvek skrýt na každé stránce rozšíření – i když mu styl stránky nastavuje display (flex,
// inline-flex…). Jinak je vidět prázdný řádek nebo tlačítko, které tam být nemá (popup: Novinky po přečtení
// a prázdný řádek Kódy a poukazy se šipkou, nalezeno testem stránek v Safari 2026-11-16).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const PAGE_CSS = path.join(ROOT, "src/shared/page.css");
// Pravidlo pro samotný atribut (začátek stylu nebo hned za jiným pravidlem) – „.row[hidden] { … }“ platí jen pro .row
const HIDDEN_RULE = /(?:^|[{},>])\s*\[hidden\]\s*\{\s*display:\s*none\s*!important;?\s*\}/;

// Stránka pravidlo opravdu má: vlastní ve <style>, nebo přes <link rel="stylesheet"> vedoucí na src/shared/page.css.
// Komentáře (HTML i CSS) se nepočítají – popup page.css jen zmiňuje v komentáři a prošel by i bez pravidla
function hidesHidden(html, file) {
  const code = html.replace(/<!--[\s\S]*?-->/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
  const linksPageCss = [...code.matchAll(/<link\b[^>]*>/g)].some(([tag]) => {
    const href = tag.match(/\bhref="([^"]+)"/)?.[1];
    return /\brel="stylesheet"/.test(tag) && Boolean(href) && path.resolve(path.dirname(file), href) === PAGE_CSS;
  });
  return linksPageCss || HIDDEN_RULE.test(code);
}

function pages(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) return pages(full);
    return entry.name.endsWith(".html") ? [full] : [];
  });
}

test("každá stránka rozšíření skryje prvek s atributem hidden vždy", () => {
  const pageCss = fs.readFileSync(PAGE_CSS, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(pageCss, HIDDEN_RULE, "src/shared/page.css");
  const checked = pages(path.join(ROOT, "src")).filter((file) => !file.includes(`${path.sep}offscreen${path.sep}`)); // bez zobrazení
  assert.ok(checked.length >= 7, "popup, nastavení, průvodce a nápověda ve 4 jazycích");
  const missing = checked.filter((file) => !hidesHidden(fs.readFileSync(file, "utf8"), file)).map((file) => path.relative(ROOT, file));
  assert.deepStrictEqual(missing, [], "stránky bez pravidla [hidden] { display: none !important } (ani page.css)");
});

test("kontrola pravidla hidden: zmínka o page.css v komentáři ani odkaz jinam nestačí", () => {
  const file = path.join(ROOT, "src/popup/popup.html");
  const rule = "[hidden] {\n  display: none !important;\n}";
  assert.ok(hidesHidden('<link rel="stylesheet" href="../shared/page.css" />', file));
  assert.ok(hidesHidden('<link href="../shared/page.css" rel="stylesheet">', file));
  assert.ok(hidesHidden(`<style>${rule}</style>`, file));
  assert.ok(!hidesHidden("<style>/* Jako v src/shared/page.css */ .row { display: flex; }</style>", file));
  assert.ok(!hidesHidden('<!-- <link rel="stylesheet" href="../shared/page.css" /> -->', file));
  assert.ok(!hidesHidden(`<style>/* ${rule} */</style>`, file));
  assert.ok(!hidesHidden('<link rel="stylesheet" href="shared/page.css" />', file), "adresa nevede na src/shared/page.css");
  assert.ok(!hidesHidden('<link rel="preload" href="../shared/page.css" />', file));
  assert.ok(!hidesHidden("<style>.row[hidden] { display: none !important; }</style><style>[hidden] { display: none; }</style>", file));
});
