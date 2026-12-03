// Stránky rozšíření (popup, nastavení, průvodce, nápověda) nenačítají nic ze sítě: žádný obrázek, skript, styl ani
// písmo z cizí adresy. Průvodce dřív bral loga e-shopů z cdn.alza.* (audit 2026-11-20 č. 7) – hostitel, o kterém
// zásady soukromí nemluvily, a logo cizí značky ve stránce rozšíření. Odkazy, na které uživatel kliká (<a href>), se
// nepočítají. Spuštění: node --test "tests/*.test.js"
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const list = (dir, extension) =>
  fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = `${dir}/${entry.name}`;
    return entry.isDirectory() ? list(file, extension) : file.endsWith(extension) ? [file] : [];
  });
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");

test("stránky rozšíření: žádný obrázek, skript ani styl ze sítě", () => {
  const pages = list("src", ".html");
  assert.ok(pages.length >= 7, "stránky rozšíření nalezeny");
  const remote = [];
  pages.forEach((file) => {
    const html = read(file).replace(/<!--[\s\S]*?-->/g, "");
    // Prvky, které se načítají samy; <a href> je jen odkaz
    [...html.matchAll(/<(img|script|link|iframe|source|video|audio|embed|object)\b[^>]*?\s(?:src|href|data|srcset)\s*=\s*["']?\s*(?:https?:)?\/\/[^"'\s>]+/gi)].forEach(([tag]) => remote.push(`${file}: ${tag.slice(0, 120)}`));
    [...html.matchAll(/url\(\s*["']?\s*(?:https?:)?\/\/[^)]+\)|@import\s+["'](?:https?:)?\/\//gi)].forEach(([rule]) => remote.push(`${file}: ${rule.slice(0, 120)}`));
  });
  [...list("css", ".css"), ...list("src", ".css")].forEach((file) =>
    [...read(file).matchAll(/url\(\s*["']?\s*(?:https?:)?\/\/[^)]+\)|@import\s+["'](?:https?:)?\/\//gi)].forEach(([rule]) => remote.push(`${file}: ${rule.slice(0, 120)}`))
  );
  assert.deepEqual(remote, []);
});

test("průvodce: výběr hlavní Alzy je doména se zemí a měnou, bez obrázku", () => {
  const html = read("src/welcome/welcome.html");
  const buttons = [...html.matchAll(/<button[^>]*class="domain"[^>]*data-domain="(alza_\w+)"[^>]*>([\s\S]*?)<\/button>/g)];
  assert.deepEqual(buttons.map(([, domain]) => domain), ["alza_cz", "alza_sk", "alza_hu"]);
  buttons.forEach(([, domain, content]) => {
    assert.ok(!/<img/i.test(content), `${domain}: bez obrázku`);
    assert.match(content, new RegExp(`<span class="domain-name">${domain.replace("_", ".")}</span><span class="domain-sub" data-w="pickCountry\\w+"></span>`));
  });
  assert.doesNotMatch(read("src/welcome/welcome.js"), /\.domain img/);
});
