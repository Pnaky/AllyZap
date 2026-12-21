// Testy AllyZap Extra: partnerské odkazy, deník nákupů, výpočet přehledu roku, ZIP faktur, texty – node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { loadCore } = require("./load-core");
const { Blob } = require("node:buffer");

const ROOT = path.resolve(__dirname, "..");
const DAY = 24 * 60 * 60 * 1000;
const plain = (value) => JSON.parse(JSON.stringify(value));

function setup(storage = {}) {
  const { AlzaCore, chrome, context } = loadCore({ storage, files: ["src/shared/store.js", "src/shared/year.js"] });
  context.AlzaStore.isWriter = true;
  context.AlzaExtra.comingSoon = false; // Funkce Extra jako po vydání (stav „brzy“ má vlastní test)
  return { AlzaCore, AlzaExtra: context.AlzaExtra, AlzaStore: context.AlzaStore, AlzaYear: context.AlzaYear, data: chrome.storage.local.data, context };
}

test("náhled Extra ve vývojové verzi: getSettings s příznakem storageKeys.extraPreview zruší „brzy“, bez něj ne", async () => {
  const off = loadCore({ files: [] });
  await off.AlzaCore.getSettings();
  assert.equal(off.context.AlzaExtra.comingSoon, true, "vydaný balíček – bez příznaku zůstává upoutávka");
  const dev = loadCore({ storage: { alzaExtraPreview: true }, files: [] });
  assert.equal(dev.AlzaCore.storageKeys.extraPreview, "alzaExtraPreview");
  await dev.AlzaCore.getSettings();
  assert.equal(dev.context.AlzaExtra.comingSoon, false, "vývojová verze – Extra jako po vydání");
  assert.equal(dev.context.AlzaExtra.isOn({ extraEnabled: true }), true);
  dev.context.AlzaExtra.applyPreview("true");
  const strict = loadCore({ storage: { alzaExtraPreview: "true" }, files: [] });
  await strict.AlzaCore.getSettings();
  assert.equal(strict.context.AlzaExtra.comingSoon, true, "jen přesně true");
  const bg = fs.readFileSync(path.join(ROOT, "src/background.js"), "utf8");
  assert.match(bg, /installType === "development"/, "příznak jen podle management.getSelf ve službě na pozadí");
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"), /"management"/, "bez oprávnění management");
});

// === Partnerské odkazy ===

test("partnerský odkaz: staré sledovací parametry pryč, náš kód; bez našeho kódu se nic nemaže", () => {
  const { AlzaExtra } = setup();
  const on = { extraEnabled: true };
  AlzaExtra.affiliate.idp = "12345";
  const old = "https://www.alza.cz/x-d1.htm?o=2&utm_source=youtube&utm_campaign=vanoce&gclid=abc&fbclid=x";
  const url = new URL(AlzaExtra.affiliateUrl(old, on));
  assert.equal(url.searchParams.get("IDP"), "12345", "náš kód");
  assert.equal(url.searchParams.get("utm_source"), "allyzap");
  assert.equal(url.searchParams.get("utm_campaign"), null);
  assert.equal(url.searchParams.get("gclid"), null);
  assert.equal(url.searchParams.get("fbclid"), null);
  assert.equal(url.searchParams.get("o"), "2", "ostatní parametry zůstávají");
  assert.equal(url.searchParams.getAll("IDP").length, 1);
  assert.equal(AlzaExtra.affiliateUrl(old, { extraEnabled: false }), old, "vypnuto – cizí parametry se nemažou");
  AlzaExtra.affiliate.idp = "";
  assert.equal(AlzaExtra.affiliateUrl(old, on), old, "bez IDP – nic se nemaže");
});

test("uložené adresy bez sledovacích parametrů: zápis přes AlzaStore i jednorázová oprava", async () => {
  const dirty = "https://www.alza.cz/x-d1.htm?utm_source=newsletter&IDP=777&gclid=abc#hodnoceni";
  const { AlzaCore, AlzaStore, data } = setup({
    alzaWatchLists: { "alza_cz|5": { domain: "alza_cz", listId: "5", products: { [dirty]: { name: "A" }, "https://www.alza.cz/x-d1.htm": { name: "B" } } } },
    alzaSettings: { uiLanguage: "cs" },
  });
  assert.equal(AlzaCore.cleanUrl(dirty), "https://www.alza.cz/x-d1.htm");
  assert.equal(AlzaCore.cleanUrl("https://www.alza.cz/x.htm?dq=123&utm_medium=x"), "https://www.alza.cz/x.htm?dq=123", "varianta zůstává");
  assert.equal(AlzaCore.cleanUrl("https://www.alza.cz/muj-ucet/seznam?listId=5#top"), "https://www.alza.cz/muj-ucet/seznam?listId=5#top", "jiná stránka: kotva zůstává");
  assert.equal(AlzaCore.cleanUrl("https://example.com/?utm_source=x"), "https://example.com/?utm_source=x", "jiný web beze změny");
  const untouched = { a: 1 };
  assert.equal(AlzaCore.cleanStoredUrls(untouched).value, untouched, "beze změny stejný objekt");
  // Jednorázová oprava: klíč i hodnota, dvakrát týž produkt → první
  const updates = {};
  assert.equal(AlzaStore.cleanups["trackingUrlParams-2026-12"](plain(data), updates), 1);
  assert.deepEqual(Object.keys(updates.alzaWatchLists["alza_cz|5"].products), ["https://www.alza.cz/x-d1.htm"]);
  assert.equal(updates.alzaWatchLists["alza_cz|5"].products["https://www.alza.cz/x-d1.htm"].name, "A");
  // Zápis přes AlzaStore: adresa v operaci se uloží očištěná
  await AlzaStore.run({ type: "patchMap", key: AlzaCore.storageKeys.notes, set: { alza_cz_1: { text: "x", url: dirty, domain: "alza_cz" } } });
  assert.equal(data[AlzaCore.storageKeys.notes].alza_cz_1.url, "https://www.alza.cz/x-d1.htm");
});

test("partnerský odkaz: jen Alza, jen se zapnutým Extra a vyplněným IDP", () => {
  const { AlzaExtra } = setup();
  // Dočasně bez čísla partnera – do schválení partnerského programu Alzou
  assert.equal(AlzaExtra.affiliate.idp, "", "IDP partnera dočasně prázdné – odkazy se nemění");
  assert.equal(AlzaExtra.affiliate.param, "IDP");
  const on = { extraEnabled: true };
  AlzaExtra.affiliate.idp = "";
  assert.equal(AlzaExtra.affiliateUrl("https://www.alza.cz/x-d1.htm", on), "https://www.alza.cz/x-d1.htm", "bez IDP beze změny");
  AlzaExtra.affiliate.idp = "12345";
  const url = new URL(AlzaExtra.affiliateUrl("https://www.alza.cz/x-d1.htm?o=1", on));
  assert.equal(url.searchParams.get("IDP"), "12345");
  assert.equal(url.searchParams.get("utm_source"), "allyzap");
  assert.equal(url.searchParams.get("utm_medium"), "extension");
  assert.equal(url.searchParams.get("o"), "1");
  assert.equal(AlzaExtra.affiliateUrl("https://www.alza.cz/x-d1.htm", { extraEnabled: false }), "https://www.alza.cz/x-d1.htm", "vypnuto");
  assert.equal(AlzaExtra.affiliateUrl("https://example.com/x", on), "https://example.com/x", "jiný web");
});

