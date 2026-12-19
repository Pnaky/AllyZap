// Srovnání cen a kdy koupit (AllyZap Extra). Srovnání: až 4 produkty s historií v jednom grafu (nejnižší cena k zaplacení,
// posledních 180 dní, barvy v pevném pořadí, legenda + popisek po najetí). Kdy koupit: hlídané produkty a jejich
// nejlevnější kalendářní měsíce z historie (AlzaYear.bestMonths). Jen z dat v prohlížeči
const PRICES_TEXTS = {
  cz: {
    title: "Srovnání cen a kdy koupit", subtitle: "AllyZap Extra · jen z dat ve vašem prohlížeči",
    locked: "Srovnání cen je funkce AllyZap Extra – zapněte ji v nastavení (zdarma, stačí povolit partnerské odkazy Alzy).", lockedButton: "Otevřít nastavení", soon: "Srovnání cen přijde brzy s AllyZap Extra – dáme vědět v novinkách.",
    compareTitle: "Srovnání historie cen", compareNote: "Vyberte až 4 produkty – uvidíte, který zlevňuje častěji a kde je teď cena vůči historii.",
    search: "Hledat produkt s historií cen…", noResults: "Nic nenalezeno.", maxReached: "Nejvýš 4 produkty.", empty: "Zatím nic nevybráno.", remove: "Odebrat",
    whenTitle: "Kdy koupit", whenNote: "Hlídané produkty a měsíce, kdy bývají nejlevnější (medián ceny z historie). S delší historií je odhad přesnější.",
    whenNone: "Zatím málo historie – ukáže se, až budou ceny aspoň ze dvou měsíců.", whenBest: "{0} · o {1} % levněji", cheaper: "levněji", dearer: "dráž", noWatched: "Zatím nehlídáte žádné produkty.",
  },
  sk: {
    title: "Porovnanie cien a kedy kúpiť", subtitle: "AllyZap Extra · len z údajov vo vašom prehliadači",
    locked: "Porovnanie cien je funkcia AllyZap Extra – zapnite ju v nastaveniach (zadarmo, stačí povoliť partnerské odkazy Alzy).", lockedButton: "Otvoriť nastavenia", soon: "Porovnanie cien príde čoskoro s AllyZap Extra – dáme vedieť v novinkách.",
    compareTitle: "Porovnanie histórie cien", compareNote: "Vyberte až 4 produkty – uvidíte, ktorý zlacňuje častejšie a kde je teraz cena oproti histórii.",
    search: "Hľadať produkt s históriou cien…", noResults: "Nič sa nenašlo.", maxReached: "Najviac 4 produkty.", empty: "Zatiaľ nič nevybrané.", remove: "Odobrať",
    whenTitle: "Kedy kúpiť", whenNote: "Strážené produkty a mesiace, keď bývajú najlacnejšie (medián ceny z histórie). S dlhšou históriou je odhad presnejší.",
    whenNone: "Zatiaľ málo histórie – ukáže sa, keď budú ceny aspoň z dvoch mesiacov.", whenBest: "{0} · o {1} % lacnejšie", cheaper: "lacnejšie", dearer: "drahšie", noWatched: "Zatiaľ nestrážite žiadne produkty.",
  },
  hu: {
    title: "Árak összehasonlítása és mikor vegye meg", subtitle: "AllyZap Extra · csak a böngészőben lévő adatokból",
    locked: "Az árak összehasonlítása az AllyZap Extra része – kapcsolja be a beállításokban (ingyenes, csak engedélyezni kell az Alza partnerlinkjeit).", lockedButton: "Beállítások megnyitása", soon: "Az árak összehasonlítása hamarosan érkezik az AllyZap Extrával – az újdonságokban szólunk.",
    compareTitle: "Ártörténet összehasonlítása", compareNote: "Válasszon legfeljebb 4 terméket – látni fogja, melyik lesz gyakrabban olcsóbb, és hol tart most az ár a történethez képest.",
    search: "Ártörténettel rendelkező termék keresése…", noResults: "Nincs találat.", maxReached: "Legfeljebb 4 termék.", empty: "Még nincs kiválasztva semmi.", remove: "Eltávolítás",
    whenTitle: "Mikor vegye meg", whenNote: "Figyelt termékek és a hónapok, amikor a legolcsóbbak szoktak lenni (az ártörténet mediánja). Hosszabb történettel pontosabb.",
    whenNone: "Még kevés az ártörténet – legalább két hónap árai után jelenik meg.", whenBest: "{0} · {1} %-kal olcsóbb", cheaper: "olcsóbb", dearer: "drágább", noWatched: "Még nem figyel egy terméket sem.",
  },
  en: {
    title: "Price comparison and when to buy", subtitle: "AllyZap Extra · only from data in your browser",
    locked: "Price comparison is an AllyZap Extra feature – turn it on in the settings (free, just allow Alza partner links).", lockedButton: "Open settings", soon: "Price comparison is coming soon with AllyZap Extra – we will let you know in What's new.",
    compareTitle: "Price history comparison", compareNote: "Pick up to 4 products – see which one drops more often and where the price is now compared to its history.",
    search: "Search a product with price history…", noResults: "Nothing found.", maxReached: "At most 4 products.", empty: "Nothing selected yet.", remove: "Remove",
    whenTitle: "When to buy", whenNote: "Watched products and the months when they tend to be cheapest (median price from history). The longer the history, the better the estimate.",
    whenNone: "Not enough history yet – shows once there are prices from at least two months.", whenBest: "{0} · {1} % cheaper", cheaper: "cheaper", dearer: "pricier", noWatched: "You are not watching any products yet.",
  },
};
// Pevné pořadí barev série (barva patří produktu podle pořadí výběru, odebrání nepřebarví ostatní)
const SERIES = ["#263f6a", "#ee771a", "#0094e7", "#6f7d00"];
const MONTH_STEPS = ["#f1f4f9", "#d4deee", "#a9bcdc", "#6f8fc0", "#3d62a0", "#263f6a"];
const MAX_SERIES = 4;
const WINDOW_DAYS = 180;

