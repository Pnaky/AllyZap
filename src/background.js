// Služba na pozadí: podle nastavení (výchozí jednou za hodinu, nejméně jednou denně) postupně projde produkty hlídaných seznamů a produkty s cílovou
// cenou, zapíše kontrolu do historie a při změně (pokles ceny, nová akce, dostupnost, dosažení cílové
// ceny) pošle notifikaci podle nastavení. Stránku produktu stahuje a parsuje ProductPages – každý
// prohlížeč má vlastní (src/chrome/, src/firefox/), načtený před tímto souborem spolu s core.js.

const WATCH_LISTS_KEY = AlzaCore.storageKeys.watchLists; // { "<doména>|<listId>": { domain, listId, name, url, since, syncedAt, products: { url: { name, image } } } }
const WATCH_PRODUCTS_KEY = AlzaCore.storageKeys.watchProducts;
const PURCHASES_KEY = AlzaCore.storageKeys.purchases;
// Hlídání po nákupu: nejnižší cena, o které už přišlo upozornění – zapíše se na konci běhu (savePurchaseStates)
let purchaseUpdates = {};
const TARGETS_KEY = AlzaCore.storageKeys.targets;
// Stav posledního běhu pro popup; pendingNotifications = změny odložené v tichých hodinách,
// unseen = klíče produktů ("<doména>_<id>") se změnou od posledního otevření popupu/seznamu (číslo na ikoně)
const WATCH_STATE_KEY = AlzaCore.storageKeys.watchState;
// Log běhů, nejnovější první: [{ start, end, trigger, total, skipped, aborted, offline,
//   items: [{ name, url, lines: ["Benefit: …"], problem }] }] – items = zkontrolované produkty
const WATCH_LOG_KEY = AlzaCore.storageKeys.watchLog;
const CLEANUP_KEY = AlzaCore.storageKeys.cleanup;
const ALARM_NAME = "alzaWatchRun";
const RETRY_ALARM_NAME = "alzaWatchRetry"; // Kontrola, která narazila na offline – zkusit znovu, hlavní plán se nemění
const QUIET_END_ALARM_NAME = "alzaQuietEnd"; // Konec tichých hodin – odeslat odložené notifikace
const NOTIFY_RETRY_ALARM_NAME = "alzaNotifyRetry"; // Notifikace, které prohlížeč nepřijal – další pokus o doručení

const config = {
  missedRunDelayMs: 5 * 60 * 1000, // Zmeškaná denní kontrola (prohlížeč byl ve zvolený čas zavřený) proběhne po 5 min
  minCheckAgeMs: 30 * 60 * 1000, // Produkt zkontrolovaný (i stránkou seznamu) před méně než 30 min se přeskočí
  delayBetweenProductsMs: 4000, // Rozestup mezi produkty, ať Alza nedostane dávku požadavků najednou
  fetchRetryDelayMs: 5000,
  maxBlockedStreak: 3, // Tolik produktů po sobě s 403 / 429 / 5xx, timeoutem nebo chybou sítě běh ukončí (Alza blokuje nebo má výpadek)
  stayAwakeIntervalMs: 10000, // Viz stayAwake
  userIdCacheMs: 3 * 60 * 1000, // Číslo účtu v paměti po dobu jednoho běhu / kol tlačítka „Načíst“ (nepřihlášen: minutu)
  delayBetweenListsMs: 1000, // Obsah hlídaných seznamů na začátku běhu (syncWatchedLists)
  listFetchTimeoutMs: 15000,
  logMaxListNames: 10, // Přidané / odebrané položky seznamu v logu běhu
  loginRetryMs: 10 * 60 * 1000, // Kontrola po přihlášení (retryAfterLogin) nejvýš jednou za 10 min
  problemNotifyIntervalMs: 6 * 60 * 60 * 1000, // Problém se znovu ohlásí nejdřív po 6 h (v popupu je vidět vždy)
  maxIndividualNotifications: 3, // Do tohoto počtu změn vlastní notifikace pro každý produkt, nad ním souhrn
  maxNameLength: 32, // Názvy z Alzy bývají dlouhé – v souhrnu se zkracují
  notificationImageSize: 128, // Obrázek produktu jako ikona notifikace (px)
  recentChangesMax: 20, // Přehled změn v popupu
  logMaxRuns: 50,
  maxPendingNotifications: 50,
  notifyMaxAttempts: 3, // Nedoručená notifikace se zkusí znovu (alarm alzaNotifyRetry), po tolika pokusech se zahodí
  notifyRetryMs: 5 * 60 * 1000, // Další pokus o doručení za tuto dobu
  cleanupRecountMs: 60 * 60 * 1000,
  offlineRetryMs: 15 * 60 * 1000,
  notificationImageTimeoutMs: 5000,
  orderDetailSpacingMs: 300, // Rozestup dotazů na detail objednávky ze stránek rozšíření (fetchOrderDetail)
  orderDetailBlockMs: 5 * 60 * 1000, // Po odmítnutí (403 / 429) se na detaily objednávek tak dlouho neptá
};

let running = false;
let manualRunRequested = false; // Zkontrolovat kliknuté, zatímco běh ještě nedoběhl

// Služba na pozadí je jediný zapisovatel do storage (AlzaStore): content scripty, popup i nastavení posílají
// operace zprávou. Read-modify-write stavu a logu tady jde přes stejnou frontu (withStateLock)
AlzaStore.isWriter = true;
const withStateLock = (task) => AlzaStore.exclusive(task);

// Jako první ve frontě: převod starého formátu uložených cen (alzaPrices_<doména> → záznam za produkt)
const storeReady = AlzaStore.exclusive(() => AlzaStore.migrate())
  .then((count) => count > 0 && console.info(`Uložené ceny převedeny na záznamy po produktech: ${count}`))
  .catch((error) => console.error("Převod uložených cen se nepodařil:", error))
  .then(() => AlzaStore.exclusive(() => AlzaStore.runCleanups()))
  .then((count) => count > 0 && console.info(`Z historie odstraněny ceny „od …“ z výpisů (množstevní sleva): ${count}`))
  .catch((error) => console.error("Oprava historie se nepodařila:", error));

// Service worker může Chrome ukončit i uprostřed běhu – uložené running: true by pak v popupu
// navždy ukazovalo "Probíhá kontrola". Po startu workeru žádný běh neprobíhá.
const staleRunReset = (async () => {
  await storeReady;
  const seed = (await getState()).recent ? null : await seedRecentFromLog();
  let recovered = null; // Deník přerušeného běhu
  await withStateLock(async () => {
    const state = await getState();
    if (!state.running && !seed) return;
    // Běh přerušený zavřením prohlížeče: změny, které stihl zjistit (deník běhu), by se jinak ztratily – historie
    // cen je už zapsaná, další běh by je neviděl. Jdou do přehledu změn a mezi odložené notifikace
    const { journal, ...rest } = state;
    const next = { ...rest, running: false, ...(seed && { recent: seed }) };
    if (state.running && Array.isArray(journal) && journal.length > 0) {
      Object.assign(next, await recoverJournal(next, journal));
      recovered = journal;
    }
    await saveState(next);
  });
  // Stav cílových cen a upozornění k nákupům z deníku (mimo zámek stavu – zapisují přes frontu samy): přerušený běh
  // je už neuložil a další kontrola by stejnou cílovou cenu / zlevnění po nákupu ohlásila podruhé
  if (recovered) await saveJournalStates(recovered).catch((error) => console.error("Stav cílových cen z přerušeného běhu se nepodařilo uložit:", error));
  await resumeDeferred(Boolean(recovered)).catch((error) => console.error("Odložené notifikace se po startu nepodařilo ohlásit:", error));
  // Číslo na ikoně se po restartu prohlížeče ztratí. Návrh čistky čte celé storage – při častém probouzení
  // workeru (alarm, zprávy ze záložek) ho přepočítat nejvýš jednou za cleanupRecountMs, jinak jen ikona
  await updateCleanup({ ifDue: true });
})().catch((error) => console.error("Stav po startu se nepodařilo obnovit:", error)); // Jinak by každý běh skončil na await

// === Plánování ===

// Kontrola podle nastavení: každých N hodin (opakovaný alarm), nebo jednou denně ve zvolený čas (jednorázový
// alarm – po spuštění se naplánuje další, takže drží místní čas i přes změnu letního času).
// reset = změnilo se nastavení / denní alarm právě proběhl: naplánovat znovu, bez dohánění
async function ensureAlarm({ reset = false } = {}) {
  const settings = await AlzaCore.getSettings();
  const alarm = await chrome.alarms.get(ALARM_NAME);
  const period = AlzaCore.getCheckPeriodMinutes(settings);
  if (period) {
    if (!reset && alarm?.periodInMinutes === period) return;
    await chrome.alarms.create(ALARM_NAME, { delayInMinutes: 5, periodInMinutes: period });
    return;
  }
  const { next, previous } = AlzaCore.getDailyRunTimes(settings.checkTime, Date.now());
  // Naplánovaný denní (i dohánějící) alarm nechat – každé probuzení workeru by ho jinak odsunulo
  if (!reset && alarm && !alarm.periodInMinutes && alarm.scheduledTime <= next) return;
  // Ve zvolený čas byl prohlížeč zavřený (Firefox alarmy po restartu nedrží) – dohnat hned po startu
  const missed = !reset && ((await getState()).lastRunEnd || 0) < previous;
  await chrome.alarms.create(ALARM_NAME, { when: missed ? Date.now() + config.missedRunDelayMs : next });
}

// Volání po sobě – start workeru a právě proběhlý denní alarm se nesmí přepsat v opačném pořadí
let alarmQueue = Promise.resolve();
function scheduleAlarm(options) {
  alarmQueue = alarmQueue.then(() => ensureAlarm(options)).catch((error) => console.error("Alarm se nepodařilo nastavit:", error));
  return alarmQueue;
}

// Kód na nejvyšší úrovni běží při každém startu workeru – i po instalaci a spuštění prohlížeče
scheduleAlarm();

// AllyZap Extra: ikona na liště podle volby extraIcon (jen s Extra, jinak výchozí)
async function applyToolbarIcon(settings = null) {
  const current = settings || (await AlzaCore.getSettings());
  await chrome.action.setIcon({ path: AlzaExtra.getIconPaths(AlzaExtra.getIcon(current)) });
}
applyToolbarIcon().catch((error) => console.error("Ikonu na liště se nepodařilo nastavit:", error));

// Změna frekvence nebo času kontroly v nastavení; změna lhůty pro vrácení přepočítá lhůtu u načtených nákupů
chrome.storage.onChanged.addListener((changes, area) => {
  const change = changes[AlzaCore.storageKeys.settings];
  if (area !== "local" || !change) return;
  const before = { ...AlzaCore.defaultSettings, ...change.oldValue };
  const after = { ...AlzaCore.defaultSettings, ...change.newValue };
  if (before.checkSchedule !== after.checkSchedule || before.checkTime !== after.checkTime) scheduleAlarm({ reset: true });
  if (AlzaExtra.getIcon(before) !== AlzaExtra.getIcon(after)) applyToolbarIcon(after).catch((error) => console.error("Ikonu na liště se nepodařilo nastavit:", error));
  const days = AlzaCore.getPurchaseReturnDays(after);
  if (AlzaCore.getPurchaseReturnDays(before) !== days) {
    AlzaStore.run({ type: "setPurchaseReturnDays", days }).catch((error) => console.error("Lhůtu pro vrácení se nepodařilo přepočítat:", error));
  }
});

// Po instalaci průvodce nastavením (ověření přihlášení a DPH, hlídání, notifikace); nápověda je odkaz z něj.
// Novinky dřívějších vydání se novému uživateli neukazují – jsou „viděné“
// Po aktualizaci novinky (průvodce #news) – záložka se otevře sama jen u vydání s novou volbou, jinak jen značka
// Novinky v popupu. Obnovení rozbaleného rozšíření při vývoji hlásí „update“ se stejnou verzí – nic nového
chrome.runtime.onInstalled.addListener(({ reason, previousVersion }) => {
  if (reason === "install") {
    markNewsSeen().catch((error) => console.error("Novinky se nepodařilo označit jako viděné:", error));
    // Upoutávka na Extra v popupu až po pár dnech (AlzaCore.getExtraTeaser) – průvodce Extra právě nabídne
    AlzaStore.run({ type: "assign", key: AlzaCore.storageKeys.extraState, values: { installedAt: Date.now() } }).catch(() => {});
    chrome.tabs.create({ url: chrome.runtime.getURL("src/welcome/welcome.html") });
  }
  if (reason === "update") showReleaseNews(previousVersion).catch((error) => console.error("Novinky se nepodařilo ukázat:", error));
});

function markNewsSeen() {
  const seen = AlzaCore.releases[0]?.version;
  return seen ? AlzaStore.run({ type: "assign", key: AlzaCore.storageKeys.news, values: { seen } }) : Promise.resolve();
}

async function showReleaseNews(previousVersion) {
  const key = AlzaCore.storageKeys.news;
  const { [key]: news } = await chrome.storage.local.get(key);
  // První aktualizace s novinkami: viděné je všechno do předchozí verze
  let seen = news?.seen;
  if (!seen && previousVersion) {
    seen = previousVersion;
    await AlzaStore.run({ type: "assign", key, values: { seen } });
  }
  const fresh = AlzaCore.getReleaseNews(seen, chrome.runtime.getManifest().version);
  if (fresh.some((release) => release.settings.length > 0)) chrome.tabs.create({ url: chrome.runtime.getURL("src/welcome/welcome.html#news") });
}

// Spuštění prohlížeče: probudí službu na pozadí – kód na nejvyšší úrovni obnoví číslo na ikoně a naplánuje kontrolu
// (Firefox alarmy po restartu nedrží a bez posluchače by se stránka na pozadí nespustila)
chrome.runtime.onStartup.addListener(() => {});

// Náhled AllyZap Extra jen ve vývojové verzi (rozbalené rozšíření v Chrome/Edge, dočasný doplněk ve Firefoxu):
// management.getSelf nepotřebuje oprávnění „management“. Vydaný balíček nebo prohlížeč bez API (Safari) příznak smaže.
// Zapisuje se jen při změně (služba na pozadí se probouzí často)
async function syncExtraPreview() {
  const key = AlzaCore.storageKeys.extraPreview;
  const self = await Promise.resolve(chrome.management?.getSelf?.()).catch(() => null);
  const preview = self?.installType === "development";
  const { [key]: stored } = await chrome.storage.local.get(key);
  if (preview && stored !== true) await chrome.storage.local.set({ [key]: true });
  else if (!preview && stored !== undefined) await chrome.storage.local.remove(key);
}
syncExtraPreview().catch((error) => console.error("Náhled Extra se nepodařilo nastavit:", error));

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === QUIET_END_ALARM_NAME) {
    flushPendingNotifications().catch((error) => console.error("Odložené notifikace se nepodařilo odeslat:", error));
    return;
  }
  // Další pokus o doručení notifikací, které prohlížeč nepřijal (settleNotifications) – připomínek se netýká
  if (alarm.name === NOTIFY_RETRY_ALARM_NAME) {
    flushPendingNotifications({ reminders: false }).catch((error) => console.error("Nedoručené notifikace se nepodařilo odeslat:", error));
    return;
  }
  if (alarm.name === RETRY_ALARM_NAME) {
    runWatch({ force: false, trigger: "alarm" });
    return;
  }
  if (alarm.name !== ALARM_NAME) return;
  if (!alarm.periodInMinutes) scheduleAlarm({ reset: true }); // Denní kontrola: naplánovat zítřejší
  runWatch({ force: false, trigger: "alarm" });
});