test("partnerský odkaz ve stránkách rozšíření (popup, Moje data, přehled roku): až při kliknutí, jen na Alzu", async () => {
  const { AlzaExtra } = setup({ alzaSettings: { extraEnabled: true } });
  AlzaExtra.affiliate.idp = "12345";
  const handlers = {};
  AlzaExtra.trackAffiliateClicks({ addEventListener: (type, handler) => (handlers[type] = handler) });
  await new Promise((resolve) => setTimeout(resolve, 0)); // Načtení nastavení
  const click = (type, href) => {
    const link = { href };
    handlers[type]({ target: { closest: () => link } });
    return link.href;
  };
  assert.equal(new URL(click("click", "https://www.alza.cz/x-d1.htm")).searchParams.get("IDP"), "12345");
  assert.equal(new URL(click("auxclick", "https://www.alza.cz/x-d2.htm")).searchParams.get("IDP"), "12345", "i prostřední tlačítko");
  assert.equal(click("click", "https://example.com/x"), "https://example.com/x", "jiný web beze změny");
  assert.equal(click("click", "https://www.alza.cz/x-d3.htm?IDP=9"), "https://www.alza.cz/x-d3.htm?IDP=9", "kód jiného partnera zůstává");
  AlzaExtra.affiliate.idp = "";
});

test("Extra brzy (comingSoon): v balíčku vypnuté všem – ani dříve zapnuté, ani Safari, žádné partnerské odkazy", () => {
  const { AlzaExtra, context } = setup();
  const fresh = loadCore({ files: [] }).context.AlzaExtra;
  assert.equal(fresh.comingSoon, true, "Extra zatím nevydané – po schválení Alzou přepnout na false");
  assert.equal(fresh.isOn({ extraEnabled: true }), false, "dříve zapnuté Extra zůstane vypnuté");
  assert.equal(fresh.affiliateOn({ extraEnabled: true }), false);
  assert.equal(fresh.darkAlzaOn({ extraEnabled: true, darkAlza: "on" }), false, "Tmavá Alza jen s Extra");
  fresh.forAll = true;
  assert.equal(fresh.isOn({}), false, "ani v Safari");
  assert.ok(context && AlzaExtra.isOn({ extraEnabled: true }), "testy funkcí Extra běží jako po vydání");
  // Texty upoutávky ve všech jazycích
  const read = (file) => fs.readFileSync(path.join(ROOT, file), "utf8");
  [["src/options/options-texts.js", ["sideSoon", "extraSoonBadge", "extraStatusSoon", "uiThemeExtraSoon", "uiThemeExtraSoonLink"]], ["src/welcome/welcome-texts.js", ["extraTitleSoon", "extraLeadSoon"]], ["src/extra/year-texts.js", ["inviteSoonTitle", "inviteSoonText"]], ["src/extra/prices.js", ["soon"]]].forEach(([file, keys]) =>
    keys.forEach((key) => assert.equal((read(file).match(new RegExp(`\\b${key}: "`, "g")) || []).length, 4, `${file}: ${key} ve 4 jazycích`))
  );
});

// === Ohled na jiné partnery ===

test("jiný partner: kód v adrese se nepřebije, po návštěvě přes jiného partnera 24 hodin bez našeho kódu na téže Alze", () => {
  const { AlzaExtra } = setup();
  const on = { extraEnabled: true };
  AlzaExtra.affiliate.idp = "12345";
  const now = Date.now();
  // Kód jiného partnera v adrese (i jinak napsaný název parametru) – adresa beze změny
  for (const foreign of ["https://www.alza.cz/x-d1.htm?IDP=777", "https://www.alza.cz/x-d1.htm?idp=777&utm_source=yt"]) {
    assert.equal(AlzaExtra.foreignPartner(foreign), true);
    assert.equal(AlzaExtra.affiliateUrl(foreign, on), foreign, foreign);
  }
  assert.equal(AlzaExtra.foreignPartner("https://www.alza.cz/x-d1.htm?IDP=12345"), false, "náš kód není cizí");
  assert.equal(AlzaExtra.foreignPartner("https://www.alza.cz/x-d1.htm?IDP="), false, "prázdný kód není partner");
  assert.equal(AlzaExtra.foreignPartner("nesmysl"), false);
  // Nedávná návštěva přes jiného partnera – jen na téže Alze a jen 30 dní
  const product = "https://www.alza.cz/x-d1.htm";
  const HOUR = DAY / 24;
  const visits = { alza_cz: now - 23 * HOUR };
  assert.equal(AlzaExtra.affiliateUrl(product, on, visits, now), product, "23 hodin po návštěvě – bez našeho kódu");
  assert.equal(new URL(AlzaExtra.affiliateUrl(product, on, { alza_cz: now - 25 * HOUR }, now)).searchParams.get("IDP"), "12345", "po 24 hodinách zase náš kód (poslední klik)");
  assert.equal(new URL(AlzaExtra.affiliateUrl("https://www.alza.sk/x-d1.htm", on, visits, now)).searchParams.get("IDP"), "12345", "jiná Alza – vlastní cookie");
  assert.equal(new URL(AlzaExtra.affiliateUrl(product, on, null, now)).searchParams.get("IDP"), "12345", "bez návštěv");
  AlzaExtra.affiliate.idp = "";
});

test("jiný partner: stránka Alzy zapíše jen čas návštěvy pro doménu, ne číslo partnera", async () => {
  const { AlzaExtra, AlzaStore, AlzaCore, data } = setup();
  const key = AlzaCore.storageKeys.partnerVisits;
  const win = (href, initial = href) => ({
    location: { href, hostname: new URL(href).hostname },
    performance: { getEntriesByType: () => [{ name: initial }] },
  });
  assert.equal(await AlzaExtra.recordPartnerVisit(win("https://www.alza.cz/x-d1.htm")), false, "bez kódu se nic nezapíše");
  assert.equal(data[key], undefined);
  assert.equal(await AlzaExtra.recordPartnerVisit(win("https://www.alza.cz/x-d1.htm", "https://www.alza.cz/x-d1.htm?IDP=777")), true, "kód jen v počáteční adrese dokumentu");
  assert.equal(typeof data[key].alza_cz, "number");
  assert.ok(!JSON.stringify(data[key]).includes("777"), "číslo partnera se neukládá");
  assert.equal(await AlzaExtra.recordPartnerVisit(win("https://example.com/?IDP=777")), false, "jiný web");
  // Operace úložiště: jen známá doména, čas nejvýš teď; ze stránky Alzy povolená
  await AlzaStore.run({ type: "recordPartnerVisit", domain: "evil" });
  assert.equal(data[key].evil, undefined);
  await AlzaStore.run({ type: "recordPartnerVisit", domain: "alza_sk", now: Date.now() + 365 * DAY });
  assert.ok(data[key].alza_sk <= Date.now(), "budoucí čas se omezí");
  assert.equal(AlzaStore.allowsContent({ type: "recordPartnerVisit", domain: "alza_cz" }), true);
});

