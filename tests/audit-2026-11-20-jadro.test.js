// Audit 2026-11-20, balík „jádro, graf“: odstranění inline handlerů ze staženého HTML jedním průchodem (č. 21 – čas,
// č. 22 – co má zmizet a co zůstat) a počet změn v dialogu historie (č. 19). Metaúdaje záznamu ceny (č. 23) jsou
// v price-record-meta.test.js, délka díry v tabulce (č. 20) a vykreslení grafu (č. 35) v history-gaps.test.js.
// Spuštění: node --test "tests/*.test.js"
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadCore } = require("./load-core");
const { loadContent } = require("./load-content");

const { AlzaCore } = loadCore();
const strip = (html) => AlzaCore.stripInlineHandlers(html);
const DAY = 86400e3;

// === č. 22 – stripInlineHandlers: co zmizí ===

test("č. 22 – stripInlineHandlers: handler bez mezery před sebou (za hodnotou v uvozovkách, za lomítkem)", () => {
  assert.equal(strip(`<a href="/y"onclick="x()">t</a>`), `<a href="/y">t</a>`);
  assert.equal(strip(`<a href="/y"onclick="x()"class="b">`), `<a href="/y"class="b">`);
  // Za „/“ zůstane mezera – „<g/>“ by se v SVG samo uzavřelo, původní tag ne
  assert.equal(strip(`<br/onclick="x()">`), `<br/ >`);
  assert.equal(strip(`<svg><path d="M0 0"/onclick="x"></svg>`), `<svg><path d="M0 0"/ ></svg>`);
  assert.equal(strip(`<g / onclick=x>`), `<g / >`);
  // Tag uzavřený lomítkem zůstává uzavřený
  assert.equal(strip(`<br onclick="x"/>`), `<br />`);
  assert.equal(strip(`<img src=a onerror=x />`), `<img src=a />`);
  assert.equal(strip(`<g/onclick="x"/>`), `<g//>`);
});

test("č. 22 – stripInlineHandlers: hodnota v uvozovkách, apostrofech, bez nich i žádná; velká písmena; víc handlerů", () => {
  assert.equal(strip(`<div ONCLICK = 'a("b")' id=x>`), `<div id=x>`);
  assert.equal(strip(`<img src=a.png onerror=fail(1) alt=x>`), `<img src=a.png alt=x>`);
  assert.equal(strip(`<input disabled onfocus autofocus>`), `<input disabled autofocus>`);
  assert.equal(strip(`<input onfocus>`), `<input>`);
  assert.equal(strip(`<p onclick="a" onmouseover='b' ondblclick=c>`), `<p>`);
  assert.equal(strip(`<a\nonclick="x"\n\thref="/y"\n>`), `<a\n\thref="/y"\n>`);
  // Hodnoty se znakem „>“ a s druhým druhem uvozovek – tag končí až za nimi
  assert.equal(strip(`<a title="1 > 0" onclick="if (a > b) c('x')" data-x='"on"'>ok</a>`), `<a title="1 > 0" data-x='"on"'>ok</a>`);
  assert.equal(strip(`<a onclick='x(">")' href="?a=1&b='2'">`), `<a href="?a=1&b='2'">`);
  // I z počátečního tagu skriptu (onerror u <script src>), obsah skriptu zůstává
  assert.equal(strip(`<script src="a.js" onerror="x()">var onReady = 1;</script>`), `<script src="a.js">var onReady = 1;</script>`);
  // Další atribut začínající „=“ nesmí po odstranění připadnout předchozímu atributu jako hodnota
  assert.equal(strip(`<a x onload="1" =y>`), `<a x / =y>`);
});

// === č. 22 – stripInlineHandlers: co zůstane znak po znaku ===