let lang = "cs";
// Slovník a formát dat podle jazyka rozšíření (AlzaCore: "cs" → slovník "cz", locale cs-CZ)
const t = (key, ...params) => AlzaCore.fillTemplate(PRICES_TEXTS[AlzaCore.toTextLanguage(lang)]?.[key] ?? PRICES_TEXTS.cz[key] ?? key, params);
const pageLocale = () => AlzaCore.textLocales[AlzaCore.toTextLanguage(lang)];
const el = (tag, className = "", text = null) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null) node.textContent = text;
  return node;
};

let products = []; // [{ key, name, domain }]
const selected = []; // [{ key, name, domain, color, entries }]

async function init() {
  const settings = await AlzaCore.getSettings();
  lang = AlzaCore.getUiLanguage(settings);
  document.documentElement.lang = lang;
  AlzaExtra.applyTheme(document, settings);
  document.title = t("title");
  document.getElementById("title").textContent = t("title");
  document.getElementById("subtitle").textContent = t("subtitle");
  const content = document.getElementById("content");
  if (!AlzaExtra.isOn(settings)) {
    const card = el("div", "card");
    const button = el("button", "", t("lockedButton"));
    button.type = "button";
    button.addEventListener("click", () => chrome.tabs.create({ url: chrome.runtime.getURL("src/options/options.html#s-extra") }));
    // Před vydáním Extra (AlzaExtra.comingSoon) jen upoutávka „brzy“ – zapnout v nastavení zatím nejde
    if (AlzaExtra.comingSoon) card.append(el("p", "note", t("soon")));
    else card.append(el("p", "note", t("locked")), button);
    content.replaceChildren(card);
    return;
  }
  const keys = AlzaCore.storageKeys;
  const data = await chrome.storage.local.get([keys.browsed, keys.watchProducts, keys.targets, keys.watchLists]);
  const names = {};
  [data[keys.browsed], data[keys.watchProducts], data[keys.targets]].forEach((map) =>
    Object.entries(map || {}).forEach(([key, item]) => item?.name && !names[key] && (names[key] = item.name))
  );
  const watched = new Set([...Object.keys(data[keys.watchProducts] || {}), ...Object.keys(data[keys.targets] || {})]);
  // Produkty hlídaných seznamů: { adresa produktu: { name, image } } (content/watch.js) – adresa je klíč; jen adresy
  // Alzy (data ze zálohy nemusí sedět)
  Object.values(data[keys.watchLists] || {}).forEach((list) =>
    Object.entries(list?.products || {}).forEach(([url, product]) => {
      if (!AlzaCore.isAlzaUrl(url)) return;
      let domain;
      try {
        domain = AlzaCore.getDomainKey(new URL(url).hostname);
      } catch {
        return;
      }
      const key = AlzaCore.getProductKey(domain, url);
      watched.add(key);
      if (typeof product?.name === "string" && product.name) names[key] ||= product.name;
    })
  );
  // Jen klíče (storage.local.getKeys – novější prohlížeče), jinde celé storage
  const allKeys = typeof chrome.storage.local.getKeys === "function" ? await chrome.storage.local.getKeys() : Object.keys(await chrome.storage.local.get(null));
  const historyKeys = allKeys.filter((key) => key.startsWith(AlzaCore.storagePrefixes.history));
  products = historyKeys
    .map((key) => key.slice(AlzaCore.storagePrefixes.history.length))
    .map((key) => ({ key, name: names[key] || key, domain: key.split("_").slice(0, 2).join("_"), watched: watched.has(key) }));
  content.replaceChildren(renderCompare(), await renderWhen());
}

