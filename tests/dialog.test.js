// Společný dialog rozšíření (src/shared/dialog.js – AlzaDialog): stavba okna (záhlaví „AllyZap · …“, křížek, rámeček),
// zavírání (křížek, Esc, klik mimo), fokus mimo křížek, potvrzení místo confirm() a načtení na všech stránkách, které
// ho používají. Spuštění: node --test "tests/*.test.js"
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { FakeNode } = require("./load-content");

const ROOT = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

// Prvek s tím, co dialog potřebuje: showModal / close (událost close), fokus, hledání potomků. innerHTML vyhodí –
// dialog staví obsah jen přes createElement / textContent
class DialogNode extends FakeNode {
  get isConnected() {
    let node = this;
    while (node.parentNode) node = node.parentNode;
    return node === this.document?.body;
  }
  set innerHTML(value) {
    throw new Error(`innerHTML = ${value}`);
  }
  showModal() {
    this.open = true;
  }
  close() {
    if (!this.open) return;
    this.open = false;
    this.dispatch("close");
  }
  focus() {
    this.document.activeElement = this;
  }
  select() {
    this.selected = true;
  }
  querySelectorAll(selector) {
    const tags = ["INPUT", "SELECT", "TEXTAREA", "BUTTON"];
    assert.match(selector, /^input/, "jen výběr polí a tlačítek");
    return this.all((node) => tags.includes(node.tagName) && !(node.tagName === "INPUT" && node.type === "hidden"));
  }
  querySelector(selector) {
    return this.byClass(selector.replace(/^\./, ""))[0] || null;
  }
}

function loadDialog() {
  const document = { activeElement: null };
  document.createElement = (tag) => Object.assign(new DialogNode(tag), { document });
  document.body = document.createElement("body");
  const icons = [];
  const context = vm.createContext({ document, AlzaIcons: { prepend: (element, name) => (icons.push(name), element) } });
  vm.runInContext(read("src/shared/dialog.js"), context, { filename: "src/shared/dialog.js" });
  return { AlzaDialog: vm.runInContext("AlzaDialog", context), document, icons };
}

const classes = (node) => node.className.split(/\s+/);
const click = (node, init = {}) => node.dispatch("click", { isTrusted: true, ...init });

test("open: záhlaví „AllyZap · název“, křížek s popiskem, obsah v rámečku; dialog modální v body", async () => {
  const { AlzaDialog, document, icons } = loadDialog();
  let closed = 0;
  const { dialog, body, header, section, closeButton, close } = AlzaDialog.open({ title: "Rozpočet seznamu", className: "x-test", closeLabel: "Zavřít", onClose: () => closed++ });
  assert.equal(dialog.tagName, "DIALOG");
  assert.deepEqual(classes(dialog), ["alza-price-tracker-history", "alza-price-tracker-dialog", "x-test"]);
  assert.equal(dialog.open, true, "showModal");
  assert.equal(document.body.children.at(-1), dialog);
  assert.deepEqual(dialog.children, [body]);
  assert.equal(body.className, "alza-price-tracker-history-body");
  assert.deepEqual(body.children, [header, section]);
  assert.equal(header.className, "alza-price-tracker-history-header");
  assert.equal(header.byClass("alza-price-tracker-history-eyebrow")[0].textContent, "AllyZap · Rozpočet seznamu");
  assert.equal(header.children.at(-1), closeButton);
  assert.equal(closeButton.className, "alza-price-tracker-history-close");
  assert.equal(closeButton.type, "button");
  assert.equal(closeButton.title, "Zavřít");
  assert.equal(closeButton.getAttribute("aria-label"), "Zavřít");
  assert.deepEqual(icons, ["close"]);
  assert.deepEqual(classes(section), ["alza-price-tracker-history-target", "alza-price-tracker-dialog-section"]);

  // Fokus po vložení obsahu na první pole – ne na křížek
  const input = section.appendChild(document.createElement("input"));
  section.appendChild(AlzaDialog.button("Uložit"));
  await tick();
  assert.equal(document.activeElement, input);

  // Křížek zavře, dialog zmizí z DOM a onClose se zavolá jednou
  click(closeButton);
  assert.equal(dialog.open, false);
  assert.equal(dialog.parentNode, null);
  assert.equal(closed, 1);
  close();
  assert.equal(closed, 1, "zavřený dialog se znovu nezavírá");
});