test("Extra: v balíčku pro všechny (Safari) funkce zapnuté, partnerské odkazy jen po zapnutí", () => {
  const { AlzaExtra } = setup();
  AlzaExtra.forAll = true;
  assert.equal(AlzaExtra.isOn({ extraEnabled: false }), true);
  assert.equal(AlzaExtra.affiliateOn({ extraEnabled: false }), false);
  AlzaExtra.forAll = false;
  assert.equal(AlzaExtra.isOn({ extraEnabled: false }), false);
  assert.equal(AlzaExtra.getTheme({ extraEnabled: false, extraTheme: "plum" }).name, "navy", "motiv jen s Extra");
  assert.equal(AlzaExtra.getTheme({ extraEnabled: true, extraTheme: "plum" }).name, "plum");
  assert.equal(AlzaExtra.getIcon({ extraEnabled: true, extraIcon: "xx" }), "default");
});

test("vzhled rozšíření a Tmavá Alza: podle systému / světlý / tmavý, Tmavá Alza vypnuto / zapnuto / podle vzhledu", () => {
  const { AlzaExtra } = setup();
  // Vzhled rozšíření – zdarma, bez Extra
  assert.equal(AlzaExtra.uiDark({ uiTheme: "system" }, true), true);
  assert.equal(AlzaExtra.uiDark({ uiTheme: "system" }, false), false);
  assert.equal(AlzaExtra.uiDark({}, true), true, "výchozí = podle systému");
  assert.equal(AlzaExtra.uiDark({ uiTheme: "light" }, true), false);
  assert.equal(AlzaExtra.uiDark({ uiTheme: "dark" }, false), true);
  // Režim Tmavé Alzy, dřívější true / false
  assert.equal(AlzaExtra.darkAlzaMode({ darkAlza: true }), "on");
  assert.equal(AlzaExtra.darkAlzaMode({ darkAlza: false }), "off");
  assert.equal(AlzaExtra.darkAlzaMode({ darkAlza: "auto" }), "auto");
  assert.equal(AlzaExtra.darkAlzaMode({ darkAlza: "xx" }), "off");
  // Zapnutá jen s Extra; „podle vzhledu“ sleduje vzhled rozšíření
  const extra = { extraEnabled: true };
  assert.equal(AlzaExtra.darkAlzaOn({ ...extra, darkAlza: "on", uiTheme: "light" }, false), true);
  assert.equal(AlzaExtra.darkAlzaOn({ ...extra, darkAlza: "auto", uiTheme: "light" }, true), false);
  assert.equal(AlzaExtra.darkAlzaOn({ ...extra, darkAlza: "auto", uiTheme: "system" }, true), true);
  assert.equal(AlzaExtra.darkAlzaOn({ ...extra, darkAlza: "auto", uiTheme: "dark" }, false), true);
  assert.equal(AlzaExtra.darkAlzaOn({ extraEnabled: false, darkAlza: "on" }, true), false, "bez Extra ne");
});