// Akce, které posílají jen stránky rozšíření (popup, nastavení, průvodce, Rok s AllyZap) – ze stránky Alzy (content
// script) se odmítnou: skript na stránce Alzy, který by se dostal k posílání zpráv, nesmí spouštět dotazy na účet
// (detaily objednávek, Moje nákupy) ani kontroly a notifikace. Content scripty posílají jen fetchProductPage,
// cashbackTerms, openOptions, watchSeen, watchLoginSeen a operace úložiště (AlzaStore.contentOps)
const EXTENSION_PAGE_ACTIONS = new Set(["watchRunNow", "ownedSync", "watchTestNotifications", "cleanupRefresh", "orderPlace", "orderDocuments", "ownedInvoice"]);

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Zápis do storage z content scriptu, popupu nebo nastavení (AlzaStore.run) – content script (stránka Alzy) smí
  // jen vyjmenované operace (AlzaStore.contentOps), proto i odesílatel
  if (AlzaStore.handleMessage(message, sendResponse, sender)) return true;
  if (EXTENSION_PAGE_ACTIONS.has(message?.action) && AlzaStore.isContentSender(sender)) {
    sendResponse({ error: `Akce není ze stránky Alzy povolená (${message.action})` });
    return;
  }
  // Stránka produktu pro otevřený seznam (content.js) – stažení a rozbor mimo hlavní vlákno stránky
  if (message?.action === "fetchProductPage") {
    withProductPages(() => ProductPages.fetch(message.url))
      .then(sendResponse, (error) => sendResponse({ ok: false, status: 0, error: String(error?.message || error) }));
    return true;
  }
  // Termíny akce s cashbackem pro tooltip v seznamu / řádek cashbacku na detailu (getCashbackTerms)
  if (message?.action === "cashbackTerms") {
    getCashbackTerms(message.url, message.title).then(sendResponse, () => sendResponse(null));
    return true;
  }
  // Moje nákupy: odkaz na fakturu k nákupu (PDF) – detail objednávky se načte až teď, odkaz se neukládá
  // Chyba = { error, blocked? } – blocked: true = Alza dotazy na detaily objednávek odmítá (fetchOrderDetail)
  if (message?.action === "ownedInvoice") {
    getOwnedInvoice(message).then(sendResponse, async (error) => {
      const settings = await AlzaCore.getSettings().catch(() => ({}));
      const lang = AlzaCore.getDisplayLanguage(settings, AlzaCore.domains[message.domain]?.lang || "cz");
      sendResponse({ error: AlzaCore.localizeError(lang, error?.message || error), ...(error?.blocked && { blocked: true }) });
    });
    return true;
  }
  // Místo doručení v přehledu roku (AllyZap Extra): dočtení detailu jedné objednávky
  if (message?.action === "orderPlace") {
    getOrderPlace(message).then(sendResponse, (error) => sendResponse(orderDetailError(error)));
    return true;
  }
  // Faktury za rok (AllyZap Extra, options-invoices.js): doklady jedné objednávky
  if (message?.action === "orderDocuments") {
    getOrderDocuments(message).then(sendResponse, (error) => sendResponse(orderDetailError(error)));
    return true;
  }
  // Odkaz z vloženého prvku na Alze do nastavení (content script stránku nastavení sám otevřít neumí): jen známá kotva
  if (message?.action === "openOptions") {
    const hash = /^#[a-z-]{1,30}$/.test(String(message.hash || "")) ? message.hash : "";
    chrome.tabs.create({ url: chrome.runtime.getURL(`src/options/options.html${hash}`) });
    return;
  }
  // Odpověď = kolik notifikací prohlížeč přijal a kolik odmítl – stránka podle toho ukáže výsledek a radu
  if (message?.action === "watchTestNotifications") {
    sendTestNotifications().then(sendResponse, (error) => {
      console.error("Zkušební notifikace se nepodařilo odeslat:", error);
      sendResponse({ sent: 0, failed: 1, error: String(error?.message || error), level: null });
    });
    return true;
  }
  // Nastavení po smazání dat / popup po skrytí návrhu čistky
  if (message?.action === "cleanupRefresh") {
    updateCleanup().catch((error) => console.error("Návrh čistky se nepodařilo přepočítat:", error));
    return;
  }
  if (message?.action === "watchSeen") {
    markSeen(Array.isArray(message.keys) ? message.keys : null).catch((error) => console.error("Viděné změny se nepodařilo uložit:", error));
    return;
  }
  // Moje nákupy: načíst koupené zboží hned (tlačítko v nastavení); odpověď = výsledek po doménách
  if (message?.action === "ownedSync") {
    // stayAwake: odpověď na zprávu uspání stránky na pozadí neodloží, načítání archivu trvá i minuty
    stayAwake(() => syncOwned(true))
      .then((result) => processWarrantyReminders().then(() => result)) // Chybu připomínek zachytí fronta sama
      .then(sendResponse, (error) => sendResponse({ status: "error", error: String(error?.message || error), domains: {} }));
    return true;
  }
  // Stránka Alzy ukazuje přihlášeného uživatele a poslední kontrola skončila odhlášením (login-check.js)
  if (message?.action === "watchLoginSeen") {
    retryAfterLogin(message.domain, sender).catch((error) => console.error("Kontrolu po přihlášení se nepodařilo spustit:", error));
    return;
  }
  if (message?.action !== "watchRunNow") return;
  runWatch({ force: true, trigger: "manual" });
});

// Cíl kliknutí na měsíční souhrn (AllyZap Extra) – stránka rozšíření Rok s AllyZap, ne adresa Alzy
const YEAR_PAGE_TARGET = "allyzap:year";

// Cíl kliknutí – klíč za notifikaci, ať se souběžné vytvoření a zavření více notifikací nepřepisují
const notifyTargetKey = (notificationId) => `notifyTarget_${notificationId}`;

chrome.notifications.onClicked.addListener(async (notificationId) => {
  const key = notifyTargetKey(notificationId);
  const { [key]: url } = await chrome.storage.session.get(key);
  if (url === YEAR_PAGE_TARGET) chrome.tabs.create({ url: chrome.runtime.getURL("src/extra/year.html") });
  else if (AlzaCore.isAlzaUrl(url)) {
    // AllyZap Extra: kód partnera jen u kliku na notifikaci a jen se zapnutými partnerskými odkazy
    // (ne po nedávné návštěvě přes jiného partnera – storageKeys.partnerVisits)
    const settings = await AlzaCore.getSettings().catch(() => null);
    const visitsKey = AlzaCore.storageKeys.partnerVisits;
    const visits = await chrome.storage.local.get(visitsKey).then((data) => data?.[visitsKey] || null, () => null);
    chrome.tabs.create({ url: AlzaExtra.affiliateUrl(url, settings, visits) });
    recordJournal({ type: "click", url }).catch(() => {});
  }
  chrome.notifications.clear(notificationId);
});

// Cíle zavřených notifikací už nejsou potřeba
chrome.notifications.onClosed.addListener((notificationId) => chrome.storage.session.remove(notifyTargetKey(notificationId)));

// === Stránka produktu ===

// ProductPages (v Chromu offscreen dokument) sdílí kontrola na pozadí a otevřené seznamy – zavře se, až ho
// nepotřebuje nikdo (v Chromu až po chvíli nečinnosti – chrome/product-pages.js)
const productPagesUse = { users: 0, opening: null, closing: null };

async function acquireProductPages() {
  productPagesUse.users++;
  try {
    await productPagesUse.closing;
    productPagesUse.opening ??= ProductPages.open();
    await productPagesUse.opening;
  } catch (error) {
    // Nepovedené otevření nesmí zůstat uložené – jinak by selhalo každé další stažení až do restartu
    productPagesUse.users--;
    productPagesUse.opening = null;
    throw error;
  }
}

async function releaseProductPages() {
  if (--productPagesUse.users > 0) return;
  productPagesUse.opening = null;
  productPagesUse.closing = ProductPages.close().finally(() => (productPagesUse.closing = null));
  await productPagesUse.closing;
}

// stayAwake: stránka seznamu a termíny cashbacku chodí i mimo běh kontroly (ten má stayAwake celý) – Firefox by jinak
// stránku na pozadí uprostřed stahování uspal
function withProductPages(task) {
  return stayAwake(async () => {
    await acquireProductPages();
    try {
      return await task();
    } finally {
      await releaseProductPages();
    }
  });
}

// Jeden pokus navíc jen u přechodné chyby (síť, timeout, 429, 5xx) – 404 ani přesměrování opakování nespraví
async function fetchProduct(url) {
  let result = await ProductPages.fetch(url);
  if (!result?.ok && AlzaCore.isRetryableFetchError(result || {})) {
    await sleep(config.fetchRetryDelayMs);
    result = await ProductPages.fetch(url);
  }
  return result || { ok: false, status: 0, error: "no response" };
}

// === Obsah hlídaných seznamů ===
// Položky přidané nebo odebrané jinde (mobilní aplikace, jiný počítač) bez otevření seznamu: obsah z API, ze kterého
// stránku seznamu vykresluje React (v HTML stránky položky nejsou – jiný zdroj není). Při selhání zůstane uložený
// obsah a seznam se jako dřív synchronizuje při otevření jeho stránky (watch.js → syncWatchedList)

async function fetchCommodityList(list) {
  const url = `${AlzaCore.domains[list.domain].origin}/services/restservice.svc/v1/getCommodityLists/${encodeURIComponent(list.listId)}`;
  try {
    return { ok: true, data: await fetchAlzaJson(url) };
  } catch (error) {
    return { ok: false, error: error?.name === "TimeoutError" || error?.name === "AbortError" ? "timeout" : String(error?.message || error) };
  }
}

async function syncWatchedLists(log) {
  const { [WATCH_LISTS_KEY]: lists = {} } = await chrome.storage.local.get(WATCH_LISTS_KEY);
  const entries = Object.entries(lists).filter(([, list]) => AlzaCore.domains[list?.domain] && /^\d+$/.test(String(list.listId)));
  for (const [key, list] of entries) {
    if (entries[0][0] !== key) await sleep(config.delayBetweenListsMs);
    const result = await fetchCommodityList(list);
    const parsed = result.ok ? AlzaCore.parseCommodityList(result.data, list) : null;
    const name = parsed?.name || list.name || list.listId;
    if (!parsed) {
      const lang = AlzaCore.getDisplayLanguage(await AlzaCore.getSettings(), AlzaCore.domains[list.domain].lang);
      log.lists.push({ name, url: list.url, problem: AlzaCore.localizeError(lang, result.ok ? "neočekávaná odpověď" : result.error) });
      continue;
    }
    // merge + existingOnly: seznam se mezitím mohl přestat hlídat (popup, stránka seznamu) – pak nic nevracet
    await AlzaStore.run({
      type: "patchMap",
      key: WATCH_LISTS_KEY,
      merge: { [key]: { name, syncedAt: Date.now(), products: parsed.products } },
      existingOnly: true,
    });
    if (parsed.added.length || parsed.removed.length) {
      log.lists.push({
        name,
        url: list.url,
        added: parsed.added.slice(0, config.logMaxListNames),
        addedCount: parsed.added.length,
        removed: parsed.removed.slice(0, config.logMaxListNames),
        removedCount: parsed.removed.length,
      });
    }
  }
}

// === Objednávky (hlídání po nákupu) ===
// Nová objednávka se načte už při kontrole na pozadí, ne až při návštěvě Alzy (AlzaOrders v shared/orders.js). Jen
// domény, kde se objednávky už načítaly (uživatel tam nakupuje přihlášený). Číslo účtu z hlavní stránky Alzy (stažené
// s přihlášením, „user_se_id“) – jen v paměti, neukládá se