test("open: klik mimo zavře jen se stiskem na okolí a ne druhým klikem dvojkliku; section: false a vlastní fokus", async () => {
  const { AlzaDialog, document } = loadDialog();
  const { dialog, section } = AlzaDialog.open({ title: "A", closeLabel: "Zavřít" });
  // Tažení výběru z pole ven: stisk uvnitř, uvolnění na okolí
  section.dispatch("mousedown");
  dialog.dispatch("mousedown", { target: section });
  click(dialog);
  assert.equal(dialog.open, true);
  dialog.dispatch("mousedown");
  click(dialog, { detail: 2 });
  assert.equal(dialog.open, true, "druhý klik dvojkliku");
  dialog.dispatch("mousedown");
  click(dialog, { detail: 1 });
  assert.equal(dialog.open, false);

  // Bez rámečku (historie cen) a fokus na zadaný prvek / vypnutý
  const link = document.createElement("a");
  const opened = AlzaDialog.open({ title: "Historie cen", closeLabel: "Zavřít", section: false, focus: link });
  assert.equal(opened.section, null);
  assert.equal(opened.body.children.length, 1, "jen záhlaví");
  await tick();
  assert.equal(document.activeElement, link);
  document.activeElement = null;
  const off = AlzaDialog.open({ title: "Faktury", closeLabel: "Zavřít", focus: false });
  off.section.appendChild(document.createElement("select"));
  await tick();
  assert.equal(document.activeElement, null);
});

function openConfirm(AlzaDialog, options = {}) {
  const result = AlzaDialog.confirm({ title: "Smazat historii produktu", name: "Lenovo IdeaPad 5", text: "Smaže se historie.\n\nProdukt se dál hlídá.", confirmLabel: "Smazat", cancelLabel: "Zrušit", closeLabel: "Zavřít", ...options });
  return { result };
}

const lastDialog = (document) => document.body.children.at(-1);
const parts = (dialog) => {
  const section = dialog.byClass("alza-price-tracker-dialog-section")[0];
  const [cancel, accept] = section.byClass("alza-price-tracker-dialog-footer")[0].children;
  return { section, cancel, accept, closeButton: dialog.byClass("alza-price-tracker-history-close")[0] };
};

test("confirm: název, jméno tučně, odstavce vysvětlení, Zrušit + červené Smazat; fokus na Zrušit; true jen po potvrzení", async () => {
  const { AlzaDialog, document } = loadDialog();
  const { result } = openConfirm(AlzaDialog);
  const dialog = lastDialog(document);
  assert.ok(classes(dialog).includes("alza-price-tracker-confirm-dialog"));
  assert.equal(dialog.byClass("alza-price-tracker-history-eyebrow")[0].textContent, "AllyZap · Smazat historii produktu");
  const { section, cancel, accept } = parts(dialog);
  assert.deepEqual(
    section.children.map((node) => [node.tagName, node.className, node.textContent]),
    [
      ["P", "alza-price-tracker-dialog-name", "Lenovo IdeaPad 5"],
      ["P", "alza-price-tracker-dialog-text", "Smaže se historie."],
      ["P", "alza-price-tracker-dialog-text", "Produkt se dál hlídá."],
      ["DIV", "alza-price-tracker-dialog-footer", "ZrušitSmazat"],
    ]
  );
  assert.deepEqual(classes(cancel), ["alza-price-tracker-history-target-button", "alza-price-tracker-history-target-button--secondary"]);
  assert.deepEqual(classes(accept), ["alza-price-tracker-history-target-button", "alza-price-tracker-history-target-button--danger"]);
  assert.equal(accept.type, "button");
  await tick();
  assert.equal(document.activeElement, cancel, "Enter hned po otevření nic nesmaže");
  // Klik vyvolaný skriptem stránky nic nepotvrdí
  click(accept, { isTrusted: false });
  assert.equal(dialog.open, true);
  click(accept);
  assert.equal(await result, true);
  assert.equal(dialog.parentNode, null);
});