// === Srovnání ===

// Produkt jde přidat do grafu: nic vybraného, nebo stejná Alza (měna) jako vybrané produkty
const isComparable = (product) => selected.length === 0 || product.domain === selected[0].domain;

function renderCompare() {
  const card = el("section", "card");
  card.append(el("h2", "", t("compareTitle")), el("p", "note", t("compareNote")));
  const search = el("input");
  search.type = "search";
  search.placeholder = t("search");
  search.setAttribute("aria-label", t("search"));
  const results = el("div", "results");
  results.hidden = true;
  const chips = el("div", "chips");
  const chart = el("div", "chart");
  const picker = el("div", "picker");
  picker.append(search);
  // Plný graf: krátká poznámka pod hledáním místo okna prohlížeče (alert) – zmizí po chvíli nebo po změně výběru
  const limitNote = el("p", "note limit-note", t("maxReached"));
  limitNote.hidden = true;
  limitNote.setAttribute("role", "status");
  let limitTimer = null;
  const showLimit = (on) => {
    clearTimeout(limitTimer);
    limitNote.hidden = !on;
    if (on) limitTimer = setTimeout(() => (limitNote.hidden = true), 4000);
  };
  card.append(picker, limitNote, results, chips, chart);

  const refresh = () => {
    showLimit(false);
    chips.replaceChildren(
      ...selected.map((item) => {
        const chip = el("span");
        const swatch = el("i");
        swatch.style.background = item.color;
        const remove = el("button", "", "×");
        remove.type = "button";
        remove.setAttribute("aria-label", `${t("remove")} ${item.name}`);
        remove.addEventListener("click", () => {
          selected.splice(selected.indexOf(item), 1);
          refresh();
        });
        chip.append(swatch, item.name.length > 50 ? `${item.name.slice(0, 49)}…` : item.name, remove);
        return chip;
      })
    );
    if (!selected.length) chips.append(el("span", "", t("empty")));
    renderChart(chart);
  };
  search.addEventListener("input", () => {
    const query = search.value.trim().toLowerCase();
    if (query.length < 2) {
      results.hidden = true;
      return;
    }
    // Po prvním vybraném produktu jen produkty téže Alzy – osa grafu má jednu měnu
    const found = products.filter((product) => isComparable(product) && product.name.toLowerCase().includes(query) && !selected.some((item) => item.key === product.key)).slice(0, 30);
    results.replaceChildren(...(found.length ? found : [null]).map((product) => {
      if (!product) return el("div", "note", t("noResults"));
      const button = el("button", "", product.name);
      button.type = "button";
      button.addEventListener("click", async () => {
        if (selected.length >= MAX_SERIES) return showLimit(true);
        if (!isComparable(product)) return;
        const historyKey = AlzaCore.storagePrefixes.history + product.key;
        const { [historyKey]: entries = [] } = await chrome.storage.local.get(historyKey);
        const used = new Set(selected.map((item) => item.color));
        selected.push({ ...product, entries, color: SERIES.find((color) => !used.has(color)) });
        search.value = "";
        results.hidden = true;
        refresh();
      });
      return button;
    }));
    results.hidden = false;
  });
  refresh();
  return card;
}