// JSON z API Alzy s přihlášením (obsah seznamů, objednávky, Moje nákupy). Chyba „HTTP <stav>“ (jistič
// AlzaOrders.createBreaker podle ní pozná odmítnutí); nepřihlášený → přesměrování na přihlášení / HTML místo JSON
async function fetchAlzaJson(url) {
  const response = await fetch(url, { credentials: "include", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(config.listFetchTimeoutMs) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  if (!AlzaCore.isAlzaUrl(response.url)) throw new Error("přesměrováno mimo Alzu");
  if (!/json/i.test(response.headers.get("content-type") || "")) throw new Error("odpověď není JSON (nepřihlášen?)");
  return response.json();
}

async function fetchUserId(origin) {
  const response = await fetch(`${origin}/`, { credentials: "include", signal: AbortSignal.timeout(config.listFetchTimeoutMs) });
  if (!response.ok || !AlzaCore.isAlzaUrl(response.url)) return null;
  return (await response.text()).match(/user_se_id\\*"\s*:\s*\\*"?(\d+)/)?.[1] || null;
}

// Číslo účtu pro jeden běh: objednávky, Moje nákupy i další kola tlačítka „Načíst“ kvůli němu nestahují hlavní
// stránku Alzy znovu. Jen v paměti služby a jen na pár minut (nepřihlášený stav minutu – po přihlášení se pozná brzy)
const userIds = new Map(); // origin → { id, at }
async function getUserId(origin) {
  const cached = userIds.get(origin);
  if (cached && Date.now() - cached.at < (cached.id ? config.userIdCacheMs : 60 * 1000)) return cached.id;
  const id = await fetchUserId(origin);
  userIds.set(origin, { id, at: Date.now() });
  return id;
}

// Detail jedné objednávky pro stránky rozšíření (faktura v Mých nákupech, faktury za rok, místo doručení v přehledu
// roku): stránky se ptají objednávku po objednávce, proto společný rozestup dotazů (orderDetailSpacingMs) a jistič
// pro všechny – po odmítnutí (HTTP 403 / 429) nebo breakerErrors chybách za sebou (AlzaOrders.createBreaker) se
// orderDetailBlockMs na Alzu neptá vůbec a výjimka má blocked = true (stránka ukáže, že Alza teď odmítá)
const orderDetailGate = { queue: Promise.resolve(), lastAt: 0, blockedUntil: 0, reason: "", breaker: AlzaOrders.createBreaker() };

function fetchOrderDetail({ domain, order }) {
  const task = async () => {
    if (!AlzaCore.isKnownDomain(domain) || !/^\d{1,20}$/.test(String(order))) throw new Error("neplatná objednávka");
    const blocked = () => Object.assign(new Error(orderDetailGate.reason || "HTTP 429"), { blocked: true });
    if (Date.now() < orderDetailGate.blockedUntil) throw blocked();
    const { origin } = AlzaCore.domains[domain];
    const userId = await getUserId(origin);
    if (!userId) throw new Error("nepřihlášen");
    const wait = orderDetailGate.lastAt + config.orderDetailSpacingMs - Date.now();
    if (wait > 0) await sleep(wait);
    orderDetailGate.lastAt = Date.now();
    let detail;
    try {
      detail = await fetchAlzaJson(`${origin}/api/users/${userId}/v1/orders/${encodeURIComponent(order)}/`);
    } catch (error) {
      orderDetailGate.breaker.fail(error);
      if (orderDetailGate.breaker.open) {
        Object.assign(orderDetailGate, { blockedUntil: Date.now() + config.orderDetailBlockMs, reason: String(error?.message || error), breaker: AlzaOrders.createBreaker() });
        throw blocked();
      }
      throw error;
    }
    orderDetailGate.breaker.ok();
    // Detail bez parts (změna API) – z takového nejde číst zboží, místo doručení ani doklady
    if (!Array.isArray(detail?.parts)) throw new Error("detail objednávky má neznámý tvar");
    return detail;
  };
  // Po sobě – rozestup platí i pro souběžné dotazy z více stránek
  const run = orderDetailGate.queue.then(task);
  orderDetailGate.queue = run.catch(() => {});
  return run;
}

// Chybová odpověď stránkám: { error, blocked? }
function orderDetailError(error) {
  return { error: String(error?.message || error), ...(error?.blocked && { blocked: true }) };
}

// Místo doručení k objednávce, jejíž detail Moje nákupy načetly dřív, než se místo ukládalo: jeden dotaz na detail.
// Detail se nezahodí – zapíše se stejně jako při načítání Mých nákupů (ceny, vrácení, reklamace + místo doručení)
async function getOrderPlace({ domain, order }) {
  const detail = await fetchOrderDetail({ domain, order });
  const place = AlzaCore.getOrderPlace(detail, domain);
  await AlzaStore.run({ type: "applyOwnedDetails", domain, results: [{ order: String(order), details: AlzaCore.parseOwnedDetails(detail, domain), place }] });
  return { place };
}

// AllyZap Extra – faktury za rok: odkaz na fakturu objednávky a částky s DPH a bez DPH (součet částí se zbožím)
async function getOrderDocuments({ domain, order }) {
  const detail = await fetchOrderDetail({ domain, order });
  const amount = (value) => (typeof value === "number" ? value : AlzaCore.parsePrice(String(value ?? "")) || 0);
  const parts = AlzaCore.getOrderGoodsParts(detail, domain);
  return {
    invoice: AlzaCore.pickOrderInvoice(detail, domain),
    withVat: parts.reduce((sum, part) => sum + amount(part?.priceInfo?.priceWithVat), 0),
    withoutVat: parts.reduce((sum, part) => sum + amount(part?.priceInfo?.priceWithoutVat), 0),
  };
}

// Faktura k nákupu: { url } (null = objednávka doklad nemá) nebo výjimka (nepřihlášen, chyba Alzy)
async function getOwnedInvoice({ domain, order, product }) {
  const detail = await fetchOrderDetail({ domain, order });
  return { url: AlzaCore.pickOrderInvoice(detail, domain, product) };
}

async function syncOrders(log, force) {
  const settings = await AlzaCore.getSettings();
  if (!settings.watchPurchases) return;
  const { [AlzaCore.storageKeys.purchasesSync]: sync = {} } = await chrome.storage.local.get(AlzaCore.storageKeys.purchasesSync);
  const domains = Object.keys(sync && typeof sync === "object" ? sync : {}).filter((key) => AlzaCore.domains[key]);
  for (const domainKey of domains) {
    const { origin, lang } = AlzaCore.domains[domainKey];
    const name = AlzaCore.translate(AlzaCore.getDisplayLanguage(settings, lang), "purchaseOrdersLink");
    const url = `${origin}${AlzaCore.ordersPath}`;
    try {
      // background: účet, který vidí kontrola na pozadí, je pro hlídání po nákupu rozhodující (AlzaOrders.checkAccount)
      const result = await AlzaOrders.check({ domainKey, origin, getJson: fetchAlzaJson, getUserId: () => getUserId(origin), always: force, background: true });
      if (result.added.length) {
        log.lists.push({ name, url, orders: true, added: result.added.slice(0, config.logMaxListNames), addedCount: result.added.length, removed: [], removedCount: 0 });
      }
      // Alza načítání odmítla (403 / 429) nebo opakovaně selhalo – objednávky nejsou načtené celé, zkusí se příště
      if (result.blocked) log.lists.push({ name, url, problem: AlzaCore.localizeError(AlzaCore.getDisplayLanguage(settings, lang), "objednávky se nepodařilo načíst"), orders: true });
    } catch (error) {
      log.lists.push({ name, url, problem: AlzaCore.localizeError(AlzaCore.getDisplayLanguage(settings, lang), error?.message || error), orders: true });
    }
  }
}

// === Moje nákupy (volba ownedItems) ===
// Všechno koupené z archivu objednávek (AlzaOwned v shared/orders.js) – po každém běhu kontroly a hned po kliknutí
// v nastavení (zpráva ownedSync). Souběžná volání sdílí jedno načtení

let ownedSyncTask = null;
let ownedSyncForced = false;
let ownedForcedAt = 0; // Konec posledního načtení z tlačítka – další kolo téhož kliknutí archiv znovu nestahuje
function syncOwned(force) {
  // Kliknutí v nastavení během načítání na pozadí: počkat na něj a pak načíst naplno – jeho výsledek
  // („přeskočeno“, menší dávka) by tlačítku nic neřekl
  if (ownedSyncTask && force && !ownedSyncForced) return ownedSyncTask.catch(() => {}).then(() => syncOwned(true));
  if (!ownedSyncTask) {
    ownedSyncForced = force;
    ownedSyncTask = stayAwake(() => runOwnedSync(force)).finally(() => {
      ownedSyncTask = null;
      if (force) ownedForcedAt = Date.now();
    });
  }
  return ownedSyncTask;
}

async function hasOwnedWarrantyQueue(domainKey) {
  const { [AlzaCore.storageKeys.owned]: owned } = await chrome.storage.local.get(AlzaCore.storageKeys.owned);
  return AlzaCore.getOwnedWarrantyQueue(owned && typeof owned === "object" ? owned : {}, domainKey).length > 0;
}

// { status: "off" | "done", domains: { "<doména>": výsledek AlzaOwned.sync (+ warranties = zjištěných záruk) | { status: "error", error } } }
async function runOwnedSync(force) {
  const settings = await AlzaCore.getSettings();
  if (!settings.ownedItems) return { status: "off", domains: {} };
  const keys = AlzaCore.storageKeys;
  const stored = await chrome.storage.local.get([keys.ownedSync, keys.purchasesSync]);
  const known = (value) => Object.keys(value && typeof value === "object" ? value : {}).filter((key) => AlzaCore.domains[key]);
  // Na pozadí jen domény, kde uživatel nakupuje přihlášený, a hlavní Alza; po kliknutí v nastavení všechny tři
  // (nepřihlášená skončí hned – bez čísla účtu)
  const domains = force
    ? Object.keys(AlzaCore.domains)
    : [...new Set([...known(stored[keys.ownedSync]), ...known(stored[keys.purchasesSync]), AlzaCore.getPrimaryDomain(settings)])];
  const result = {};
  // Další kolo téhož kliknutí na „Načíst“ (tlačítko volá opakovaně, dokud zbývají detaily): už načtený archiv znovu nestahovat
  const skipArchive = force && Date.now() - ownedForcedAt < 2 * 60 * 1000;
  for (const domainKey of domains) {
    const { origin } = AlzaCore.domains[domainKey];
    try {
      const synced = await AlzaOwned.sync({ domainKey, origin, getJson: fetchAlzaJson, getUserId: () => getUserId(origin).catch(() => null), force, skipArchive });
      result[domainKey] = synced;
      // Délka záruky z API produktu – jen kde je co zjišťovat, uživatel je přihlášený (API vrací záruku pro jeho účet,
      // firemnímu „pro firemní nákupy“) a Alza dotazy neodmítá
      if (["synced", "skipped"].includes(synced.status) && !synced.blocked && (await hasOwnedWarrantyQueue(domainKey)) && (await getUserId(origin).catch(() => null))) {
        const warranties = await AlzaOwned.syncWarranties({ domainKey, getJson: fetchAlzaJson, force });
        result[domainKey] = {
          ...synced,
          status: warranties.count > 0 ? "synced" : synced.status,
          warranties: warranties.count,
          pending: (synced.pending || 0) + warranties.pending,
          ...(warranties.blocked && { blocked: true }),
        };
      }
    } catch (error) {
      // Na pozadí výsledek nikdo nečte – chyba (např. změněný tvar archivu) aspoň do logu chyb v nastavení
      console.error(`Moje nákupy (${domainKey}) se nepodařilo načíst:`, error);
      result[domainKey] = { status: "error", error: String(error?.message || error) };
    }
  }
  return { status: "done", domains: result };
}

// Připomínka konce záruky (volba remindWarranty): dražší zboží, kterému záruka končí do warrantyReminderDays –
// jednou za nákup, kliknutí otevře objednávku na Alze. V tichých hodinách se odloží do jejich konce (alarm
// alzaQuietEnd → flushPendingNotifications) – denní kontrola v tichých hodinách by ji jinak neposlala nikdy.
// Po sobě: souběžné zpracování (běh na pozadí + tlačítko „Načíst“) by stejnou připomínku poslalo dvakrát
function processWarrantyReminders() {
  return runSerial("warranty", sendWarrantyReminders, "Připomínky konce záruky se nepodařilo odeslat:");
}

// Úloha po sobě s ostatními téhož jména (name): další volání počká na dokončení předchozího – souběžné zpracování
// (běh na pozadí + tlačítko „Načíst“, konec tichých hodin, dva běhy za sebou) by stejnou připomínku či souhrn poslalo
// dvakrát. Chyba úlohy jen do konzole (failure = text před ní), fronta běží dál
const serialQueues = new Map();
function runSerial(name, task, failure) {
  const run = (serialQueues.get(name) || Promise.resolve()).then(() => task()).catch((error) => console.error(failure, error));
  serialQueues.set(name, run);
  return run;
}

// AllyZap Extra – měsíční souhrn: první běh v novém měsíci spočítá minulý měsíc (AlzaYear – Moje nákupy, deník,
// poukazy) a pošle jednu notifikaci; karta v popupu zůstane do zavření (extraState.monthCard). Bez objednávek i bez
// úspory nic – měsíc se jen označí jako vyřízený. V tichých hodinách až příští běh. Měsíc je vyřízený (monthShown) až
// po doručení notifikace – nedoručenou zkusí další běh, nejvýš notifyMaxAttempts× (extraState.monthTries)
function sendMonthlySummary() {
  return runSerial("month", () => sendMonthlySummaryNow(), "Měsíční souhrn se nepodařilo odeslat:");
}

async function sendMonthlySummaryNow(now = Date.now()) {
  const settings = await AlzaCore.getSettings();
  if (!AlzaExtra.isOn(settings) || !settings.monthlySummary || AlzaCore.isQuietTime(settings)) return;
  const stateKey = AlzaCore.storageKeys.extraState;
  const { [stateKey]: state = {} } = await chrome.storage.local.get(stateKey);
  const current = AlzaExtra.monthKey(now);
  if (state.monthShown === current) return;
  const date = new Date(now);
  const range = AlzaYear.monthRange(date.getFullYear(), date.getMonth() - 1);
  const previous = AlzaExtra.monthKey(range.from);
  const domain = AlzaCore.getPrimaryDomain(settings);
  // Bez údajů za celý rok (facts) – souhrn potřebuje jen úsporu, objednávky a ohlášené změny měsíce
  const stats = settings.ownedItems ? await AlzaYear.load({ ...range, domain }, { facts: false }) : null;
  const worth = stats && (stats.orders > 0 || stats.saved.total > 0);
  const assign = (values) => AlzaStore.run({ type: "assign", key: stateKey, values });
  const done = { monthShown: current, ...(worth && { monthCard: previous }), ...(state.monthTries && { monthTries: null }) };
  if (!worth) {
    await assign(done);
    return;
  }
  const lang = AlzaCore.getDisplayLanguage(settings, AlzaCore.domains[domain].lang);
  const locale = { cz: "cs-CZ", sk: "sk-SK", hu: "hu-HU" }[lang] || "en-GB";
  const month = new Date(range.from).toLocaleDateString(locale, { month: "long" });
  const name = month.charAt(0).toUpperCase() + month.slice(1);
  // formatPrice zaokrouhlí sám (Kč a Ft na celé, eura na centy)
  const title = stats.saved.total > 0 ? AlzaCore.translate(lang, "notifyMonthTitle", name, AlzaCore.formatPrice(stats.saved.total, domain)) : AlzaCore.translate(lang, "notifyMonthTitleNone", name);
  try {
    await createNotification({ title, message: AlzaCore.translate(lang, "notifyMonthText", stats.orders, stats.notes) }, YEAR_PAGE_TARGET);
  } catch (error) {
    const tries = (state.monthTries?.month === current ? Number(state.monthTries.count) || 0 : 0) + 1;
    // Po posledním pokusu je měsíc vyřízený i bez notifikace – karta v popupu souhrn ukáže
    await assign(tries >= config.notifyMaxAttempts ? done : { monthTries: { month: current, count: tries } });
    throw error;
  }
  await assign(done);
}

async function sendWarrantyReminders() {
  const settings = await AlzaCore.getSettings();
  if (!settings.ownedItems || !settings.remindWarranty) return;
  const key = AlzaCore.storageKeys.owned;
  const { [key]: owned } = await chrome.storage.local.get(key);
  if (!owned || typeof owned !== "object") return;
  const reminders = AlzaCore.getWarrantyReminders(owned).slice(0, config.maxIndividualNotifications);
  if (reminders.length === 0) return;
  if (AlzaCore.isQuietTime(settings)) {
    await scheduleQuietEnd(settings);
    return;
  }
  for (const { key: productKey, product, buy, until } of reminders) {
    const lang = AlzaCore.getDisplayLanguage(settings, AlzaCore.domains[product.domain].lang);
    const message = AlzaCore.translate(lang, "notifyWarrantyEnding", AlzaCore.formatTextDate(until, lang, true), AlzaCore.formatTextDate(buy.t, lang, true));
    const iconUrl = await loadProductIcon(product.image);
    // Bez názvu produktu název rozšíření – „Alza“ by vypadala jako notifikace od Alzy
    await createNotification({ title: product.name || "AllyZap", message, requireInteraction: true, ...(iconUrl && { iconUrl }) }, AlzaCore.getOrderUrl(product.domain, buy.o) || product.url);
    await AlzaStore.run({ type: "markOwnedNotified", items: [{ key: productKey, order: buy.o }] });
  }
}

// Připomínka poukazu z peněženky (volba remindVouchers): týden před koncem platnosti a poslední den. Kliknutí otevře
// košík – tam ho nabídne content/basket-vouchers.js k vložení. Tiché hodiny jako u záruky; po sobě kvůli souběhu
function processVoucherReminders() {
  return runSerial("vouchers", sendVoucherReminders, "Připomínky poukazů se nepodařilo odeslat:");
}

async function sendVoucherReminders() {
  const settings = await AlzaCore.getSettings();
  if (!settings.remindVouchers) return;
  const key = AlzaCore.storageKeys.vouchers;
  const { [key]: vouchers } = await chrome.storage.local.get(key);
  const reminders = AlzaCore.getVoucherReminders(vouchers).slice(0, config.maxIndividualNotifications);
  if (reminders.length === 0) return;
  if (AlzaCore.isQuietTime(settings)) {
    await scheduleQuietEnd(settings);
    return;
  }
  for (const { id, voucher, step, daysLeft } of reminders) {
    const { lang, origin } = AlzaCore.domains[voucher.domain];
    const textLang = AlzaCore.getDisplayLanguage(settings, lang);
    const until = AlzaCore.formatTextDate(voucher.until, textLang, true);
    const message = step === "last" ? AlzaCore.translate(textLang, "notifyVoucherLast", until) : AlzaCore.translate(textLang, "notifyVoucherSoon", until, AlzaCore.formatDays(textLang, daysLeft));
    // Bez celého kódu (notifikace je vidět i na zamčené obrazovce): hodnota a poznámka, bez poznámky konec kódu
    const title = AlzaCore.translate(textLang, "notifyVoucherTitle", AlzaCore.formatVoucherValue(voucher), AlzaCore.getVoucherLabel(voucher));
    await createNotification({ title, message, requireInteraction: step === "last" }, `${origin}/Order1.htm`);
    // Poslední den vyřídí i první připomínku – ta už nepřijde
    await AlzaStore.run({ type: "patchMap", key, merge: { [id]: step === "last" ? { notifiedLast: true, notifiedSoon: true } : { notifiedSoon: true } }, existingOnly: true });
  }
}

// === Běh kontroly ===

// Firefox uspí stránku na pozadí po 30 s bez volání API doplňku (zápisy do storage.local, fetch ani setTimeout se
// nepočítají – ověřeno pokusem); Chrome ukončí service worker podobně. Dlouhá práce (běh kontroly, stahování stránek
// produktů a akcí – withProductPages, Moje nákupy) proto každých 10 s zavolá neškodné API
let awakeUsers = 0;
let awakeTimer = null;
async function stayAwake(task) {
  if (awakeUsers++ === 0) awakeTimer = setInterval(() => chrome.runtime.getPlatformInfo(), config.stayAwakeIntervalMs);
  try {
    return await task();
  } finally {
    if (--awakeUsers === 0) {
      clearInterval(awakeTimer);
      awakeTimer = null;
    }
  }
}

function runWatch(options) {
  return stayAwake(() => runWatchBody(options));
}

// Kontrola hned po přihlášení (login-check.js): jen když poslední běh skončil odhlášením na téže doméně a nic
// neběží. Anonymní okno a kontejner Firefoxu mají vlastní cookies – přihlášení v nich kontrola na pozadí nevidí.
// Nejvýš jednou za loginRetryMs na doménu: kdyby stránka přihlášení ukazovala, ale kontrola ho neviděla, nespouštět
// ji s každou otevřenou stránkou. Odhlášených domén může být víc (listAlerts) – každá má svůj čas (loginRetryAt =
// { "<doména>": čas }; číslo ze starší verze platí pro všechny)
async function retryAfterLogin(domain, sender) {
  const tab = sender?.tab;
  if (!tab || tab.incognito || (tab.cookieStoreId && tab.cookieStoreId !== "firefox-default")) return;
  if (!AlzaCore.isKnownDomain(domain)) return;
  await staleRunReset;
  const start = await withStateLock(async () => {
    const state = await getState();
    const loggedOut = listAlerts(state.alert).some((alert) => alert?.reason === "notifyProblemNotLogged" && alert.domain === domain);
    if (running || state.running || !loggedOut) return false;
    const retries = state.loginRetryAt && typeof state.loginRetryAt === "object" ? state.loginRetryAt : {};
    const retriedAt = typeof state.loginRetryAt === "number" ? state.loginRetryAt : Number(retries[domain]) || 0;
    if (Date.now() - retriedAt < config.loginRetryMs) return false;
    await saveState({ ...state, loginRetryAt: { ...retries, [domain]: Date.now() } });
    return true;
  });
  if (start) runWatch({ force: false, trigger: "login" });
}

// Upozornění na přerušenou kontrolu ve stavu: první + další (alert.others – druhá odhlášená doména, Alza blokuje…)
function listAlerts(alert) {
  return alert ? [alert, ...(Array.isArray(alert.others) ? alert.others : [])] : [];
}

// Upozornění z právě doběhlého běhu do stavu: since = od kdy se kvůli tomu ceny nekontrolují – stejný důvod (u
// odhlášení a cen bez DPH na stejné doméně) za sebou čas drží. null = běh prošel
function stampAlerts(alerts, previous, now) {
  const before = listAlerts(previous);
  const same = (a, b) => a?.reason === b.reason && (b.reason === "blocked" || a.domain === b.domain);
  const [first, ...others] = alerts.map((alert) => ({ ...alert, since: before.find((item) => same(item, alert))?.since ?? now }));
  if (!first) return null;
  return others.length > 0 ? { ...first, others } : first;
}

async function runWatchBody({ force, trigger }) {
  // Kliknutí na Zkontrolovat během dokončování běhu se neztratí – proběhne hned po něm
  if (running) {
    if (trigger === "manual") manualRunRequested = true;
    return;
  }
  running = true;
  // Kontrola na vyžádání právě začíná – dřívější kliknutí (během dojezdu předchozího běhu: Moje nákupy, připomínky)
  // je tím vyřízené, jinak by po tomto běhu proběhl ještě jeden
  if (trigger === "manual") manualRunRequested = false;

  let state;
  try {
    await staleRunReset;
    state = await withStateLock(async () => {
      const current = await getState();
      const started = { ...current, lastRunStart: Date.now(), running: true, journal: [] };
      await saveState(started);
      return started;
    });
  } catch (error) {
    // Bez uloženého stavu běh nezačne – zámek uvolnit, jinak by se další běhy nespustily
    console.error("Kontrolu se nepodařilo zahájit:", error);
    running = false;
    return;
  }

  const changes = []; // { ...product, changes: [{ kind, text, … }] }
  const problems = [];
  const log = { start: state.lastRunStart, trigger, total: 0, skipped: 0, aborted: false, offline: false, items: [], lists: [] };
  const targetUpdates = {};
  purchaseUpdates = {};
  let checked = 0;
  let blockedStreak = 0;
  // Důvody přerušení – oranžový „!“ na ikoně a upozornění v popupu. Nepřihlášen / ceny bez DPH = nastavení účtu na
  // jedné doméně: přeskočí se jen její zbylé produkty (stoppedDomains), ostatní domény se zkontrolují. Alza blokuje
  // nebo neodpovídá = konec celého běhu
  const alerts = [];
  const stoppedDomains = new Set();
  let productPagesAcquired = false;

  try {
    // Nejdřív obsah seznamů – položky přidané v mobilní aplikaci se zkontrolují už v tomto běhu
    if (navigator.onLine) await syncWatchedLists(log).catch((error) => console.error("Obsah hlídaných seznamů se nepodařilo načíst:", error));
    // Nákupy před seznamem produktů – nově koupené zboží se zkontroluje už v tomto běhu
    if (navigator.onLine) await syncOrders(log, force).catch((error) => console.error("Objednávky se nepodařilo načíst:", error));
    const products = await getWatchedProducts();
    log.total = products.length;
    if (products.length === 0) return;
    if (!navigator.onLine) {
      log.offline = true;
      return;
    }

    const { [TARGETS_KEY]: targets = {} } = await chrome.storage.local.get(TARGETS_KEY);
    await acquireProductPages();
    productPagesAcquired = true;

    for (const [index, product] of products.entries()) {
      // Doména, kde kontrola narazila na odhlášení / ceny bez DPH – její další produkty by dopadly stejně
      if (stoppedDomains.has(product.domain)) continue;
      const outcome = await checkProduct(product, force, targets, targetUpdates).catch((error) => ({
        problem: AlzaCore.translate(product.textLang, "notifyProblemFetch", AlzaCore.localizeError(product.textLang, error?.message || error)),
      }));
      const lines = (outcome.changes || []).map((change) => change.text);
      // Nejaktuálnější název ze stránky / historie – v seznamu může být uložený starší (s jinou akcí)
      const name = outcome.name || product.name;
      if (outcome.changes?.length) {
        // Do deníku běhu i to, co se jinak ukládá až na konci běhu: stav cílové ceny (targetState) a nejnižší cena,
        // o které jde upozornění po nákupu (purchase.notifiedPrice). Obnova přerušeného běhu je zapíše
        // (saveJournalStates) – jinak by další kontrola stejnou cílovou cenu / zlevnění ohlásila podruhé
        const key = AlzaCore.getProductKey(product.domain, product.url);
        changes.push({
          ...product,
          name,
          image: outcome.image || product.image,
          price: outcome.price ?? null,
          changes: outcome.changes,
          ...(targetUpdates[key] && { targetState: targetUpdates[key] }),
          ...(product.purchase && purchaseUpdates[key] && { purchase: { ...product.purchase, notifiedPrice: purchaseUpdates[key].notifiedPrice } }),
        });
        await saveJournal(changes);
        recordChangeJournal(product, outcome.changes);
      }
      // Řádek logu u zboží hlídaného jen kvůli nákupu – diagnostika jeho název neposílá
      const purchaseFlag = product.purchaseOnly ? { purchaseOnly: true } : {};

      if (outcome.skipped) {
        log.skipped++;
        // Cílovou cenu mohla zachytit stránka seznamu – ohlásit i bez nové kontroly
        if (lines.length) log.items.push({ name, url: product.url, lines, problem: null, ...purchaseFlag });
        continue;
      }

      checked++;
      // Zboží hlídané jen kvůli nákupu: problém je vidět v popupu a logu, notifikaci „kontrola selhala“ nespouští
      // (uživatel ho sám nehlídá). Přerušení celého běhu (nepřihlášen…) se ohlásí vždy – jinak by se o něm nevědělo
      if (outcome.problem) problems.push({ ...product, lang: product.textLang, name, message: outcome.problem, silent: Boolean(product.purchaseOnly) && !outcome.abort });
      log.items.push({ name, url: product.url, lines, problem: outcome.problem || null, ...purchaseFlag });

      if (outcome.abort) {
        // Bez přihlášení (s cenami bez DPH) by stejně selhaly všechny produkty téže domény – zbytečně nezatěžovat
        // Alzu. Ostatní domény mají vlastní přihlášení a zkontrolují se dál
        log.aborted = true;
        alerts.push({ reason: outcome.reason, message: outcome.problem, domain: product.domain });
        stoppedDomains.add(product.domain);
      } else {
        // Alza blokuje (403 / 429), padá (5xx) nebo neodpovídá (timeout, chyba sítě) několikrát po sobě – zbytek
        // produktů by dopadl stejně
        blockedStreak = outcome.blocked ? blockedStreak + 1 : 0;
        if (blockedStreak >= config.maxBlockedStreak) {
          log.aborted = true;
          alerts.push({ reason: "blocked", message: outcome.problem, domain: product.domain });
          break;
        }
      }

      if (products.slice(index + 1).some((next) => !stoppedDomains.has(next.domain))) await sleep(config.delayBetweenProductsMs);
    }
  } catch (error) {
    console.error("Chyba při kontrole hlídaných seznamů:", error);
    const settings = await AlzaCore.getSettings().catch(() => ({}));
    const lang = AlzaCore.getDisplayLanguage(settings, AlzaCore.domains[AlzaCore.getPrimaryDomain(settings)]?.lang || "cz");
    problems.push({ name: "–", url: null, lang, message: String(error?.message || error) });
    log.items.push({ name: "–", url: null, lines: [], problem: String(error?.message || error) });
  } finally {
    // Zámek se uvolní vždy – jinak by popup ukazoval "Probíhá kontrola" a další běhy by se
    // nespustily až do restartu workeru
    try {
      await finishRun({ log, checked, changes, problems, targetUpdates, force, productPagesAcquired, alerts });
    } catch (error) {
      console.error("Chyba při dokončení kontroly:", error);
      await withStateLock(async () => saveState({ ...(await getState()), running: false, lastRunEnd: Date.now() })).catch(() => {});
    } finally {
      running = false;
    }
    // Připomínky cashbacku až po uvolnění běhu – kontrola na vyžádání mezitím nesmí propadnout. Ve finally:
    // proběhnou i po běhu bez produktů nebo offline (return v try)
    await processCashbackReminders();
    // Moje nákupy: nové objednávky z archivu, pár detailů a připomínky konce záruky – také po běhu bez produktů
    if (navigator.onLine) await syncOwned(false).catch((error) => console.error("Koupené zboží se nepodařilo načíst:", error));
    // Fronty připomínek a souhrnu chyby zachytí samy (runSerial)
    await processWarrantyReminders();
    await processVoucherReminders();
    await sendMonthlySummary();
    if (manualRunRequested) {
      manualRunRequested = false;
      runWatch({ force: true, trigger: "manual" });
    }
  }
}

async function finishRun({ log, checked, changes, problems, targetUpdates, force, productPagesAcquired, alerts = [] }) {
  if (productPagesAcquired) await releaseProductPages();
  await saveTargetStates(targetUpdates);
  await savePurchaseStates(purchaseUpdates);

  const end = Date.now();
  // V tichých hodinách se notifikace odkládají (odešlou se po jejich konci), problémy se ohlásí až po nich (pokud trvají)
  const settings = await AlzaCore.getSettings();
  const quiet = AlzaCore.isQuietTime(settings);
  const notifiable = filterNotifications(changes, settings);
  // Přehled v popupu i číslo na ikoně i se zdražením (to se ale neoznamuje notifikací)
  const shown = filterNotifications(changes, settings, { withRises: true });
  let notifyProblemsNow = false;
  const loudProblems = problems.filter((problem) => !problem.silent);

  // Stav uložit před notifikacemi – selhání notifikace ani stahování obrázků ho nesmí zablokovat. Číst ho znovu až
  // ve frontě: během běhu ho mohl změnit popup (viděno) nebo smazání dat v nastavení – stav ze začátku běhu by je přepsal.
  // Nové notifikace jdou do odložených i mimo tiché hodiny a odeberou se až po doručení (deliverPending) – ukončí-li
  // prohlížeč službu uprostřed odesílání, doručí je po startu resumeDeferred (deník běhu je tímto zpracovaný)
  const saved = await withStateLock(async () => {
    const current = await getState();
    const pending = mergeNotifications([...(current.pendingNotifications || []), ...notifiable]);
    notifyProblemsNow = !quiet && loudProblems.length > 0 && (force || end - (current.lastProblemNotifiedAt || 0) >= config.problemNotifyIntervalMs);
    const unseen = current.unseen || [];
    const recent = addRecentChanges(current.recent, shown, unseen, end);
    const next = {
      ...current,
      running: false,
      // Offline se nic nezkontrolovalo – čas poslední kontroly zůstane (zmeškaná denní kontrola se dožene)
      lastRunEnd: log.offline ? current.lastRunEnd : end,
      // Offline se nic nezkontrolovalo – výsledek posledního skutečného běhu (i trvající problém) v popupu zůstane
      checked: log.offline ? current.checked : checked,
      changes: log.offline ? current.changes : changes.map(({ name, url, changes }) => ({ name, url, lines: changes.map((change) => change.text) })),
      problems: log.offline ? current.problems : problems.map(({ name, url, message }) => ({ name, url, message })),
      // Přerušený běh: trvá, dokud další běh neprojde. since = od kdy se kvůli tomu ceny (u odhlášení jen ceny té
      // domény) nekontrolují – stampAlerts. Víc důvodů (dvě odhlášené domény) = první + alert.others.
      // Offline se nic nezkontrolovalo – upozornění zůstane
      alert: log.offline ? current.alert || null : stampAlerts(alerts, current.alert, end),
      pendingNotifications: pending.slice(-config.maxPendingNotifications),
      lastProblemNotifiedAt: notifyProblemsNow ? end : current.lastProblemNotifiedAt,
      recent,
      unseen: mergeUnseen(unseen, shown, recent),
    };
    delete next.journal; // Deník běhu je tímto zpracovaný
    await saveState(next);
    return next;
  });
  if (log.total > 0) await appendLog({ ...log, end });

  // Bez připojení: zkusit znovu za chvíli (hlavní plán kontrol se nemění)
  if (log.offline) await chrome.alarms.create(RETRY_ALARM_NAME, { when: end + config.offlineRetryMs });
  // Odložené notifikace odeslat hned po konci tichých hodin, ne až s další kontrolou (denní může být až zítra)
  if (quiet && saved.pendingNotifications.length > 0) await scheduleQuietEnd(settings, end);

  // Každý krok zvlášť – chyba přepočtu čistky nesmí zastavit notifikace ani naopak. Návrh čistky (čte celé storage)
  // nejvýš jednou za cleanupRecountMs a jen po běhu, který něco zkontroloval; číslo na ikoně vždy
  await updateCleanup({ ifDue: true, badgeOnly: log.offline || checked === 0 }).catch((error) => console.error("Návrh čistky se nepodařilo přepočítat:", error));
  if (!quiet) await deliverPending();
  if (notifyProblemsNow) await notifyProblems(loudProblems).catch((error) => console.error("Chyba při odesílání notifikace o problému:", error));
}

// Konec tichých hodin: alarm odešle odložené notifikace i připomínky (cashback, konec záruky, poukazy). Čas alarmu
// jde i do stavu (quietEndAt): alarm restart prohlížeče přežít nemusí (Firefox je nedrží) a start služby podle něj
// pozná, že na konec tichých hodin něco čeká (resumeDeferred). Nevolat uvnitř zámku stavu
async function scheduleQuietEnd(settings, now = Date.now()) {
  const when = AlzaCore.getDailyRunTimes(settings.quietTo, now).next + 60 * 1000;
  await chrome.alarms.create(QUIET_END_ALARM_NAME, { when });
  await withStateLock(async () => {
    const state = await getState();
    if (state.quietEndAt !== when) await saveState({ ...state, quietEndAt: when });
  });
}

// Po startu služby: odložené notifikace (z tichých hodin, nedoručené, z deníku přerušeného běhu) a připomínky, které
// čekaly na alarm konce tichých hodin nebo dalšího pokusu o doručení. Bez alarmu (po restartu Firefoxu) by čekaly
// až na další kontrolu – denní až zítra. V tichých hodinách se alarm jejich konce naplánuje znovu, mimo ně se
// odešlou hned. Dokud alarm existuje (Chrome je drží, služba se jen probudila), odešle je on
async function resumeDeferred(recovered) {
  const state = await getState();
  if (!recovered && !state.pendingNotifications?.length && !state.quietEndAt) return;
  const settings = await AlzaCore.getSettings();
  const hasAlarm = async (name) => Boolean(await chrome.alarms.get(name).catch(() => null));
  if (AlzaCore.isQuietTime(settings)) {
    if (!(await hasAlarm(QUIET_END_ALARM_NAME))) await scheduleQuietEnd(settings);
    return;
  }
  if (!recovered && ((await hasAlarm(QUIET_END_ALARM_NAME)) || (await hasAlarm(NOTIFY_RETRY_ALARM_NAME)))) return;
  // afterReset: false – volá se z obnovy stavu po startu (staleRunReset), ta by čekala sama na sebe
  await flushPendingNotifications({ afterReset: false });
}

// === Připomínka cashbacku ===

// Koupené zboží (hlídání po nákupu), u kterého jsme kolem data nákupu viděli cashback (storageKeys.cashbacks):
// připomínka s lhůtou registrace ze stránky akce. Upozorní, když jde nákup zaregistrovat, a cashbackSoonDays
// před koncem registrace; kliknutí otevře podmínky akce. V tichých hodinách se upozornění odloží do jejich konce
// (alarm alzaQuietEnd → flushPendingNotifications)
// Po sobě – po běhu kontroly i po konci tichých hodin; souběžné zpracování by stejnou připomínku poslalo dvakrát
function processCashbackReminders() {
  return runSerial("cashback", updateCashbackReminders, "Připomínky cashbacku se nepodařilo zpracovat:");
}

async function updateCashbackReminders() {
  const settings = await AlzaCore.getSettings();
  if (!settings.watchPurchases || !settings.remindCashback) return;
  const quiet = AlzaCore.isQuietTime(settings);
  const remindersKey = AlzaCore.storageKeys.cashbackReminders;
  const {
    [PURCHASES_KEY]: purchases = {},
    [AlzaCore.storageKeys.cashbacks]: cashbacks = {},
    [remindersKey]: stored = {},
  } = await chrome.storage.local.get([PURCHASES_KEY, AlzaCore.storageKeys.cashbacks, remindersKey]);
  const reminders = stored && typeof stored === "object" ? stored : {};
  const set = {};
  const merge = {};
  const remove = [];
  // Nákup ještě ve lhůtě pro vrácení – jen k takovému vzniká připomínka
  const inReturnWindow = (key, now) => purchases?.[key]?.returnUntil > now;

  const startedAt = Date.now();
  Object.entries(purchases || {}).forEach(([key, purchase]) => {
    if (reminders[key] || !purchase || !inReturnWindow(key, startedAt)) return;
    const entry = AlzaCore.getPurchaseCashback(purchase, cashbacks?.[key]);
    if (entry) set[key] = AlzaCore.createCashbackReminder(purchase, entry);
  });

  // Lhůta registrace ze stránky akce – u nových připomínek a u těch, kde se načtení zatím nepovedlo. Nákup po konci
  // nákupního období akce do ní nepatří – připomínka se uzavře bez upozornění
  const unread = Object.entries({ ...reminders, ...set }).filter(
    ([, reminder]) => reminder?.terms && !reminder.termsRead && (reminder.termsTries || 0) < AlzaCore.cashbackTermsTries && !reminder.done
  );
  if (unread.length > 0 && navigator.onLine) {
    for (const [key, reminder] of unread) {
      const askedAt = Date.now();
      let failed = false;
      const terms = await getCashbackTerms(reminder.terms, reminder.title).catch(() => {
        failed = true;
        return null;
      });
      let update;
      if (terms?.ok) {
        const dates = AlzaCore.getCashbackDates(terms, reminder.boughtAt);
        update = { registerFrom: dates.registerFrom, registerUntil: dates.registerUntil, termsRead: true, ...(dates.purchaseEnded && { done: true, outsidePromo: true }) };
      } else if (failed || !AlzaCore.isAlzaUrl(reminder.terms) || terms?.fetchedAt >= askedAt) {
        // Pokus se počítá jen za skutečné stažení (ne neúspěch z mezipaměti, ne offline)
        update = { termsTries: (reminder.termsTries || 0) + 1 };
      } else {
        continue;
      }
      if (set[key]) Object.assign(set[key], update);
      else merge[key] = update;
    }
  }

  const now = Date.now();
  const notify = [];
  let dueInQuiet = false;
  Object.entries({ ...reminders, ...set }).forEach(([key, base]) => {
    const reminder = { ...base, ...merge[key] };
    const step = AlzaCore.getCashbackReminderStep(reminder, now);
    if (step === "expired") {
      // Dokud je nákup ve lhůtě pro vrácení, zůstane uzavřená (done) – jinak by připomínka vznikla znovu
      if (inReturnWindow(key, now)) {
        if (set[key]) set[key].done = true;
        else if (!reminder.done) merge[key] = { ...merge[key], done: true };
      } else if (set[key]) {
        delete set[key];
      } else {
        remove.push(key);
      }
      return;
    }
    if (!step) return;
    // V tichých hodinách se nic neoznačí – připomínku pošle alarm konce tichých hodin
    if (quiet) {
      dueInQuiet = true;
      return;
    }
    // Registrace se otevřela až těsně před koncem – druhé upozornění by přišlo hned po prvním
    const soonToo = reminder.registerUntil > 0 && now >= reminder.registerUntil - AlzaCore.cashbackSoonDays * AlzaCore.dayMs;
    // Příznaky se uloží až po úspěšném odeslání – selhaná připomínka se zkusí znovu s další kontrolou
    const flags = { notifiedOpen: true, ...((step === "soon" || soonToo) && { notifiedSoon: true }) };
    notify.push({ key, reminder, step, flags });
  });

  if (Object.keys(set).length > 0 || Object.keys(merge).length > 0 || remove.length > 0) {
    // existingOnly: připomínku mezitím smazanou (smazání dat) příznaky nevzkřísí
    await AlzaStore.run({ type: "patchMap", key: remindersKey, set, merge, remove, existingOnly: true });
  }
  if (dueInQuiet) await scheduleQuietEnd(settings, now);
  for (const { key, reminder, step, flags } of notify) {
    // Mezitím „Hotovo“ v popupu (nebo smazání dat) – už neupozorňovat
    const { [remindersKey]: latest = {} } = await chrome.storage.local.get(remindersKey);
    if (!latest?.[key] || latest[key].done) continue;
    try {
      await notifyCashback(reminder, step, settings);
    } catch (error) {
      console.error("Připomínku cashbacku se nepodařilo odeslat:", error);
      continue;
    }
    await AlzaStore.run({ type: "patchMap", key: remindersKey, merge: { [key]: flags }, existingOnly: true });
  }
}

// Termíny akce s cashbackem (konec nákupu, lhůta registrace) ze stránky akce – sdílí tooltip cashbacku v seznamu,
// řádek cashbacku na detailu i připomínky. Mezipaměť storageKeys.cashbackTerms: úspěch platí den, neúspěch hodinu.
// Souběžné dotazy na stejnou akci (víc produktů v seznamu) čekají na jedno stažení. Vrací záznam { ok, … } nebo null
const cashbackTermsInFlight = new Map();
// Stažený text stránky akce podle adresy – víc produktů stejné akce s různým popiskem (klíč termínů) ji nestahuje
// znovu; jen v paměti služby na pozadí, krátce
const cashbackPageText = new Map(); // url → { at, request: Promise<výsledek ProductPages.terms> }
const CASHBACK_PAGE_TEXT_MS = 10 * 60 * 1000;

function fetchCashbackPage(url) {
  const now = Date.now();
  cashbackPageText.forEach((entry, key) => now - entry.at > CASHBACK_PAGE_TEXT_MS && cashbackPageText.delete(key));
  if (!cashbackPageText.has(url)) {
    const request = withProductPages(() => ProductPages.terms(url))
      .catch((error) => ({ ok: false, error: String(error?.message || error) }))
      .then((result) => {
        if (!result?.ok) cashbackPageText.delete(url); // Nepovedené stažení si nepamatovat – další dotaz zkusí znovu
        return result;
      });
    cashbackPageText.set(url, { at: now, request });
  }
  return cashbackPageText.get(url).request;
}

async function getCashbackTerms(url, title) {
  if (!AlzaCore.isAlzaUrl(url)) return null;
  const termsKey = AlzaCore.storageKeys.cashbackTerms;
  const key = AlzaCore.getCashbackTermsKey(url, title);
  const { [termsKey]: cache = {} } = await chrome.storage.local.get(termsKey);
  const cached = cache?.[key];
  const age = Date.now() - (cached?.fetchedAt || 0);
  const current = cached?.v === AlzaCore.cashbackTermsVersion; // Termíny ze starší verze čtení stránky – načíst znovu
  if (cached && current && age < (cached.ok ? AlzaCore.cashbackTermsMaxAgeMs : AlzaCore.cashbackTermsRetryMs)) return cached;
  if (!navigator.onLine) return cached || null;
  if (cashbackTermsInFlight.has(key)) return cashbackTermsInFlight.get(key);

  const task = (async () => {
    const result = await fetchCashbackPage(url);
    const now = Date.now();
    // Popisek řádku cashbacku („Akce platí do 3. 1. 2027 nebo do vyprodání zásob.“) doplní, co stránka akce nemá
    const fromTitle = title ? AlzaCore.readCashbackTerms(title, null, now) : null;
    const retryAt = now - AlzaCore.cashbackTermsMaxAgeMs + AlzaCore.cashbackTermsRetryMs; // Platí jen hodinu – zkusit znovu
    const v = AlzaCore.cashbackTermsVersion;
    // Starší termíny zůstanou, když se stránka zrovna nenačetla (Cloudflare, výpadek)
    const entry = result?.ok
      ? { ok: true, v, fetchedAt: now, ...AlzaCore.mergeCashbackTerms(AlzaCore.readCashbackTerms(result.text, title, now), fromTitle) }
      : cached?.ok
        ? { ...cached, v, fetchedAt: retryAt }
        : AlzaCore.hasCashbackTerms(fromTitle)
          ? { ok: true, v, fetchedAt: retryAt, ...AlzaCore.mergeCashbackTerms(fromTitle, null) }
          : { ok: false, v, fetchedAt: now };
    // Staré záznamy podle čerstvě přečtené mezipaměti, bez akcí, které se právě stahují – souběžný dotaz mohl
    // svůj záznam mezitím obnovit (nebo ho ještě zapíše) a smazání by ho zahodilo
    const { [termsKey]: latest = {} } = await chrome.storage.local.get(termsKey);
    const stale = Object.entries(latest && typeof latest === "object" ? latest : {})
      .filter(([other, value]) => other !== key && !cashbackTermsInFlight.has(other) && !(value?.fetchedAt > now - AlzaCore.cashbackTermsKeepDays * AlzaCore.dayMs))
      .map(([other]) => other);
    await AlzaStore.run({ type: "patchMap", key: termsKey, set: { [key]: entry }, remove: stale });
    return entry;
  })().finally(() => cashbackTermsInFlight.delete(key));
  cashbackTermsInFlight.set(key, task);
  return task;
}

async function notifyCashback(reminder, step, settings) {
  const domain = AlzaCore.isKnownDomain(reminder.domain) ? reminder.domain : "alza_cz";
  const lang = AlzaCore.getDisplayLanguage(settings, AlzaCore.domains[domain].lang);
  const refund = reminder.refund > 0 ? AlzaCore.formatPrice(reminder.refund, domain) : "–";
  const until = reminder.registerUntil > 0
    ? AlzaCore.formatTextDate(reminder.registerUntil, lang, true)
    : null;
  // Bez známé částky text bez „až –“ (dokud překlad chybí, vrací translate klíč – pak původní text)
  const noAmount = !(reminder.refund > 0) && until ? AlzaCore.translate(lang, "notifyCashbackOpenNoAmount", until) : null;
  const message =
    step === "soon"
      ? AlzaCore.translate(lang, "notifyCashbackSoon", refund, until)
      : noAmount && noAmount !== "notifyCashbackOpenNoAmount"
        ? noAmount
        : until
          ? AlzaCore.translate(lang, "notifyCashbackOpen", refund, until)
          : AlzaCore.translate(lang, "notifyCashbackOpenNoDate", refund);
  const iconUrl = await loadProductIcon(reminder.image);
  await createNotification(
    { title: reminder.name || reminder.title || "Cashback", message, requireInteraction: step === "soon", ...(iconUrl && { iconUrl }) },
    AlzaCore.isAlzaUrl(reminder.terms) ? reminder.terms : reminder.url
  );
}

// Konec tichých hodin: odložené notifikace a připomínky cashbacku hned, ne až s další kontrolou. Běžící kontrola
// je odešle sama
// afterReset = false jen z obnovy stavu po startu (staleRunReset) – ta by čekala sama na sebe
// reminders = false: jen notifikace (další pokus o doručení – alarm alzaNotifyRetry)
async function flushPendingNotifications({ afterReset = true, reminders = true } = {}) {
  // Po startu může být ve stavu ještě „running“ z přerušeného běhu – odložené notifikace by počkaly až na další běh
  if (afterReset) await staleRunReset;
  const settings = await AlzaCore.getSettings();
  if (AlzaCore.isQuietTime(settings)) {
    // Tiché hodiny se mezitím změnily, nebo do nich padl další pokus o doručení – co čeká, pošle alarm jejich konce
    const state = await getState();
    if (state.pendingNotifications?.length || state.quietEndAt) await scheduleQuietEnd(settings);
    return;
  }
  // Značka čekání na konec tichých hodin (quietEndAt) je vyřízená, jakmile jdou na řadu i připomínky
  if (reminders) {
    await withStateLock(async () => {
      const { quietEndAt, ...rest } = await getState();
      if (quietEndAt) await saveState(rest);
    });
  }
  // Každé zvlášť – chyba notifikace nesmí zastavit připomínky (deliverPending chybu zachytí sám)
  await deliverPending();
  if (reminders && !running) {
    await processCashbackReminders();
    await processWarrantyReminders();
    await processVoucherReminders();
  }
}

// Změny z deníku přerušeného běhu do přehledu změn, čísla na ikoně a odložených notifikací (stejně jako finishRun)
async function recoverJournal(state, journal) {
  const settings = await AlzaCore.getSettings();
  const shown = filterNotifications(journal, settings, { withRises: true });
  const unseen = state.unseen || [];
  const recent = addRecentChanges(state.recent, shown, unseen, Date.now());
  return {
    pendingNotifications: mergeNotifications([...(state.pendingNotifications || []), ...filterNotifications(journal, settings)]).slice(-config.maxPendingNotifications),
    recent,
    unseen: mergeUnseen(unseen, shown, recent),
  };
}

// Číslo na ikoně: dosavadní neviděné + produkty právě ukázaných změn (shown) – i v tichých hodinách, ale jen ty, které
// přehled změn v popupu opravdu ukáže (recent drží posledních recentChangesMax)
function mergeUnseen(unseen, shown, recent) {
  return [...new Set([...unseen, ...shown.map(({ url, domain }) => AlzaCore.getProductKey(domain, url))])].filter((key) => recent.some((item) => item.key === key));
}

// Deník přerušeného běhu nese i to, co běh ukládá až na konci (finishRun): stav cílové ceny (targetState) a nejnižší
// cenu, o které jde upozornění po nákupu (purchase.notifiedPrice u změny „purchase“). Deník zapsaný starší verzí
// stav cíle nemá – změna „target“ sama znamená, že cena pod cíl klesla
async function saveJournalStates(journal) {
  const targets = {};
  const purchases = {};
  journal.forEach((item) => {
    if (!item || !AlzaCore.isKnownDomain(item.domain) || !AlzaCore.isAlzaUrl(item.url) || !Array.isArray(item.changes)) return;
    const key = AlzaCore.getProductKey(item.domain, item.url);
    const has = (kind) => item.changes.some((change) => change?.kind === kind);
    if (item.targetState && typeof item.targetState === "object") targets[key] = { price: item.targetState.price, below: Boolean(item.targetState.below) };
    else if (has("target")) targets[key] = { below: true };
    const { notifiedPrice, lastBoughtAt, boughtAt } = item.purchase || {};
    if (has("purchase") && Number.isFinite(notifiedPrice)) purchases[key] = { notifiedPrice, ...(lastBoughtAt ? { lastBoughtAt } : { boughtAt }) };
  });
  await saveTargetStates(targets);
  await savePurchaseStates(purchases);
}

// Deník běhu: změny zjištěné do této chvíle. Přeruší-li se běh (zavřený prohlížeč, uspaná služba), obnoví je
// staleRunReset – cena je totiž v historii zapsaná hned a další běh by změnu už neviděl
function saveJournal(changes) {
  return withStateLock(async () => saveState({ ...(await getState()), journal: changes })).catch((error) => console.error("Deník běhu se nepodařilo uložit:", error));
}

// Produkty všech hlídaných seznamů, hlídané produkty z detailu a produkty s cílovou cenou bez duplicit
// (produkt může být ve více seznamech a pokaždé s trochu jinou adresou – porovnává se číslo produktu)
async function getWatchedProducts() {
  const {
    [WATCH_LISTS_KEY]: lists = {},
    [WATCH_PRODUCTS_KEY]: watchedProducts = {},
    [TARGETS_KEY]: targets = {},
    [PURCHASES_KEY]: purchases = {},
  } = await chrome.storage.local.get([WATCH_LISTS_KEY, WATCH_PRODUCTS_KEY, TARGETS_KEY, PURCHASES_KEY]);
  const settings = await AlzaCore.getSettings();
  const products = new Map();
  const add = (url, name, domain, listUrl, image, list = null) => {
    const key = AlzaCore.getProductKey(domain, url);
    if (products.has(key) || !AlzaCore.isAlzaUrl(url) || !AlzaCore.isKnownDomain(domain)) return;
    // lang = jazyk domény (čtení stránky a historie), textLang = jazyk textů notifikací (volba v nastavení)
    const lang = AlzaCore.domains[domain].lang;
    const textLang = AlzaCore.getDisplayLanguage(settings, lang);
    products.set(key, { url, name: name || url, image, domain, lang, textLang, listUrl, listName: list?.name || null, listId: list?.listId ?? null });
  };

  Object.values(lists).forEach((list) => {
    Object.entries(list?.products || {}).forEach(([url, info]) => add(url, info?.name, list.domain, list.url, info?.image, list));
  });
  // Poškozená položka (null) nesmí shodit celý běh
  Object.values(watchedProducts).forEach((product) => product && add(product.url, product.name, product.domain, product.url, product.image));
  Object.values(targets).forEach((target) => target && add(target.url, target.name, target.domain, target.url, target.image));
  // Koupené zboží ve lhůtě pro vrácení – i když už je hlídané jinak, dostane údaje o nákupu (checkPurchase).
  // Hlídané jen kvůli nákupu (purchaseOnly – není v seznamu, z detailu ani s cílovou cenou): ohlásí se jen
  // zlevnění pod nákupní cenu, ne běžné změny ceny a dostupnosti
  if (settings.watchPurchases) {
    const now = Date.now();
    Object.values(purchases).forEach((purchase) => {
      if (!purchase || !(purchase.returnUntil > now)) return;
      const key = AlzaCore.getProductKey(purchase.domain, purchase.url);
      const watchedOtherwise = products.has(key);
      add(purchase.url, purchase.name, purchase.domain, purchase.url, purchase.image);
      const product = products.get(key);
      if (!product) return;
      product.purchase = purchase;
      if (!watchedOtherwise) {
        product.purchaseOnly = true;
        // Místo seznamu odkaz na Moje objednávky – v přehledu změn je vidět, proč se produkt hlídá
        product.listUrl = `${AlzaCore.domains[purchase.domain].origin}${AlzaCore.ordersPath}`;
        product.listName = AlzaCore.translate(product.textLang, "purchaseOrdersLink");
      }
    });
  }

  return [...products.values()];
}

// Hlídání po nákupu: zlevnění pod nákupní cenu ve lhůtě pro vrácení – „Koupili jste za X, teď stojí Y. Vrátit a
// koupit znovu ho můžete nejméně do D.“ Každé nové minimum jen jednou (notifiedPrice)
// history = historie před právě načtenou cenou – srovnává se s nejnižší cenou k zaplacení kolem nákupu (kód,
// AlzaPlus+), ne jen s cenou z objednávky; jinak by hlásilo zlevnění, které tu bylo už v den nákupu
function checkPurchase(product, priceMap, history) {
  const drop = AlzaCore.getPurchaseDrop(product.purchase, priceMap, Date.now(), history);
  if (!drop) return null;
  const { lastBoughtAt, boughtAt } = product.purchase;
  purchaseUpdates[AlzaCore.getProductKey(product.domain, product.url)] = { notifiedPrice: drop.lowest, ...(lastBoughtAt ? { lastBoughtAt } : { boughtAt }) };
  const lang = product.textLang || product.lang;
  // Datum končí tečkou („30. 11.“) a věta také – bez ní by v textu byly dvě
  const until = AlzaCore.formatTextDate(drop.returnUntil ?? product.purchase.returnUntil, lang).replace(/\.$/, "");
  const paid = drop.reference ?? product.purchase.price;
  return {
    kind: "purchase",
    from: paid,
    to: drop.lowest,
    ...vatTexts(product, (rate) => AlzaCore.translate(lang, "notifyPurchaseDrop", AlzaCore.formatPrice(paid, product.domain, rate), AlzaCore.formatPrice(drop.lowest, product.domain, rate), until)),
  };
}

async function savePurchaseStates(updates) {
  if (Object.keys(updates).length === 0) return;
  // existingOnly: nákup mezitím odstraněný synchronizací (zrušená objednávka) se nevytvoří znovu jako osiřelý záznam.
  // sameBy: synchronizace ho mezitím mohla nahradit jiným nákupem téhož produktu – ten upozornění ještě nedostal
  await AlzaStore.run({ type: "patchMap", key: PURCHASES_KEY, merge: updates, existingOnly: true, sameBy: ["lastBoughtAt", "boughtAt"] });
}

// Stav cílové ceny (je pod hranicí?) zapsat až na konci běhu – mezitím ji mohl uživatel změnit
// nebo zrušit, takže se zapíše jen k nezměněné cílové ceně
async function saveTargetStates(updates) {
  if (Object.keys(updates).length === 0) return;
  await withStateLock(async () => {
    const { [TARGETS_KEY]: targets = {} } = await chrome.storage.local.get(TARGETS_KEY);
    let changed = false;
    Object.entries(updates).forEach(([key, { price, below }]) => {
      // price undefined = stav z deníku běhu starší verze (saveJournalStates) – cena cíle se neporovnává
      if (!targets[key] || (price !== undefined && targets[key].price !== price)) return;
      targets[key].below = below;
      changed = true;
    });
    if (changed) await chrome.storage.local.set({ [TARGETS_KEY]: targets });
  });
}

function checkTarget(product, priceMap, targets, targetUpdates) {
  const key = AlzaCore.getProductKey(product.domain, product.url);
  const target = targets[key];
  if (!target) return null;

  const lowest = AlzaCore.getLowestPrice(priceMap);
  const { below, reached } = AlzaCore.evaluateTarget(target, lowest);
  if (below !== Boolean(target.below)) {
    target.below = below;
    targetUpdates[key] = { price: target.price, below };
  }
  if (!reached) return null;

  // U cíle za kus i cena za kus ("2,50 Kč/ks (900 Kč)")
  return {
    kind: "target",
    from: target.price,
    to: lowest,
    ...vatTexts(product, (rate) => {
      const format = (price) => AlzaCore.formatTargetValue(price, target, product.domain, product.textLang, rate);
      return AlzaCore.translate(product.textLang, "notifyTargetReached", format(target.price), AlzaCore.withLaterRefundNote(product.textLang, format(lowest), priceMap));
    }),
  };
}

async function checkProduct(product, force, targets, targetUpdates) {
  const { url, domain, lang } = product;
  const textLang = product.textLang || lang;
  const historyKey = AlzaCore.getHistoryKey(domain, url);
  const priceKey = AlzaCore.getPriceKey(domain, url);

  const vatKey = AlzaCore.storageKeys.vatCheck;
  const stored = await chrome.storage.local.get([historyKey, vatKey, priceKey]);
  const before = AlzaCore.normalizeHistory(stored[historyKey], lang);
  // Texty změn a upozornění v režimu domény – bez DPH, ukazuje-li je tak Alza (volba v účtu); sazba produktu ze záznamu
  product.netRate = AlzaCore.getNetDisplayRate(stored[vatKey], domain, stored[priceKey]);
  // Texty změn jsou i ve druhém režimu (vatTexts) – sazba produktu ze záznamu, po načtení stránky z ní
  product.vatRate = AlzaCore.getTextVatRate(domain, stored[priceKey]);
  const last = before[before.length - 1];

  if (!force && last && Date.now() - last.s < config.minCheckAgeMs) {
    const target = checkTarget(product, last.p, targets, targetUpdates);
    const purchase = checkPurchase(product, last.p, before.slice(0, -1));
    const changes = target || purchase ? [target, purchase, ...describeSuspicious(before, last.p, product)].filter(Boolean) : [];
    return { skipped: true, changes, price: AlzaCore.getLowestPrice(last.p), name: AlzaCore.getLatestName(before) };
  }

  const result = await fetchProduct(url);
  if (!result.ok) {
    // blocked: Alza blokuje (403 / 429), má výpadek (5xx) nebo neodpovídá (timeout, chyba sítě – i po druhém pokusu
    // ve fetchProduct) – několik takových po sobě běh ukončí (runWatch). 404 a přesměrování mimo Alzu ne
    const blocked = result.status === 403 || AlzaCore.isRetryableFetchError(result);
    return { problem: AlzaCore.translate(textLang, "notifyProblemFetch", AlzaCore.localizeError(textLang, result.error)), blocked };
  }
  // Zboží bez DPH (knihy – bez vedlejší ceny „bez DPH“): ověření z historie produktu nebo z jiné stránky. Takový
  // výsledek je jen odvozený – nezapisovat ho jako nové ověření DPH, jinak by se obnovovalo bez důkazu ze stránky
  const vatFromPage = !(result.saveProblem === "notifyProblemVatUnknown" && result.vatSignMissing);
  product.vatRate = AlzaCore.getRecordVatRate(result) ?? product.vatRate;
  result.saveProblem = await AlzaCore.resolveSaveProblem(result.saveProblem, result.vatSignMissing, result.prices, domain, url);

  // Ověření DPH pro stránky bez jeho znaku (homepage – browsing.js). getSaveProblem ověřuje DPH jen u produktu s cenou
  const vatChecked = result.saveProblem === "notifyProblemWithoutVat" ? false : !result.saveProblem && AlzaCore.getPriceEntries(result.prices || {}).length > 0 ? true : null;
  if (vatChecked !== null && vatFromPage) await AlzaCore.recordVatCheck(domain, vatChecked).catch((error) => console.error("Ověření DPH se nepodařilo uložit:", error));

  // Ceny bez DPH (volba v účtu Alzy): ceny s DPH převodem (AlzaCore.convertPageToGross – hlavní cena s DPH ze stránky,
  // ostatní sazbou produktu; o krok jiná než uložená = uložená). Nejde-li to, jen tento produkt se přeskočí
  if (result.saveProblem === "notifyProblemWithoutVat" && AlzaCore.grossPriceApi[domain]) {
    const gross = AlzaCore.convertPageToGross(result, last?.p, domain);
    if (!gross) return { problem: AlzaCore.translate(textLang, "grossPriceFailed") };
    Object.assign(result, gross, { saveProblem: null });
    product.netRate = AlzaCore.getNetDisplayRate({ [domain]: { withVat: false } }, domain, result);
  } else if (vatChecked === true) product.netRate = null;

  // Ceny se smí zapsat jen za přihlášeného uživatele a s DPH. Obojí je nastavení účtu, takže by selhaly i další
  // produkty – běh se přeruší. Neověřené DPH jednoho produktu (zboží bez DPH bez historie) ostatní nezastaví
  if (result.saveProblem) return { problem: AlzaCore.translate(textLang, result.saveProblem), abort: result.saveProblem !== "notifyProblemVatUnknown", reason: result.saveProblem };

  if (!result.isProduct) return { problem: AlzaCore.translate(textLang, "notifyProblemNotProduct") };

  const hasPrices = AlzaCore.getPriceEntries(result.prices).length > 0;
  const availability = AlzaCore.classifyAvailability(result.availability, lang);
  if (!hasPrices && availability === null) return { problem: AlzaCore.translate(textLang, "notifyProblemNoData") };

  const snapshot = AlzaCore.toPriceMap(result.prices);
  // Ceny uložené z anglické verze Alzy jako tisíciny – porovnávat s opravenými, jinak by oprava vypadala jako
  // zdražení o 99 900 % (uloženou historii opraví appendHistory)
  AlzaCore.repairThousandsHistory(before, snapshot);
  // Produkt hlídaný jen kvůli nákupu: historie se zapíše, ale ohlásí se jen zlevnění pod nákupní cenu (checkPurchase)
  const changes = product.purchaseOnly ? [] : describeChanges(last, snapshot, availability, { ...product, discountCode: result.prices?.discount?.code || null });
  const target = checkTarget(product, snapshot, targets, targetUpdates);
  if (target) changes.push(target);
  const purchase = checkPurchase(product, snapshot, before);
  if (purchase) changes.push(purchase);

  // Zápis přes frontu úložiště – historii mezitím mohla zapsat otevřená stránka seznamu. Záznam ceny před
  // sloučením je potřeba jen pro první záznam historie
  const { [priceKey]: previousRecord } = await chrome.storage.local.get(priceKey);
  const entries = await AlzaStore.run({
    type: "appendHistory",
    domain,
    lang,
    url,
    prices: result.prices,
    availability,
    previousRecord,
    name: result.name,
  });
  // Podezřelá cena (možná chyba čtení) se ohlásí spolu se změnou – neschovává se, ať se neztratí skutečná sleva
  if (changes.length > 0) changes.push(...describeSuspicious(entries, snapshot, product));

  // I záznam ceny – otevřený seznam pak čerstvě zkontrolované ceny znovu nestahuje (mezipaměť 15 min). S cenami i
  // metaúdaje stránky (cena jiného stavu, množstevní slevy) – jinak by v záznamu s novým časem zůstaly staré
  if (hasPrices) await AlzaStore.run({ type: "mergePrices", domain, records: { [url]: AlzaCore.getPageRecordInput(result) }, listId: product.listId });

  return {
    changes,
    image: result.image,
    name: result.name,
    price: AlzaCore.getLowestPrice(snapshot),
    problem: availability === null ? AlzaCore.translate(textLang, "notifyProblemNoAvailability") : null,
  };
}

// Výstrahy k podezřelým cenám (AlzaCore.getSuspiciousPrices) jako změny { kind: "suspicious", text }
function describeSuspicious(entries, priceMap, product) {
  const { domain, lang, textLang } = product;
  return AlzaCore.getSuspiciousPrices(entries, priceMap).map((item) => ({
    kind: "suspicious",
    ...vatTexts(product, (rate) => AlzaCore.formatSuspiciousPrice(textLang || lang, item, domain, rate)),
  }));
}

// Text změny v obou režimech zobrazení (ceny s DPH / bez DPH – volba v účtu Alzy): text = v režimu při kontrole
// (log běhu), textGross / textNet pro přehled změn v popupu a notifikace – ty vyberou podle režimu v okamžiku
// zobrazení (AlzaCore.getVatLines), takže přepnutí volby se projeví i u změn zjištěných dřív
function vatTexts(product, build) {
  const textGross = build(null);
  const textNet = product.vatRate ? build(product.vatRate) : textGross;
  return { text: product.netRate ? textNet : textGross, textGross, textNet };
}

// Pokles / zdražení kterékoli ceny, nový typ ceny (akce, kód, cashback…) a změna dostupnosti oproti poslední
// kontrole jako [{ kind: drop|rise|new|availability, text, percent?, to? }]. Zdražení se neoznamuje –
// jen přehled změn v popupu a log
// Texty v jazyce textLang (volba v nastavení), jinak v jazyce domény
function describeChanges(last, snapshot, availability, product) {
  if (!last) return [];
  const { domain, discountCode = null } = product;
  const lang = product.textLang || product.lang;
  const texts = (build) => vatTexts(product, build);

  const changes = [];
  const hadPrices = Object.keys(last.p).length > 0;

  Object.entries(snapshot).forEach(([type, price]) => {
    const previous = last.p[type];
    const label = AlzaCore.translate(lang, `type_${type}`);

    if (previous !== undefined && price < previous) {
      const percent = ((previous - price) / previous) * 100;
      changes.push({ kind: "drop", percent: Math.round(percent), from: previous, to: price, ...texts((rate) => AlzaCore.formatPriceDrop(lang, label, previous, price, domain, rate)) });
    } else if (previous !== undefined && price > previous) {
      changes.push({ kind: "rise", ...texts((rate) => AlzaCore.formatPriceRise(lang, label, previous, price, domain, rate)) });
    } else if (previous === undefined && (type !== "original" || !hadPrices)) {
      // Nový slevový kód i se samotným kódem (trezor kódů v popupu) – „Nový slevový kód OPPOX10256GB: 26 490 Kč“
      const build = (rate) => {
        const value = AlzaCore.formatPrice(price, domain, rate);
        return type === "discount" && discountCode ? AlzaCore.translate(lang, "notifyNewCode", discountCode, value) : AlzaCore.translate(lang, "notifyNewPrice", label, value);
      };
      changes.push({ kind: "new", ...texts(build) });
    }
  });

  // Jen známé kódy – neznámý text dostupnosti by mezi seznamem a detailem mohl "blikat"
  const known = AlzaCore.availabilityCodes;
  if (known.includes(last.a) && known.includes(availability) && last.a !== availability) {
    changes.push({
      kind: "availability",
      to: availability,
      text: AlzaCore.translate(lang, "notifyAvailability", AlzaCore.getAvailabilityLabel(last.a, lang), AlzaCore.getAvailabilityLabel(availability, lang)),
    });
  }

  return changes;
}


// === Notifikace ===

// Které změny ohlásit podle nastavení – cílová cena vždy, výstraha k podezřelé ceně jen s jinou
// ohlášenou změnou. Výsledek { name, url, listUrl, lang, lines }. withRises = i zdražení (přehled v popupu)
function filterNotifications(changes, settings, { withRises = false } = {}) {
  const wanted = (change) => {
    if (change.kind === "rise") return withRises;
    if (change.kind === "drop") return settings.notifyDrops && change.percent >= (Number(settings.minDropPercent) || 0);
    if (change.kind === "new") return settings.notifyNewPrices;
    if (change.kind === "availability") {
      return settings.notifyAvailability === "all" || (settings.notifyAvailability === "inStock" && change.to === "in");
    }
    return true;
  };

  // Řádky v režimu při kontrole (lines) a v obou režimech zobrazení (linesGross / linesNet – vatTexts)
  const withSuspicious = (all, shown, field) =>
    shown.length > 0 ? [...shown, ...all.filter((change) => change.kind === "suspicious")].map((change) => change[field] ?? change.text) : [];

  return changes
    .map(({ name, url, image, price, listUrl, listName, domain, lang, textLang, changes, purchaseOnly, netRate, vatRate }) => {
      const shown = changes.filter((change) => change.kind !== "suspicious" && wanted(change));
      return {
        name,
        url,
        image,
        price,
        listName,
        listUrl,
        domain,
        netRate: netRate ?? null, // Cena v přehledu změn v režimu při kontrole (addRecentChanges)
        vatRate: vatRate ?? null, // … a bez DPH (priceNet)
        lang: textLang || lang,
        lines: withSuspicious(changes, shown, "text"),
        linesGross: withSuspicious(changes, shown, "textGross"),
        linesNet: withSuspicious(changes, shown, "textNet"),
        // Zboží hlídané jen kvůli nákupu – diagnostika ho skryje i po vypadnutí běhu z logu
        ...(purchaseOnly && { purchaseOnly: true }),
      };
    })
    .filter((change) => change.lines.length > 0);
}

// Poslední změny pro přehled v popupu (nejnovější první, jeden záznam za produkt). Dokud změnu
// uživatel neviděl, další změna se k ní přidá, aby se původní pokles neztratil
function addRecentChanges(recent = [], notifiable, unseen, at) {
  const result = [...recent];
  notifiable.forEach((change) => {
    const key = AlzaCore.getProductKey(change.domain, change.url);
    const index = result.findIndex((item) => item.key === key);
    const previous = index >= 0 ? result.splice(index, 1)[0] : null;
    // Neviděná předchozí změna se přidá – v každé verzi řádků (záznam starší verze má jen lines)
    const merge = (field) => {
      const lines = change[field] || change.lines;
      return previous && unseen.includes(key) ? [...new Set([...(previous[field] || previous.lines), ...lines])] : lines;
    };
    const price = (rate) => (change.price === null || change.price === undefined ? null : AlzaCore.formatPrice(change.price, change.domain, rate));
    result.unshift({
      key,
      at,
      domain: change.domain,
      name: change.name,
      url: change.url,
      image: change.image || previous?.image || null,
      // Popup ukáže verzi podle režimu zobrazení v okamžiku otevření (AlzaCore.getVatPrice / getVatLines)
      price: price(change.netRate),
      priceGross: price(null),
      priceNet: price(change.vatRate || AlzaCore.getTextVatRate(change.domain)),
      listName: change.listName || null,
      listUrl: change.listName ? change.listUrl : null,
      lines: merge("lines"),
      linesGross: merge("linesGross"),
      linesNet: merge("linesNet"),
      ...((change.purchaseOnly || (previous?.purchaseOnly && unseen.includes(key))) && { purchaseOnly: true }),
    });
  });
  return result.slice(0, config.recentChangesMax);
}

// Přehled změn vznikl až po logu – jednorázově ho naplnit ze změn v logu (cena z historie, obrázek ze seznamů)
async function seedRecentFromLog() {
  const { [WATCH_LOG_KEY]: runs = [], [WATCH_LISTS_KEY]: lists = {} } = await chrome.storage.local.get([WATCH_LOG_KEY, WATCH_LISTS_KEY]);
  const images = new Map();
  Object.values(lists).forEach((list) => Object.entries(list?.products || {}).forEach(([url, info]) => images.set(url, info?.image)));

  const recent = [];
  for (const run of runs) {
    for (const item of run?.items || []) {
      if (!item?.lines?.length || !AlzaCore.isAlzaUrl(item.url)) continue;
      const domain = AlzaCore.getDomainKey(new URL(item.url).hostname);
      const key = AlzaCore.getProductKey(domain, item.url);
      if (recent.some((entry) => entry.key === key)) continue;

      const historyKey = AlzaCore.getHistoryKey(domain, item.url);
      const history = (await chrome.storage.local.get(historyKey))[historyKey] || [];
      const lowest = AlzaCore.getLowestPrice(history[history.length - 1]?.p);
      const list = Object.values(lists).find((entry) => entry?.products?.[item.url]);
      recent.push({
        key,
        at: run.end || run.start,
        name: item.name,
        url: item.url,
        image: images.get(item.url) || null,
        price: lowest === null ? null : AlzaCore.formatPrice(lowest, domain),
        listName: list?.name || null,
        listUrl: list?.url || null,
        lines: item.lines,
      });
      if (recent.length >= config.recentChangesMax) return recent;
    }
  }
  return recent;
}

// === Číslo na ikoně ===
// Počet produktů se změnou od posledního otevření popupu, barva podle kaskády (AlzaCore.getBadgeTone): zelená =
// aspoň jedno zlevnění, červená = aspoň jedno zdražení, šedá = jen ukončení / nedostupnost. Když žádné nejsou,
// modré = produkty navržené ke smazání (nehlídané a dlouho nekontrolované), dokud je uživatel neskryje.
// Přednost má oranžový „!“: kontrola se přerušila (nepřihlášen, ceny bez DPH, Alza blokuje) – ceny se nesbírají
const BADGE_COLORS = { down: "#2e7d32", up: "#c62828", off: "#757575", alert: "#ef6c00" };

async function updateBadge({ unseen, recent, alert } = {}) {
  unseen = Array.isArray(unseen) ? unseen : [];
  const name = chrome.i18n.getMessage("name");
  if (alert?.message) {
    await chrome.action.setBadgeBackgroundColor({ color: BADGE_COLORS.alert });
    await chrome.action.setBadgeText({ text: "!" });
    await chrome.action.setTitle({ title: `${name} – ${alert.message}` });
    return;
  }
  const { [CLEANUP_KEY]: cleanup = {} } = await chrome.storage.local.get(CLEANUP_KEY);
  const suggest = AlzaCore.isCleanupShown(cleanup);

  if (unseen.length > 0 || !suggest) {
    await chrome.action.setBadgeBackgroundColor({ color: BADGE_COLORS[AlzaCore.getBadgeTone(recent, unseen)] });
    await chrome.action.setBadgeText({ text: unseen.length > 0 ? String(unseen.length) : "" });
    await chrome.action.setTitle({ title: name });
    return;
  }
  // Jazyk popupu (volba v nastavení, jinak prohlížeče) – titulek ikony patří k popupu
  const lang = AlzaCore.toTextLanguage(AlzaCore.getUiLanguage(await AlzaCore.getSettings()));
  await chrome.action.setBadgeBackgroundColor({ color: "#1976d2" });
  await chrome.action.setBadgeText({ text: String(cleanup.count) });
  await chrome.action.setTitle({ title: AlzaCore.translate(lang, "badgeCleanup", name, cleanup.count) });
}

// Spočítá produkty navržené ke smazání (čte celé storage – na vyžádání, po startu služby a po běhu kontroly) a nastaví
// číslo na ikoně. ifDue = jen když od posledního počítání (checkedAt) uplynulo cleanupRecountMs; badgeOnly = nic
// nepočítat (běh bez připojení nebo bez jediné kontroly – data se nezměnila). Jinak jen číslo na ikoně
async function updateCleanup({ ifDue = false, badgeOnly = false } = {}) {
  if (badgeOnly || ifDue) {
    const { [CLEANUP_KEY]: cleanup } = await chrome.storage.local.get(CLEANUP_KEY);
    if (badgeOnly || Date.now() - (cleanup?.checkedAt || 0) < config.cleanupRecountMs) {
      await withStateLock(async () => updateBadge(await getState()));
      return;
    }
  }
  const count = AlzaCore.findStaleProducts(await chrome.storage.local.get(null)).length;
  // Odložení návrhu (popup) zapisuje stejný klíč – přes frontu, ať se nepřepíše
  await withStateLock(async () => {
    const { [CLEANUP_KEY]: previous = {} } = await chrome.storage.local.get(CLEANUP_KEY);
    const now = Date.now();
    // hiddenCount = kolik jich bylo při „Skrýt“; po smazání klesne s počtem, ať se ukáže každý nově navržený.
    // Starší odložení na měsíc (snoozedUntil) se převede na skrytí
    const { snoozedUntil, hiddenCount: hidden, ...rest } = previous;
    let hiddenCount = hidden ?? (snoozedUntil > now ? previous.count : undefined);
    if (hiddenCount !== undefined) hiddenCount = Math.min(hiddenCount, count);
    // at = kdy se počet změnil, checkedAt = kdy se naposledy počítal (start workeru)
    await chrome.storage.local.set({ [CLEANUP_KEY]: { ...rest, count, at: previous.count === count ? previous.at : now, checkedAt: now, ...(hiddenCount ? { hiddenCount } : {}) } });
    // Číslo na ikoně ve frontě – jinak by souběžné „viděno“ z popupu mohlo přepsat starým číslem
    await updateBadge(await getState());
  });
}

// keys = produkty otevřeného seznamu, null = vše (otevřený popup)
async function markSeen(keys) {
  // Před frontou – obnova po startu workeru sama čeká ve frontě (uvnitř by čekala sama na sebe) a jinak by
  // vrátila na ikonu staré číslo
  await staleRunReset;
  return withStateLock(async () => {
    const state = await getState();
    const unseen = keys ? (state.unseen || []).filter((key) => !keys.includes(key)) : [];
    if (unseen.length === (state.unseen || []).length) return updateBadge(state); // Beze změny – jen srovnat ikonu
    await saveState({ ...state, unseen });
    await updateBadge({ ...state, unseen });
  });
}

// Odložené notifikace z tichých hodin + nové: jeden záznam za produkt (podle čísla produktu – seznam a nákup můžou
// mít jinou adresu), řádky bez opakování. Počet nepovedených doručení (attempts) se na novou změnu nepřenáší –
// sloučený záznam má pokusů tolik, kolik ta jeho část, která jich má nejmíň (nová změna = žádný)
function mergeNotifications(notifications) {
  const byProduct = new Map();
  notifications.forEach((notification) => {
    const key = AlzaCore.isKnownDomain(notification.domain) ? AlzaCore.getProductKey(notification.domain, notification.url) : notification.url;
    const existing = byProduct.get(key);
    if (existing) {
      ["lines", "linesGross", "linesNet"].forEach((field) => {
        if (existing[field] || notification[field]) existing[field] = [...new Set([...(existing[field] || existing.lines), ...(notification[field] || notification.lines)])];
      });
      const attempts = Math.min(existing.attempts || 0, notification.attempts || 0);
      if (attempts > 0) existing.attempts = attempts;
      else delete existing.attempts;
    } else {
      byProduct.set(key, {
        ...notification,
        lines: [...notification.lines],
        ...(notification.linesGross && { linesGross: [...notification.linesGross] }),
        ...(notification.linesNet && { linesNet: [...notification.linesNet] }),
      });
    }
  });
  return [...byProduct.values()];
}

// Vrací změny, které se nepodařilo doručit – volající je vrátí do fronty (settleNotifications)
async function notifyChanges(changes) {
  if (changes.length === 0) return [];

  // Windows ukáže v notifikaci jen pár řádků – po jednom produktu se čte nejlépe
  if (changes.length <= config.maxIndividualNotifications) {
    // Ceny v režimu zobrazení domény teď (i odložená notifikace z tichých hodin po přepnutí volby bez DPH)
    const vatKey = AlzaCore.storageKeys.vatCheck;
    const { [vatKey]: vatChecks } = await chrome.storage.local.get(vatKey);
    const failed = [];
    for (const change of changes) {
      try {
        const iconUrl = await loadProductIcon(change.image);
        await createNotification({ title: change.name, message: AlzaCore.getVatLines(change, vatChecks).join("\n"), ...(iconUrl && { iconUrl }) }, change.url);
      } catch (error) {
        console.error("Notifikaci se nepodařilo vytvořit:", error); // Ostatní produkty i tak
        failed.push(change);
      }
    }
    return failed;
  }

  // Víc změn najednou: jen názvy, podrobnosti jsou v logu v popupu
  try {
    await createNotification(
      {
        title: AlzaCore.translate(changes[0].lang, "notifySummaryTitle", changes.length),
        message: changes.map((change) => shortenName(change.name)).join(", "),
      },
      changes[0].listUrl
    );
  } catch (error) {
    console.error("Souhrnnou notifikaci se nepodařilo vytvořit:", error);
    return changes;
  }
  return [];
}

// Odložené notifikace ze stavu (pendingNotifications) doručit a teprve pak je ze stavu odebrat (settleNotifications):
// ukončí-li prohlížeč službu uprostřed odesílání, zůstanou ve stavu a po startu je doručí resumeDeferred. Běžící
// kontrola je odešle sama (finishRun). Po sobě (konec běhu, konec tichých hodin, další pokus o doručení) – souběžné
// odeslání by stejnou notifikaci poslalo dvakrát. Chyba jen do konzole
function deliverPending() {
  return runSerial(
    "notifications",
    async () => {
      const state = await getState();
      const pending = !state.running && Array.isArray(state.pendingNotifications) ? state.pendingNotifications : [];
      await notifyChanges(pending).then((failed) => settleNotifications(pending, failed));
    },
    "Odložené notifikace se nepodařilo odeslat:"
  );
}

// Po pokusu o doručení: odeslané (attempted) ze stavu pryč, nedoručené (failed) zpět do fronty (v popupu „Nedoručené
// notifikace“ – poznají se podle attempts) a další pokus za config.notifyRetryMs (alarm alzaNotifyRetry; jinak by
// přišel až s další kontrolou), nejvýš config.notifyMaxAttempts× (trvale zakázané notifikace nesmí frontu držet
// věčně). Odebere se jen záznam beze změny – k produktu mezitím přidaný řádek (nová změna) zůstane na příště
async function settleNotifications(attempted, failed) {
  if (attempted.length === 0) return;
  const retry = failed.map((change) => ({ ...change, attempts: (change.attempts || 0) + 1 })).filter((change) => change.attempts < config.notifyMaxAttempts);
  await withStateLock(async () => {
    const state = await getState();
    const rest = (state.pendingNotifications || []).filter((item) => !attempted.some((sent) => AlzaCore.isSameData(sent, item)));
    const pending = mergeNotifications([...retry, ...rest]).slice(-config.maxPendingNotifications);
    await saveState({ ...state, pendingNotifications: pending });
  });
  if (retry.length > 0) await chrome.alarms.create(NOTIFY_RETRY_ALARM_NAME, { when: Date.now() + config.notifyRetryMs });
}

// Jeden řádek za druh problému – obvykle mají všechny produkty stejnou příčinu (odhlášení, DPH, změna webu)
async function notifyProblems(problems) {
  const groups = new Map();
  problems.forEach((problem) => groups.set(problem.message, [...(groups.get(problem.message) || []), problem.name]));
  const lines = [...groups].map(([message, names]) => (names.length === 1 ? `${shortenName(names[0])}: ${message}` : `${message} (${names.length}×)`));

  await createNotification(
    {
      title: AlzaCore.translate(problems[0].lang || "cz", "notifyProblemTitle", problems.length),
      message: lines.join("\n"),
      requireInteraction: true,
    },
    problems.find((problem) => problem.url)?.url
  );
}

function shortenName(name) {
  return name.length > config.maxNameLength ? `${name.slice(0, config.maxNameLength - 1).trimEnd()}…` : name;
}

// Ukázka všech tří druhů notifikací (tlačítko Vyzkoušet notifikace) – stejné texty jako při skutečném běhu.
// Vrací { sent, failed, error, level }: „sent“ = prohlížeč notifikaci přijal, jestli ji systém ukáže, už nepozná
// (macOS / Windows ji může zahodit bez chyby)
async function sendTestNotifications() {
  const result = { sent: 0, failed: 0, error: "", level: null };
  try {
    result.level = (await chrome.notifications.getPermissionLevel?.()) ?? null; // Firefox ji nemá
  } catch {
    // Úroveň je jen pro radu
  }
  // notifyChanges vrací nedoručené produkty – přepočet na notifikace (nad limitem jedna souhrnná)
  const count = (changes, failed) => {
    const single = changes.length <= config.maxIndividualNotifications;
    const total = single ? changes.length : 1;
    const lost = single ? failed.length : Math.min(failed.length, 1);
    result.sent += total - lost;
    result.failed += lost;
  };

  const domain = "alza_cz";
  const lang = AlzaCore.getDisplayLanguage(await AlzaCore.getSettings(), "cz");
  const url = AlzaCore.domains[domain].origin;
  const product = (name, lines, image) => ({ name, url, image, listUrl: url, domain, lang, lines });
  const last = { p: { benefit: 1299, original: 1399 }, a: "ended" };
  const lines = describeChanges(last, { benefit: 1199, original: 1399, discount: 1099 }, "in", { domain, lang }).map((change) => change.text);
  lines.push(AlzaCore.translate(lang, "notifyTargetReached", AlzaCore.formatPrice(1100, domain), AlzaCore.formatPrice(1099, domain)));

  const single = [product("Ukázkový produkt – změna u jednoho produktu", lines, "https://image.alza.cz/products/AUPR1389d/AUPR1389d.jpg")];
  count(single, await notifyChanges(single));
  await sleep(1500);
  const several = ["3M Scotch-FIX™ Oboustranná extrémní interiérová montážní páska", "Ukázkový produkt B", "Ukázkový produkt C", "Ukázkový produkt D"].map(
    (name) => product(name, lines)
  );
  count(several, await notifyChanges(several));
  await sleep(1500);
  try {
    await notifyProblems([
      { ...product("Ukázkový produkt E"), message: AlzaCore.translate(lang, "notifyProblemNoData") },
      { ...product("Ukázkový produkt F"), message: AlzaCore.translate(lang, "notifyProblemFetch", "HTTP 403") },
      { ...product("Ukázkový produkt G"), message: AlzaCore.translate(lang, "notifyProblemFetch", "HTTP 403") },
    ]);
    result.sent++;
  } catch (error) {
    console.error("Zkušební notifikaci problému se nepodařilo vytvořit:", error);
    result.failed++;
    result.error = String(error?.message || error);
  }
  return result;
}

// Notifikace neumí vzdálený obrázek – stáhne se a předá jako data URL. Bez obrázku null (ikona doplňku)
async function loadProductIcon(imageUrl) {
  const url = AlzaCore.getProductImageUrl(imageUrl, config.notificationImageSize);
  if (!url) return null;
  try {
    const response = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(config.notificationImageTimeoutMs) });
    const type = response.headers.get("content-type") || "";
    if (!response.ok || !type.startsWith("image/")) return null;

    const blob = await squareImage(await response.blob());
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return `data:${blob.type};base64,${btoa(binary)}`;
  } catch (error) {
    console.warn("Obrázek produktu pro notifikaci se nepodařilo načíst:", error);
    return null;
  }
}