test("č. 22 – stripInlineHandlers: obsah skriptů, stylů, textarea, title a komentářů se nemění", () => {
  const json = `{"html":"<a href=\\"/x\\" onclick=\\"go()\\">y</a>","n":1}`;
  const untouched = [
    `<script type="application/json">${json}</script>`,
    `<script>var onReady = 1; if (a<b && c>d) { x = "<div onclick='y'>"; } // don't</script>`,
    `<SCRIPT>a<b onclick=1></SCRIPT >`,
    // „</script>“ uvnitř „<!-- <script>“ skript nekončí
    `<script><!-- <script> a </script> <a onclick=x> --></script>`,
    `<style>a > b[onclick="x"] { content: "<i onload=1>" }</style>`,
    `<textarea><b onclick="x"></textarea>`,
    `<title>a <b onclick=x> c</title>`,
    `<!-- <a onclick="x"> -->`,
    `<!doctype html><?php onclick=1 ?>`,
  ];
  untouched.forEach((html) => assert.equal(strip(html), html));
  assert.deepEqual(JSON.parse(strip(`<script type="application/json">${json}</script>`).replace(/<\/?script[^>]*>/g, "")), JSON.parse(json), "JSON s HTML uvnitř zůstal platný");
  // Za nimi se pokračuje – handler v dalším tagu zmizí
  untouched.forEach((html) => assert.equal(strip(`${html}<i onclick="y">`), `${html}<i>`, html));
  assert.equal(strip(`<!--><b onclick=y>-->`), `<!--><b>-->`, "„<!-->“ je prázdný komentář");
  assert.equal(strip(`<!--!><b onclick=y>-->`), `<!--!><b onclick=y>-->`, "„<!--!>“ komentář nekončí");
});

test("č. 22 – stripInlineHandlers: text, hodnoty atributů, podobná jména a koncové tagy zůstávají", () => {
  [
    `text on sale= <3 a < b onclick=1 > c`,
    `<p>Akce on sale="yes" onclick=nic</p>`,
    `<a title="x onclick=1" data-on="1" one-time="y" on="tap" on:click="z" on-click=q>`,
    // Hodnota bez uvozovek končí až mezerou – „onclick“ je tu její část
    `<a href=x/onclick=y>`,
    `<a b= onclick=x>`,
    `</a onclick="x">`,
    // Nedokončený tag nebo skript: parser zbytek zahodí / bere jako text
    `<a onclick="x`,
    `<a onclick="x" `,
    `<script>var a = "<a onclick=1>";`,
    `<!-- <a onclick=1>`,
    "",
  ].forEach((html) => assert.equal(strip(html), html));
  assert.equal(strip(`<p onclick=x><script>var a = "<a onclick=1>";`), `<p><script>var a = "<a onclick=1>";`);
  // Beze změny vrací tentýž řetězec; nikdy nevyhodí chybu
  [null, undefined, 42, {}, []].forEach((value) => assert.equal(strip(value), ""));
  ["<", "</", "<a", "<a ", "<a b", "<a b=", `<a b="`, "<!", "<!-", "<!--", "<!---", "<?", "<script", "<script>", "<script><!--", "<a/", "<a onclick", "<a onclick=", "<a onclick= >", "<a =>", "<a = onclick>"].forEach((html) =>
    assert.doesNotThrow(() => strip(html), html)
  );
  assert.equal(strip("<a onclick= >"), "<a>");
});

// === č. 21 – stripInlineHandlers: čas roste lineárně ===

test("č. 21 – stripInlineHandlers: nepřátelský vstup doběhne hned (dřív sekundy až minuty)", () => {
  const inputs = {
    // Vstup z auditu: skript s mnoha „i<n“ bez „>“ a jedním lichým apostrofem (260 kB; starý výraz 3,9 kB = 1,3 s)
    script: "<script>" + "if(i<n){x=1;}".repeat(20000) + "// don't</script>",
    quotes: '<a b="'.repeat(66667),
    handlers: "<a onclick=x ".repeat(30770),
    tags: "<a onclick='x'>".repeat(26667),
    brackets: "<".repeat(400000),
    names: "<a<".repeat(133334),
    comments: "<!--<a onclick=x>".repeat(23530),
    halfQuoted: "<x y='>".repeat(57143),
    spaces: "<a" + " ".repeat(400000) + "onclick=x>",
    openScripts: "<script>" + "<!--<script>".repeat(33334),
    slashes: "<a/".repeat(133334),
  };
  const results = {};
  Object.entries(inputs).forEach(([name, html]) => {
    const started = process.hrtime.bigint();
    results[name] = strip(html);
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    assert.ok(ms < 500, `${name}: ${ms.toFixed(0)} ms`);
  });
  assert.equal(results.script, inputs.script, "skript beze změny");
  assert.equal(results.tags, "<a>".repeat(26667));
  assert.equal(results.spaces, "<a>");
  // Nedokončené tagy, komentáře a skripty zůstávají, jak byly
  ["quotes", "handlers", "brackets", "names", "comments", "halfQuoted", "openScripts", "slashes"].forEach((name) => assert.equal(results[name], inputs[name], name));
});

