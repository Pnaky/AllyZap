// Načte content script (src/content.js a vyjmenované části z src/content/) nad jádrem a úložištěm do izolovaného
// kontextu (se společným dialogem src/shared/dialog.js) s malou náhradou DOM – pro testy vykreslení (graf a tabulka historie) a zápisů ze seznamu / detailu
// produktu v Node bez prohlížeče. AlzaPriceTracker.init() se nevolá, test si nastaví stav a volá metody přímo
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { loadCore } = require("./load-core");

const ROOT = path.resolve(__dirname, "..");

// Prvek HTML i SVG: jen to, co vykreslení používá (děti, text, atributy, třídy, posluchače, řádky tabulky).
// Text je mezi dětmi jako řetězec; rect = výsledek getBoundingClientRect (test si ho nastaví)
class FakeNode {
  constructor(tag) {
    Object.assign(this, { tagName: String(tag).toUpperCase(), childNodes: [], parentNode: null, attributes: new Map(), listeners: new Map() });
    Object.assign(this, { className: "", style: {}, dataset: {}, title: "", offsetWidth: 0, rect: { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 } });
  }
  get children() {
    return this.childNodes.filter((node) => node instanceof FakeNode);
  }
  get textContent() {
    return this.childNodes.map((node) => (node instanceof FakeNode ? node.textContent : node)).join("");
  }
  set textContent(value) {
    this.children.forEach((node) => (node.parentNode = null));
    this.childNodes = String(value) === "" ? [] : [String(value)];
  }
  appendChild(node) {
    if (node instanceof FakeNode) {
      node.remove();
      node.parentNode = this;
    }
    this.childNodes.push(node instanceof FakeNode ? node : String(node));
    return node;
  }
  append(...nodes) {
    nodes.forEach((node) => this.appendChild(node));
  }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.childNodes = this.parentNode.childNodes.filter((node) => node !== this);
    this.parentNode = null;
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }
  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }
  get classList() {
    const names = () => this.className.split(/\s+/).filter(Boolean);
    const set = (name, on) => (this.className = [...names().filter((item) => item !== name), ...(on ? [name] : [])].join(" "));
    return { contains: (name) => names().includes(name), add: (name) => set(name, true), remove: (name) => set(name, false), toggle: (name, on = !names().includes(name)) => set(name, on) };
  }
  addEventListener(type, listener) {
    this.listeners.set(type, [...(this.listeners.get(type) || []), listener]);
  }
  // Vyvolá událost jen na tomto prvku (bez bublání)
  dispatch(type, init = {}) {
    const event = { type, target: this, button: 0, preventDefault() {}, stopPropagation() {}, ...init };
    (this.listeners.get(type) || []).forEach((listener) => listener(event));
    return event;
  }
  getBoundingClientRect() {
    return this.rect;
  }
  createTHead() {
    return this.appendChild(new FakeNode("thead"));
  }
  createTBody() {
    return this.appendChild(new FakeNode("tbody"));
  }
  insertRow() {
    return this.appendChild(new FakeNode("tr"));
  }
  // Všichni potomci (do hloubky, v pořadí dokumentu) vyhovující podmínce; byClass / byTag jsou zkratky
  all(predicate = () => true) {
    return this.children.flatMap((child) => [...(predicate(child) ? [child] : []), ...child.all(predicate)]);
  }
  byClass(name) {
    return this.all((node) => node.classList.contains(name) || (node.getAttribute("class") || "").split(/\s+/).includes(name));
  }
  byTag(tag) {
    return this.all((node) => node.tagName === String(tag).toUpperCase());
  }
}

// Vrací { AlzaCore, AlzaStore, chrome, context, document, data, tracker }. files = části content scriptu načtené po
// src/content.js (např. "src/content/history.js"); pathname = adresa stránky na www.alza.cz. AlzaStore zapisuje
// přímo do náhradního úložiště (jako služba na pozadí) – data = jeho obsah
function loadContent({ storage = {}, files = [], pathname = "/Order1.htm" } = {}) {
  const { AlzaCore, chrome, context } = loadCore({ storage, files: ["src/shared/store.js"] });
  const document = { createElement: (tag) => new FakeNode(tag), createElementNS: (namespace, tag) => new FakeNode(tag) };
  document.body = document.createElement("body");
  const location = { origin: "https://www.alza.cz", hostname: "www.alza.cz", pathname, search: "", href: `https://www.alza.cz${pathname}` };
  Object.assign(context, {
    document,
    window: { location, addEventListener() {}, removeEventListener() {} },
    AlzaIcons: { create: () => document.createElement("svg"), prepend: (element) => element },
  });
  context.AlzaStore.isWriter = true;
  for (const file of ["src/shared/dialog.js", "src/content/texts.js", "src/content.js", ...files]) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), context, { filename: file });
  }
  const tracker = vm.runInContext("AlzaPriceTracker", context);
  Object.assign(tracker.state, { language: "cz", uiLanguage: "cz", locale: "cs-CZ", currencySymbol: "Kč" });
  return { AlzaCore, AlzaStore: context.AlzaStore, chrome, context, document, data: chrome.storage.local.data, tracker };
}

module.exports = { loadContent, FakeNode };