// Alza vrací obrázek v původním poměru stran a Windows nečtvercový obrázek zarovná doleva nahoru –
// vycentrovat na bílý čtverec (jako na Alze)
async function squareImage(blob) {
  const size = config.notificationImageSize;
  const padding = Math.round(size * 0.06);
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min((size - 2 * padding) / bitmap.width, (size - 2 * padding) / bitmap.height);
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);

  const canvas = new OffscreenCanvas(size, size);
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, size, size);
  context.drawImage(bitmap, Math.round((size - width) / 2), Math.round((size - height) / 2), width, height);
  bitmap.close();
  return canvas.convertToBlob({ type: "image/png" });
}

async function createNotification(options, targetUrl) {
  const notificationId = `alza-watch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const defaults = { type: "basic", iconUrl: chrome.runtime.getURL("img/icon-128.png"), priority: 1 };
  // Cíl kliknutí uložit dřív, než se notifikace ukáže – rychlé kliknutí by jinak nic neotevřelo
  if (targetUrl) await chrome.storage.session.set({ [notifyTargetKey(notificationId)]: targetUrl });
  try {
    await chrome.notifications.create(notificationId, { ...defaults, ...options });
  } catch (error) {
    // Obrázek, který Chrome neumí zobrazit – raději ikona doplňku než žádná notifikace
    try {
      if (!options.iconUrl) throw error;
      await chrome.notifications.create(notificationId, { ...defaults, ...options, iconUrl: defaults.iconUrl });
    } catch (finalError) {
      if (targetUrl) await chrome.storage.session.remove(notifyTargetKey(notificationId));
      throw finalError;
    }
  }
}

// === Pomocné ===

// Deník nákupů (AllyZap Extra) – chyba zápisu nesmí ovlivnit kontrolu
function recordJournal(event) {
  return AlzaStore.run({ type: "recordJournal", event });
}

// Ohlášené zlevnění, cílová cena a zlevnění po nákupu do deníku – u zlevnění jen to největší (víc typů cen najednou)
function recordChangeJournal(product, changes = []) {
  const drops = changes.filter((change) => change.kind === "drop").sort((a, b) => (b.percent || 0) - (a.percent || 0)).slice(0, 1);
  const others = changes.filter((change) => change.kind === "target" || change.kind === "purchase");
  [...drops, ...others].forEach((change) => {
    recordJournal({ type: "note", domain: product.domain, url: product.url, kind: change.kind, from: change.from ?? null, to: change.to ?? null }).catch(() => {});
  });
}

async function getState() {
  const { [WATCH_STATE_KEY]: state = {} } = await chrome.storage.local.get(WATCH_STATE_KEY);
  return state;
}

function saveState(state) {
  return chrome.storage.local.set({ [WATCH_STATE_KEY]: state });
}

function appendLog(entry) {
  return withStateLock(async () => {
    const { [WATCH_LOG_KEY]: runs = [] } = await chrome.storage.local.get(WATCH_LOG_KEY);
    // Opakované pokusy bez připojení (každých pár minut) jako jeden záznam – jinak vytlačí skutečné běhy
    if (entry.offline && runs[0]?.offline) runs[0] = { ...entry, start: runs[0].start };
    else runs.unshift(entry);
    await chrome.storage.local.set({ [WATCH_LOG_KEY]: runs.slice(0, config.logMaxRuns) });
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