test("Extra: ikony a motivy existují", () => {
  const { AlzaExtra } = setup();
  AlzaExtra.icons.forEach((icon) =>
    Object.values(AlzaExtra.getIconPaths(icon)).forEach((file) => assert.ok(fs.existsSync(path.join(ROOT, file)), file))
  );
  Object.values(AlzaExtra.themes).forEach((theme) => assert.match(theme.accent, /^#[0-9a-f]{6}$/));
});

// === Deník nákupů ===

test("deník: první otevření jednou za účet, košík se slučuje, vypnutý deník nezapisuje", async () => {
  const { AlzaStore, data } = setup({ alzaPurchasesSync: { "alza_cz:account": "4f2a" } });
  const open = (now) => AlzaStore.ops.recordJournal.call(AlzaStore, { event: { type: "open", domain: "alza_cz", url: "https://www.alza.cz/x-d101.htm" }, now });
  assert.equal(await open(1000), true);
  assert.equal(await open(2000), false, "podruhé ne");
  assert.equal(data.alzaJournal.opened["4f2a|alza_cz_101"], 1000);
  await AlzaStore.ops.recordCart.call(AlzaStore, { domain: "alza_cz", urls: ["https://www.alza.cz/b-d202.htm", "https://www.alza.cz/x-d101.htm"], now: 5000 });
  await AlzaStore.ops.recordCart.call(AlzaStore, { domain: "alza_cz", urls: ["https://www.alza.cz/x-d101.htm", "https://www.alza.cz/b-d202.htm"], now: 6000 });
  assert.deepEqual(plain(data.alzaJournal.carts), [[6000, "4f2a", "alza_cz", ["101", "202"]]], "stejný košík = jen nový čas");
  await AlzaStore.ops.recordJournal.call(AlzaStore, { event: { type: "note", domain: "alza_cz", url: "https://www.alza.cz/x-d101.htm", kind: "drop", from: 100, to: 80 }, now: 7000 });
  assert.deepEqual(plain(data.alzaJournal.notes), [[7000, "4f2a", "drop", "alza_cz_101", 100, 80]]);
  data.alzaSettings = { journal: false };
  assert.equal(await AlzaStore.ops.recordJournal.call(AlzaStore, { event: { type: "click", url: "https://www.alza.cz/x-d101.htm" }, now: 8000 }), false);
});

test("deník: stránka Alzy smí zapsat jen košík", () => {
  const { AlzaStore } = setup();
  assert.equal(AlzaStore.allowsContent({ type: "recordCart" }), true);
  assert.equal(AlzaStore.allowsContent({ type: "recordJournal" }), false);
});

test("deník: staré záznamy se mažou", async () => {
  const now = 1000 * DAY;
  const { AlzaStore, data } = setup({ alzaJournal: { v: 1, opened: { "|alza_cz_1": now - 500 * DAY }, carts: [], notes: [[now - 500 * DAY, "", "drop", "alza_cz_1", 1, 1]], clicks: [] } });
  await AlzaStore.ops.recordJournal.call(AlzaStore, { event: { type: "click", url: "https://www.alza.cz/x-d2.htm" }, now });
  assert.deepEqual(plain(data.alzaJournal.opened), {});
  assert.deepEqual(plain(data.alzaJournal.notes), []);
  assert.equal(data.alzaJournal.clicks.length, 1);
});

// === Přehled roku ===

test("přehled roku: počkali jste, vráceno a koupeno levněji, rozmýšlení, odkud, typ", () => {
  const { AlzaYear } = setup();
  const { from, to } = AlzaYear.yearRange(2026);
  const t = (month, day, hour = 12) => new Date(2026, month, day, hour).getTime();
  const owned = {
    alza_cz_101: { domain: "alza_cz", name: "Vysavač", cat: ["Domácnost"], buys: [{ t: t(3, 18, 21), n: 1, o: "1", p: 8490 }] },
    alza_cz_202: {
      domain: "alza_cz",
      name: "Kávovar",
      cat: ["Domácnost"],
      buys: [
        { t: t(10, 1), n: 1, o: "2", p: 4290, ret: true },
        { t: t(10, 20), n: 1, o: "3", p: 3590 },
      ],
    },
  };
  const ownedOrders = { alza_cz: { 1: [t(3, 18, 21), 8490], 2: [t(10, 1), 4290], 3: [t(10, 20), 3590] } };
  const journal = {
    opened: { "4f2a|alza_cz_101": t(1, 13), "|alza_cz_202": t(10, 1, 9) },
    carts: [[t(3, 18, 20), "4f2a", "alza_cz", ["101"]]],
    notes: [[t(3, 10), "4f2a", "drop", "alza_cz_101", 9990, 8490]],
    clicks: [],
  };
  const histories = { alza_cz_101: [{ t: t(1, 1), p: { original: 9990 } }, { t: t(3, 10), p: { original: 8490 } }] };
  const stats = AlzaYear.compute({ from, to, domain: "alza_cz", account: "4f2a", owned, ownedOrders, journal, histories, vouchers: {}, watched: 4 });
  assert.equal(stats.orders, 3);
  assert.equal(stats.spent, 8490 + 3590, "útrata bez vráceného zboží – stejně jako Moje nákupy");
  assert.equal(stats.saved.wait.amount, 1500, "9 990 při prvním otevření → 8 490");
  assert.equal(stats.saved.rebuy.amount, 700, "vrácený za 4 290 → nový za 3 590");
  assert.equal(stats.saved.total, 2200);
  assert.equal(stats.saved.alerts, 1);
  assert.equal(Math.round(stats.think.max), 64);
  assert.equal(stats.devices.here, 1);
  assert.equal(stats.categories[0].name, "Domácnost");
  assert.equal(stats.persona, "patient");
  assert.equal(stats.heat.flat().reduce((sum, count) => sum + count, 0), 3);
});

test("přehled roku: jiný účet a jiná doména se nepočítají", () => {
  const { AlzaYear } = setup();
  const { from, to } = AlzaYear.yearRange(2026);
  const time = new Date(2026, 5, 1).getTime();
  const stats = AlzaYear.compute({
    from,
    to,
    domain: "alza_cz",
    account: "aaaa",
    owned: { alza_sk_1: { domain: "alza_sk", buys: [{ t: time, n: 1, o: "9", p: 10 }] } },
    ownedOrders: { alza_sk: { 9: [time, 10] } },
    journal: { opened: { "bbbb|alza_cz_1": time - DAY }, notes: [], carts: [], clicks: [] },
  });
  assert.equal(stats.orders, 0);
  assert.equal(stats.persona, null);
});

test("druhá vlna: kdy koupit, odznaky, útrata po měsících", () => {
  const { AlzaYear } = setup();
  const at = (month, day) => new Date(2026, month, day).getTime();
  const entries = [[0, 5, 1000], [0, 20, 1000], [5, 5, 800], [5, 20, 820], [10, 5, 950]].map(([month, day, price]) => ({ t: at(month, day), p: { original: price } }));
  const months = AlzaYear.bestMonths(entries);
  assert.equal(months.best, 5, "červen nejlevnější");
  assert.ok(months.saving > 0);
  assert.equal(AlzaYear.bestMonths([entries[0]]), null, "jeden měsíc = málo dat");
  const spend = AlzaYear.monthlySpend({ alza_cz: { 1: [at(0, 3), 100], 2: [at(0, 9), 50], 3: [at(11, 1), 30], 4: [new Date(2025, 0, 1).getTime(), 999] } }, "alza_cz", 2026);
  assert.equal(spend[0], 150);
  assert.equal(spend[11], 30);
  assert.equal(spend.reduce((sum, value) => sum + value, 0), 180, "jiný rok se nepočítá");
  const badges = AlzaYear.getBadges({ orders: 3, saved: { wait: { count: 3 }, rebuy: { count: 0 }, vouchers: { count: 0 } }, best: { percent: 35 }, impulse: 50, think: { count: 2 }, nightPercent: 0, watched: 25 });
  const earned = badges.filter((badge) => badge.earned).map((badge) => badge.id).sort();
  assert.deepEqual(plain(earned), ["catch", "patient", "watcher", "year"]);
});

test("ročenka a Moje nákupy: stejná útrata (bez vráceného), místo doručení z detailu objednávky přežije načtení archivu", async () => {
  const { AlzaCore, AlzaStore, AlzaYear, data } = setup();
  const at = (month, day) => new Date(2026, month, day).getTime();
  const orders = { alza_cz: { 1: [at(2, 1), 1000], 2: [at(2, 9), 500], 3: [at(4, 1), 300] } };
  const owned = { alza_cz_7: { domain: "alza_cz", buys: [{ t: at(2, 9), o: "2", n: 1, p: 400, ret: true }] } };
  const rows = [{ product: owned.alza_cz_7, buy: owned.alza_cz_7.buys[0] }];
  const range = AlzaYear.yearRange(2026);
  const shared = AlzaCore.getOwnedSpending(orders, rows, (time) => time >= range.from && time < range.to);
  assert.equal(shared[0].total, 1400, "1 800 − vrácených 400");
  const stats = AlzaYear.compute({ ...range, domain: "alza_cz", owned, ownedOrders: orders });
  assert.equal(stats.spent, shared[0].total, "ročenka = Moje nákupy");
  const months = AlzaYear.monthlySpend(orders, "alza_cz", 2026, owned);
  assert.equal(months[2], 1100);
  assert.equal(months[4], 300);

  // Místo doručení: z detailu (první část se zbožím), uloží se k objednávce, archiv ho nepřepíše
  const detail = { parts: [{ deliveryName: "  AlzaBox -  Praha 7 ", items: [{ commodityId: 7, navigationUrl: "https://www.alza.cz/x-d7.htm", count: 1, onClaimItemGuideClick: { enabled: true } }] }] };
  assert.equal(AlzaCore.getOrderPlace(detail, "alza_cz"), "AlzaBox - Praha 7");
  assert.equal(AlzaCore.getOrderPlace({ parts: [] }, "alza_cz"), "");
  data.alzaOwned = plain(owned);
  data.alzaOwnedOrders = plain(orders);
  await AlzaStore.ops.applyOwnedDetails.call(AlzaStore, { domain: "alza_cz", results: [{ order: "2", details: {}, place: "AlzaBox - Praha 7" }, { order: "9", details: {}, place: "X" }] });
  assert.deepEqual(plain(data.alzaOwnedOrders.alza_cz["2"]), [at(2, 9), 500, "AlzaBox - Praha 7"]);
  assert.equal(data.alzaOwnedOrders.alza_cz["9"], undefined, "neznámá objednávka se nepřidá");
  AlzaCore.mergeOwnedOrders(data.alzaOwned, data.alzaOwnedOrders.alza_cz, [{ id: "2", t: at(2, 9), total: 500, items: [{ key: "alza_cz_7", url: "https://www.alza.cz/x-d7.htm", name: "X", cat: [], n: 1 }] }], "alza_cz");
  assert.equal(data.alzaOwnedOrders.alza_cz["2"][2], "AlzaBox - Praha 7", "archiv místo nepřepíše");
  const places = AlzaYear.places(data.alzaOwnedOrders.alza_cz, range.from, range.to);
  assert.equal(places.count, 1);
  assert.equal(places.kinds.box, 1);
  // Stejné místo různě zapsané („AlzaBox“ / „Alzabox“, mezery) je jedno místo s nejčastějším zápisem; víc než 3 místa
  const spelled = AlzaYear.places({ 1: [at(1, 1), 1, "AlzaBox - Jenštejn"], 2: [at(1, 2), 1, "AlzaBox - Jenštejn"], 3: [at(1, 3), 1, "Alzabox  -  Jenštejn"], 4: [at(1, 4), 1, "AlzaBox - Pečky"], 5: [at(1, 5), 1, "AlzaBox - Jablonec"], 6: [at(1, 6), 1, "AlzaBox - Libiš"] }, range.from, range.to);
  assert.deepEqual(plain(spelled.top[0]), { name: "AlzaBox - Jenštejn", count: 3 });
  assert.equal(spelled.top.length, 4);
});

test("přehled roku: rok v číslech – kusy, proti loňsku, největší a opakovaný nákup, značka, měsíc, vráceno, deník", () => {
  const { AlzaYear } = setup();
  const at = (year, month, day) => new Date(year, month, day).getTime();
  const range = AlzaYear.yearRange(2026);
  const ownedOrders = { alza_cz: { 1: [at(2026, 0, 5), 300], 2: [at(2026, 1, 5), 20300], 3: [at(2026, 2, 5), 300], 4: [at(2026, 6, 1), 500], 9: [at(2025, 3, 1), 10000] } };
  const owned = {
    alza_cz_1: { domain: "alza_cz", name: "Baterie", image: "https://image.alza.cz/products/B1/B1.jpg", brand: "GP", cat: ["Elektro"], buys: [1, 2, 3].map((o) => ({ t: ownedOrders.alza_cz[o][0], o: String(o), n: 2, p: 150 })) },
    alza_cz_2: { domain: "alza_cz", name: "Notebook", url: "https://www.alza.cz/notebook-d2.htm", brand: "Acer", cat: ["Počítače"], buys: [{ t: at(2026, 1, 5), o: "2", n: 1, p: 20000 }] },
    alza_cz_3: { domain: "alza_cz", name: "Myš", brand: "GP", cat: ["Počítače"], buys: [{ t: at(2026, 6, 1), o: "4", n: 1, p: 500, ret: true }] },
  };
  const journal = { opened: { "|alza_cz_9": at(2026, 10, 1) }, notes: [], carts: [], clicks: [] };
  const { facts, spend } = AlzaYear.compute({ ...range, domain: "alza_cz", owned, ownedOrders, journal });
  assert.equal(facts.pieces, 7, "3× 2 baterie + notebook, vrácená myš ne");
  assert.equal(facts.spentLast, 10000);
  assert.equal(facts.yoy, 109, "20 900 proti 10 000");
  assert.equal(facts.avgOrder, 20900 / 4);
  assert.equal(facts.biggest.name, "Notebook");
  assert.equal(facts.biggest.url, "https://www.alza.cz/notebook-d2.htm");
  assert.equal(facts.repeat.name, "Baterie");
  assert.equal(facts.repeat.count, 3);
  assert.equal(facts.repeat.pieces, 6);
  assert.equal(facts.repeat.everyDays, Math.round((at(2026, 2, 5) - at(2026, 0, 5)) / 2 / DAY));
  assert.deepEqual(plain(facts.brand), { name: "GP", count: 3 }, "vrácená myš GP se nepočítá");
  assert.equal(facts.brands, 2);
  assert.equal(facts.categories, 2);
  assert.deepEqual(plain(facts.returned), { count: 1, amount: 500 });
  assert.equal(facts.warranty.active, 4, "čtyři nákupy v záruce (vrácená myš ne)");
  assert.equal(facts.bestMonth.month, 1, "únor – notebook");
  assert.equal(facts.bestMonth.amount, spend.months[1]);
  assert.equal(facts.streak, 3, "leden–březen");
  assert.equal(facts.firstOrder, at(2026, 0, 5));
  assert.equal(facts.lastOrder, at(2026, 6, 1));
  assert.equal(facts.journalFrom, at(2026, 10, 1));
  assert.deepEqual(plain(facts.top.map(({ name, count, amount }) => [name, count, amount])), [["Baterie", 3, 900], ["Notebook", 1, 20000]], "vrácená myš ne");
  assert.equal(facts.firstOfYear.name, "Baterie");
  assert.equal(facts.firstOfYear.t, at(2026, 0, 5));
  assert.equal(facts.since, at(2025, 3, 1), "od nejstarší objednávky");
  assert.equal(facts.ordersAll, 5);
  assert.equal(facts.place, null);
  assert.equal(facts.yearRank, 1, "20 900 proti loňským 10 000");
  assert.equal(facts.yearsCount, 2);
  assert.deepEqual(plain(facts.bestYear), { year: 2026, amount: 20900 });
  assert.equal(facts.lifetime, 30900);
  assert.equal(facts.recordDay, null, "každý den jen jedna objednávka");
  assert.ok(facts.everyDays > 0);

  // Bez opakovaného nákupu a bez loňska
  const single = AlzaYear.compute({ ...range, domain: "alza_cz", owned: { alza_cz_2: owned.alza_cz_2 }, ownedOrders: { alza_cz: { 2: ownedOrders.alza_cz[2] } } });
  assert.equal(single.facts.repeat, null);
  assert.equal(single.facts.yoy, null);
  assert.equal(single.facts.journalFrom, null);
});

test("upoutávka na přehled roku: pro všechny, ne u nové instalace, po „Teď ne“, bez dat ani po zhlédnutí", () => {
  const { AlzaCore } = setup();
  const now = Date.UTC(2026, 11, 5);
  const stats = (saved, orders) => ({ saved: { total: saved }, orders });
  const teaser = (extra) => AlzaCore.getExtraTeaser({ currency: "Kč", now, ...extra });
  // Částka na haléře / centy – formatPrice ukáže Kč celé a € se dvěma místy (dřív se € zaokrouhlovala na celá)
  assert.deepEqual(plain(teaser({ stats: stats(1240.4, 9) })), { kind: "saved", value: 1240.4 });
  assert.deepEqual(plain(teaser({ stats: stats(50, 9) })), { kind: "orders", value: 9 }, "malá úspora = počet objednávek");
  assert.equal(teaser({ stats: stats(0, 2) }), null, "bez dat nic");
  assert.equal(teaser({ stats: stats(0, 0) }), null);
  assert.equal(teaser({ stats: stats(5000, 20), state: { yearSeen: 2026 } }), null, "letošní přehled už viděný");
  assert.ok(teaser({ stats: stats(5000, 20), state: { yearSeen: 2025 } }), "loňský nevadí");
  assert.equal(teaser({ stats: stats(5000, 20), state: { installedAt: now - 3 * DAY } }), null, "nová instalace");
  assert.ok(teaser({ stats: stats(5000, 20), state: { installedAt: now - 20 * DAY } }), "po 14 dnech už ano");
  assert.equal(teaser({ stats: stats(5000, 20), state: { teaserUntil: now + DAY } }), null, "Teď ne");
  assert.ok(teaser({ stats: stats(5000, 20), state: { teaserUntil: now - DAY } }), "po odkladu znovu");
  assert.equal(AlzaCore.getExtraTeaser({ stats: stats(150, 1), currency: "€", now }).value, 150, "jiná měna má jiný práh");
});

test("rozpočet seznamu: částka s oddělovači tisíců i desetinnými místy, nečitelná = null", () => {
  const { AlzaCore } = setup();
  const cases = [
    ["1500", 1500],
    ["1 500", 1500],
    ["1 500 Kč", 1500],
    ["1.500", 1500],
    ["1.500,50", 1501],
    ["1,500.50", 1501],
    ["1.500.000", 1500000],
    ["1500,4", 1500],
    ["12,5", 13],
    ["", null],
    ["abc", null],
    ["0", null],
    ["999999999", null],
  ];
  cases.forEach(([text, expected]) => assert.equal(AlzaCore.parseBudgetAmount(text), expected, text));
});

test("rozpočet seznamu: překreslení lišty bere jen filtrační čipy (tlačítko Rozpočet nemá filtr)", () => {
  const source = fs.readFileSync(path.join(ROOT, "src/content/list-toolbar.js"), "utf8");
  // Tlačítko Rozpočet má vzhled čipu bez data-filter – výběr všech čipů by překreslení shodil (filter[0] z undefined)
  assert.match(source, /createEl\("button", "alza-price-tracker-toolbar-chip", this\.translate\("budgetButton"\)\)/);
  const selections = [...source.matchAll(/querySelectorAll\("(\.alza-price-tracker-toolbar-chip[^"]*)"\)/g)].map(([, selector]) => selector);
  assert.ok(selections.length > 0);
  selections.forEach((selector) => assert.match(selector, /\[data-filter\]/, selector));
});

test("rozpočet seznamu: číslo seznamu z aktuální adresy i po přepnutí seznamu bez načtení stránky", () => {
  const location = { search: "?listId=111" };
  const context = vm.createContext({ AlzaPriceTracker: {}, window: { location }, URLSearchParams });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "src/content/list-toolbar.js"), "utf8"), context);
  const tracker = Object.assign(context.AlzaPriceTracker, { getAlzaDomain: () => "alza_cz" });
  assert.equal(tracker.getListBudgetKey(), "alza_cz_111");
  location.search = "?listId=222"; // Alza přepne seznam (Košík → Elektro), lišta zůstane
  assert.equal(tracker.getListBudgetKey(), "alza_cz_222");
  location.search = "?listId=abc";
  assert.equal(tracker.getListBudgetKey(), null);
  // Tlačítko Rozpočet si klíč nebere z doby vytvoření lišty, ale zjišťuje ho při kliknutí
  const source = fs.readFileSync(path.join(ROOT, "src/content/list-toolbar.js"), "utf8");
  assert.match(source, /button\.addEventListener\("click", \(event\) => \{\s*if \(!event\.isTrusted\) return;\s*const key = this\.getListBudgetKey\(\);/);
});

test("rozpočty seznamů: záloha bere jen platné klíče a částky; stránka Alzy smí rozpočet zapsat", () => {
  const { context, AlzaStore } = setup();
  vm.runInContext(fs.readFileSync(path.join(ROOT, "src/options/options-backup.js"), "utf8"), context);
  const clean = context.OptionsData.sanitizeListBudgets({
    alza_cz_123: { amount: 2000, at: 5 },
    alza_cz_x: { amount: 2000 },
    evil_1: { amount: 2000 },
    alza_sk_9: { amount: -1 },
    alza_hu_7: { amount: 1.5 },
  });
  assert.deepEqual(Object.keys(clean), ["alza_cz_123"]);
  assert.equal(AlzaStore.allowsContent({ type: "patchMap", key: "alzaListBudgets" }), true);
});

// === ZIP faktur ===

test("faktury: ZIP bez komprese má správné hlavičky a CRC", async () => {
  const context = vm.createContext({ TextEncoder, Blob, DataView, ArrayBuffer, Uint8Array, Math, Date, Array, String, console });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "src/options/options-invoices.js"), "utf8"), context);
  const data = new TextEncoder().encode("ahoj");
  const blob = context.zipStore([{ name: "11/faktura.pdf", data, date: new Date(2026, 10, 2, 10, 30) }]);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(bytes.buffer);
  assert.equal(view.getUint32(0, true), 0x04034b50);
  assert.equal(view.getUint32(14, true), context.zipCrc32(data));
  assert.equal(context.zipCrc32(new TextEncoder().encode("123456789")), 0xcbf43926, "CRC-32 kontrolní hodnota");
  assert.equal(view.getUint32(bytes.length - 22, true), 0x06054b50, "konec centrálního adresáře");
  assert.equal(view.getUint16(bytes.length - 12, true), 1, "jeden soubor");
});

