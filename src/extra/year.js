// Stránka Rok s AllyZap – pro všechny (bez Extra s pozvánkou do Extra dole). Bez Mých nákupů výzva k jejich
// zapnutí (objednávky jsou podklad). Jinak přehled roku (AlzaYear) a příběh na celou obrazovku – karta jde uložit jako
// obrázek 1080 × 1920 (canvas, nic se neodesílá), volitelně bez částek.
const COLORS = { navy: "#263f6a", lime: "#c9dd03" };
const HEAT_STEPS = ["#f1f4f9", "#d4deee", "#a9bcdc", "#6f8fc0", "#3d62a0", "#263f6a"];
const ICON_URL = chrome.runtime.getURL("img/icon-128.png");

let settings = null;
let uiLanguage = "cs";
let domain = "alza_cz";
let stats = null;
let year = new Date().getFullYear();
let storyIndex = 0;
let hideAmounts = false;
let extraOn = false;

// Slovník a formát dat podle jazyka rozšíření (AlzaCore: "cs" → slovník "cz", locale cs-CZ)
// Texty v jazyce stránky; pro rok před letošním „letos / loni“ z <klíč>Past (AllyZapStoryCards.translator)
const t = (key, ...params) => AllyZapStoryCards.translator(YEAR_TEXTS, uiLanguage, year)(key, ...params);
// Jednotka v tvaru podle počtu (YEAR_TEXTS „1|2–4|5 a víc“ – AllyZapStoryCards.pluralForm)
const unit = (key, count) => AllyZapStoryCards.pluralForm(t(key), count);
const yearLocale = () => AlzaCore.textLocales[AlzaCore.toTextLanguage(uiLanguage)];
// € se dvěma desetinnými místy, Kč a Ft bez nich (AlzaCore.formatPrice)
const money = (value) => AlzaCore.formatPrice(value, domain);
// Měna domény a částka bez ní (Rok v číslech: měna je v popisku – „utraceno v Kč“)
const currency = () => (AlzaCore.domains[domain] || AlzaCore.domains.alza_cz).currency;
const amountOnly = (value) => money(value).slice(0, -(currency().length + 1));
const number = (value, digits = 0) => Number(value).toLocaleString(yearLocale(), { maximumFractionDigits: digits });

function element(tag, className = "", text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null) node.textContent = text;
  return node;
}

function icon(name) {
  return AlzaIcons.create(document, name) || document.createTextNode("");
}

// === Načtení ===

async function init() {
  settings = await AlzaCore.getSettings();
  uiLanguage = AlzaCore.getUiLanguage(settings);
  domain = AlzaCore.getPrimaryDomain(settings);
  document.documentElement.lang = uiLanguage;
  AlzaExtra.applyTheme(document, settings);
  AlzaIcons.decorate(document.querySelector(".app-header"));
  document.getElementById("badgeText").textContent = t("badge");
  document.getElementById("storySave").textContent = t("saveImage");
  document.getElementById("storyShare").textContent = t("share");
  document.getElementById("storyLink").textContent = t("linkButton");
  document.getElementById("storyPoster").textContent = t("posterButton");
  document.getElementById("storyClose").textContent = t("close");
  // Přehled roku je pro všechny (od 2026-12-06); štítek Extra jen s Extra, bez něj pozvánka dole (renderExtraInvite)
  extraOn = AlzaExtra.isOn(settings);
  document.getElementById("badge").hidden = !extraOn;
  // Přehled je viděný – upoutávka v okně rozšíření se letos už neukáže (AlzaCore.getExtraTeaser)
  AlzaStore.run({ type: "assign", key: AlzaCore.storageKeys.extraState, values: { yearSeen: new Date().getFullYear() } }).catch(() => {});
  if (!settings.ownedItems) return renderNotice("noOwnedTitle", "noOwnedText", "noOwnedButton", enableOwned);
  const { [AlzaCore.storageKeys.ownedOrders]: ownedOrders } = await chrome.storage.local.get(AlzaCore.storageKeys.ownedOrders);
  const years = AlzaYear.getYears(ownedOrders, domain);
  const current = new Date().getFullYear();
  if (!years.includes(current)) years.unshift(current);
  year = years.includes(Number(new URLSearchParams(location.search).get("year"))) ? Number(new URLSearchParams(location.search).get("year")) : years[0];
  const select = document.getElementById("year");
  select.replaceChildren(...years.map((value) => new Option(String(value), String(value), false, value === year)));
  select.onchange = () => {
    year = Number(select.value);
    render().catch(console.error);
  };
  await render();
}

function openSettings(hash) {
  chrome.tabs.create({ url: chrome.runtime.getURL(`src/options/options.html${hash}`) });
}

// Moje nákupy: zapnout a hned načíst objednávky (služba na pozadí, s přihlášením na Alze). Když se volba neuloží,
// tlačítko jde zmáčknout znovu a chyba je v textu výzvy (text = odstavec pod nadpisem)
async function enableOwned(button, text) {
  button.disabled = true;
  try {
    await AlzaStore.run({ type: "assign", key: AlzaCore.storageKeys.settings, values: { ownedItems: true } });
  } catch (error) {
    text.textContent = t("enableFailed", error?.message || error);
    button.disabled = false;
    return;
  }
  await chrome.runtime.sendMessage({ action: "ownedSync" }).catch(() => null);
  location.reload();
}

function renderNotice(titleKey, textKey, buttonKey, action) {
  document.title = t("pageTitle", year);
  document.getElementById("title").textContent = t("pageTitle", year);
  document.getElementById("year").hidden = true;
  const box = element("div", "card notice");
  const button = element("button", "primary", t(buttonKey));
  button.type = "button";
  const text = element("p", "", t(textKey));
  button.addEventListener("click", () => action(button, text));
  box.append(element("h1", "", t(titleKey)), text, button);
  document.getElementById("content").replaceChildren(box);
}

async function render() {
  const range = AlzaYear.yearRange(year);
  stats = await AlzaYear.load({ ...range, domain });
  document.title = t("pageTitle", year);
  document.getElementById("title").textContent = t("pageTitle", year);
  document.getElementById("subtitle").textContent = t("subtitle", new URL(AlzaCore.domains[domain].origin).hostname.replace(/^www\./, ""));
  if (!stats.orders) {
    const box = element("div", "card notice");
    box.append(element("p", "", t("noOrders")));
    document.getElementById("content").replaceChildren(box);
    return;
  }
  const pricesLink = element("a", "prices-link", t("pricesLink"));
  pricesLink.href = chrome.runtime.getURL("src/extra/prices.html");
  pricesLink.target = "_blank";
  // Srovnání cen je Extra – bez něj ho nabízí pozvánka do Extra
  document.getElementById("content").replaceChildren(...[renderHero(), renderTiles(), extraOn && pricesLink, element("p", "foot", t("footer"))].filter(Boolean));
  AlzaIcons.decorate(document.getElementById("content"));
}

// === Přehled ===