// === č. 19 – „Změn: N“ v dialogu historie ===

test("č. 19 – počet změn: jen záznamy s jinou cenou nebo dostupností než předchozí", () => {
  const entry = (day, p, a = "in") => ({ t: day * DAY, s: day * DAY, p, a });
  assert.equal(AlzaCore.countHistoryChanges([]), 0);
  assert.equal(AlzaCore.countHistoryChanges(null), 0);
  assert.equal(AlzaCore.countHistoryChanges([entry(1, { original: 100 })]), 0);
  // Produkt viděný 5× po 5 dnech za stejnou cenu: 5 záznamů (díry ve sledování), žádná změna – dřív „Změn: 4“
  const seen = [1, 6, 11, 16, 21].map((day) => entry(day, { original: 100 }));
  assert.equal(AlzaCore.getHistoryGaps(seen).length, 4);
  assert.equal(AlzaCore.countHistoryChanges(seen), 0);
  // Změna ceny, nový typ ceny, změna dostupnosti a návrat ceny – každé jednou; stejný stav po díře ne
  const changes = [
    entry(1, { original: 100 }),
    entry(2, { original: 90 }),
    entry(3, { original: 90, special: 80 }),
    entry(4, { original: 90, special: 80 }, "order"),
    entry(30, { original: 90, special: 80 }, "order"),
    entry(31, { original: 100 }, "order"),
  ];
  assert.equal(AlzaCore.countHistoryChanges(changes), 4);
  assert.equal(AlzaCore.countHistoryChanges([entry(1, { original: 100 }, null), entry(2, { original: 100 }, "in")]), 1, "i zjištěná dostupnost je změna stavu");
});

test("Dialog historie se po aktualizaci rozšíření (osiřelá stránka) neotevře – místo prázdné historie upozornění s obnovením", async () => {
  const { tracker, chrome } = loadContent({ files: ["src/content/insights.js", "src/content/targets.js", "src/content/history.js", "src/content/notices.js"] });
  let opened = 0;
  let updateNotices = 0;
  tracker.renderHistoryDialog = async () => opened++;
  tracker.showUpdateNotice = () => updateNotices++;
  const product = { url: "https://www.alza.cz/aeg-9000-absolutecare-lfr95967uc-blackedition-d7763366.htm", name: "AEG", image: null };
  delete chrome.runtime.id; // Kontext zneplatněný – chrome.runtime.id chybí
  await tracker.openHistoryDialog(product, { original: 20637 });
  assert.deepEqual([opened, updateNotices], [0, 1]);
  chrome.runtime.id = "test";
  await tracker.openHistoryDialog(product, { original: 20637 });
  assert.deepEqual([opened, updateNotices], [1, 1]);
});

test("č. 19 – dialog historie: dlaždice „Sledováno od“ ukazuje počet skutečných změn", () => {
  const { tracker } = loadContent({ files: ["src/content/insights.js", "src/content/targets.js", "src/content/history.js"] });
  const start = Date.now() - 40 * DAY;
  const subtitle = (entries) => {
    const stat = tracker.createHistoryStats(entries, null).children.find((item) => item.children[0].textContent === "Sledováno od");
    return stat.children[2].textContent;
  };
  const seen = [0, 5, 10, 15, 20].map((day) => ({ t: start + day * DAY, s: start + day * DAY, p: { original: 100 }, a: "in" }));
  assert.equal(subtitle(seen), "Změn: 0");
  assert.equal(subtitle([...seen, { t: start + 21 * DAY, s: start + 21 * DAY, p: { original: 90 }, a: "in" }]), "Změn: 1");
  assert.equal(subtitle(seen.slice(0, 1)), "Změn: 0");
});