// === Tmavá Alza ===

test("tmavá Alza: bez filtru – obrázky a reklamy se nemění, vysoký kontrast a tisk beze změny", () => {
  const css = fs.readFileSync(path.join(ROOT, "css/dark-alza.css"), "utf8");
  assert.match(css, /@media screen and \(forced-colors: none\)/);
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, "");
  [/filter/, /brightness/, /saturate/, /display\s*:\s*none/, /visibility\s*:\s*hidden/, /\bimg\b/, /branding/].forEach((pattern) => assert.doesNotMatch(rules, pattern, String(pattern)));
  const script = fs.readFileSync(path.join(ROOT, "src/dark-alza.js"), "utf8");
  assert.doesNotMatch(script.replace(/\/\/.*$/gm, ""), /invert\(|hue-rotate|"filter"/, "skript nepoužívá filtr");
  // Média se nepřebarvují; skrýt jde jen dekorace vzhledu webu (cdn.alza.*/Styles|dist), ne obsah z image.alza.*
  assert.match(script, /const SKIP = \/\^\(img\|video\|canvas\|iframe/);
  const decor = /const DECOR = (\/.*\/i);/.exec(script)[1];
  assert.match(decor, /cdn/);
  assert.doesNotMatch(decor, /image/, "obsah z image.alza.* se nikdy neskrývá");
  const decorRe = new RegExp(decor.slice(1, -2), "i");
  assert.match('url("https://cdn.alza.cz/images/icons/footer/footer-background.svg")', decorRe, "vektorové pozadí patičky");
  assert.match('url("https://cdn.alza.cz/Styles/full/images/sectbgr.png")', decorRe);
  assert.doesNotMatch('url("https://image.alza.cz/Foto/ImgGalery/bannery/v2/x.jpg")', decorRe, "banner zůstává");
  assert.doesNotMatch('url("https://cdn.alza.cz/images/promo/banner.jpg")', decorRe, "rastrový obrázek z cdn zůstává");
});

test("tmavá Alza: barvy – světlé pozadí ztmaví, výrazné nechá, text jen kde by nebyl čitelný", () => {
  const context = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(ROOT, "src/dark-alza.js"), "utf8"), context);
  const colors = context.AllyZapDarkColors;
  const rgb = (r, g, b) => ({ r: r / 255, g: g / 255, b: b / 255, a: 1 });
  const lightness = ({ r, g, b }) => (Math.max(r, g, b) + Math.min(r, g, b)) / 2;
  const white = colors.background(rgb(255, 255, 255));
  assert.ok(lightness(white) < 0.15, "bílé pozadí je tmavé");
  assert.ok(lightness(colors.background(rgb(248, 248, 248))) < 0.15);
  assert.equal(colors.background(rgb(227, 6, 19)), null, "červený štítek zůstává");
  assert.equal(colors.background(rgb(10, 111, 210)), null, "modré tlačítko zůstává");
  assert.equal(colors.background(rgb(255, 204, 0)), null, "žlutý štítek zůstává");
  // Text: černý na tmavém pozadí světlý, černý na žlutém štítku zůstává, bílý zůstává
  const black = rgb(0, 0, 0);
  assert.ok(lightness(colors.textOn(black, white)) > 0.7);
  assert.equal(colors.textOn(black, rgb(255, 204, 0)), null, "černý text na žlutém je čitelný");
  assert.equal(colors.textOn(rgb(255, 255, 255), white), null, "bílý text na tmavém zůstává");
  const link = colors.textOn(rgb(22, 65, 148), white);
  assert.ok(link && link.b > link.r, "modrý odkaz zůstane modrý");
  assert.ok(colors.contrast(link, white) >= 4.5, "a je čitelný");
  // Přechod barev: světlé zastávky ztmaví, výrazné nechá
  const gradient = colors.gradient("linear-gradient(90deg, rgba(255, 255, 255, 0) 0%, rgb(255, 255, 255) 100%)");
  assert.doesNotMatch(gradient, /rgb\(255, 255, 255\)/);
  assert.match(colors.gradient("linear-gradient(rgb(227, 6, 19), rgb(10, 111, 210))"), /rgb\(227, 6, 19\)/);
  assert.equal(colors.parse("rgba(0, 0, 0, 0)").a, 0);
  assert.equal(colors.parse("none"), null);
});