function renderHero() {
  const { saved } = stats;
  const hero = element("section", "hero");
  const left = element("div");
  const play = element("button", "primary play", t("playStory"));
  play.type = "button";
  play.addEventListener("click", () => openStory(0));
  left.append(element("small", "", t("heroKicker")), element("h1", "", t(saved.total > 0 ? "heroTitle" : "heroTitleNone")), element("p", "", t("heroText")), play);
  const right = element("div");
  const big = element("div", "big");
  if (saved.total > 0) big.append(number(Math.round(saved.total)), element("span", "", AlzaCore.domains[domain].currency));
  else big.append(number(stats.orders), element("span", "", unit("ordersUnit", stats.orders)));
  const split = element("ul", "split");
  const line = (key, count, amount) => {
    if (!count) return;
    const item = element("li", "", t(key, count));
    if (amount > 0) item.append(element("b", "", money(amount)));
    split.append(item);
  };
  line("savedWait", saved.wait.count, saved.wait.amount);
  line("savedRebuy", saved.rebuy.count, saved.rebuy.amount);
  line("savedVouchers", saved.vouchers.count, saved.vouchers.amount);
  if (!split.children.length) split.append(element("li", "", t("savedNone")));
  right.append(big, split);
  hero.append(left, right);
  return hero;
}

function tile(iconName, titleKey, wide = false) {
  const box = element("div", `tile${wide ? " wide" : ""}`);
  const heading = element("h3", "", t(titleKey));
  AlzaIcons.prepend(heading, iconName);
  box.append(heading);
  return box;
}

function bigNumber(value, unit = "") {
  const node = element("div", "num", value);
  if (unit) node.append(element("span", "", unit));
  return node;
}

function renderTiles() {
  const grid = element("div", "grid");

  const think = stats.think && tile("hourglass", "tileThink");
  if (stats.think) {
    think.append(bigNumber(number(stats.think.avg, 0), unit("thinkUnit", Math.round(stats.think.avg))), element("p", "sub", t("thinkText")));
    if (stats.think.max >= 1 && stats.think.maxName) think.append(element("p", "sub", t("thinkMax", number(stats.think.max, 0), stats.think.maxName, unit("thinkUnit", Math.round(stats.think.max)))));
  }

  const impulse = stats.impulse !== null && tile("bolt", "tileImpulse");
  if (impulse) impulse.append(bigNumber(number(stats.impulse), "%"), element("p", "sub", t("impulseText")));

  const best = stats.best && tile("target", "tileBest");
  if (best) {
    best.append(bigNumber(`−${number(stats.best.percent)}`, "%"), element("p", "sub", t("bestText")));
    const old = element("span", "old", money(stats.best.typical));
    best.append(productBlock(stats.best, [old, ` → ${money(stats.best.price)}`]));
  }

  const when = tile("schedule", "tileWhen", true);
  const wrap = element("div", "heat-wrap");
  const heat = element("div", "heat");
  const max = Math.max(1, ...stats.heat.flat());
  const days = dayNames("short");
  heat.append(element("span"), ...Array.from({ length: AlzaYear.slots }, (_, slot) => element("span", "", String(slot * 3))));
  stats.heat.forEach((row, day) => {
    heat.append(element("span", "", days[day]));
    row.forEach((count) => {
      const cell = element("i");
      cell.style.background = HEAT_STEPS[count ? Math.max(1, Math.round((count / max) * (HEAT_STEPS.length - 1))) : 0];
      cell.title = String(count);
      heat.append(cell);
    });
  });
  const legend = element("div", "heat-legend");
  legend.append(...HEAT_STEPS.map((color) => Object.assign(element("i"), { style: `background:${color}` })), element("span", "", ` ${t("lessMore")}`));
  const left = element("div");
  left.append(heat, legend);
  const right = element("div");
  if (stats.favorite) {
    const fav = favoriteText();
    right.append(element("div", "num", dayNames("long")[stats.favorite.day]), element("p", "sub", t("whenText", fav.day, fav.slot)));
  }
  right.append(element("p", "sub", t("whenTotal", stats.orders, money(stats.spent))));
  wrap.append(left, right);
  when.append(wrap);

  const { here, elsewhere } = stats.devices;
  const total = here + elsewhere;
  const devices = total > 0 && here > 0 && tile("explore", "tileDevices");
  if (devices) {
    const share = Math.round((here / total) * 100);
    const bar = element("div", "bar");
    const a = element("span");
    a.style.cssText = `width:${share}%;background:${COLORS.navy}`;
    const b = element("span");
    b.style.cssText = `width:${100 - share}%;background:#a9bcdc`;
    bar.append(a, b);
    const legendRow = element("div", "legend");
    const key = (color, text) => {
      const span = element("span");
      const dot = element("i");
      dot.style.background = color;
      span.append(dot, text);
      return span;
    };
    legendRow.append(key(COLORS.navy, t("devicesHere", here)), key("#a9bcdc", t("devicesElsewhere", elsewhere)));
    devices.append(bigNumber(number(share), "%"), element("p", "sub", t("devicesText")), bar, legendRow);
  }

  const wait = stats.saved.wait.count > 0 && tile("chart", "tileWait");
  if (wait) wait.append(bigNumber(`${stats.saved.wait.count}×`), element("p", "sub", t("waitText", money(stats.saved.wait.amount))));

  const allyzap = tile("bell", "tileAllyZap");
  const list = element("ul", "list");
  [
    ["watchedLabel", stats.watched],
    ["notesLabel", stats.notes],
    ["alertsLabel", stats.saved.alerts],
  ].forEach(([key, value]) => {
    const item = element("li", "", t(key));
    item.append(element("em", "", number(value)));
    list.append(item);
  });
  allyzap.append(list);

  // Dlaždice z deníku nákupů a historie cen jen s daty – chybějící shrne jedna poznámka (rok před deníkem nemá z čeho)
  const fromJournal = [think, impulse, best, devices, wait];
  const missing = ["tileThink", "tileImpulse", "tileBest", "tileDevices", "tileWait"].filter((_, index) => !fromJournal[index]);
  grid.append(
    renderNumbers(),
    ...[renderBiggest(), renderRepeat(), renderBrand(), when, renderBestMonth(), renderWarranty(), renderReturned(), allyzap, ...fromJournal].filter(Boolean)
  );
  if (missing.length) grid.append(renderJournalNote(missing));
  grid.append(renderSpend(), renderDelivery(), renderBadges());
  if (!extraOn) grid.append(renderExtraInvite());
  return grid;
}

// Produkt s fotkou (obrázek z image.alza.*) a odkazem na Alzu – extra = řádek pod názvem (cena, počet…)
function productBlock(item, extra = [], size = 72) {
  // Odkaz jen na Alzu (adresa z dat v prohlížeči – jako productLink v nastavení)
  const isLink = AlzaCore.isAlzaUrl(item.url);
  const product = element(isLink ? "a" : "div", `prod${size > 48 ? " prod-lg" : ""}`);
  if (isLink) {
    product.href = item.url;
    product.target = "_blank";
    product.rel = "noopener";
  }
  const image = AlzaCore.getProductImageUrl(item.image, size * 2);
  if (image) {
    const img = element("img");
    img.src = image;
    img.alt = "";
    img.loading = "lazy";
    product.append(img);
  }
  const info = element("div");
  const name = element("b", "", item.name || "");
  name.title = item.name || "";
  info.append(name);
  if (extra.length) {
    const line = element("span");
    line.append(...extra);
    info.append(line);
  }
  product.append(info);
  return product;
}