test("confirm: Zrušit, křížek, Esc i klik mimo = false; druhé potvrzení během otevřeného hned false", async () => {
  const { AlzaDialog, document } = loadDialog();
  const ways = {
    zrušit: (dialog) => click(parts(dialog).cancel),
    křížek: (dialog) => click(parts(dialog).closeButton),
    esc: (dialog) => dialog.close(), // Esc zavře <dialog> nativně (událost close)
    mimo: (dialog) => (dialog.dispatch("mousedown"), click(dialog)),
  };
  for (const [name, close] of Object.entries(ways)) {
    const { result } = openConfirm(AlzaDialog);
    const dialog = lastDialog(document);
    assert.equal(await AlzaDialog.confirm({ title: "Znovu", text: "", confirmLabel: "Smazat", cancelLabel: "Zrušit", closeLabel: "Zavřít" }), false, `${name}: druhé potvrzení`);
    assert.equal(document.body.children.length, 1, `${name}: druhý dialog se neotevřel`);
    close(dialog);
    assert.equal(await result, false, name);
    assert.equal(document.body.children.length, 0, `${name}: dialog zmizel`);
  }
  // Import (nic nemaže): modré tlačítko, bez jména a s jedním odstavcem
  const { result } = openConfirm(AlzaDialog, { name: null, text: "Importovat zálohu?", confirmLabel: "Importovat", danger: false });
  const { section, accept } = parts(lastDialog(document));
  assert.equal(accept.className, "alza-price-tracker-history-target-button");
  assert.equal(section.children.length, 2);
  click(accept);
  assert.equal(await result, true);
});

test("dialog.js: bez innerHTML, závisí jen na AlzaIcons; načtený všude, kde se používá (icons.js před ním, dialog.css)", () => {
  const source = read("src/shared/dialog.js").replace(/^\s*\/\/.*$/gm, ""); // Bez komentářů (zmiňují innerHTML)
  assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML/);
  const globals = new Set([...source.matchAll(/\b(Alza[A-Z]\w*)\b/g)].map(([, name]) => name));
  assert.deepEqual([...globals].sort(), ["AlzaDialog", "AlzaIcons"]);

  // Content script: icons.js → dialog.js → content.js (rozpočet, historie); CSS dialogu před main.css (ten upravuje
  // jen dialog historie)
  const manifest = JSON.parse(read("manifest.json"));
  const [content] = manifest.content_scripts;
  const at = (file) => content.js.indexOf(file);
  assert.ok(at("src/shared/icons.js") >= 0 && at("src/shared/icons.js") < at("src/shared/dialog.js"));
  assert.ok(at("src/shared/dialog.js") < at("src/content.js"));
  assert.ok(content.css.indexOf("css/dialog.css") >= 0 && content.css.indexOf("css/dialog.css") < content.css.indexOf("css/main.css"));

  // Stránky rozšíření: kdo volá AlzaDialog, načítá dialog.js (za icons.js) i css/dialog.css
  const users = { "src/options/options.html": /src="options[\w-]*\.js"|src="\.\.\/content\//, "src/extra/year.html": /src="year\.js"/ };
  for (const [page, marker] of Object.entries(users)) {
    const html = read(page);
    assert.match(html, marker, page);
    const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(([, src]) => src);
    const dialogAt = scripts.indexOf("../shared/dialog.js");
    assert.ok(dialogAt > scripts.indexOf("../shared/icons.js") && scripts.indexOf("../shared/icons.js") >= 0, `${page}: icons.js před dialog.js`);
    assert.match(html, /<link rel="stylesheet" href="\.\.\/\.\.\/css\/dialog\.css" \/>/, page);
  }
  // Ostatní stránky AlzaDialog nevolají (jinak by ho musely načíst)
  const pages = ["src/popup/popup.js", "src/extra/prices.js", "src/welcome/welcome.js", "src/help/help.js"];
  pages.forEach((file) => assert.doesNotMatch(read(file), /AlzaDialog/, file));
});

test("žádné okno prohlížeče: confirm / alert / prompt ani statický <dialog> v kódu rozšíření", () => {
  const files = [];
  const walk = (dir) =>
    fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).forEach((entry) => {
      const file = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(file);
      else if (/\.(js|html)$/.test(entry.name) && file !== "src/shared/dialog.js") files.push(file);
    });
  walk("src");
  const found = files.flatMap((file) => {
    const code = read(file).replace(/\/\*[\s\S]*?\*\//g, "").replace(/<!--[\s\S]*?-->/g, "").replace(/^\s*\/\/.*$/gm, "");
    return [...code.matchAll(/(?:^|[^.\w])(?:window\.)?(confirm|alert|prompt)\(|<dialog\b|\.showModal\(/gm)].map(([match]) => `${file}: ${match.trim()}`);
  });
  assert.deepEqual(found, []);
  // Potvrzení na stránce nastavení jdou přes confirmDialog (AlzaDialog.confirm s texty stránky)
  const options = ["src/options/options.js", "src/options/options-owned.js", "src/options/options-vouchers.js", "src/options/options-extra.js"].map(read).join("\n");
  assert.equal((options.match(/await confirmDialog\(\{/g) || []).length, 7);
});