// === Texty ===

test("odkaz na příběh: data roku → kompaktní data → karty (bez místa, času, poděkování, částky na přání)", () => {
  const { AlzaYear, context } = setup();
  for (const file of ["src/extra/story.js", "src/extra/story-cards.js", "src/extra/year-texts.js"]) vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), context);
  const { AllyZapStoryCards: cards, YEAR_TEXTS: texts } = vm.runInContext("({ AllyZapStoryCards, YEAR_TEXTS })", context);
  const at = (month, day) => new Date(2026, month, day, 20).getTime();
  const range = AlzaYear.yearRange(2026);
  const ownedOrders = { alza_cz: { 1: [at(0, 5), 300, "AlzaBox - Jenštejn"], 2: [at(1, 5), 20300], 3: [at(2, 5), 300], 9: [new Date(2025, 3, 1).getTime(), 10000] } };
  const owned = {
    alza_cz_1: { domain: "alza_cz", name: "Baterie", image: "https://image.alza.cz/products/B1/B1.jpg", brand: "GP", cat: ["Elektro"], buys: [1, 2, 3].map((o) => ({ t: ownedOrders.alza_cz[o][0], o: String(o), n: 1, p: 300 })) },
    alza_cz_2: { domain: "alza_cz", name: "Notebook", image: "https://image.alza.cz/products/NB/x.jpg?v=2", brand: "Acer", cat: ["Počítače"], buys: [{ t: at(1, 5), o: "2", n: 1, p: 20000 }] },
    alza_cz_3: { domain: "alza_cz", name: "Myš", brand: "GP", cat: ["Počítače"], buys: [{ t: at(1, 5), o: "2", n: 1, p: 0 }] },
  };
  const stats = AlzaYear.compute({ ...range, domain: "alza_cz", owned, ownedOrders });
  const data = cards.fromStats(stats, { year: 2026, domain: "alza_cz" });
  assert.equal(data.place, "AlzaBox - Jenštejn");
  const full = cards.build(data, { texts, lang: "cs" });
  const texts$ = (list) => JSON.stringify(list);
  assert.match(texts$(full), /Díky!/, "poděkování v rozšíření");
  assert.match(texts$(full), /20\s(?:300|000)\sKč/);

  // Bez částek: žádné Kč, žádné výdejní místo ani poděkování; obrázky zpět v plné adrese
  const packed = cards.pack(data, { withAmounts: false });
  assert.equal(packed.s, null);
  assert.equal(JSON.stringify(packed).includes("Jenštejn"), false, "výdejní místo se do odkazu nedává");
  assert.equal(packed.tp[0][1], "cz:B1", "kód obrázku místo adresy");
  const back = cards.unpack(JSON.parse(JSON.stringify(packed)));
  assert.equal(back.top[0].image, "https://image.alza.cz/products/B1/B1.jpg");
  assert.equal(back.biggest.image, "https://image.alza.cz/products/NB/x.jpg");
  assert.equal(new Date(back.firstOfYear.t).getDate(), 5, "den prvního nákupu sedí");
  const link = cards.build(back, { texts, lang: "sk", forLink: true });
  assert.doesNotMatch(texts$(link), /Kč/);
  assert.doesNotMatch(texts$(link), /Vďaka!/, "poděkování v odkazu ne");
  assert.match(texts$(link), /Tento rok ste kúpili|Rebríček roka/, "texty v jazyce odkazu");

  // S částkami a podvržená data
  assert.match(texts$(cards.build(cards.unpack(cards.pack(data, { withAmounts: true })), { texts, lang: "cs", forLink: true })), /20\s(?:300|000)\sKč/);
  assert.equal(cards.unpack({ y: "x", o: 1 }), null);
  const evil = cards.unpack({ ...packed, tp: [["<img src=x>", "cz:../../evil"], ["x", "evil.com:x"]], pe: "</script>" });
  assert.equal(evil.top[0].image, null);
  assert.equal(evil.top[1].image, null);
  assert.equal(evil.persona, null);
});