// Rok v číslech: objednávky, kusy, útrata, průměrná objednávka, proti loňsku, šíře nákupů
function renderNumbers() {
  const { facts } = stats;
  const box = tile("chart", "tileNumbers", true);
  box.classList.add("full");
  const row = element("div", "numbers");
  const cell = (value, label, note = "", tone = "") => {
    const item = element("div", "cell");
    item.append(element("b", tone, value), element("span", "", label));
    if (note) item.append(element("small", "", note));
    row.append(item);
  };
  cell(number(stats.orders), unit("numOrders", stats.orders));
  cell(number(facts.pieces), unit("numPieces", facts.pieces));
  cell(amountOnly(stats.spent), t("numSpent", currency()));
  cell(amountOnly(facts.avgOrder), t("numAvg", currency()));
  if (facts.yoy !== null) cell(`${facts.yoy > 0 ? "+" : facts.yoy < 0 ? "−" : ""}${number(Math.abs(facts.yoy))} %`, t("numYoy"), t("numYoyNote", money(facts.spentLast)));
  else cell("—", t("numYoy"), t("numYoyNone"));
  cell(`${number(facts.categories)} / ${number(facts.brands)}`, t("numSpread"));
  // Jedna velikost čísel pro celou řadu – podle nejdelší hodnoty (year.html .numbers b, --chars)
  row.style.setProperty("--chars", String(Math.max(...[...row.querySelectorAll("b")].map((b) => b.textContent.length))));
  box.append(row);
  if (facts.firstOrder) box.append(element("p", "sub", t("numRange", dateText(facts.firstOrder), dateText(facts.lastOrder))));
  return box;
}

const dateText = (time) => new Date(time).toLocaleDateString(yearLocale(), { day: "numeric", month: "long" });

function renderBiggest() {
  const { biggest } = stats.facts;
  if (!biggest) return null;
  const box = tile("inventory", "tileBiggest");
  box.append(bigNumber(money(biggest.price)), productBlock(biggest, [dateText(biggest.t)]));
  return box;
}

// Nejčastěji kupovaný produkt (aspoň dvakrát) a průměrný odstup nákupů
function renderRepeat() {
  const { repeat } = stats.facts;
  const box = tile("history", "tileRepeat");
  if (!repeat) {
    box.append(element("p", "sub", t("repeatNone")));
    return box;
  }
  box.append(bigNumber(`${repeat.count}×`), productBlock(repeat, [repeat.everyDays > 0 ? t("repeatEvery", repeat.everyDays) : t("repeatSameDay")]));
  return box;
}

function renderBrand() {
  const { brand, brands } = stats.facts;
  if (!brand) return null;
  const box = tile("tag", "tileBrand");
  const name = element("div", "num text", brand.name);
  name.title = brand.name;
  box.append(name, element("p", "sub", t("brandText", brand.count, brands)));
  return box;
}

// Nejsilnější měsíc (útrata) a nejdelší řada měsíců s objednávkou
function renderBestMonth() {
  const { bestMonth, streak } = stats.facts;
  if (!bestMonth) return null;
  const box = tile("event", "tileBestMonth");
  box.append(element("div", "num text", monthName(bestMonth.month)), element("p", "sub", t("bestMonthText", money(bestMonth.amount))));
  if (streak >= 2) box.append(element("p", "sub", t("streakText", streak)));
  return box;
}

// Název měsíce jako nadpis (v češtině a slovenštině je jinak s malým písmenem)
const monthName = (month) => {
  const name = new Date(2024, month, 1).toLocaleDateString(yearLocale(), { month: "long" });
  return name.charAt(0).toLocaleUpperCase(yearLocale()) + name.slice(1);
};

// Záruky k dnešku u kusů koupených v roce (vrácené ne)
function renderWarranty() {
  const { warranty } = stats.facts;
  const box = tile("check-circle", "tileWarranty");
  if (!warranty.active) {
    box.append(element("p", "sub", t("warrantyNone")));
    return box;
  }
  box.append(bigNumber(number(warranty.active), t("warrantyUnit")), element("p", "sub", t(warranty.ending ? "warrantyEnding" : "warrantyText", warranty.ending)));
  return box;
}

function renderReturned() {
  const { returned } = stats.facts;
  const box = tile("refresh", "tileReturned");
  if (!returned.count) {
    box.append(element("p", "sub", t("returnedNone")));
    return box;
  }
  box.append(bigNumber(`${returned.count}×`), element("p", "sub", returned.amount > 0 ? t("returnedText", money(returned.amount)) : t("returnedTextCount")));
  return box;
}

// Co přehledu chybí z deníku nákupů: jedna poznámka místo prázdných dlaždic
function renderJournalNote(missing) {
  const box = element("div", "tile full note");
  const { journalFrom } = stats.facts;
  const names = missing.map((key) => t(key)).join(", ");
  // Bez deníku / rok celý před deníkem / deník začal během roku
  const text = !journalFrom ? t("journalNote", names) : journalFrom >= stats.to ? t("journalNoteBefore", names) : t("journalNoteFrom", names, dateText(journalFrom));
  box.append(element("p", "", text));
  return box;
}

// Bez Extra: co Extra přidá (tmavá Alza, faktury, srovnání cen, měsíční souhrn) – vede na záložku AllyZap Extra
function renderExtraInvite() {
  // Před vydáním Extra (AlzaExtra.comingSoon) upoutávka „brzy“ bez tlačítka – zapnout zatím nejde
  const soon = AlzaExtra.comingSoon;
  const box = element("section", "tile full invite");
  const left = element("div");
  const heading = element("h3", "", t(soon ? "inviteSoonTitle" : "inviteTitle"));
  AlzaIcons.prepend(heading, "star");
  left.append(heading, element("p", "sub", t(soon ? "inviteSoonText" : "inviteText")));
  const list = element("ul", "invite-list");
  [["moon", "inviteDark"], ["download", "inviteInvoices"], ["compare", "invitePrices"], ["chart", "inviteMonth"]].forEach(([name, key]) => {
    const item = element("li");
    item.append(icon(name), element("span", "", t(key)));
    list.append(item);
  });
  const button = element("button", "primary", t("inviteButton"));
  button.type = "button";
  button.addEventListener("click", () => openSettings("#s-extra"));
  box.append(left, list);
  if (!soon) box.append(button);
  return box;
}