// Graf: osa x = čas (posledních 180 dní), osa y = cena; schodovitá čára nejnižší ceny každého produktu
function renderChart(box) {
  box.replaceChildren();
  if (!selected.length) return;
  const now = Date.now();
  const from = now - WINDOW_DAYS * 24 * 60 * 60 * 1000;
  const series = selected.map((item) => ({
    ...item,
    points: item.entries
      .map((entry) => ({ t: entry.t, v: AlzaYear.entryPrice(entry) }))
      .filter((point) => point.v && point.t >= from - 60 * 24 * 60 * 60 * 1000)
      .sort((a, b) => a.t - b.t),
  }));
  const values = series.flatMap((item) => item.points.map((point) => point.v));
  if (!values.length) return;
  const [width, height, left, right, top, bottom] = [900, 320, 70, 16, 16, 30];
  const min = Math.min(...values) * 0.95;
  const max = Math.max(...values) * 1.03;
  const x = (time) => left + ((Math.max(time, from) - from) / (now - from)) * (width - left - right);
  const y = (value) => top + (1 - (value - min) / (max - min || 1)) * (height - top - bottom);
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", t("compareTitle"));
  const add = (tag, attributes, text = null) => {
    const node = document.createElementNS(ns, tag);
    Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, value));
    if (text !== null) node.textContent = text;
    svg.append(node);
    return node;
  };
  // Všechny vybrané produkty jsou z jedné Alzy (isComparable); € se dvěma desetinnými místy, Kč a Ft bez nich
  const currency = (value) => AlzaCore.formatPrice(value, selected[0].domain);
  for (let step = 0; step <= 4; step++) {
    const value = min + ((max - min) * step) / 4;
    add("line", { x1: left, x2: width - right, y1: y(value), y2: y(value), stroke: "#eef0f3" });
    add("text", { x: left - 8, y: y(value) + 4, "text-anchor": "end", "font-size": 11, fill: "#4a4f57" }, currency(value));
  }
  for (let month = 0; month <= 6; month++) {
    const time = from + ((now - from) * month) / 6;
    add("text", { x: x(time), y: height - 8, "text-anchor": "middle", "font-size": 11, fill: "#4a4f57" }, new Date(time).toLocaleDateString(pageLocale(), { day: "numeric", month: "numeric" }));
  }
  series.forEach((item) => {
    let path = "";
    let previous = null;
    item.points.forEach((point) => {
      const px = x(point.t);
      path += previous === null ? `M${px},${y(point.v)}` : `H${px}V${y(point.v)}`;
      previous = point;
    });
    if (previous) path += `H${x(now)}`;
    add("path", { d: path, fill: "none", stroke: item.color, "stroke-width": 2, "stroke-linejoin": "round" });
  });
  const cursor = add("line", { y1: top, y2: height - bottom, stroke: "#9aa3b0", "stroke-dasharray": "3 3", visibility: "hidden" });
  const tip = el("div", "tip");
  tip.hidden = true;
  svg.addEventListener("mousemove", (event) => {
    const box = svg.getBoundingClientRect();
    const px = ((event.clientX - box.left) / box.width) * width;
    if (px < left) return;
    const time = from + ((px - left) / (width - left - right)) * (now - from);
    cursor.setAttribute("x1", px);
    cursor.setAttribute("x2", px);
    cursor.setAttribute("visibility", "visible");
    const lines = series.map((item) => {
      const point = [...item.points].reverse().find((candidate) => candidate.t <= time);
      return `${item.name.slice(0, 40)}: ${point ? currency(point.v) : "–"}`;
    });
    tip.textContent = `${new Date(time).toLocaleDateString(pageLocale())}\n${lines.join("\n")}`;
    tip.style.whiteSpace = "pre";
    tip.style.left = `${Math.min(event.clientX - box.left + 12, box.width - 260)}px`;
    tip.hidden = false;
  });
  svg.addEventListener("mouseleave", () => {
    cursor.setAttribute("visibility", "hidden");
    tip.hidden = true;
  });
  box.append(svg, tip);
}