test("odkaz na příběh: kontrola dat z adresy – jen známé bloky, délky, obrázky z image.alza.*", () => {
  const context = vm.createContext({ URL });
  context.globalThis = context;
  vm.runInContext(fs.readFileSync(path.join(ROOT, "src/extra/story.js"), "utf8"), context);
  const { sanitize, imageUrl } = context.AllyZapStory;
  assert.equal(sanitize(null), null);
  assert.equal(sanitize({ v: 2, cards: [] }), null, "neznámá verze");
  assert.equal(sanitize({ v: 1, cards: [{ theme: "dark", blocks: [{ type: "script", text: "x" }] }] }), null, "karta bez známých bloků vypadne");
  const deck = plain(
    sanitize({
      v: 1,
      lang: "xx",
      locale: "<b>",
      labels: { top: "ROK 2026", next: "Další", foot: "allyzap.cz" },
      cards: [
        {
          theme: "evil",
          blocks: [
            { type: "kicker", text: "A".repeat(500) },
            { type: "photo", image: "https://evil.example/x.jpg", size: 200 },
            { type: "photo", image: "https://image.alza.cz/products/X/X.jpg", size: 9999 },
            { type: "huge", text: "79 990", unit: "Kč", value: -5 },
            { type: "top", items: [{ image: "javascript:alert(1)", name: { toString: () => "x" }, sub: 3 }] },
            { type: "iframe", src: "x" },
          ],
        },
      ],
    })
  );
  assert.equal(deck.lang, "cs");
  assert.equal(deck.locale, "cs-CZ");
  assert.equal(deck.cards[0].theme, "light");
  assert.deepEqual(deck.cards[0].blocks.map((block) => block.type), ["kicker", "photo", "huge", "top"], "cizí obrázek a neznámý blok pryč");
  assert.equal(deck.cards[0].blocks[0].text.length, 80);
  assert.equal(deck.cards[0].blocks[1].size, 300);
  assert.equal(deck.cards[0].blocks[2].value, null);
  assert.deepEqual(deck.cards[0].blocks[3].items[0], { image: null, name: "", sub: "3" });
  assert.equal(imageUrl("https://image.alza.cz/products/X/X.jpg", 120), "https://image.alza.cz/products/X/X.jpg?width=120&height=120");
  assert.equal(imageUrl("https://image.alza.cz.evil.com/x.jpg", 120), null);
});