// Kam tečou peníze: kategorie a značky (vodorovné pruhy, jedna barva) a útrata po měsících letos proti loňsku
function renderSpend() {
  const box = tile("bag", "tileSpend", true);
  box.classList.add("full");
  const { categories, brands, months, monthsLast: last } = stats.spend;
  const columns = element("div", "spend");
  const bars = (titleKey, items) => {
    const column = element("div");
    column.append(element("h4", "", t(titleKey)));
    if (!items.length) {
      column.append(element("p", "empty", t("spendNone")));
      return column;
    }
    // Jedna mřížka pro všechny řádky sloupce – pruhy začínají pod sebou bez ohledu na délku názvu a částky
    const list = element("div", "spend-list");
    const max = Math.max(...items.map((item) => item.amount));
    items.forEach(({ name, amount, count }) => {
      const bar = element("i");
      bar.style.width = `${Math.max(4, Math.round((amount / max) * 100))}%`;
      const track = element("span", "spend-track");
      track.append(bar);
      // Zkracuje se jen název, počet nákupů zůstává vidět
      const label = element("span", "spend-name");
      label.append(element("span", "", name), element("small", "", `(${count}×)`));
      label.title = `${name} – ${t("spendPurchases", count)}`;
      list.append(label, track, element("b", "", money(amount)));
    });
    column.append(list);
    return column;
  };
  const monthsBox = element("div");
  monthsBox.append(element("h4", "", t("spendMonths")));
  const max = Math.max(1, ...months, ...last);
  const chart = element("div", "spend-months");
  const names = Array.from({ length: 12 }, (_, month) => new Date(2024, month, 1).toLocaleDateString(yearLocale(), { month: "narrow" }));
  months.forEach((value, month) => {
    const column = element("div", "spend-month");
    const pair = element("div", "spend-pair");
    const before = element("i", "before");
    before.style.height = `${Math.round((last[month] / max) * 100)}%`;
    before.title = `${t("spendLastYear")}: ${money(last[month])}`;
    const now = element("i", "now");
    now.style.height = `${Math.round((value / max) * 100)}%`;
    now.title = `${t("spendThisYear")}: ${money(value)}`;
    pair.append(before, now);
    column.append(pair, element("span", "", names[month]));
    chart.append(column);
  });
  const legend = element("div", "legend");
  [["now", t("spendThisYear")], ["before", t("spendLastYear")]].forEach(([kind, text]) => {
    const item = element("span");
    item.append(element("i", `dot ${kind}`), text);
    legend.append(item);
  });
  monthsBox.append(chart, legend);
  columns.append(bars("spendCategories", categories), bars("spendBrands", brands), monthsBox);
  box.append(columns);
  return box;
}

// Místo doručení: nejčastější místa a podíl AlzaBox / kurýr / prodejna – z detailů objednávek, které načítají Moje
// nákupy (i objednávky z aplikace a jiných zařízení; místo se ukládá do přehledu objednávek). Objednávky roku, jejichž
// detail se četl dřív, než se místo ukládalo, dočte služba na pozadí (orderPlace) – po jedné, při chybě přestane
function renderDelivery() {
  const box = tile("cart", "tileDelivery", true);
  box.classList.add("full");
  const body = element("div", "delivery");
  box.append(body);
  loadDelivery(body).catch((error) => body.replaceChildren(element("p", "empty", String(error?.message || error))));
  return box;
}

// Pořadí běhu loadDelivery: každé vykreslení přehledu (i jiný rok) začne nový běh a ten starý se zastaví – jinak by
// po každé změně roku běžela další smyčka dotazů na Alzu
let deliveryRun = 0;

async function loadDelivery(body) {
  const run = ++deliveryRun;
  const runYear = year;
  const stopped = () => run !== deliveryRun || runYear !== year || !body.isConnected;
  const key = AlzaCore.storageKeys.ownedOrders;
  const range = AlzaYear.yearRange(year);
  const read = async () => ({ ...((await chrome.storage.local.get(key))[key]?.[domain] || {}) });
  let cache = await read();
  const missing = Object.entries(cache)
    .filter(([, value]) => Array.isArray(value) && value[0] >= range.from && value[0] < range.to && typeof value[2] !== "string")
    .map(([id]) => id)
    .slice(0, 80);
  let done = 0;
  const show = () => {
    const result = AlzaYear.places(cache, range.from, range.to);
    if (!result) return body.replaceChildren(element("p", "empty", missing.length ? t("deliveryLoading", done, missing.length) : t("noData")));
    const columns = element("div", "delivery-cols");
    const favorite = element("ul", "list");
    result.top.forEach(({ name, count }) => {
      const item = element("li", "", name);
      item.append(element("em", "", `${count}×`));
      favorite.append(item);
    });
    const kinds = element("ul", "list");
    [["box", "kindBox"], ["courier", "kindCourier"], ["store", "kindStore"], ["other", "kindOther"]].forEach(([kind, label]) => {
      if (!result.kinds[kind]) return;
      const item = element("li", "", t(label));
      item.append(element("em", "", `${Math.round((result.kinds[kind] / result.count) * 100)} %`));
      kinds.append(item);
    });
    columns.append(favorite, kinds);
    body.replaceChildren(columns, element("p", "sub", t("deliveryNote", result.count, unit("ordersFrom", result.count))));
  };
  show();
  let failures = 0; // Chyb za sebou – po třech (nepřihlášen, služba neodpovídá) přestane, zbytek při dalším otevření
  for (const [index, id] of missing.entries()) {
    if (stopped()) return;
    const reply = await chrome.runtime.sendMessage({ action: "orderPlace", domain, order: id }).catch(() => null);
    if (stopped()) return;
    // Alza dotazy odmítá (blocked) – hned konec. Jedna nečitelná objednávka (zrušená, neznámý tvar detailu) ostatní
    // nezastaví
    if (reply?.blocked === true) break;
    failures = !reply || reply.error ? failures + 1 : 0;
    if (failures >= 3) break;
    done = index + 1;
    if (index % 5 === 4 || index === missing.length - 1) {
      cache = await read();
      show();
    }
    await new Promise((resolve) => setTimeout(resolve, 500)); // Rozestup dotazů na Alzu
  }
}

// Odznaky roku – získané barevně, ostatní šedé s popisem, co je potřeba
function renderBadges() {
  const box = tile("star", "tileBadges", true);
  box.classList.add("full");
  const earned = stats.badges.filter((badge) => badge.earned).length;
  box.querySelector("h3").append(` · ${t("badgesCount", earned, stats.badges.length)}`);
  const list = element("div", "badges");
  stats.badges.forEach((badge) => {
    const item = element("div", `badge-item${badge.earned ? " on" : ""}`);
    const circle = element("span", "badge-icon");
    circle.append(icon(badge.icon));
    item.append(circle, element("b", "", t(`badge_${badge.id}`)), element("span", "", t(`badge_${badge.id}Text`)));
    list.append(item);
  });
  box.append(list);
  return box;
}

// Názvy dnů (pondělí první) v jazyce rozšíření
function dayNames(style) {
  const format = new Intl.DateTimeFormat(yearLocale(), { weekday: style });
  return Array.from({ length: 7 }, (_, day) => format.format(new Date(2024, 0, 1 + day)));
}

function favoriteText() {
  const from = stats.favorite.slot * 3;
  return { day: dayNames("long")[stats.favorite.day], slot: t("slot", from, from + 3) };
}

// === Příběh ===

