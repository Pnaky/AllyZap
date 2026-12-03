// Malý napodobený DOM pro testy content scriptů výpisu a nákupního seznamu (listing-memory.js, browsing.js,
// category.js, content/watch.js) – třídy, atributy, děti a selektory, které skripty používají. Stejný přístup jako
// v tests/audit-2026-11-16-vypisy.test.js, navíc fokus klávesnice (focus, activeElement, :focus-visible), contains,
// matches, klik vyvolaný skriptem stránky (isTrusted: false) a vlastnosti odkazů a obrázků (href, src).
const BASE = "https://www.alza.cz";

function parseCompound(text) {
  const match = text.match(/^([a-z][\w-]*)?((?:\.[\w-]+|#[\w-]+|\[[^\]]+\])*)$/i);
  if (!match) throw new Error(`test: nepodporovaný selektor „${text}“`);
  const parts = match[2].match(/\.[\w-]+|#[\w-]+|\[[^\]]+\]/g) || [];
  return {
    tag: match[1]?.toLowerCase() || null,
    classes: parts.filter((part) => part[0] === ".").map((part) => part.slice(1)),
    id: parts.find((part) => part[0] === "#")?.slice(1) || null,
    attrs: parts
      .filter((part) => part[0] === "[")
      .map((part) => {
        const [, name, operator, value] = part.match(/^\[([\w-]+)(?:([\^*]?=)["']?([^"'\]]*)["']?)?\]$/) || [];
        if (!name) throw new Error(`test: nepodporovaný atribut „${part}“`);
        return { name, operator: operator || null, value: value ?? null };
      }),
  };
}

class El {
  constructor(tag, className = "") {
    Object.assign(this, { tag: tag.toLowerCase(), nodeType: 1, className, children: [], parentElement: null, attrs: {}, dataset: {}, listeners: {}, text: "", title: "", disabled: false, isRoot: false, page: null });
    this.style = { order: "", removeProperty: (name) => (this.style[name] = "") };
  }
  get classList() {
    const names = () => this.className.split(/\s+/).filter(Boolean);
    const set = (list) => (this.className = [...new Set(list)].join(" "));
    return {
      contains: (name) => names().includes(name),
      add: (...added) => set([...names(), ...added]),
      remove: (...removed) => set(names().filter((name) => !removed.includes(name))),
      toggle: (name, on = !names().includes(name)) => (set(on ? [...names(), name] : names().filter((other) => other !== name)), on),
    };
  }
  get tagName() {
    return this.tag.toUpperCase();
  }
  // Odkaz a obrázek: vlastnost je úplná adresa, atribut zůstává, jak je zapsaný
  get href() {
    return this.hasAttribute("href") ? new URL(this.attrs.href, BASE).href : "";
  }
  get src() {
    return this.hasAttribute("src") ? new URL(this.attrs.src, BASE).href : "";
  }
  get currentSrc() {
    return this.src;
  }
  get textContent() {
    return this.text + this.children.map((child) => child.textContent).join("");
  }
  set textContent(value) {
    this.text = String(value);
    this.children.forEach((child) => (child.parentElement = null));
    this.children = [];
  }
  get isConnected() {
    return this.isRoot || Boolean(this.parentElement?.isConnected);
  }
  get firstElementChild() {
    return this.children[0] || null;
  }
  get nextElementSibling() {
    const siblings = this.parentElement?.children || [];
    return siblings[siblings.indexOf(this) + 1] || null;
  }
  get previousElementSibling() {
    const siblings = this.parentElement?.children || [];
    return siblings[siblings.indexOf(this) - 1] || null;
  }
  // Stránka (createPage), ve které prvek je – drží prvek s fokusem
  get root() {
    let node = this;
    while (node.parentElement) node = node.parentElement;
    return node.isRoot ? node : null;
  }
  contains(node) {
    for (let current = node; current; current = current.parentElement) if (current === this) return true;
    return false;
  }
  insert(node, index) {
    node.remove();
    node.parentElement = this;
    this.children.splice(index, 0, node);
    return node;
  }
  appendChild(node) {
    return this.insert(node, this.children.length);
  }
  append(...nodes) {
    nodes.forEach((node) => this.appendChild(node));
  }
  prepend(node) {
    this.insert(node, 0);
  }
  before(node) {
    node.remove();
    this.parentElement.insert(node, this.parentElement.children.indexOf(this));
  }
  after(node) {
    node.remove();
    this.parentElement.insert(node, this.parentElement.children.indexOf(this) + 1);
  }
  // Odebraný prvek s fokusem (nebo jeho předek) fokus ztrácí – v prohlížeči spadne na <body>
  remove() {
    if (!this.parentElement) return;
    const page = this.root?.page;
    if (page && this.contains(page.document.activeElement)) page.document.activeElement = page.body;
    this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1);
    this.parentElement = null;
  }
  // Fokus dostane jen připojené tlačítko / odkaz nebo prvek s tabIndex, které nejsou vypnuté. Způsob (klávesnice ×
  // myš) zůstává podle toho, jak fokus přišel naposledy – jako :focus-visible v prohlížeči
  focus() {
    const page = this.root?.page;
    const focusable = ["button", "a", "input"].includes(this.tag) || this.tabIndex !== undefined;
    if (page && focusable && !this.disabled) page.document.activeElement = this;
  }
  setAttribute(name, value) {
    this.attrs[name] = String(value);
  }
  getAttribute(name) {
    return Object.hasOwn(this.attrs, name) ? this.attrs[name] : null;
  }
  hasAttribute(name) {
    return Object.hasOwn(this.attrs, name);
  }
  removeAttribute(name) {
    delete this.attrs[name];
  }
  toggleAttribute(name, on = !this.hasAttribute(name)) {
    if (on) this.attrs[name] = "";
    else delete this.attrs[name];
    return on;
  }
  addEventListener(type, handler) {
    (this.listeners[type] ||= []).push(handler);
  }
  // Klik uživatele; { isTrusted: false } = klik vyvolaný skriptem stránky (element.click(), dispatchEvent).
  // Vrací událost (prevented / stopped = co s ní posluchači udělali)
  click({ isTrusted = true } = {}) {
    const event = { isTrusted, type: "click", target: this, prevented: false, stopped: false };
    event.preventDefault = () => (event.prevented = true);
    event.stopPropagation = () => (event.stopped = true);
    if (!this.disabled) (this.listeners.click || []).forEach((handler) => handler(event));
    return event;
  }
  // Fokus klávesnicí (Tab) × kliknutím myší – podle toho platí :focus-visible (i pro pozdější focus() ze skriptu)
  focusBy(keyboard) {
    const page = this.root?.page;
    if (page) page.document.keyboardFocus = keyboard;
    this.focus();
  }
  matchesCompound({ tag, classes, id, attrs }) {
    if (tag && tag !== this.tag) return false;
    if (id && this.attrs.id !== id) return false;
    if (!classes.every((name) => this.classList.contains(name))) return false;
    return attrs.every(({ name, operator, value }) => {
      // Třídy drží className, ne atribut ([class*="alza-price-tracker"] v AlzaCore.isOwnMutation)
      const actual = name === "class" ? this.className || null : this.getAttribute(name);
      if (actual === null) return false;
      if (operator === "=") return actual === value;
      if (operator === "^=") return actual.startsWith(value);
      if (operator === "*=") return actual.includes(value);
      return true;
    });
  }
  matches(selector) {
    if (selector === ":focus-visible") {
      const document = this.root?.page?.document;
      return Boolean(document) && document.activeElement === this && document.keyboardFocus === true;
    }
    return this.matchesCompound(parseCompound(selector));
  }
  // Jeden selektor bez čárek: „a b c“ (potomci) nebo „:scope > x“ (přímé děti)
  matchesChain(chain, scope) {
    if (!this.matchesCompound(chain.at(-1))) return false;
    let node = this.parentElement;
    for (let index = chain.length - 2; index >= 0; index--) {
      while (node && node !== scope?.parentElement && !node.matchesCompound(chain[index])) node = node.parentElement;
      if (!node || node === scope?.parentElement) return false;
      node = node.parentElement;
    }
    return true;
  }
  descendants(out = []) {
    this.children.forEach((child) => {
      out.push(child);
      child.descendants(out);
    });
    return out;
  }
  querySelectorAll(selector) {
    const found = new Set();
    selector.split(",").forEach((single) => {
      const text = single.trim();
      if (text.startsWith(":scope >")) {
        const compound = parseCompound(text.slice(":scope >".length).trim());
        this.children.filter((child) => child.matchesCompound(compound)).forEach((child) => found.add(child));
        return;
      }
      const chain = text.split(/\s+/).map(parseCompound);
      this.descendants().filter((node) => node.matchesChain(chain, this)).forEach((node) => found.add(node));
    });
    return this.descendants().filter((node) => found.has(node)); // V pořadí dokumentu
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
  closest(selector) {
    const compounds = selector.split(",").map((single) => parseCompound(single.trim()));
    for (let node = this; node; node = node.parentElement) if (compounds.some((compound) => node.matchesCompound(compound))) return node;
    return null;
  }
}

// Stránka: <html><body><div class="wrap"><div id="boxes">…</div></div></body></html> (withBoxes: false = bez #boxes)
function createPage({ withBoxes = true } = {}) {
  const html = new El("html");
  html.isRoot = true;
  const body = html.appendChild(new El("body"));
  const wrap = body.appendChild(new El("div", "wrap"));
  const boxes = wrap.appendChild(new El("div"));
  if (withBoxes) boxes.attrs.id = "boxes";
  const listeners = {};
  const document = {
    documentElement: html,
    body,
    activeElement: body,
    keyboardFocus: false,
    visibilityState: "visible",
    querySelector: (selector) => html.querySelector(selector),
    querySelectorAll: (selector) => html.querySelectorAll(selector),
    createElement: (tag) => new El(tag),
    addEventListener: (type, handler) => (listeners[type] ||= []).push(handler),
  };
  const page = { html, body, wrap, boxes, document };
  html.page = page;

  // Dlaždice výpisu jako na alza.cz (2026-11-20): fotka v odkazu a.pc s popiskem „Název - Druh zboží“, název v a.name
  // (i s reklamním dovětkem Alzy), popisek .Description. alt / src = null → fotka bez atributu; photo: false = bez fotky
  page.tile = (id, name, { description = "", parent = boxes, alt = undefined, src = undefined, photo = true, type = "Televize" } = {}) => {
    const item = parent.appendChild(new El("div", "browsingitem canBuy"));
    item.attrs["data-id"] = String(id);
    const href = `/produkt-d${id}.htm`;
    let image = null;
    if (photo) {
      const photoLink = item.appendChild(new El("a", "pc browsinglink js-box-link"));
      photoLink.attrs.href = href;
      image = photoLink.appendChild(new El("img", "js-box-image box-image"));
      const altText = alt === undefined ? `${name} - ${type}` : alt;
      const srcText = src === undefined ? `https://image.alza.cz/products/P${id}/P${id}.jpg?width=230&height=230` : src;
      if (altText !== null) image.attrs.alt = altText;
      if (srcText !== null) image.attrs.src = srcText;
    }
    const link = item.appendChild(new El("a", "name browsinglink js-box-link"));
    link.attrs.href = href;
    link.textContent = name;
    const text = item.appendChild(new El("div", "Description"));
    text.textContent = description;
    return { item, link, image, description: text };
  };
  // Filtr „Značka“ výpisu: <div id="producers"><div id="producer-1" class="parameterValue producer" title="Samsung">
  page.setProducers = (names) => {
    html.querySelector("#producers")?.remove();
    if (!names) return null;
    const filter = body.appendChild(new El("div"));
    filter.attrs.id = "producers";
    names.forEach((name, index) => {
      const value = filter.appendChild(new El("div", "parameterValue producer"));
      value.attrs.id = `producer-${index + 1}`;
      if (name !== null) value.attrs.title = name;
    });
    return filter;
  };
  return page;
}

const windowAt = (pathname) => ({ location: { hostname: "www.alza.cz", origin: BASE, hash: "", search: "", pathname, href: `${BASE}${pathname}` } });
const observerStub = class {
  observe() {}
  disconnect() {}
};

module.exports = { El, createPage, windowAt, observerStub, BASE };