// === Kdy koupit ===

async function renderWhen() {
  const card = el("section", "card");
  card.append(el("h2", "", t("whenTitle")), el("p", "note", t("whenNote")));
  const watched = products.filter((product) => product.watched);
  if (!watched.length) {
    card.append(el("p", "note", t("noWatched")));
    return card;
  }
  const historyKeys = watched.map((product) => AlzaCore.storagePrefixes.history + product.key);
  const histories = await chrome.storage.local.get(historyKeys);
  const monthNames = Array.from({ length: 12 }, (_, month) => new Date(2024, month, 1).toLocaleDateString(pageLocale(), { month: "short" }));
  const table = el("table");
  const head = el("tr");
  head.append(el("th"), ...monthNames.map((name) => el("th", "", name)), el("th"));
  table.append(head);
  let shown = 0;
  watched.forEach((product) => {
    const result = AlzaYear.bestMonths(histories[AlzaCore.storagePrefixes.history + product.key]);
    const row = el("tr");
    row.append(el("td", "", product.name));
    if (!result) {
      const cell = el("td", "best-label", t("whenNone"));
      cell.colSpan = 13;
      row.append(cell);
    } else {
      shown++;
      const known = result.months.filter((value) => value !== null);
      const [low, high] = [Math.min(...known), Math.max(...known)];
      result.months.forEach((value, month) => {
        const cell = el("td", "month");
        if (value !== null) {
          // Levnější měsíc = tmavší (sekvenční škála jedné barvy)
          const share = high > low ? (high - value) / (high - low) : 0;
          cell.style.background = MONTH_STEPS[1 + Math.round(share * (MONTH_STEPS.length - 2))];
          cell.title = `${monthNames[month]}: ${AlzaCore.formatPrice(value, product.domain)}`;
        } else cell.style.background = MONTH_STEPS[0];
        row.append(cell);
      });
      const best = el("td", "best-label");
      const label = el("b", "", monthNames[result.best]);
      best.append(label, ` · ${t("whenBest", "", result.saving).replace(/^ · /, "").replace(/^\s*·\s*/, "")}`);
      row.append(best);
    }
    table.append(row);
  });
  const legend = el("div", "legend");
  legend.append(`${t("dearer")} `, ...MONTH_STEPS.slice(1).map((color) => Object.assign(el("i"), { style: `background:${color}` })), ` ${t("cheaper")}`);
  card.append(table, legend);
  if (!shown) card.append(el("p", "note", t("whenNone")));
  return card;
}

init().catch((error) => {
  console.error("Srovnání cen:", error);
  document.getElementById("content").replaceChildren(el("p", "card", String(error?.message || error)));
});

// AllyZap Extra: partnerský kód u kliknutí na odkaz na Alzu (AlzaExtra.trackAffiliateClicks)
AlzaExtra.trackAffiliateClicks(document);