// Karty příběhu ve stylu karuselu AllyZap (grafit / papír s tečkovanou mřížkou / limetka, lišta okna nahoře, průběh
// dole). Karta = { theme: light | dark | lime, blocks, quiz? }, jen ty, ke kterým jsou data. Bloky (kicker, title, huge,
// text, photo, top, rank, grid, sum, chips, receipt, quiz) kreslí renderStory do stránky (karta 420 × 746) a drawStory
// do obrázku 1080 × 1920 se stejnými rozměry × STORY_SCALE. Fotky produktů z image.alza.* (rozšíření je smí stáhnout,
// takže canvas zůstane čistý a jde uložit)
const STORY_SCALE = 1080 / 420;
const STORY_FONT = '"Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif';
const STORY_MONO = 'ui-monospace, "Cascadia Mono", Consolas, monospace';
const STORY_GAP = 14;
const STORY_THEMES = {
  light: { fg: "#161616", mute: "#5c5a55", soft: "#9b988f", line: "#e0ded6", card: "#ffffff", accent: "#161616", kickBg: COLORS.lime, kickFg: "#161616", dot: "rgba(0,0,0,0.075)" },
  dark: { fg: "#ffffff", mute: "rgba(255,255,255,0.78)", soft: "rgba(255,255,255,0.5)", line: "rgba(255,255,255,0.16)", card: "rgba(255,255,255,0.06)", accent: COLORS.lime, kickBg: null, kickFg: COLORS.lime, dot: "rgba(255,255,255,0.07)" },
  lime: { fg: "#161616", mute: "#3d4210", soft: "#5f6612", line: "rgba(0,0,0,0.15)", card: "rgba(255,255,255,0.4)", accent: "#161616", kickBg: "#161616", kickFg: COLORS.lime, dot: "rgba(0,0,0,0.08)" },
};
let quizAnswer = null; // Tip v kvízu (more | same | less) – odhalení na další kartě řekne, jestli vyšel

// Karty příběhu z přehledu roku – skládá je AllyZapStoryCards (src/extra/story-cards.js), stejně jako web z odkazu
function storyCards() {
  return AllyZapStoryCards.build(AllyZapStoryCards.fromStats(stats, { year, domain }), { texts: YEAR_TEXTS, lang: uiLanguage, money, hideAmounts, extraOn });
}

function openStory(index) {
  storyIndex = index;
  if (index === 0) quizAnswer = null;
  document.getElementById("storyLayer").hidden = false;
  renderStory();
}

function closeStory() {
  document.getElementById("storyLayer").hidden = true;
}

const storyImageUrl = (image, size = 400) => AlzaCore.getProductImageUrl(image, size);

// Popisky lišty a patičky karty (stejné na stránce, v obrázku i v odkazu)
const storyLabels = () => ({ top: t("storyYearLabel", year), next: t("next"), foot: t("storyFoot") });

function storyTopLabel(cards) {
  return `${storyLabels().top} · ${String(storyIndex + 1).padStart(2, "0")} / ${String(cards.length).padStart(2, "0")}`;
}

// Karta v okně příběhu – vykreslí AllyZapStory (src/extra/story.js, stejně jako web pro odkaz)
function renderStory() {
  const cards = storyCards();
  storyIndex = Math.max(0, Math.min(storyIndex, cards.length - 1));
  const card = cards[storyIndex];
  const labels = storyLabels();
  AllyZapStory.render(document.getElementById("story"), {
    cards,
    index: storyIndex,
    locale: yearLocale(),
    iconUrl: ICON_URL,
    topLabel: labels.top,
    nextLabel: labels.next,
    footLabel: labels.foot,
    quizAnswer,
    onQuiz: (key) => {
      quizAnswer = key;
      storyIndex++;
      renderStory();
    },
  });
  document.getElementById("storyAmounts").textContent = t(hideAmounts ? "showAmounts" : "hideAmounts");
  // Kvíz se neukládá (otázka bez odpovědi) – tlačítka obrázku jen u ostatních karet
  document.getElementById("storySave").disabled = Boolean(card.quiz);
  document.getElementById("storyShare").disabled = Boolean(card.quiz);
}

// Klik do levé třetiny = zpět, jinam = dál; šipky a Esc
document.getElementById("story").addEventListener("click", (event) => {
  const box = event.currentTarget.getBoundingClientRect();
  storyIndex += event.clientX - box.left < box.width / 3 ? -1 : 1;
  if (storyIndex >= storyCards().length) return closeStory();
  renderStory();
});
document.addEventListener("keydown", (event) => {
  if (document.getElementById("storyLayer").hidden) return;
  if (event.key === "Escape") closeStory();
  if (event.key === "ArrowRight") (storyIndex++, renderStory());
  if (event.key === "ArrowLeft") (storyIndex--, renderStory());
});
document.getElementById("storyLayer").addEventListener("click", (event) => event.target.id === "storyLayer" && closeStory());
document.getElementById("storyClose").addEventListener("click", closeStory);
document.getElementById("storyAmounts").addEventListener("click", () => {
  hideAmounts = !hideAmounts;
  renderStory();
});
// Obrázek se nepovedl (canvas, stažení) – na chvíli to řekne text tlačítka (celá chyba v bublině), pak zpět
function showImageError(id, error) {
  console.error("Obrázek příběhu:", error);
  const button = document.getElementById(id);
  button.dataset.label ??= button.textContent; // Původní text i při druhé chybě, než se vrátil
  button.textContent = t("imageFailed");
  button.title = String(error?.message || error);
  clearTimeout(showImageError[id]);
  showImageError[id] = setTimeout(() => {
    button.textContent = button.dataset.label;
    button.title = "";
    delete button.dataset.label;
  }, 4000);
}

document.getElementById("storySave").addEventListener("click", () => saveStoryImage().catch((error) => showImageError("storySave", error)));
document.getElementById("storyShare").addEventListener("click", () => shareStoryImage().catch((error) => showImageError("storyShare", error)));
// Obrázek roku – jedna karta se vším hlavním pro chaty (sdílení systému, jinak uložení)
document.getElementById("storyPoster").addEventListener("click", () => shareStoryImage(true).catch((error) => showImageError("storyPoster", error)));

// === Odkaz ke sdílení celého příběhu ===

// allyzap.cz/rok#<data> v jazyce rozšíření. Data roku (bez výdejního místa a času nákupu, částky jen na přání)
// zakódovaná v adrese za # – server allyzap.cz je nedostane ani neuloží (AllyZapStory.encode, story.js)
const YEAR_PAGE = { cs: "rok", sk: "rok", hu: "ev", en: "year" };

// Odkaz nese jen data roku (AllyZapStoryCards.pack – čísla, názvy a kódy obrázků), karty z nich složí web stejným kódem
async function storyLink(withAmounts) {
  const data = AllyZapStoryCards.pack(AllyZapStoryCards.fromStats(stats, { year, domain }), { withAmounts });
  return `${AlzaCore.getWebsiteUrl(uiLanguage)}${YEAR_PAGE[uiLanguage] || "rok"}#${await AllyZapStory.encode({ v: 2, l: uiLanguage, d: data })}`;
}

