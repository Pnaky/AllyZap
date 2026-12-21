// AllyZap Extra – prémiové funkce navíc (Rok s AllyZap, měsíční souhrn, faktury za rok, motivy a ikona, tmavá Alza),
// které se odemknou zapnutím partnerských odkazů Alzy (nastavení extraEnabled, ve výchozím stavu vypnuto). Nic
// stávajícího se nezamyká. Návrh a pravidla: docs/navrh-allyzap-extra.md (soukromé repo).
//
// Partnerský kód (IDP) se přidává JEN k odkazům, na které uživatel klikne v okně rozšíření (popup) nebo v notifikaci –
// nikdy na stránkách Alzy (content scripty), nikdy přesměrováním. Zdroj se označí otevřeně (UTM), referrer se nepředstírá.
const AlzaExtra = {
  // Partnerský program Alzy: idp = identifikační číslo partnera (affiliate.alza.cz – číslo pod jménem účtu; „Jak funguje
  // affiliate v Alze“: číslo z registrace = IDP, přidává se jako parametr ?IDP=). Prázdné = odkazy se nemění.
  // DOČASNĚ PRÁZDNÉ: čeká se na schválení partnerského programu Alzou – číslo doplnit až po písemném schválení
  affiliate: {
    idp: "",
    param: "IDP",
    utm: { utm_source: "allyzap", utm_medium: "extension" },
    // Ohled na jiné partnery: přišel-li uživatel na Alzu odkazem jiného partnera (?IDP= s jiným číslem), náš kód se na
    // téže Alze tolik hodin nepřidá – nákup, který přivedl jiný partner, AllyZap nepřebije (na rozdíl od kauzy Honey).
    // Potom platí běžné „poslední klik bere provizi“ jako u všech partnerů
    respectHours: 24,
  },

  // Balíček, kde má Extra každý bez podmínky (Safari – pravidlo App Store 3.1.1: funkce se nesmí odemykat jinak než
  // nákupem v aplikaci). tools/package.js ho v balíčku pro Safari přepíše na true; partnerské odkazy tam zůstávají
  // samostatnou dobrovolnou volbou
  forAll: false,

  // Extra zatím nevydané (2026-12-19 – čeká na schválení partnerského programu Alzou): funkce Extra jsou vypnuté všem
  // (i v Safari a i s dříve zapnutým extraEnabled), zapnout nejdou a nastavení, průvodce, přehled roku a srovnání cen
  // místo zapnutí ukazují upoutávku „brzy“. Po schválení přepnout na false (a vrátit affiliate.idp)
  comingSoon: true,

  // Náhled pro autora: ve vývojové verzi (storageKeys.extraPreview – nastaví ho služba na pozadí podle
  // management.getSelf) se Extra chová jako po vydání. Volá AlzaCore.getSettings – stránky i content scripty rozhodují
  // o Extra až po načtení nastavení. Vydaný balíček (installType "normal") zůstává u upoutávky „brzy“
  applyPreview(flag) {
    if (flag === true) this.comingSoon = false;
  },

  // Motivy rozšíření: accent = hlavní barva (záhlaví popupu, tlačítka, odkazy, ikony), soft = světlé pozadí
  // (štítky), line = rámeček prvků na Alze. Kontrast accent na bílé aspoň 4,5 : 1
  themes: {
    navy: { accent: "#263f6a", soft: "#eef2f8", line: "#d9e4f9" },
    blue: { accent: "#0069a8", soft: "#e6f4fd", line: "#c7e5f8" },
    lime: { accent: "#5a6600", soft: "#f4f8d6", line: "#dfe99a" },
    orange: { accent: "#b04f05", soft: "#fdf0e6", line: "#f6d3b6" },
    green: { accent: "#2e7d32", soft: "#e9f4ea", line: "#c6e2c8" },
    plum: { accent: "#7b3fa0", soft: "#f3eaf8", line: "#e0cdee" },
  },
  defaultTheme: "navy",

  // Varianty ikony na liště (img/extra/icon-<varianta>-<velikost>.png; default = img/icon-<velikost>.png)
  icons: ["default", "gold", "navy", "xmas"],
  iconSizes: [16, 32, 48, 128],

  // Extra zapnuté? (balíček pro všechny, nebo zapnuté partnerské odkazy; před vydáním Extra nikdy – comingSoon)
  isOn(settings) {
    if (this.comingSoon) return false;
    return this.forAll || settings?.extraEnabled === true;
  },

  // Partnerské odkazy zapnuté? (v Safari samostatná volba, jinde = Extra; před vydáním Extra nikdy)
  affiliateOn(settings) {
    return !this.comingSoon && settings?.extraEnabled === true;
  },

  // Adresa s partnerským kódem – jen adresa Alzy a jen se zapnutými partnerskými odkazy a vyplněným IDP. Odkaz se
  // skládá až tady z čisté adresy (uložená data jsou bez sledovacích parametrů; AlzaCore.cleanUrl pro jistotu i
  // u adresy odjinud) + náš kód a zdroj. Jinak (vypnuto, bez IDP, jiný web, adresa s kódem jiného partnera, nedávná
  // návštěva přes jiného partnera – visits ze storageKeys.partnerVisits) vrací adresu beze změny
  affiliateUrl(url, settings, visits = null, now = Date.now()) {
    const { idp, param, utm } = this.affiliate;
    if (!idp || !this.affiliateOn(settings) || typeof url !== "string" || !AlzaCore.isAlzaUrl(url)) return url;
    if (this.foreignPartner(url) || this.partnerRecent(url, visits, now)) return url;
    try {
      const parsed = new URL(AlzaCore.cleanUrl(url));
      parsed.searchParams.set(param, idp);
      Object.entries(utm).forEach(([name, value]) => parsed.searchParams.set(name, value));
      return parsed.href;
    } catch {
      return url;
    }
  },

  // Partnerský kód u kliknutí na odkaz na Alzu ve stránce rozšíření (okno rozšíření, Moje data / nastavení, přehled
  // roku, srovnání cen) – až při kliknutí (i prostředním tlačítkem), jen se zapnutými partnerskými odkazy. Návštěva
  // přichází na Alzu z rozšíření; na stránkách Alzy se odkazy nemění. Nastavení se hlídá (přepnutí bez obnovení)
  trackAffiliateClicks(doc = document) {
    let settings = null;
    let visits = null;
    const visitsKey = AlzaCore.storageKeys.partnerVisits;
    const load = () =>
      AlzaCore.getSettings()
        .then((value) => (settings = value))
        .catch(() => {});
    const loadVisits = () =>
      chrome.storage.local
        .get(visitsKey)
        .then((data) => (visits = data?.[visitsKey] || null))
        .catch(() => {});
    load();
    loadVisits();
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes[AlzaCore.storageKeys.settings]) load();
      if (changes[visitsKey]) loadVisits();
    });
    const add = (event) => {
      const link = event.target?.closest?.("a[href]");
      if (!link || !settings || !AlzaCore.isAlzaUrl(link.href)) return;
      link.href = this.affiliateUrl(link.href, settings, visits);
    };
    doc.addEventListener("click", add, true);
    doc.addEventListener("auxclick", add, true);
  },

  // Kód jiného partnera v adrese (?IDP=…, název parametru bez ohledu na velikost písmen; ne náš) – true / false
  foreignPartner(url) {
    try {
      const wanted = this.affiliate.param.toLowerCase();
      return [...new URL(url).searchParams].some(([name, value]) => name.toLowerCase() === wanted && value.trim() !== "" && value.trim() !== this.affiliate.idp);
    } catch {
      return false;
    }
  },

  // Přišel uživatel na tutéž Alzu (doména adresy) přes jiného partnera v posledních affiliate.respectHours hodinách?
  partnerRecent(url, visits, now = Date.now()) {
    if (!visits || typeof visits !== "object") return false;
    try {
      const at = visits[AlzaCore.getDomainKey(new URL(url).hostname)];
      return typeof at === "number" && now - at < this.affiliate.respectHours * 60 * 60 * 1000;
    } catch {
      return false;
    }
  },

  // Content script na stránce Alzy: přišla návštěva odkazem jiného partnera? Zapíše se jen čas pro doménu (číslo
  // partnera ne). Adresa i počáteční adresa dokumentu (performance navigation – Alza by mohla parametr z adresního
  // řádku odstranit dřív, než content script poběží). Zapisuje se vždy, i s vypnutými partnerskými odkazy – po
  // jejich zapnutí se tak ohled na partnera dodrží taky
  recordPartnerVisit(win = globalThis.window) {
    try {
      const urls = [win?.location?.href, win?.performance?.getEntriesByType?.("navigation")?.[0]?.name];
      if (!urls.some((url) => typeof url === "string" && this.foreignPartner(url))) return Promise.resolve(false);
      const domain = AlzaCore.getDomainKey(win.location.hostname);
      if (!domain) return Promise.resolve(false);
      return AlzaStore.run({ type: "recordPartnerVisit", domain }).then(
        () => true,
        () => false
      );
    } catch {
      return Promise.resolve(false);
    }
  },

  getTheme(settings) {
    const name = this.isOn(settings) && Object.hasOwn(this.themes, settings?.extraTheme) ? settings.extraTheme : this.defaultTheme;
    return { name, ...this.themes[name] };
  },

  getIcon(settings) {
    return this.isOn(settings) && this.icons.includes(settings?.extraIcon) ? settings.extraIcon : "default";
  },

  // Cesty ikony pro action.setIcon (od kořene rozšíření)
  getIconPaths(variant) {
    const name = this.icons.includes(variant) ? variant : "default";
    return Object.fromEntries(this.iconSizes.map((size) => [size, name === "default" ? `/img/icon-${size}.png` : `/img/extra/icon-${name}-${size}.png`]));
  },

  // CSS proměnné motivu na stránce rozšíření (popup, nastavení, průvodce, přehled roku) – styly berou var(--az-accent)
  // atd. s výchozí hodnotou, takže stránka bez motivu vypadá jako dřív
  applyTheme(doc, settings) {
    const root = doc?.documentElement;
    if (!root) return;
    const theme = this.getTheme(settings);
    root.style.setProperty("--az-accent", theme.accent);
    root.style.setProperty("--az-accent-soft", theme.soft);
    root.style.setProperty("--az-accent-line", theme.line);
    root.dataset.azTheme = theme.name;
  },

  // Vzhled rozšíření tmavý? Nastavení uiTheme: system (podle prohlížeče / systému) | light | dark – zdarma pro všechny.
  // prefersDark = prohlížeč chce tmavý vzhled (na stránce rozšíření i na Alze stejné prefers-color-scheme)
  uiDark(settings, prefersDark = globalThis.matchMedia?.("(prefers-color-scheme: dark)").matches === true) {
    const theme = settings?.uiTheme;
    return theme === "dark" || (theme !== "light" && prefersDark);
  },

  // Volba Tmavé Alzy: off | on | auto (podle vzhledu rozšíření); dřívější true / false = on / off
  darkAlzaMode(settings) {
    const value = settings?.darkAlza;
    if (value === true) return "on";
    return value === "on" || value === "auto" ? value : "off";
  },

  // Tmavá Alza zapnutá? (jen s Extra)
  darkAlzaOn(settings, prefersDark) {
    if (!this.isOn(settings)) return false;
    const mode = this.darkAlzaMode(settings);
    return mode === "on" || (mode === "auto" && this.uiDark(settings, prefersDark));
  },

  // Měsíc jako "RRRR-MM" (místní čas)
  monthKey(time) {
    const date = new Date(time);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  },
};

globalThis.AlzaExtra = AlzaExtra;