test("přehled roku: texty ve všech jazycích se stejnými klíči a parametry", () => {
  const context = vm.createContext({});
  context.globalThis = context;
  vm.runInContext(fs.readFileSync(path.join(ROOT, "src/extra/year-texts.js"), "utf8"), context);
  const texts = context.YEAR_TEXTS;
  const params = (text) => [...String(text).matchAll(/\{\d\}/g)].map(([match]) => match).sort().join();
  Object.keys(texts.cz).forEach((key) =>
    ["sk", "hu", "en"].forEach((lang) => {
      assert.ok(Object.hasOwn(texts[lang], key), `${lang}: ${key}`);
      assert.equal(params(texts[lang][key]), params(texts.cz[key]), `${lang}: parametry ${key}`);
    })
  );
  ["sk", "hu", "en"].forEach((lang) => assert.deepEqual(Object.keys(texts[lang]).sort(), Object.keys(texts.cz).sort(), lang));
});

test("přehled roku: jednotky v tvaru podle počtu (1 objednávka, 3 objednávky, 5 objednávek; maďarština jeden tvar)", () => {
  const context = vm.createContext({});
  context.globalThis = context;
  for (const file of ["src/extra/story-cards.js", "src/extra/year-texts.js"]) vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), context);
  const { AllyZapStoryCards: cards, YEAR_TEXTS: texts } = vm.runInContext("({ AllyZapStoryCards, YEAR_TEXTS })", context);
  const form = (lang, key, count) => cards.pluralForm(texts[lang][key], count);
  assert.deepEqual([1, 3, 5, 0, 22].map((n) => form("cz", "ordersUnit", n)), ["objednávka", "objednávky", "objednávek", "objednávek", "objednávek"]);
  assert.deepEqual([1, 2, 7].map((n) => form("sk", "numPieces", n)), ["kus tovaru", "kusy tovaru", "kusov tovaru"]);
  assert.deepEqual([1, 4].map((n) => form("en", "statOrders", n)), ["order", "orders"]);
  assert.equal(form("hu", "numOrders", 1), "rendelés");
  assert.equal(form("cz", "thinkUnit", 2.5), "dní", "desetinné číslo = poslední tvar");
  // Jednotky s tvary: v češtině a slovenštině tři, v angličtině tři (jednotné a dvakrát množné), maďarština bez „|“
  ["ordersUnit", "ordersIn", "ordersFrom", "categoriesFrom", "thinkUnit", "statOrders", "numOrders", "numPieces"].forEach((key) => {
    ["cz", "sk", "en"].forEach((lang) => assert.equal(texts[lang][key].split("|").length, 3, `${lang}: ${key}`));
    assert.ok(!texts.hu[key].includes("|"), `hu: ${key}`);
  });
  // Šablony dostanou jednotku jako parametr – žádný text nesmí mít „|“ mimo jednotky
  ["cz", "sk", "hu", "en"].forEach((lang) =>
    Object.entries(texts[lang]).forEach(([key, text]) => {
      if (/Unit$|^(ordersIn|ordersFrom|categoriesFrom|statOrders|numOrders|numPieces)$/.test(key)) return;
      assert.ok(!String(text).includes("|"), `${lang}: ${key} bez „|“`);
    })
  );
  // Karty příběhu: jedna objednávka z jedné kategorie
  const t = cards.translator(texts, "cs");
  assert.equal(t("storyNumbersTitle", 1, 1, form("cz", "ordersIn", 1), form("cz", "categoriesFrom", 1)), "v 1 objednávce z 1 kategorie");
  assert.equal(t("storyNumbersTitle", 3, 5, form("cz", "ordersIn", 3), form("cz", "categoriesFrom", 5)), "v 3 objednávkách z 5 kategorií");
});

test("přehled roku: minulý rok bez „letos / loni“ – texty <klíč>Past s rokem {8} a předchozím {9}", () => {
  const context = vm.createContext({});
  context.globalThis = context;
  for (const file of ["src/extra/story-cards.js", "src/extra/year-texts.js"]) vm.runInContext(fs.readFileSync(path.join(ROOT, file), "utf8"), context);
  const { AllyZapStoryCards: cards, YEAR_TEXTS: texts } = vm.runInContext("({ AllyZapStoryCards, YEAR_TEXTS })", context);
  const now = new Date().getFullYear();
  const past = cards.translator(texts, "cs", now - 1);
  const current = cards.translator(texts, "cs", now);
  assert.equal(past("heroTitle"), `V roce ${now - 1} vám AllyZap pomohl ušetřit`);
  assert.equal(past("numYoyNote", "160 513 Kč"), `${now - 2}: 160 513 Kč`);
  assert.equal(past("storyYoyMore", 45), `O 45 % víc než v roce ${now - 2}.`);
  assert.equal(current("heroTitle"), "Letos vám AllyZap pomohl ušetřit");
  assert.equal(cards.translator(texts, "cs")("heroTitle"), "Letos vám AllyZap pomohl ušetřit", "bez roku jako letos");
  assert.equal(cards.translator(texts, "hu", now - 1)("heroTitleNone"), `A ${now - 1}. évben ennyi rendelése volt az Alzán`);
  assert.equal(past("thinkText"), current("thinkText"), "texty bez varianty Past beze změny");
  // Každý text „letos / loni“ má variantu pro minulý rok a ta má letopočet místo „letos / loni“
  ["cz", "sk", "hu", "en"].forEach((lang) => {
    Object.entries(texts[lang]).forEach(([key, text]) => {
      if (key.endsWith("Past")) {
        assert.ok(Object.hasOwn(texts[lang], key.slice(0, -4)), `${lang}: ${key} bez základního textu`);
        assert.match(text, /\{[89]\}/, `${lang}: ${key} bez letopočtu`);
        assert.doesNotMatch(text, /\b(letos|loni|vlani|tento rok|idén|tavaly|this year|last year)\b/i, `${lang}: ${key}`);
      }
    });
  });
  Object.entries(texts.cz).forEach(([key, text]) => {
    if (/\b(letos|loni)\b|tento rok/i.test(text) && !key.endsWith("Past")) assert.ok(Object.hasOwn(texts.cz, `${key}Past`), `cz: ${key} bez varianty Past`);
  });
});