// Společný dialog rozšíření (AlzaDialog, src/shared/dialog.js) jako rozpočet a potvrzení: vysvětlení, volba částek,
// odkaz v poli, tip a tlačítka Zkopírovat / Sdílet; zavírá ho křížek, Esc a klik mimo
function openLinkDialog() {
  const amounts = Object.assign(document.createElement("input"), { type: "checkbox" });
  const amountsLabel = Object.assign(document.createElement("label"), { className: "alza-price-tracker-dialog-check" });
  amountsLabel.append(amounts, t("linkAmounts"));
  const field = Object.assign(document.createElement("input"), { readOnly: true, className: "alza-price-tracker-history-target-input alza-price-tracker-dialog-field link-url" });
  field.setAttribute("aria-label", t("linkTitle"));
  const copy = AlzaDialog.button(t("linkCopy"));
  const send = AlzaDialog.button(t("share"), "secondary");
  const footer = Object.assign(document.createElement("div"), { className: "alza-price-tracker-dialog-footer" });
  footer.append(send, copy);
  const { dialog, section } = AlzaDialog.open({ title: t("linkTitle"), className: "link-dialog", closeLabel: t("close"), focus: copy });
  section.append(
    Object.assign(document.createElement("p"), { className: "alza-price-tracker-dialog-text", textContent: t("linkText") }),
    amountsLabel,
    field,
    Object.assign(document.createElement("p"), { className: "link-tip", textContent: t("linkTip") }),
    footer
  );
  const update = () => storyLink(amounts.checked).then((url) => (field.value = url), console.error);
  amounts.addEventListener("change", update);
  update();
  // Když schránka odmítne (bez oprávnění, stránka bez fokusu), odkaz se označí a tlačítko řekne, ať ho uživatel zkopíruje sám
  copy.addEventListener("click", async () => {
    const copied = await navigator.clipboard.writeText(field.value).then(
      () => true,
      () => false
    );
    if (!copied) field.select();
    copy.textContent = t(copied ? "linkCopied" : "linkCopyFailed");
  });
  // Sdílení systému s výzvou k porovnání; kde ho prohlížeč nemá, odkaz se zkopíruje
  send.addEventListener("click", async () => {
    const text = t("shareText", year, number(stats.orders), number(stats.facts.pieces), unit("numOrders", stats.orders), unit("numPieces", stats.facts.pieces));
    if (navigator.share) await navigator.share({ url: field.value, title: t("storyBrand", year), text }).catch(() => {});
    else copy.click();
  });
  // Klávesy příběhu (šipky, Esc) neplatí, když je otevřený dialog odkazu – Esc zavře jen dialog
  dialog.addEventListener("keydown", (event) => event.stopPropagation());
}

document.getElementById("storyLink").addEventListener("click", openLinkDialog);

// === Obrázek ke sdílení (1080 × 1920) ===

function wrapLines(context, text, width) {
  const words = String(text || "").split(/\s+/);
  const lines = [];
  let line = "";
  words.forEach((word) => {
    const next = line ? `${line} ${word}` : word;
    if (context.measureText(next).width > width && line) {
      lines.push(line);
      line = word;
    } else line = next;
  });
  if (line) lines.push(line);
  return lines;
}

// Text zkrácený na šířku (…)
function fitText(context, text, width) {
  let value = String(text || "");
  if (context.measureText(value).width <= width) return value;
  while (value.length > 1 && context.measureText(`${value}…`).width > width) value = value.slice(0, -1);
  return `${value.trimEnd()}…`;
}

function roundRect(context, x, y, width, height, radius, fill, stroke = null, lineWidth = 0) {
  context.beginPath();
  context.roundRect(x, y, width, height, radius);
  if (fill) {
    context.fillStyle = fill;
    context.fill();
  }
  if (stroke) {
    context.strokeStyle = stroke;
    context.lineWidth = lineWidth;
    context.stroke();
  }
}

// Obrázek vložený do rámečku se zachováním poměru stran
function drawContain(context, bitmap, x, y, width, height) {
  if (!bitmap) return;
  const ratio = Math.min(width / bitmap.width, height / bitmap.height);
  const w = bitmap.width * ratio;
  const h = bitmap.height * ratio;
  context.drawImage(bitmap, x + (width - w) / 2, y + (height - h) / 2, w, h);
}

async function loadBitmap(url) {
  try {
    const response = await fetch(url);
    return response.ok ? await createImageBitmap(await response.blob()) : null;
  } catch {
    return null;
  }
}

// Bloky karty pro canvas: { height, draw(y) } v pixelech obrázku (rozměry stránky × STORY_SCALE)
function canvasBlocks(context, card, images, x, width) {
  const S = STORY_SCALE;
  const theme = STORY_THEMES[card.theme];
  const font = (weight, size, family = STORY_FONT) => `${weight} ${size * S}px ${family}`;
  const textBlock = (value, weight, size, color, lineHeight, maxLines = 99) => {
    context.font = font(weight, size);
    const lines = wrapLines(context, value, width).slice(0, maxLines);
    return {
      height: lines.length * size * lineHeight * S,
      draw: (y) => {
        context.font = font(weight, size);
        context.fillStyle = color;
        lines.forEach((line, index) => context.fillText(line, x, y + (index + 0.8) * size * lineHeight * S));
      },
    };
  };
  return card.blocks.map((block) => {
    switch (block.type) {
      case "kicker": {
        const size = 11.5;
        const label = AllyZapStory.kickerText(block, quizAnswer).toUpperCase();
        return {
          height: (size * 1.3 + 6) * S,
          draw: (y) => {
            context.font = font(700, size);
            if ("letterSpacing" in context) context.letterSpacing = `${0.13 * size * S}px`;
            const textWidth = context.measureText(label).width;
            if (theme.kickBg) roundRect(context, x, y, textWidth + 14 * S, (size * 1.3 + 6) * S, 4 * S, theme.kickBg);
            context.fillStyle = theme.kickFg;
            context.fillText(label, x + (theme.kickBg ? 7 * S : 0), y + (size + 3.5) * S);
            if ("letterSpacing" in context) context.letterSpacing = "0px";
          },
        };
      }
      case "title":
        return textBlock(block.text, 900, { s: 24, m: 34, l: 48 }[block.size], theme.fg, 1.06, 4);
      case "text":
        return textBlock(block.text, 400, 16, theme.mute, 1.38, 5);
      case "huge": {
        let size = block.text.length > 6 ? 76 : 104;
        const color = card.theme === "dark" ? theme.accent : theme.fg;
        const measure = () => {
          context.font = font(900, size);
          const main = context.measureText(block.text).width;
          context.font = font(900, size * 0.4);
          return main + (block.unit ? context.measureText(block.unit).width + size * 0.1 * S : 0);
        };
        while (size > 40 && measure() > width) size -= 4;
        return {
          height: size * 0.95 * S,
          draw: (y) => {
            context.font = font(900, size);
            context.fillStyle = color;
            context.fillText(block.text, x, y + size * 0.8 * S);
            if (block.unit) {
              const main = context.measureText(block.text).width;
              context.font = font(900, size * 0.4);
              context.fillText(block.unit, x + main + size * 0.1 * S, y + size * 0.8 * S);
            }
          },
        };
      }
      case "photo": {
        const size = block.size * S;
        return {
          height: size,
          draw: (y) => {
            roundRect(context, x, y, size, size, 16 * S, "#fff", card.theme === "light" ? theme.line : null, 2 * S);
            drawContain(context, images.get(block.image), x + 10 * S, y + 10 * S, size - 20 * S, size - 20 * S);
          },
        };
      }
      case "top": {
        const row = 64 * S;
        const gap = 6 * S;
        return {
          height: block.items.length * (row + gap) - gap,
          draw: (y) => {
            block.items.forEach((item, index) => {
              const top = y + index * (row + gap);
              roundRect(context, x, top, width, row, 12 * S, theme.card, theme.line, 1.5 * S);
              context.font = font(700, 13);
              context.fillStyle = theme.soft;
              context.fillText(String(index + 1), x + 12 * S, top + row / 2 + 5 * S);
              roundRect(context, x + 30 * S, top + 6 * S, 52 * S, 52 * S, 8 * S, "#fff", theme.line, 1 * S);
              drawContain(context, images.get(item.image), x + 33 * S, top + 9 * S, 46 * S, 46 * S);
              context.font = font(700, 14);
              context.fillStyle = theme.fg;
              context.fillText(fitText(context, item.name, width - 104 * S), x + 92 * S, top + 28 * S);
              context.font = font(400, 12.5);
              context.fillStyle = theme.mute;
              context.fillText(item.sub, x + 92 * S, top + 47 * S);
            });
          },
        };
      }
      case "rank": {
        const row = 42 * S;
        return {
          height: block.items.length * row,
          draw: (y) => {
            block.items.forEach(([name, value], index) => {
              const top = y + index * row;
              context.fillStyle = theme.line;
              context.fillRect(x, top + row - 1.5 * S, width, 1.5 * S);
              context.font = font(700, 12);
              context.fillStyle = theme.soft;
              context.fillText(String(index + 1), x, top + 27 * S);
              context.font = font(700, 12);
              const valueWidth = value ? context.measureText(value).width : 0;
              context.fillStyle = theme.mute;
              if (value) context.fillText(value, x + width - valueWidth, top + 27 * S);
              context.font = font(900, 21);
              context.fillStyle = theme.fg;
              context.fillText(fitText(context, name, width - 26 * S - valueWidth - 10 * S), x + 22 * S, top + 29 * S);
            });
          },
        };
      }
      case "grid":
      case "sum": {
        const cell = 60 * S;
        const gap = 8 * S;
        const cellWidth = (width - gap) / 2;
        const rows = Math.ceil(block.items.length / 2);
        return {
          height: rows * (cell + gap) - gap,
          draw: (y) => {
            block.items.forEach(([first, second], index) => {
              const left = x + (index % 2) * (cellWidth + gap);
              const top = y + Math.floor(index / 2) * (cell + gap);
              roundRect(context, left, top, cellWidth, cell, 12 * S, theme.card, theme.line, 1.5 * S);
              const [label, value] = block.type === "grid" ? [first, second] : [second, first];
              context.font = font(900, 17);
              context.fillStyle = block.type === "sum" && card.theme === "dark" ? theme.accent : theme.fg;
              const valueY = block.type === "grid" ? top + 44 * S : top + 27 * S;
              const labelY = block.type === "grid" ? top + 20 * S : top + 46 * S;
              context.fillText(fitText(context, value, cellWidth - 24 * S), left + 12 * S, valueY);
              context.font = font(400, 11);
              context.fillStyle = theme.mute;
              context.fillText(fitText(context, label, cellWidth - 24 * S), left + 12 * S, labelY);
            });
          },
        };
      }
      case "chips": {
        context.font = font(700, 11);
        const height = 24 * S;
        const gap = 6 * S;
        const placed = [];
        let left = x;
        let top = 0;
        block.items.forEach((item) => {
          const chipWidth = context.measureText(item).width + 20 * S;
          if (left + chipWidth > x + width && left > x) {
            left = x;
            top += height + gap;
          }
          placed.push({ item, left, top, chipWidth });
          left += chipWidth + gap;
        });
        return {
          height: top + height,
          draw: (y) => {
            placed.forEach(({ item, left: chipX, top: chipY, chipWidth }, index) => {
              roundRect(context, chipX, y + chipY, chipWidth, height, height / 2, index === 0 ? COLORS.lime : theme.card, index === 0 ? null : theme.line, 1.5 * S);
              context.font = font(700, 11);
              context.fillStyle = index === 0 ? "#161616" : theme.fg;
              context.fillText(item, chipX + 10 * S, y + chipY + 16 * S);
            });
          },
        };
      }
      case "receipt": {
        const receiptWidth = 270 * S;
        const pad = 16 * S;
        const inner = receiptWidth - 2 * pad;
        context.font = font(800, 15);
        const nameLines = wrapLines(context, block.item.name, inner).slice(0, 2);
        const pic = block.item.image ? 120 * S : 0;
        const height = pad + 18 * S + 12 * S + (pic ? pic + 10 * S : 0) + nameLines.length * 19 * S + 8 * S + block.rows.length * 21 * S + 12 * S + 28 * S + pad + 8 * S;
        return {
          height,
          draw: (y) => {
            // Papír se zubatým spodním okrajem
            const bottom = y + height;
            const tooth = 8 * S;
            context.beginPath();
            context.moveTo(x, y);
            context.lineTo(x + receiptWidth, y);
            context.lineTo(x + receiptWidth, bottom - tooth);
            for (let px = x + receiptWidth; px > x; px -= 2 * tooth) {
              context.lineTo(px - tooth, bottom);
              context.lineTo(Math.max(x, px - 2 * tooth), bottom - tooth);
            }
            context.closePath();
            context.fillStyle = "#fffdf6";
            context.fill();
            let cursor = y + pad;
            context.fillStyle = "#161616";
            context.font = font(700, 11, STORY_MONO);
            const headWidth = context.measureText(block.head).width;
            context.fillText(block.head, x + (receiptWidth - headWidth) / 2, cursor + 12 * S);
            cursor += 18 * S;
            context.setLineDash([5 * S, 4 * S]);
            context.strokeStyle = "#161616";
            context.lineWidth = 1.5 * S;
            context.beginPath();
            context.moveTo(x + pad, cursor);
            context.lineTo(x + receiptWidth - pad, cursor);
            context.stroke();
            context.setLineDash([]);
            cursor += 12 * S;
            if (pic) {
              drawContain(context, images.get(block.item.image), x + (receiptWidth - pic) / 2, cursor, pic, pic);
              cursor += pic + 10 * S;
            }
            context.font = font(800, 15);
            nameLines.forEach((line) => {
              context.fillText(line, x + pad, cursor + 15 * S);
              cursor += 19 * S;
            });
            cursor += 8 * S;
            block.rows.forEach(([label, value]) => {
              const valueText = String(value);
              context.font = font(700, 12.5, STORY_MONO);
              const valueWidth = context.measureText(valueText).width;
              context.fillText(valueText, x + receiptWidth - pad - valueWidth, cursor + 15 * S);
              context.font = font(400, 12.5, STORY_MONO);
              const labelWidth = context.measureText(label).width;
              context.fillText(label, x + pad, cursor + 15 * S);
              // Tečky mezi popiskem a hodnotou
              context.save();
              context.globalAlpha = 0.45;
              context.beginPath();
              context.rect(x + pad + labelWidth + 4 * S, cursor, inner - labelWidth - valueWidth - 8 * S, 21 * S);
              context.clip();
              context.fillText(".".repeat(60), x + pad + labelWidth + 4 * S, cursor + 15 * S);
              context.restore();
              cursor += 21 * S;
            });
            cursor += 12 * S;
            // Čárový kód
            const bars = [2, 1, 3, 1, 1, 2, 3, 1, 2, 2, 1, 3, 1, 2, 1, 1, 3, 2, 1, 2, 3, 1, 1, 2, 1, 3, 2, 1];
            let barX = x + pad;
            context.fillStyle = "#161616";
            bars.forEach((barWidth, index) => {
              if (index % 2 === 0) context.fillRect(barX, cursor, barWidth * 2 * S, 28 * S);
              barX += barWidth * 2 * S + 1.5 * S;
            });
          },
        };
      }
      case "quiz": {
        const row = 40 * S;
        const gap = 8 * S;
        return {
          height: block.options.length * (row + gap) - gap,
          draw: (y) => {
            block.options.forEach(([, label], index) => {
              const top = y + index * (row + gap);
              roundRect(context, x, top, width, row, row / 2, null, theme.fg, 2 * S);
              context.font = font(800, 15);
              context.fillStyle = theme.fg;
              const labelWidth = context.measureText(label).width;
              context.fillText(label, x + (width - labelWidth) / 2, top + 26 * S);
            });
          },
        };
      }
      default:
        return { height: 0, draw: () => {} };
    }
  });
}

// Obrázek karty příběhu (aktuální), nebo s poster = obrázek roku (AllyZapStoryCards.poster) bez průběhu
async function drawStory(poster = null) {
  const cards = poster ? [poster] : storyCards();
  const card = poster || cards[storyIndex];
  const theme = STORY_THEMES[card.theme];
  const S = STORY_SCALE;
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1920;
  const context = canvas.getContext("2d");
  // Pozadí a tečkovaná mřížka
  if (card.theme === "dark") {
    const gradient = context.createLinearGradient(0, 0, 1080 * 0.45, 1920);
    gradient.addColorStop(0, "#101010");
    gradient.addColorStop(0.6, "#191918");
    gradient.addColorStop(1, "#1f201a");
    context.fillStyle = gradient;
  } else context.fillStyle = card.theme === "lime" ? COLORS.lime : "#f3f2ee";
  context.fillRect(0, 0, 1080, 1920);
  context.fillStyle = theme.dot;
  for (let dotY = 6 * S; dotY < 1920; dotY += 12 * S) {
    for (let dotX = 6 * S; dotX < 1080; dotX += 12 * S) {
      context.beginPath();
      context.arc(dotX, dotY, 0.7 * S, 0, Math.PI * 2);
      context.fill();
    }
  }
  // Fotky produktů karty
  const urls = new Map();
  card.blocks.forEach((block) => {
    if (block.type === "photo") urls.set(block.image, storyImageUrl(block.image, 400));
    if (block.type === "top") block.items.forEach((item) => item.image && urls.set(item.image, storyImageUrl(item.image, 120)));
    if (block.type === "receipt" && block.item.image) urls.set(block.item.image, storyImageUrl(block.item.image, 240));
  });
  const images = new Map();
  await Promise.all([...urls].map(async ([image, url]) => images.set(image, url ? await loadBitmap(url) : null)));
  const logo = new Image();
  logo.src = ICON_URL;
  await logo.decode().catch(() => {});

  // Lišta okna
  const padX = 24 * S;
  const barY = 22 * S;
  roundRect(context, padX, barY, 1080 - 2 * padX, 40 * S, 11 * S, card.theme === "dark" ? "rgba(255,255,255,0.06)" : "#161616", card.theme === "dark" ? "rgba(255,255,255,0.1)" : null, 1 * S);
  context.fillStyle = "#fff";
  [0, 1, 2].forEach((index) => {
    context.beginPath();
    context.arc(padX + (15 + index * 10) * S, barY + 20 * S, 3 * S, 0, Math.PI * 2);
    context.fill();
  });
  roundRect(context, padX + 46 * S, barY + 8 * S, 24 * S, 24 * S, 6 * S, "#fff");
  if (logo.complete) context.drawImage(logo, padX + 48 * S, barY + 10 * S, 20 * S, 20 * S);
  context.fillStyle = "#fff";
  context.font = `700 ${15.5 * S}px ${STORY_FONT}`;
  context.fillText("AllyZap", padX + 78 * S, barY + 25.5 * S);
  context.font = `700 ${10 * S}px ${STORY_FONT}`;
  context.fillStyle = "rgba(255,255,255,0.55)";
  const label = poster ? storyLabels().top : storyTopLabel(cards);
  context.fillText(label, 1080 - padX - 13 * S - context.measureText(label).width, barY + 24 * S);

  // Obsah: vystředěný mezi lištou a patičkou
  const x = 30 * S;
  const width = 1080 - 2 * x;
  const blocks = canvasBlocks(context, card, images, x, width);
  const total = blocks.reduce((sum, block) => sum + block.height, 0) + (blocks.length - 1) * STORY_GAP * S;
  const areaTop = 76 * S;
  const areaBottom = 1920 - 60 * S;
  let y = areaTop + Math.max(0, (areaBottom - areaTop - total) / 2);
  blocks.forEach((block) => {
    block.draw(y);
    y += block.height + STORY_GAP * S;
  });

  // Patička: průběh a adresa
  const footY = 1920 - 24 * S;
  let segX = 28 * S;
  (poster ? [] : cards).forEach((_, index) => {
    const segWidth = (index === storyIndex ? 14 : 5) * S;
    roundRect(context, segX, footY - 3 * S, segWidth, 3 * S, 1.5 * S, index === storyIndex ? (card.theme === "dark" ? COLORS.lime : theme.fg) : theme.line);
    segX += segWidth + 2 * S;
  });
  context.font = `700 ${11 * S}px ${STORY_FONT}`;
  context.fillStyle = theme.fg;
  const foot = t("storyFoot");
  context.fillText(foot, 1080 - 28 * S - context.measureText(foot).width, footY);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

const storyFileName = (poster = false) => `allyzap-${year}-${poster ? "rok" : storyIndex + 1}.png`;

function downloadBlob(blob, name = storyFileName()) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

async function saveStoryImage() {
  downloadBlob(await drawStory());
}

// Sdílení obrázku přes systém (Web Share), kde to prohlížeč neumí, uloží se. withPoster = obrázek roku místo karty
async function shareStoryImage(withPoster = false) {
  const card = withPoster ? AllyZapStoryCards.poster(AllyZapStoryCards.fromStats(stats, { year, domain }), { texts: YEAR_TEXTS, lang: uiLanguage, money, hideAmounts }) : null;
  const blob = await drawStory(card);
  const file = new File([blob], storyFileName(withPoster), { type: "image/png" });
  // Výzva k porovnání: počet objednávek a kusů (bez částek), odkaz na allyzap.cz
  const text = t("shareText", year, number(stats.orders), number(stats.facts.pieces), unit("numOrders", stats.orders), unit("numPieces", stats.facts.pieces));
  if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: t("storyBrand", year), text }).catch(() => {});
  else downloadBlob(blob, file.name);
}

init().catch((error) => {
  console.error("Rok s AllyZap:", error);
  document.getElementById("content").replaceChildren(element("p", "card notice", String(error?.message || error)));
});

// AllyZap Extra: partnerský kód u kliknutí na odkaz na Alzu (AlzaExtra.trackAffiliateClicks)
AlzaExtra.trackAffiliateClicks(document);
