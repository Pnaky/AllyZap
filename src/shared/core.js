// Sdílená logika pro content scripty, službu na pozadí, offscreen dokument, popup i nastavení:
// parsování stránky produktu, klasifikace dostupnosti, historie cen, formátování, hodnocení ceny,
// cena za kus a log chyb.
// Nesmí sahat na window/document při načtení – v service workeru neexistují.
// Datové struktury ve storage (JSDoc pro nápovědu editoru; kontrola typů není zapnutá):
/**
 * @typedef {{ [type: string]: number }} PriceMap  typ ceny (original, special, applus…) → cena
 * @typedef {{ t: number, s: number, p: PriceMap, a: string | null, n?: string }} HistoryEntry
 *   t = kdy byl stav poprvé zjištěn, s = poslední kontrola se stejným stavem, a = kód dostupnosti, n = název (jen při změně)
 * @typedef {{ value: number, timestamp: number }} PricePoint
 * @typedef {{ [type: string]: number | { price: number, icon: string | null } | any,
 *   url?: string, lastUpdated?: number, listId?: string | number, minPrice?: PricePoint, maxPrice?: PricePoint,
 *   maxLowestPrice?: PricePoint, oldLowestPrice?: number, newLowestPrice?: number, noPrice?: boolean,
 *   packCount?: number, quantityTiers?: number[][], conditions?: { current: string, prices: object } }} PriceRecord
 *   záznam ceny alzaPrice_<doména>_<id> (mergePriceRecord)
 * @typedef {{ price: number, below: boolean, url: string, domain: string, name?: string, image?: string,
 *   since: number, unit?: true, packCount?: number }} Target  cílová cena (alzaTargets)
 * @typedef {{ domain: string, listId: string, name: string, url: string | null, since: number | null,
 *   syncedAt: number | null, products: { [url: string]: { name?: string, image?: string } } }} WatchList  (alzaWatchLists)
 */
const AlzaCore = {
  historyMaxEntries: 500, // Max. počet změn v historii jednoho produktu (nejstarší se zahazují)
  dayMs: 24 * 60 * 60 * 1000,
  discountWindowDays: 30, // Okno pro porovnání slevy s nejnižší cenou (jako směrnice Omnibus)
  discountWarningMinPercent: 2, // Menší rozdíl (běžné kolísání o pár korun) se za podezřelou slevu nepovažuje
  typicalWindowDays: 180, // Obvyklá cena = medián prodejní ceny za toto období
  verdictMinDays: 14, // S kratší historií se obvyklá cena ani přeškrtnutá cena nehodnotí
  // Jak dlouho po posledním potvrzení (s) cenu ze záznamu historie ještě známe (getEntryEnd). Hlídaný produkt se
  // potvrzuje každou hodinu nebo denně, produkt z procházení jen při návštěvě – delší mezera do dalšího záznamu
  // je díra v pozorování, ne známá cena
  priceGapDays: 2,
  saleBridgeDays: 7, // Díra v pozorování do této délky akci nerozdělí na dvě (getSaleRuns)
  // Stránka „Moje objednávky“ (stejná cesta na alza.cz, .sk i .hu) – odkaz u koupeného zboží v přehledu změn
  ordersPath: "/my-account/orders.htm",
  purchaseReturnDays: 14, // Hlídání po nákupu: zákonná lhůta pro vrácení zboží koupeného na internetu (od objednávky – opatrně)
  // Lhůta pro vrácení v nastavení (volba purchaseReturnDays): 14 = zákonná, 30 = Alza Premium, jinak vlastní v tomto rozsahu
  purchaseReturnPresets: [14, 30],
  purchaseReturnRange: { min: 1, max: 90 },
  emptyListSettleMs: 4000, // Prázdný seznam na stránce: po této době bez položek a s „(0)“ v záložce je opravdu prázdný
  purchaseReferenceLateDays: 3, // Historie začínající později po nákupu už cenu z doby nákupu neurčuje (getPurchaseReferencePrice)
  purchaseSyncHours: 6, // Objednávky se načítají celé nejvýš jednou za tuto dobu
  purchaseProbeMinutes: 10, // Mezitím jen seznam aktivních objednávek – nová objednávka se načte hned (purchases.js)
  // Trezor kódů a přehled cashbacků (mergePrices): jen posun seenAt se zapisuje nejvýš jednou za tuto dobu
  registrySeenRefreshMs: 60 * 60 * 1000,
  codeSeenDays: 30, // Kód v trezoru, který jsme tak dlouho neviděli, se maže (nejspíš už neplatí)
  // Připomínka cashbacku: cashback viděný na detailu (storageKeys.cashbacks) se k nákupu přiřadí, když platil kolem
  // data nákupu – naposledy viděný nejvýš cashbackMatchDays před nákupem, poprvé nejpozději cashbackLateDays po něm
  cashbackMatchDays: 7,
  cashbackLateDays: 2,
  cashbackSeenDays: 60, // Starší záznamy o cashbacku z detailu se mažou
  cashbackSoonDays: 7, // Druhé upozornění tolik dní před koncem registrace
  cashbackKeepDays: 120, // Připomínka bez známé lhůty registrace se po této době od nákupu smaže
  cashbackTermsTries: 3, // Pokusy o načtení podmínek akce (lhůty registrace)
  cashbackTermsMaxAgeMs: 24 * 60 * 60 * 1000, // Termíny akce (storageKeys.cashbackTerms) se načtou znovu nejvýš jednou denně
  cashbackTermsRetryMs: 60 * 60 * 1000, // … po nepovedeném načtení za hodinu
  cashbackTermsKeepDays: 30, // Nepoužívané termíny akcí se mažou
  cashbackTermsVersion: 4, // Verze čtení termínů (readCashbackTerms) – po změně se uložené termíny načtou znovu
  verdictTolerancePercent: 3, // Odchylka od obvyklé ceny, která je ještě „obvyklá“
  saleCycleMinSales: 3, // Rytmus akcí až od tolika akcí se známým začátkem
  saleCycleMaxVariation: 0.5, // Rozptyl odstupů akcí (směrodatná odchylka / průměr), do kterého je rytmus pravidelný
  saleCycleWaitDays: 21, // „Vyplatí se počkat“, když se další akce čeká do tolika dní
  saleCycleMinDepth: 0.05, // … a bývá aspoň o tolik pod obvyklou cenou
  strikethroughStaleDays: 90, // Přeškrtnutá cena, která naposledy platila dřív, je podezřelá
  publicPriceTypes: ["original", "special", "blackfriday"], // Ceny pro všechny – bez členství, benefitů, kódů a cashbacku
  errorLogMaxEntries: 200, // Starší chyby se zahazují
  staleDataDays: 90, // Nehlídaný produkt bez kontroly i otevření déle než tohle se navrhne ke smazání
  staleBrowsedDays: 365, // …a produkt uložený při procházení (výpis, detail) – jeho historie má cenu i po delší době
  // Návrh čistky se ukazuje, jen když je navržených víc, než kolik jich bylo při „Skrýt“ (hiddenCount)
  isCleanupShown: (cleanup) => cleanup?.count > (cleanup?.hiddenCount ?? 0),
  vatCheckMaxAgeMs: 60 * 60 * 1000, // Ověření DPH z jiné stránky platí pro stránku bez znaku DPH (homepage) tak dlouho
  vatCheckRefreshMs: 10 * 60 * 1000, // Stejný výsledek ověření DPH se zapisuje nejvýš jednou za tuto dobu
  vatCompareMaxAgeDays: 7, // Pro porovnání cen s historií (stránka bez znaku DPH) jen nedávno uložené ceny
  voucherSoonDays: 7, // Peněženka poukazů: první připomínka tolik dní před koncem platnosti, druhá poslední den
  voucherAppliedRefreshMs: 60 * 60 * 1000, // „Uplatněný v košíku“ se zapisuje nejvýš jednou za tuto dobu
  voucherUseWindowDays: 3, // Objednávka s poukazem nejvýš tolik dní po jeho uplatnění v košíku (označení „použitý“)

  // Klíče ve storage sdílené content scriptem, službou na pozadí, popupem a nastavením
  storageKeys: {
    cleanups: "alzaCleanups", // Jednorázové opravy uložených dat, které už proběhly: { "<název>": čas }
    watchLists: "alzaWatchLists",
    targets: "alzaTargets", // { "<doména>_<id>": { price, below, url, domain, name, image, since, unit?, packCount? } }
    watchProducts: "alzaWatchProducts", // Hlídané produkty mimo seznamy: { "<doména>_<id>": { url, domain, name, image, since } }
    settings: "alzaSettings",
    watchState: "alzaWatchState", // Stav posledního běhu kontroly na pozadí (popup, číslo na ikoně)
    watchLog: "alzaWatchLog", // Log běhů kontroly
    errorLog: "alzaErrorLog", // Chyby ze všech částí rozšíření – pro diagnostiku (Nastavení → Obecné → Diagnostika)
    cleanup: "alzaCleanup", // Návrh čistky pro modré číslo na ikoně a popup: { count, at, checkedAt, hiddenCount }
    // Produkty uložené při procházení (výpisy kategorií a vyhledávání, detail): { "<doména>_<id>": { url, domain, name, image, seenAt } }
    // – adresa a název pro přehled uložených dat, delší lhůta čistky
    browsed: "alzaBrowsed",
    // Trezor slevových kódů (popup): { "<doména>_<id>": { code, price, url, domain, since, seenAt } } – z každého uložení
    // záznamu ceny se slevovým kódem (AlzaStore.mergePrices, AlzaCore.updateCodeRegistry)
    codes: "alzaCodes",
    // Hlídání po nákupu: koupené zboží z „Moje objednávky“ ve lhůtě pro vrácení (purchases.js → kontrola na pozadí):
    // { "<doména>_<id>": { url, domain, name, image, price, count, boughtAt, returnUntil, notifiedPrice? } }
    purchases: "alzaPurchases",
    // Načtení objednávek: { "<doména>": čas úplného načtení, "<doména>:probe": čas kontroly, "<doména>:mark": otisk
    // aktivních objednávek, "<doména>:fails": neúplná načtení za sebou, "<doména>:account": otisk účtu (4 hex znaky),
    // "<doména>:accountAt": kdy byl otisk naposledy potvrzen, "<doména>:accountBy": kdo ho potvrdil ("bg" = kontrola
    // na pozadí, "page" = stránka Alzy), "<doména>:otherProbe": kdy stránka Alzy naposledy ukázala jiný účet,
    // salt: sůl otisků účtu (i pro Moje nákupy) } – AlzaOrders v shared/orders.js
    purchasesSync: "alzaPurchasesSync",
    // Cashback viděný na detailu produktu (AlzaStore.mergePrices, AlzaCore.updateCashbackRegistry):
    // { "<doména>_<id>": { terms, title, price, refund, domain, since, seenAt } } – terms = stránka akce na Alze
    cashbacks: "alzaCashbacks",
    // Připomínky registrace cashbacku u koupeného zboží (background.js updateCashbackReminders, popup):
    // { "<doména>_<id>": { url, domain, name, image, terms, title, refund, boughtAt, registerFrom, registerUntil,
    //   termsRead, termsTries, notifiedOpen, notifiedSoon, done } }
    cashbackReminders: "alzaCashbackReminders",
    // Termíny akcí s cashbackem ze stránek akcí (background.js getCashbackTerms – tooltip cashbacku, detail,
    // připomínky): { "<adresa akce>|<název akce>": { ok, fetchedAt, purchaseEnds, registerEnds, registerDays, waitDays } }
    cashbackTerms: "alzaCashbackTerms",
    // Poslední ověření, jestli jsou ceny s DPH (výpis, detail, kontrola na pozadí): { "<doména>": { withVat, at } }
    // – stránka bez znaku DPH (homepage) ho převezme, když ceny nemá s čím porovnat
    vatCheck: "alzaVatCheck",
    // Moje nákupy – všechno koupené z archivu objednávek (volba ownedItems; AlzaOwned v shared/orders.js):
    // { "<doména>_<id>": { url, domain, name, image, brand, cat: [..], buys: [{ t, n, o, p?, claim?, ret?, rma?, biz?, w?, at?, dv?, notified? }] } }
    // – buys = nákupy (t čas objednávky, n kusů, o číslo objednávky; z detailu objednávky p cena kusu, claim lze
    // reklamovat, ret vráceno, rma reklamováno, biz firemní nákup, at čas načtení detailu, dv verze čtení; w = měsíce záruky
    // z detailu produktu – getDocumentWarranty; notified = připomínka konce záruky odeslána)
    owned: "alzaOwned",
    // Objednávky s koupeným zbožím: { "<doména>": { "<číslo>": [čas, částka, místo doručení?] } } – přehled výdajů. Místo
    // doručení (název z detailu objednávky; "" = Alza ho neuvádí, chybí = detail se zatím nečetl) pro přehled roku
    ownedOrders: "alzaOwnedOrders",
    // Načítání archivu: { "<doména>": { at (poslední načtení), offset (kam došlo první načtení), done (archiv načten celý), total,
    // fails: { "<číslo objednávky>": počet nepovedených načtení detailu }, account: otisk účtu, kterému nákupy domény patří } }
    ownedSync: "alzaOwnedSync",
    // Moje nákupy jiných účtů Alzy, které se v tomto profilu vystřídaly (operace switchOwnedAccount ve store.js):
    // { "<doména>:<otisk účtu>": { owned, orders, sync, at (kdy se odložily) } } – po návratu k účtu se jeho nákupy vrátí
    // bez nového stahování. Číslo účtu se neukládá, jen otisk (AlzaOrders.accountTag)
    ownedAccounts: "alzaOwnedAccounts",
    // Novinky po aktualizaci (průvodce #news, popup): { seen: "<verze>" } – nejnovější vydání, jehož novinky uživatel viděl
    news: "alzaNews",
    // Peněženka poukazů – vlastní slevové kódy a dárkové poukazy, které uživatel dostal (nastavení „Kódy a poukazy“,
    // nabídka v košíku – content/basket-vouchers.js): { "<id>": { code, domain, kind: "amount" | "percent", value,
    //   minOrder?, until? (konec posledního dne platnosti), note?, addedAt, applied? (naposledy viděn uplatněný v košíku),
    //   usedAt?, usedOrder? (číslo objednávky), notifiedSoon?, notifiedLast? } }
    vouchers: "alzaVouchers",
    // Poznámky k produktům (karta na detailu, dlaždice ve výpisech – listing-memory.js): { "<doména>_<id>": { text, url, domain, name, at } }
    notes: "alzaNotes",
    // Skryté produkty ve výpisech (listing-memory.js): { "<doména>_<id>": { url, domain, name, at } }
    hidden: "alzaHidden",
    // Skryté značky ve výpisech: { "<značka malými>": { name, at } } – AlzaCore.getBrandFromName
    hiddenBrands: "alzaHiddenBrands",
    // Spotřeba ze stránky produktu pro cenu provozu ve výpisech (televize, monitory – dlaždice ji nemá):
    // { "<doména>_<id>": { kwh, per, at } | { none: true, at } } – plní detail produktu a „Spočítat provoz“ (category.js)
    energy: "alzaEnergy",
    // Ručně zadaná kapacita nebo spotřeba pro cenu za jednotku (štítek ve výpisu, karta detailu – unit-editor.js):
    // { "<doména>_<id>": { amount, unit: "mAh" | "Ah" | "Wh" | "TB" | "GB" | "kWh", voltage?, url, domain, name, at } }
    // – AlzaCore.getUnitOverrideValue; kWh = spotřeba za rok
    unitOverrides: "alzaUnitOverrides",
    // Deník nákupů pro AllyZap Extra (Rok s AllyZap, měsíční souhrn) – jen v prohlížeči, po účtech Alzy (otisk účtu
    // z purchasesSync, "" = neznámý). AlzaStore.ops.recordJournal; vypíná volba journal:
    // { v: 1, opened: { "<účet>|<doména>_<id>": čas prvního otevření detailu }, carts: [[čas, účet, doména, [id…]]],
    //   notes: [[čas, účet, druh, "<doména>_<id>", cena před, cena po]] (druh drop | target | purchase – co kontrola
    //   na pozadí ohlásila), clicks: [[čas, "<doména>_<id>"]] (klik na notifikaci) }
    journal: "alzaJournal",
    // Stav AllyZap Extra: { monthShown: "RRRR-MM" (měsíční souhrn už ukázaný), monthCard: "RRRR-MM" | null (karta
    // souhrnu v popupu do zavření), installedAt (čas nové instalace – upoutávka až po extraTeaser.graceDays),
    // teaserUntil (upoutávka skrytá „Teď ne“ do tohoto času) }
    extraState: "alzaExtraState",
    // Rozpočty nákupních seznamů (AllyZap Extra – lišta seznamu): { "<doména>_<číslo seznamu>": { amount, at } }
    listBudgets: "alzaListBudgets",
    // Návštěvy Alzy přes odkaz jiného partnera (?IDP= s cizím číslem – AlzaExtra.recordPartnerVisit): { "<doména>": čas }
    // – partnerský kód AllyZap se pak na doméně po AlzaExtra.affiliate.respectHours nepřidá. Číslo partnera se neukládá
    partnerVisits: "alzaPartnerVisits",
    // Náhled AllyZap Extra pro autora: true jen ve vývojové verzi (rozbalené rozšíření v Chrome/Edge, dočasný doplněk ve
    // Firefoxu – management.getSelf installType "development"); jinde ho služba na pozadí smaže (background.js
    // syncExtraPreview). Čte ho getSettings → AlzaExtra.applyPreview
    extraPreview: "alzaExtraPreview",
  },

  // Deník nákupů: jak dlouho a kolik záznamů (AlzaStore.ops.recordJournal)
  journalKeepDays: 400,
  journalLimits: { opened: 6000, carts: 500, notes: 2000, clicks: 2000 },
  journalCartMergeMs: 30 * 60 * 1000, // Stejný košík znovu do této doby = jen nový čas, ne nový záznam

  // Klíče po produktech: "<prefix><doména>_<číslo produktu>" (getProductKey). Historie: [{ t, s, p, a, n? }],
  // záznam ceny: { <typ>: cena, …metaKeys } – poslední načtené ceny, min/max, šipka změny (mergePriceRecord).
  // legacyPrices = dřívější jeden objekt na doménu { url: záznam } (migrace v AlzaStore, import starých záloh)
  storagePrefixes: { history: "alzaHistory_", price: "alzaPrice_", legacyPrices: "alzaPrices_" },

  // Nastavení notifikací (stránka nastavení). Na log v popupu nemají vliv – ten ukazuje všechny změny
  defaultSettings: {
    notifyDrops: true,
    minDropPercent: 0, // Zlevnění menší než toto procento se neohlásí
    notifyNewPrices: true, // Nový typ ceny – akce, slevový kód, cashback…
    notifyAvailability: "all", // all = každá změna, inStock = jen naskladnění, off = vůbec
    quietHours: false, // V tichých hodinách se notifikace odloží a odejdou po jejich konci (alarm alzaQuietEnd)
    quietFrom: "22:00",
    quietTo: "07:00",
    checkSchedule: "1h", // Jak často kontrolovat na pozadí: 1h / 3h / 6h / 12h / daily (jednou denně v checkTime)
    checkTime: "08:00",
    categoryUnitPrice: true, // Skutečná cena za jednotku a řazení podle ní ve výpisech kategorií (category.js)
    categoryDiscountFilter: true, // Filtr „Sleva aspoň X %“ / „Typ ceny“ v liště výpisů kategorií a % u Super ceny (category.js)
    // Cena provozu lednic, praček a sušiček ve výpisech (category.js): spotřeba z popisku × cena elektřiny × roky
    energyCost: true,
    energyPriceCZK: 6, // Cena elektřiny za kWh včetně distribuce – orientační výchozí hodnoty, uživatel zadá svou
    energyPriceEUR: 0.2,
    energyPriceHUF: 70,
    energyYears: 10, // Na kolik let provozu se počítá
    energyCyclesPerWeek: 4, // Praní / sušení týdně (spotřeba praček a sušiček je na 100 cyklů)
    energyHoursPerDay: 4, // Hodin denně u televizí a monitorů (spotřeba je na 1000 hodin; jen detail produktu)
    watchPurchases: true, // Hlídání po nákupu – načítání „Moje objednávky“ (purchases.js) a upozornění na zlevnění ve lhůtě pro vrácení
    purchaseReturnDays: 14, // Lhůta pro vrácení u hlídání po nákupu ve dnech (Alza Premium: 30) – getPurchaseReturnDays
    remindCashback: true, // Připomínka registrace cashbacku u koupeného zboží (potřebuje watchPurchases – objednávky)
    ownedItems: false, // Moje nákupy: načíst z archivu objednávek všechno koupené (záložka v nastavení, štítek na detailu) – zapíná uživatel
    remindWarranty: true, // Připomenout konec záruky u dražšího zboží (potřebuje ownedItems)
    remindVouchers: true, // Připomenout poukaz z peněženky před koncem platnosti (storageKeys.vouchers)
    monthlyBudget: 0, // Měsíční rozpočet na hlavní Alze v její měně (0 = vypnuto) – stav v košíku z výdajů v Mých nákupech
    saveBrowsing: true, // Ukládat ceny produktů viděných při procházení – výpisy (browsing.js) i detail
    uiLanguage: "auto", // Jazyk popupu a nápovědy: auto = podle prohlížeče, jinak cs / sk / hu / en
    primaryDomain: "auto", // Hlavní Alza (průvodce – ověření přihlášení a DPH, odkazy): auto = podle jazyka, jinak alza_cz / alza_sk / alza_hu
    // AllyZap Extra (src/shared/extra.js): partnerské odkazy Alzy u kliků v popupu a notifikacích – zapíná jen uživatel
    extraEnabled: false,
    extraTheme: "navy", // Motiv rozšíření (AlzaExtra.themes) – jen s Extra
    extraIcon: "default", // Ikona na liště (AlzaExtra.icons) – jen s Extra
    darkAlza: "off", // Tmavá Alza (css/dark-alza.css) – jen s Extra: off | on | auto (podle vzhledu rozšíření; AlzaExtra.darkAlzaMode)
    uiTheme: "system", // Vzhled stránek rozšíření: system | light | dark (src/shared/ui-theme.js) – zdarma pro všechny
    monthlySummary: true, // Měsíční souhrn 1. den v měsíci – jen s Extra
    journal: true, // Deník nákupů (storageKeys.journal) – podklad pro Rok s AllyZap a měsíční souhrn; jen v prohlížeči
  },

  // Novinky pro uživatele po vydáních, nejnovější první. version = verze vydání v obchodech (při vydání přepsat na
  // skutečnou – docs/vydani.md), settings = nové volby: průvodce (#news) je ukáže zeleně a po aktualizaci se sám
  // otevře jen u vydání s novou volbou; jinak jen značka Novinky v popupu. Odrážky jsou v RELEASE_NEWS
  // (src/welcome/welcome-texts.js); úplnost hlídá tests/welcome.test.js
  releases: [
    { version: "2026.12.21", settings: [] }, // verze = den vydání – při buildu v jiný den přepsat (i v RELEASE_NEWS)
    { version: "2026.12.20", settings: ["journal"] },
    { version: "2026.12.3", settings: [] },
    { version: "2026.11.16", settings: ["remindVouchers"] },
    { version: "2026.11.12", settings: ["ownedItems", "remindWarranty", "energyCost"] },
  ],

  // Porovnání verzí "RRRR.M.D(.N)" po číslech: záporné = a je starší. Chybějící část je 0 (2026.11.12 < 2026.11.12.1)
  compareVersions(a, b) {
    const parts = (version) => String(version || "0").split(".").map((part) => Number.parseInt(part, 10) || 0);
    const [left, right] = [parts(a), parts(b)];
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
      const difference = (left[i] || 0) - (right[i] || 0);
      if (difference) return difference;
    }
    return 0;
  },

  // Vydání novější než since a ne novější než nainstalovaná verze (since chybí = žádná)
  getReleaseNews(since, current) {
    if (!since) return [];
    return this.releases.filter(({ version }) => this.compareVersions(version, since) > 0 && this.compareVersions(version, current) <= 0);
  },

  // Klíče záznamu ceny, které nejsou cenou
  // packCount = počet kusů v balení z detailu produktu (cena za kus v seznamu)
  // quantityTiers = množstevní slevy [[od, do, cena za kus], …] z detailu produktu (součet v seznamu)
  metaKeys: ["lastUpdated", "listId", "minPrice", "maxPrice", "maxLowestPrice", "oldLowestPrice", "newLowestPrice", "noPrice", "url", "packCount", "quantityTiers", "conditions", "warranty", "vatRate"],
  laterRefundTypes: ["cashback", "scrappage"], // Peníze se vrací až po nákupu (cashback výrobce, výkup) – nejsou „k zaplacení“
  ignoredPriceTypes: ["neo"], // NEO pronájmy a další nežádoucí typy cen
  minPlausibleRatio: 0.5, // Do historického minima jen cena aspoň v této výši nejbližší vyšší ceny (getPlausibleLowest)

  availabilityCodes: ["in", "order", "expected", "out", "ended"],

  domains: {
    // vatRate = základní sazba DPH (getVatFromKnownPrices – poznat ceny bez DPH na homepage)
    alza_cz: { origin: "https://www.alza.cz", lang: "cz", currency: "Kč", locale: "cs-CZ", vatRate: 21 },
    alza_sk: { origin: "https://www.alza.sk", lang: "sk", currency: "€", locale: "sk-SK", vatRate: 23 },
    // cs-CZ záměrně: hu-HU nepíše u čtyřmístných čísel oddělovač tisíců ("1299 Ft" místo "1 299 Ft")
    alza_hu: { origin: "https://www.alza.hu", lang: "hu", currency: "Ft", locale: "cs-CZ", vatRate: 27 },
  },

  // Sazby DPH domény (základní první) – sazba produktu se z poměru cen s DPH a bez DPH přichytí na nejbližší
  // (getDocumentVatRate). 0 = zboží bez DPH (na alza.cz knihy – stránka pak vedlejší cenu „bez DPH“ nemá)
  vatRates: { alza_cz: [21, 12, 0], alza_sk: [23, 19, 5], alza_hu: [27, 18, 5] },

  // Srovnávače cen pro odkazy na detailu produktu ({q} = název produktu) – odkaz do nové záložky.
  // Ikona = favicona načítaná živě z webu srovnávače (loga se do rozšíření nebalí); když se nenačte, ukáže se název
  comparators: {
    alza_cz: [
      {
        id: "heureka",
        name: "Heureka.cz",
        url: "https://www.heureka.cz/?h%5Bfraze%5D={q}",
        icon: "https://cdn.heureka.group/fe/hasty-images/latest/brand/heureka-cz/icons/favicon-32x32.png",
      },
      { id: "zbozi", name: "Zboží.cz", url: "https://www.zbozi.cz/hledej/?q={q}", icon: "https://www.zbozi.cz/img/favicon/apple-touch-icon-57x57.png" },
    ],
    alza_sk: [
      {
        id: "heureka",
        name: "Heureka.sk",
        url: "https://www.heureka.sk/?h%5Bfraze%5D={q}",
        icon: "https://cdn.heureka.group/fe/hasty-images/latest/brand/heureka-sk/icons/favicon-32x32.png",
      },
    ],
    alza_hu: [{ id: "arukereso", name: "Árukereső", url: "https://www.arukereso.hu/CategorySearch.php?st={q}", icon: "https://static.arukereso.hu/hu/favicon/favicon-32x32.png" }],
  },

  // Štítek na horní hraně lišt nad nákupním seznamem a výpisem kategorie (logo + „AllyZap“) – lišta vypadá jako
  // box Alzy, ale je jasné, že je z rozšíření. Logo je v css/main.css (data URI, bez web_accessible_resources)
  createToolbarLogo(doc) {
    const logo = doc.createElement("span");
    logo.className = "alza-price-tracker-toolbar-logo";
    logo.title = "AllyZap";
    logo.textContent = "AllyZap";
    return logo;
  },

  getComparatorLinks(domainKey, productName) {
    const query = productName?.replace(/\s+/g, " ").trim();
    if (!query) return [];
    return (this.comparators[domainKey] || []).map(({ url, ...comparator }) => ({ ...comparator, url: url.replace("{q}", encodeURIComponent(query)) }));
  },

  // Texty sdílené s content scriptem (ten je přebírá do svých překladů) a texty notifikací
  texts: {
    cz: {
      onOrder: "Na objednávku",
      currentlyUnavailable: "Momentálně nedostupné",
      notAvailable: "Nedostupné",
      expected: "Očekáváme",
      inStock: "Skladem",
      inTransit: "Na cestě",
      saleEnded: "Prodej skončil",
      type_original: "Původní cena",
      type_special: "Akční cena",
      type_discount: "Slevový kód",
      type_scrappage: "Výkup",
      type_cashback: "Cashback",
      priceWith_cashback: "{0} s cashbackem",
      priceWith_scrappage: "{0} s výkupem",
      type_applus: "AlzaPlus+",
      type_benefit: "Benefit",
      type_b2b: "B2B",
      type_blackfriday: "Black Friday",
      pieceUnit: "ks",
      notifyPriceDrop: "{0}: {1} → {2} (-{3}, -{4} %)",
      notifyPriceRise: "{0}: {1} → {2} (+{3}, +{4} %)",
      notifyNewPrice: "Nově {0}: {1}",
      notifyNewCode: "Nový slevový kód {0}: {1}",
      notifyPurchaseDrop: "Koupili jste za {0}, teď stojí {1}. Vrátit a koupit znovu ho můžete nejméně do {2}.",
      purchaseOrdersLink: "Objednávky", // Odkaz u změny koupeného zboží (popup) – stránka Moje objednávky
      notifyCashbackOpen: "Cashback až {0}: nákup zaregistrujte u výrobce do {1}. Kliknutím otevřete podmínky akce.",
      notifyCashbackOpenNoAmount: "Cashback: nákup zaregistrujte u výrobce do {0}. Kliknutím otevřete podmínky akce.",
      notifyCashbackOpenNoDate: "Cashback až {0}: nezapomeňte nákup zaregistrovat u výrobce – lhůtu najdete v podmínkách akce (po kliknutí).",
      notifyCashbackSoon: "Registrace cashbacku až {0} končí {1} – máte nákup zaregistrovaný?",
      notifyWarrantyEnding: "Záruka končí kolem {0} (koupeno {1}). Vyzkoušejte, jestli vše funguje, dokud jde zboží reklamovat.",
      notifyMonthTitle: "{0} s AllyZap: ušetřeno {1}",
      notifyMonthTitleNone: "{0} s AllyZap",
      notifyMonthText: "Objednávek: {0} · ohlášených zlevnění: {1}. Souhrn najdete v okně rozšíření.",
      notifyVoucherTitle: "Poukaz {0} ({1})",
      notifyVoucherSoon: "Platí do {0} – zbývá {1}. Kliknutím otevřete košík, poukaz v něm nabídneme k vložení.",
      notifyVoucherLast: "Platí jen do {0}! Kliknutím otevřete košík, poukaz v něm nabídneme k vložení.",
      notifyAvailability: "{0} → {1}",
      notifyTargetReached: "Cílová cena {0} – nyní {1}",
      suspiciousGap: "{0} {1} je pod polovinou další ceny {2} – možná chyba načtení, ověřte na Alze",
      suspiciousJump: "{0} {1} je pod polovinou obvyklé ceny {2} – možná chyba načtení, ověřte na Alze",
      notifySummaryTitle: "Změny na Alze: {0}",
      notifyProblemTitle: "Hlídání cen: kontrola selhala ({0})",
      notifyProblemNoData: "Na stránce nebyla nalezena cena ani dostupnost – Alza možná změnila web",
      notifyProblemNoAvailability: "Nenalezena dostupnost – Alza možná změnila web",
      notifyProblemNotProduct: "Stránka nevypadá jako detail produktu (přihlášení, captcha?)",
      notifyProblemFetch: "Stránku se nepodařilo načíst ({0})",
      // Důvody selhání načtení (localizeError) – do logu běhu a do závorky notifyProblemFetch
      errorOffsite: "adresa mimo Alzu",
      errorRedirected: "přesměrováno mimo Alzu",
      errorNotJson: "odpověď není JSON (nepřihlášen?)",
      errorUnexpected: "neočekávaná odpověď",
      errorOrders: "objednávky se nepodařilo načíst",
      errorNotLoggedIn: "nejste na Alze přihlášeni",
      errorBadOrder: "neplatná objednávka",
      errorArchive: "archiv objednávek má neznámý tvar",
      errorOrderDetail: "detail objednávky má neznámý tvar",
      errorTimeout: "vypršel čas",
      notifyProblemNotLogged: "Nejste přihlášeni na Alze – ceny se neukládají, kontrola přerušena",
      notifyProblemLoginUnknown: "Nepodařilo se ověřit přihlášení – Alza možná změnila web, kontrola přerušena",
      notifyProblemWithoutVat: "Zobrazujete ceny bez DPH – ceny se neukládají. Vypněte „Zobrazovat ceny bez DPH“",
      notifyProblemVatUnknown: "Nepodařilo se ověřit, že ceny jsou s DPH – Alza možná změnila web, ceny se neukládají",
      grossPriceFailed: "Alza ukazuje ceny bez DPH a ceny s DPH se nepodařilo zjistit – ceny se neukládají",
      badgeCleanup: "{0} – staré produkty navržené ke smazání: {1}",
    },
    sk: {
      onOrder: "Na objednávku",
      currentlyUnavailable: "Momentálne nedostupné",
      notAvailable: "Nedostupné",
      expected: "Očakávame",
      inStock: "Skladom",
      inTransit: "Na ceste",
      saleEnded: "Predaj skončil",
      type_original: "Pôvodná cena",
      type_special: "Akciová cena",
      type_discount: "Zľavový kód",
      type_scrappage: "Výkup",
      type_cashback: "Cashback",
      priceWith_cashback: "{0} s cashbackom",
      priceWith_scrappage: "{0} s výkupom",
      type_applus: "AlzaPlus+",
      type_benefit: "Benefit",
      type_b2b: "B2B",
      type_blackfriday: "Black Friday",
      pieceUnit: "ks",
      notifyPriceDrop: "{0}: {1} → {2} (-{3}, -{4} %)",
      notifyPriceRise: "{0}: {1} → {2} (+{3}, +{4} %)",
      notifyNewPrice: "Novo {0}: {1}",
      notifyNewCode: "Nový zľavový kód {0}: {1}",
      notifyPurchaseDrop: "Kúpili ste za {0}, teraz stojí {1}. Vrátiť a kúpiť znova ho môžete najmenej do {2}.",
      purchaseOrdersLink: "Objednávky", // Odkaz u změny koupeného zboží (popup) – stránka Moje objednávky
      notifyCashbackOpen: "Cashback až {0}: nákup zaregistrujte u výrobcu do {1}. Kliknutím otvoríte podmienky akcie.",
      notifyCashbackOpenNoAmount: "Cashback: nákup zaregistrujte u výrobcu do {0}. Kliknutím otvoríte podmienky akcie.",
      notifyCashbackOpenNoDate: "Cashback až {0}: nezabudnite nákup zaregistrovať u výrobcu – lehotu nájdete v podmienkach akcie (po kliknutí).",
      notifyCashbackSoon: "Registrácia cashbacku až {0} končí {1} – máte nákup zaregistrovaný?",
      notifyWarrantyEnding: "Záruka končí okolo {0} (kúpené {1}). Vyskúšajte, či všetko funguje, kým sa dá tovar reklamovať.",
      notifyMonthTitle: "{0} s AllyZap: ušetrené {1}",
      notifyMonthTitleNone: "{0} s AllyZap",
      notifyMonthText: "Objednávok: {0} · ohlásených zlacnení: {1}. Súhrn nájdete v okne rozšírenia.",
      notifyVoucherTitle: "Poukaz {0} ({1})",
      notifyVoucherSoon: "Platí do {0} – zostáva {1}. Kliknutím otvoríte košík, poukaz v ňom ponúkneme na vloženie.",
      notifyVoucherLast: "Platí už len do {0}! Kliknutím otvoríte košík, poukaz v ňom ponúkneme na vloženie.",
      notifyAvailability: "{0} → {1}",
      notifyTargetReached: "Cieľová cena {0} – teraz {1}",
      suspiciousGap: "{0} {1} je pod polovicou ďalšej ceny {2} – možno chyba načítania, overte na Alze",
      suspiciousJump: "{0} {1} je pod polovicou obvyklej ceny {2} – možno chyba načítania, overte na Alze",
      notifySummaryTitle: "Zmeny na Alze: {0}",
      notifyProblemTitle: "Sledovanie cien: kontrola zlyhala ({0})",
      notifyProblemNoData: "Na stránke sa nenašla cena ani dostupnosť – Alza možno zmenila web",
      notifyProblemNoAvailability: "Nenájdená dostupnosť – Alza možno zmenila web",
      notifyProblemNotProduct: "Stránka nevyzerá ako detail produktu (prihlásenie, captcha?)",
      notifyProblemFetch: "Stránku sa nepodarilo načítať ({0})",
      errorOffsite: "adresa mimo Alzy",
      errorRedirected: "presmerované mimo Alzy",
      errorNotJson: "odpoveď nie je JSON (neprihlásený?)",
      errorUnexpected: "neočakávaná odpoveď",
      errorOrders: "objednávky sa nepodarilo načítať",
      errorNotLoggedIn: "nie ste na Alze prihlásení",
      errorBadOrder: "neplatná objednávka",
      errorArchive: "archív objednávok má neznámy tvar",
      errorOrderDetail: "detail objednávky má neznámy tvar",
      errorTimeout: "vypršal čas",
      notifyProblemNotLogged: "Nie ste prihlásený na Alze – ceny sa neukladajú, kontrola prerušená",
      notifyProblemLoginUnknown: "Nepodarilo sa overiť prihlásenie – Alza možno zmenila web, kontrola prerušená",
      notifyProblemWithoutVat: "Zobrazujete ceny bez DPH – ceny sa neukladajú. Vypnite „Zobrazovať ceny bez DPH“",
      notifyProblemVatUnknown: "Nepodarilo sa overiť, že ceny sú s DPH – Alza možno zmenila web, ceny sa neukladajú",
      grossPriceFailed: "Alza ukazuje ceny bez DPH a ceny s DPH sa nepodarilo zistiť – ceny sa neukladajú",
      badgeCleanup: "{0} – staré produkty navrhnuté na zmazanie: {1}",
    },
    hu: {
      onOrder: "Rendelésre",
      currentlyUnavailable: "Pillanatnyilag nem elérhető",
      notAvailable: "Nem elérhető",
      expected: "Várható",
      inStock: "Raktáron",
      inTransit: "Úton",
      saleEnded: "Az értékesítés befejeződött",
      type_original: "Eredeti ár",
      type_special: "Akciós ár",
      type_discount: "Kuponkód",
      type_scrappage: "Beszámítás",
      type_cashback: "Cashback",
      priceWith_cashback: "{0} cashbackkel",
      priceWith_scrappage: "{0} beszámítással",
      type_applus: "AlzaPlus+",
      type_benefit: "Benefit",
      type_b2b: "B2B",
      type_blackfriday: "Black Friday",
      pieceUnit: "db",
      notifyPriceDrop: "{0}: {1} → {2} (-{3}, -{4} %)",
      notifyPriceRise: "{0}: {1} → {2} (+{3}, +{4} %)",
      notifyNewPrice: "Új {0}: {1}",
      notifyNewCode: "Új kuponkód: {0} – {1}",
      notifyPurchaseDrop: "{0}-ért vásárolta, most {1}. Legalább {2}-ig visszaküldheti és újra megveheti.",
      purchaseOrdersLink: "Rendelések", // Odkaz u změny koupeného zboží (popup) – stránka Moje objednávky
      notifyCashbackOpen: "Akár {0} cashback: regisztrálja a vásárlást a gyártónál, határidő: {1}. Kattintson az akció feltételeiért.",
      notifyCashbackOpenNoAmount: "Cashback: regisztrálja a vásárlást a gyártónál, határidő: {0}. Kattintson az akció feltételeiért.",
      notifyCashbackOpenNoDate: "Akár {0} cashback: ne felejtse el regisztrálni a vásárlást a gyártónál – a határidő az akció feltételeiben van (kattintásra).",
      notifyCashbackSoon: "Akár {0} cashback: a regisztráció határideje {1} – regisztrálta már a vásárlást?",
      notifyWarrantyEnding: "A jótállás {0} körül lejár (vásárlás: {1}). Próbálja ki, hogy minden működik-e, amíg még reklamálható.",
      notifyMonthTitle: "{0} az AllyZappal: {1} megtakarítás",
      notifyMonthTitleNone: "{0} az AllyZappal",
      notifyMonthText: "Rendelések: {0} · jelzett árcsökkenések: {1}. Az összefoglaló a bővítmény ablakában.",
      notifyVoucherTitle: "Kupon: {0} ({1})",
      notifyVoucherSoon: "{0}-ig érvényes – még {1}. Kattintson a kosár megnyitásához, ott felajánljuk a beváltását.",
      notifyVoucherLast: "Csak {0}-ig érvényes! Kattintson a kosár megnyitásához, ott felajánljuk a beváltását.",
      notifyAvailability: "{0} → {1}",
      notifyTargetReached: "Célár {0} – most {1}",
      suspiciousGap: "{0} {1} a következő ár ({2}) felénél is kevesebb – lehet, hogy beolvasási hiba, ellenőrizze az Alzán",
      suspiciousJump: "{0} {1} a szokásos ár ({2}) felénél is kevesebb – lehet, hogy beolvasási hiba, ellenőrizze az Alzán",
      notifySummaryTitle: "Változások az Alzán: {0}",
      notifyProblemTitle: "Árfigyelés: sikertelen ellenőrzés ({0})",
      notifyProblemNoData: "Nem található ár és elérhetőség – az Alza talán megváltoztatta az oldalt",
      notifyProblemNoAvailability: "Nem található elérhetőség – az Alza talán megváltoztatta az oldalt",
      notifyProblemNotProduct: "Az oldal nem termékoldal (bejelentkezés, captcha?)",
      notifyProblemFetch: "Az oldal nem tölthető be ({0})",
      errorOffsite: "a cím nem az Alzán van",
      errorRedirected: "átirányítás az Alzán kívülre",
      errorNotJson: "a válasz nem JSON (nincs bejelentkezve?)",
      errorUnexpected: "váratlan válasz",
      errorOrders: "a rendeléseket nem sikerült betölteni",
      errorNotLoggedIn: "nincs bejelentkezve az Alzára",
      errorBadOrder: "érvénytelen rendelés",
      errorArchive: "a rendelések archívuma ismeretlen formátumú",
      errorOrderDetail: "a rendelés részletei ismeretlen formátumúak",
      errorTimeout: "időtúllépés",
      notifyProblemNotLogged: "Nincs bejelentkezve az Alzán – az árak nem kerülnek mentésre, ellenőrzés megszakítva",
      notifyProblemLoginUnknown: "A bejelentkezés nem ellenőrizhető – az Alza talán megváltoztatta az oldalt, ellenőrzés megszakítva",
      notifyProblemWithoutVat: "Az árak ÁFA nélkül jelennek meg – az árak nem kerülnek mentésre",
      notifyProblemVatUnknown: "Nem ellenőrizhető, hogy az árak ÁFÁ-val értendők – az árak nem kerülnek mentésre",
      grossPriceFailed: "Az Alza ÁFA nélküli árakat mutat, a bruttó árakat nem sikerült lekérni – az árak nem kerülnek mentésre",
      badgeCleanup: "{0} – törlésre javasolt régi termékek: {1}",
    },
    en: {
      onOrder: "On order",
      currentlyUnavailable: "Currently unavailable",
      notAvailable: "Unavailable",
      expected: "Expected",
      inStock: "In stock",
      inTransit: "In transit",
      saleEnded: "Sale ended",
      type_original: "Original price",
      type_special: "Sale price",
      type_discount: "Discount code",
      type_scrappage: "Trade-in",
      type_cashback: "Cashback",
      priceWith_cashback: "{0} with cashback",
      priceWith_scrappage: "{0} with trade-in",
      type_applus: "AlzaPlus+",
      type_benefit: "Benefit",
      type_b2b: "B2B",
      type_blackfriday: "Black Friday",
      pieceUnit: "pc",
      notifyPriceDrop: "{0}: {1} → {2} (-{3}, -{4} %)",
      notifyPriceRise: "{0}: {1} → {2} (+{3}, +{4} %)",
      notifyNewPrice: "New {0}: {1}",
      notifyNewCode: "New discount code {0}: {1}",
      notifyPurchaseDrop: "You bought it for {0}, now it costs {1}. You can return it and buy it again at least until {2}.",
      purchaseOrdersLink: "Orders", // Odkaz u změny koupeného zboží (popup) – stránka Moje objednávky
      notifyCashbackOpen: "Cashback up to {0}: register your purchase with the manufacturer by {1}. Click to open the promotion terms.",
      notifyCashbackOpenNoAmount: "Cashback: register your purchase with the manufacturer by {0}. Click to open the promotion terms.",
      notifyCashbackOpenNoDate: "Cashback up to {0}: don't forget to register your purchase with the manufacturer – the deadline is in the promotion terms (click).",
      notifyCashbackSoon: "Cashback up to {0}: registration ends {1} – have you registered your purchase?",
      notifyWarrantyEnding: "The warranty ends around {0} (bought {1}). Check that everything works while you can still make a claim.",
      notifyMonthTitle: "{0} with AllyZap: {1} saved",
      notifyMonthTitleNone: "{0} with AllyZap",
      notifyMonthText: "Orders: {0} · reported price drops: {1}. See the summary in the extension window.",
      notifyVoucherTitle: "Voucher {0} ({1})",
      notifyVoucherSoon: "Valid until {0} – {1} left. Click to open the cart, we will offer to apply it there.",
      notifyVoucherLast: "Valid only until {0}! Click to open the cart, we will offer to apply it there.",
      notifyAvailability: "{0} → {1}",
      notifyTargetReached: "Target price {0} – now {1}",
      suspiciousGap: "{0} {1} is less than half of the next price {2} – possibly a reading error, check on Alza",
      suspiciousJump: "{0} {1} is less than half of the usual price {2} – possibly a reading error, check on Alza",
      notifySummaryTitle: "Changes on Alza: {0}",
      notifyProblemTitle: "Price watch: check failed ({0})",
      notifyProblemNoData: "No price or availability found on the page – Alza may have changed its website",
      notifyProblemNoAvailability: "Availability not found – Alza may have changed its website",
      notifyProblemNotProduct: "The page doesn't look like a product page (login, captcha?)",
      notifyProblemFetch: "The page could not be loaded ({0})",
      errorOffsite: "address outside Alza",
      errorRedirected: "redirected away from Alza",
      errorNotJson: "the response is not JSON (not signed in?)",
      errorUnexpected: "unexpected response",
      errorOrders: "orders could not be loaded",
      errorNotLoggedIn: "you are not signed in to Alza",
      errorBadOrder: "invalid order",
      errorArchive: "the order archive has an unknown format",
      errorOrderDetail: "the order detail has an unknown format",
      errorTimeout: "timed out",
      notifyProblemNotLogged: "You are not logged in to Alza – prices are not saved, check stopped",
      notifyProblemLoginUnknown: "Could not verify that you are logged in – Alza may have changed its website, check stopped",
      notifyProblemWithoutVat: "You are showing prices without VAT – prices are not saved. Turn off showing prices without VAT",
      notifyProblemVatUnknown: "Could not verify that prices include VAT – Alza may have changed its website, prices are not saved",
      grossPriceFailed: "Alza shows prices without VAT and prices with VAT could not be found – prices are not saved",
      badgeCleanup: "{0} – old products suggested for deletion: {1}",
    },
  },

  translate(lang, key, ...params) {
    return this.translateFrom(this.texts, lang, key, params);
  },

  // Důvod selhání načtení v jazyce rozhraní. Kód (product-page.js, background.js, orders.js) ho hlásí česky –
  // do logu běhu a do slovenské / maďarské / anglické notifikace patří přeložený. Neznámý text (HTTP 403…) zůstane
  errorTextKeys: {
    "URL mimo Alzu": "errorOffsite",
    "přesměrováno mimo Alzu": "errorRedirected",
    "odpověď není JSON (nepřihlášen?)": "errorNotJson",
    "neočekávaná odpověď": "errorUnexpected",
    "objednávky se nepodařilo načíst": "errorOrders",
    nepřihlášen: "errorNotLoggedIn",
    "neplatná objednávka": "errorBadOrder",
    "archiv objednávek má neznámý tvar": "errorArchive",
    "detail objednávky má neznámý tvar": "errorOrderDetail",
    timeout: "errorTimeout",
  },

  localizeError(lang, message) {
    const text = String(message ?? "");
    const key = this.errorTextKeys[text];
    return key ? this.translate(lang, key) : text;
  },

  // Text ze slovníku překladů { cz, sk, hu, en } (core, content scripty, popup, nastavení): zvolený jazyk →
  // čeština (zdroj, vždy úplná) → klíč. Jeden způsob dohledání, ať chybějící překlad všude dopadne stejně
  translateFrom(dictionary, lang, key, params = []) {
    return this.fillTemplate(dictionary[lang]?.[key] ?? dictionary.cz?.[key] ?? key, params);
  },

  // Doplní {0}, {1}… v jednom průchodu – "{1}" v názvu produktu se už znovu nenahradí. Funkce místo
  // řetězce – "$&" apod. v názvu produktu nebo chybě se nesmí interpretovat. Jiné hodnoty než text (tvary
  // slov ["den", "dny", "dní"]) vrací beze změny
  fillTemplate(text, params) {
    if (typeof text !== "string") return text;
    return text.replace(/\{(\d+)\}/g, (match, index) => (index < params.length ? String(params[index]) : match));
  },

  // Jen https stránky podporovaných domén Alzy – URL ze storage se stahují s cookies a otevírají
  isAlzaUrl(url) {
    try {
      const { protocol, origin } = new URL(url);
      return protocol === "https:" && Object.values(this.domains).some((domain) => domain.origin === origin);
    } catch {
      return false;
    }
  },

  // Sledovací a partnerské parametry adres (kampaně, reklamy, kód partnera) – v uložených datech nemají co dělat
  // (export, záloha) a s partnerským odkazem by se mísily. Ostatní parametry (dq = varianta produktu) zůstávají
  trackingParam: /^(utm_.*|idp|gclid|gbraid|wbraid|fbclid|msclkid|dclid|yclid|ttclid|twclid|li_fat_id|mc_cid|mc_eid|_ga|_gl)$/i,

  // Adresa Alzy bez sledovacích parametrů; u produktu i bez kotvy (#hodnoceni). Jiné adresy beze změny
  cleanUrl(url) {
    // Nejdřív levné kontroly – volá se na každý text v datech zápisu (cleanStoredUrls), new URL jen u adres Alzy
    if (typeof url !== "string" || !url.startsWith("https://") || !/[?#]/.test(url) || !this.isAlzaUrl(url)) return url;
    try {
      const parsed = new URL(url);
      [...parsed.searchParams.keys()].filter((name) => this.trackingParam.test(name)).forEach((name) => parsed.searchParams.delete(name));
      if (this.getProductId(parsed.pathname + parsed.search)) parsed.hash = "";
      return parsed.href;
    } catch {
      return url;
    }
  },

  // Všechny adresy Alzy v uložených datech (hodnoty i klíče – hlídaný seznam má produkty pod adresou) bez
  // sledovacích parametrů. Dvě adresy téhož produktu → zůstane první. Vrací { value, changed }; beze změny původní
  // objekt. Jen obyčejné objekty a pole (data z úložiště, zprávy).
  // Běží na každý zápis přes AlzaStore: kopíruje jen větve se změnou (nezměněné části jsou původní objekty) a do
  // historie cen ({ t, s, p, a } – adresy v ní nejsou) nesestupuje, dlouhá historie by se jinak procházela celá
  cleanStoredUrls(value) {
    const isHistoryEntry = (entry) => this.isPlainObject(entry) && typeof entry.t === "number" && typeof entry.s === "number" && Object.hasOwn(entry, "p");
    // Vlastnost i s klíčem „__proto__“ z dat (přiřazení by změnilo prototyp kopie)
    const put = (target, key, child) => Object.defineProperty(target, key, { value: child, enumerable: true, writable: true, configurable: true });
    const walk = (node) => {
      if (typeof node === "string") return this.cleanUrl(node);
      if (Array.isArray(node)) {
        if (node.length > 0 && isHistoryEntry(node[0]) && isHistoryEntry(node[node.length - 1])) return node;
        let out = null;
        node.forEach((child, index) => {
          const clean = walk(child);
          if (clean === child) return;
          out ??= node.slice();
          out[index] = clean;
        });
        return out || node;
      }
      // Obyčejný objekt i z jiného kontextu (zpráva, vm v testech) – Map, Set, Date apod. beze změny
      if (!node || typeof node !== "object" || Object.prototype.toString.call(node) !== "[object Object]") return node;
      const entries = Object.entries(node);
      let out = null;
      entries.forEach(([key, child], index) => {
        const cleanKey = this.cleanUrl(key);
        const clean = walk(child);
        if (!out && cleanKey === key && clean === child) return;
        if (!out) {
          out = {};
          entries.slice(0, index).forEach(([earlierKey, earlier]) => put(out, earlierKey, earlier));
        }
        // Dvě adresy téhož produktu → zůstane první
        if (!Object.hasOwn(out, cleanKey)) put(out, cleanKey, clean);
      });
      return out || node;
    };
    const result = walk(value);
    return { value: result, changed: result !== value };
  },

  // HTML stránky Alzy bez inline handlerů (onclick=…) – DOMParser v Chromu dědí CSP rozšíření a každý handler
  // hlásí jako porušení CSP (chyba v offscreen dokumentu). Jeden průchod podle pravidel HTML parseru – regulární
  // výraz přes celý tag se na cizím HTML uměl zdržet na sekundy (zpětné prohledávání) a handler bez mezery před
  // sebou (href="/y"onclick=…, <br/onclick=…>) nechal. Atributy „on“ + písmena (s hodnotou i bez) mizí jen
  // z počátečních tagů; obsah skriptů (isUserLogged, JSON-LD), stylů, textarea / title a komentářů zůstává znak po
  // znaku. Nikdy nevyhodí chybu; nedokončený tag, komentář nebo skript = zbytek beze změny (parser ho zahodí
  // nebo bere jako text). Strom dokumentu nestaví: <script>, <style> a <title> uvnitř SVG / MathML bere také jako
  // text, takže handler v nich zůstane (jen hlášení CSP navíc)
  stripInlineHandlers(html) {
    if (typeof html !== "string") return "";
    const length = html.length;
    const isSpace = (code) => code === 32 || code === 9 || code === 10 || code === 12 || code === 13;
    const isLetter = (code) => (code >= 97 && code <= 122) || (code >= 65 && code <= 90);
    const endsName = (code) => isSpace(code) || code === 47 || code === 62; // Mezera, „/“ nebo „>“
    const rawTextTags = /^(?:script|style|textarea|title|xmp|iframe|noembed|noframes)$/;
    const commentEnd = /--!?>/g;
    // Konec obsahu skriptu, stylu…: „</jméno“ před mezerou, „/“ nebo „>“. Skript navíc podle parseru nekončí na
    // „</script>“ uvnitř „<!-- <script> … -->“ (escaped: 1 = za „<!--“, 2 = v něm ještě za „<script“)
    const findRawTextEnd = (name, from) => {
      const pattern = new RegExp(name === "script" ? "<!--|-->|</?script(?=[\\t\\n\\f\\r />])" : `</${name}(?=[\\t\\n\\f\\r />])`, "gi");
      pattern.lastIndex = from;
      let escaped = 0;
      for (let match = pattern.exec(html); match; match = pattern.exec(html)) {
        if (match[0] === "<!--") {
          escaped = escaped || 1;
          pattern.lastIndex = match.index + 2; // „<!-->“ komentář hned zase končí
        } else if (match[0] === "-->") escaped = 0;
        else if (match[0].charCodeAt(1) !== 47) escaped = escaped && 2;
        else if (escaped === 2) escaped = 1;
        else return match.index;
      }
      return -1;
    };

    const parts = []; // Střídavě ponechaný úsek a náhrada za odstraněný atribut
    let copied = 0;
    let index = 0;
    while (index < length) {
      const open = html.indexOf("<", index);
      if (open < 0) break;
      const second = html.charCodeAt(open + 1);
      if (html.startsWith("<!--", open)) {
        // „<!-->“ a „<!--->“ jsou prázdné komentáře, jinak komentář končí až „-->“ nebo „--!>“
        const empty = html.charCodeAt(open + 4) === 62 ? 5 : html.startsWith("->", open + 4) ? 6 : 0;
        commentEnd.lastIndex = open + 4;
        if (!empty && !commentEnd.exec(html)) break;
        index = empty ? open + empty : commentEnd.lastIndex;
        continue;
      }
      const isEndTag = second === 47;
      const nameStart = open + (isEndTag ? 2 : 1);
      if (!isLetter(html.charCodeAt(nameStart))) {
        // „<!DOCTYPE…>“, „<?…>“ a „</“ bez písmene bere parser jako komentář do nejbližšího „>“; jiné „<“ je text
        if (second !== 33 && second !== 63 && !isEndTag) {
          index = open + 1;
          continue;
        }
        const end = html.indexOf(">", open + 2);
        if (end < 0) break;
        index = end + 1;
        continue;
      }
      let position = nameStart + 1;
      while (position < length && !endsName(html.charCodeAt(position))) position++;
      const nameEnd = position;

      // Atributy až po „>“. Mimo hodnotu je odděluje mezera nebo „/“; hodnota je v uvozovkách (i s „>“ uvnitř), nebo
      // bez nich do mezery / „>“
      const removals = []; // Trojice: od, do, náhrada
      let removedEnd = -1; // Konec naposledy odstraněného atributu a zda před ním ve výstupu zůstalo „/“
      let removedSlash = false;
      const slashBefore = (at) => (at === removedEnd ? removedSlash : html.charCodeAt(at - 1) === 47);
      let closed = false;
      while (position < length) {
        const code = html.charCodeAt(position);
        if (code === 62) {
          closed = true;
          position++;
          break;
        }
        if (isSpace(code) || code === 47) {
          position++;
          continue;
        }
        const attrStart = position;
        position++; // První znak patří ke jménu vždy (i „=“)
        while (position < length && !endsName(html.charCodeAt(position)) && html.charCodeAt(position) !== 61) position++;
        const attrNameEnd = position;
        let value = position;
        while (value < length && isSpace(html.charCodeAt(value))) value++;
        if (html.charCodeAt(value) === 61) {
          value++;
          while (value < length && isSpace(html.charCodeAt(value))) value++;
          const quote = html.charCodeAt(value);
          if (quote === 34 || quote === 39) {
            const close = html.indexOf(quote === 34 ? '"' : "'", value + 1);
            position = close < 0 ? length : close + 1;
            if (close < 0) break;
          } else {
            while (value < length && !isSpace(html.charCodeAt(value)) && html.charCodeAt(value) !== 62) value++;
            position = value;
          }
        }
        if (isEndTag || attrNameEnd - attrStart < 3 || (html.charCodeAt(attrStart) | 32) !== 111 || (html.charCodeAt(attrStart + 1) | 32) !== 110) continue;
        let letters = attrStart + 2;
        while (letters < attrNameEnd && isLetter(html.charCodeAt(letters))) letters++;
        if (letters < attrNameEnd) continue; // „one-time“, „on:click“ nejsou handlery

        // Mezera před atributem mizí s ním, jen když za ním zůstane jiný oddělovač. Zbytek tagu se po odstranění
        // nesmí číst jinak: „/>“, které tam nebylo (<g/onclick=…> by se v SVG samo uzavřelo), rozdělí mezera
        // a „=“ na začátku dalšího jména oddělí „/“ (jinak by z něj byla hodnota předchozího atributu bez hodnoty)
        const next = html.charCodeAt(position);
        let after = position;
        while (after < length && isSpace(html.charCodeAt(after))) after++;
        let from = attrStart;
        while (isSpace(html.charCodeAt(from - 1))) from--;
        let replacement = "";
        if (html.charCodeAt(after) === 61) {
          from = attrStart;
          replacement = "/";
        } else if (!(from < attrStart && (isSpace(next) || (next === 62 && !slashBefore(from))))) {
          from = attrStart;
          if (next === 62 && slashBefore(from)) replacement = " ";
        }
        removedSlash = replacement === "/" || (replacement === "" && slashBefore(from));
        removedEnd = position;
        removals.push(from, position, replacement);
      }
      if (!closed) break;
      for (let i = 0; i < removals.length; i += 3) {
        parts.push(html.slice(copied, removals[i]), removals[i + 2]);
        copied = removals[i + 1];
      }
      index = position;
      if (isEndTag || nameEnd - nameStart > 9) continue;
      const name = html.slice(nameStart, nameEnd).toLowerCase();
      if (name === "plaintext") break; // Vše za ním je text
      if (!rawTextTags.test(name)) continue;
      index = findRawTextEnd(name, position);
      if (index < 0) break;
    }
    if (parts.length === 0) return html;
    parts.push(html.slice(copied));
    return parts.join("");
  },

  // Ikony akcí u cen – https z kterékoli subdomény Alzy (www, image, cdn…); ikona ze zálohy nesmí
  // načítat obrázek z cizího serveru
  isAlzaAssetUrl(url) {
    try {
      const { protocol, hostname } = new URL(url);
      return protocol === "https:" && /(^|\.)alza\.(cz|sk|hu)$/.test(hostname);
    } catch {
      return false;
    }
  },

  // Obrázky produktů (ikona notifikace) – jen CDN Alzy
  isAlzaImageUrl(url) {
    try {
      const { protocol, hostname } = new URL(url);
      return protocol === "https:" && /^image\.alza\.(cz|sk|hu)$/.test(hostname);
    } catch {
      return false;
    }
  },

  // Klíč domény ze storage nebo zálohy ("alza_cz"…) – ne zděděné vlastnosti objektu ("constructor")
  isKnownDomain(domainKey) {
    return typeof domainKey === "string" && Object.hasOwn(this.domains, domainKey);
  },

  // Obrázek produktu z CDN Alzy v dané velikosti (Alza ho zmenší sama); null = není obrázek Alzy
  getProductImageUrl(imageUrl, size) {
    if (!this.isAlzaImageUrl(imageUrl)) return null;
    const url = new URL(imageUrl);
    url.searchParams.set("width", size);
    url.searchParams.set("height", size);
    return url.href;
  },

  // Klíč domény ("alza_cz"…) z hostname stránky nebo adresy – přesná shoda s doménou z domains (www.alza.cz,
  // i bez www). Jiný host (cizí web, www.alza.sk.evil.com) = null, ne alza_cz
  getDomainKey(hostname) {
    const host = String(hostname ?? "").toLowerCase().replace(/^www\./, "");
    return Object.keys(this.domains).find((domainKey) => this.domains[domainKey].origin.replace(/^https:\/\/(www\.)?/, "") === host) || null;
  },

  // Číslo produktu z URL – stejný produkt má v seznamu i na detailu jinak zapsanou adresu (parametry, slug)
  // Číslo produktu z adresy: "…-d123.htm", nebo "…?dq=123" (skupiny variant, např. kabely podle délky)
  getProductId(productUrl) {
    const match = String(productUrl).match(/-d(\d+)\.htm|[?&]dq=(\d+)/i);
    return match ? match[1] || match[2] : null;
  },

  getProductKey(domainKey, productUrl) {
    return `${domainKey}_${this.getProductId(productUrl) || productUrl}`;
  },

  // Hlídané seznamy domény podle čísla produktu: Map(číslo → [{ key, name }]) – pro zvoneček u položek seznamu
  // a štítek ve výpisu (getWatchReasons). Počítá se jednou po změně seznamů, ne u každé položky
  getWatchedListIndex(watchLists, domainKey) {
    const index = new Map();
    Object.entries(watchLists && typeof watchLists === "object" ? watchLists : {}).forEach(([key, list]) => {
      if (!list || list.domain !== domainKey) return;
      Object.keys(list.products || {}).forEach((url) => {
        const id = this.getProductId(url);
        if (!id) return;
        const lists = index.get(id) || [];
        if (!lists.some((item) => item.key === key)) lists.push({ key, name: list.name || "" });
        index.set(id, lists);
      });
    });
    return index;
  },

  // Proč se produkt hlídá na pozadí: own = samostatně (karta produktu, zvoneček, výpis) { since }, lists = názvy
  // hlídaných seznamů s produktem (kromě skipListKey – otevřený seznam, jehož hlídání ukazuje záložka),
  // purchaseUntil = konec lhůty pro vrácení (hlídání po nákupu, jen se zapnutou volbou watchPurchases).
  // watched = aspoň jeden důvod. Cílová cena se ukazuje zvlášť (terč). productKey = už spočítaný klíč produktu
  getWatchReasons(productUrl, domainKey, { productKey = null, watchProducts, listIndex, purchases, watchPurchases = false, skipListKey = null, now = Date.now() } = {}) {
    const key = productKey || this.getProductKey(domainKey, productUrl);
    const own = watchProducts?.[key];
    const lists = (listIndex?.get(this.getProductId(productUrl)) || []).filter((list) => list.key !== skipListKey).map((list) => list.name);
    const returnUntil = watchPurchases ? purchases?.[key]?.returnUntil : null;
    const purchaseUntil = typeof returnUntil === "number" && returnUntil > now ? returnUntil : null;
    return {
      own: own ? { since: typeof own.since === "number" ? own.since : null } : null,
      lists,
      purchaseUntil,
      watched: Boolean(own) || lists.length > 0 || purchaseUntil !== null,
    };
  },

  // Co udělá klik na zvoneček produktu (položka seznamu – content/watch.js, dlaždice výpisu – listing-memory.js),
  // z getWatchReasons: { action, hint }. action "stop" = vypne samostatné hlídání – hlídání přes seznam zůstává
  // (inList = produkt hlídá i otevřený seznam, který v reasons.lists není), "start" = zapne ho (nehlídaný produkt,
  // hlídání jen po nákupu), null = produkt hlídá jen seznam, vypíná se u něj. hint = klíč textu do bubliny, který
  // to říká (slovník content scriptu); nehlídaný produkt ho nemá
  getWatchAction(reasons, { inList = false } = {}) {
    if (reasons.own) return { action: "stop", hint: reasons.lists.length > 0 || inList ? "watchMarkerStopOwn" : "watchMarkerStop" };
    if (reasons.lists.length > 0) return { action: null, hint: "watchMarkerListOnly" };
    return { action: "start", hint: reasons.watched ? "watchMarkerStart" : null };
  },

  // Název produktu ze stránky Alzy do záznamu hlídání nebo skrytí: jedna mezera mezi slovy a nejvýš
  // productNameMaxLength znaků – text stránky je nedůvěryhodný, skript na ní by mohl podstrčit libovolně dlouhý
  productNameMaxLength: 300,
  clipProductName(name) {
    return String(name || "").replace(/\s+/g, " ").trim().slice(0, this.productNameMaxLength).trim();
  },

  // Popisek dlaždice nebo produktu pro vzory (spotřeba, počet kusů) – skutečné popisky Alzy mají pár set znaků; delší
  // text stránky (podstrčený skriptem) se dál nečte, regulární výrazy by se na něm zdržely
  parseTextMaxLength: 2000,

  // Produkt ze stránky Alzy před zápisem do úložiště (hlídání, cílová cena, poznámka, procházení): { url, name, image }
  // → { url, name, image }. url jen adresa Alzy (jinak null – nezapisovat), název zkrácený (clipProductName), obrázek
  // i zapsaný relativně nebo bez protokolu (src="//image.alza.cz/…") doplněný podle baseUrl (adresa stránky) a jen
  // z CDN Alzy, jinak null. Text a atributy stránky jsou nedůvěryhodné – skript na ní je může podstrčit
  sanitizeProductRef({ url = null, name = null, image = null } = {}, baseUrl = undefined) {
    let imageUrl = null;
    if (typeof image === "string" && image) {
      try {
        const resolved = new URL(image, baseUrl).href;
        if (this.isAlzaImageUrl(resolved)) imageUrl = resolved;
      } catch {
        // Nečitelná adresa obrázku – bez obrázku
      }
    }
    return { url: typeof url === "string" && this.isAlzaUrl(url) ? url : null, name: this.clipProductName(name), image: imageUrl };
  },

  // Záznam samostatného hlídání produktu (storageKeys.watchProducts) – stejný z karty produktu, ze zvonečku v seznamu
  // i z dlaždice výpisu. product = { url, name, image } ze stránky (sanitizeProductRef); null = adresa není Alzy
  createWatchEntry(product, domainKey, baseUrl = undefined, now = Date.now()) {
    const { url, name, image } = this.sanitizeProductRef(product, baseUrl);
    return url ? { url, domain: domainKey, name, image, since: now } : null;
  },

  // Odkaz na produkt v dlaždici nebo řádku stránky (atribut href, i relativní) → { url, key }, nebo null (nečitelná
  // adresa, mimo Alzu, bez čísla produktu). Adresa bez parametrů a kotvy, jen s ?dq= (skupina variant má číslo produktu
  // jen v něm: „…-100w?dq=63364“). Klíč produktu podle domény stránky (origin). Jediné new URL – výpisy to volají pro
  // tisíce dlaždic
  getTileProductUrl(href, origin) {
    if (typeof href !== "string" || !href || typeof origin !== "string") return null;
    let url;
    try {
      url = new URL(href, origin);
    } catch {
      return null;
    }
    const variant = url.searchParams.get("dq");
    url.search = variant ? `?dq=${variant}` : "";
    url.hash = "";
    // Jako isAlzaUrl, bez dalšího rozboru adresy
    const alza = url.protocol === "https:" && Object.values(this.domains).some((domain) => domain.origin === url.origin);
    if (!alza || !this.getProductId(url.pathname + url.search)) return null;
    // Doména stránky přímo podle originu („https://www.alza.cz“) – getDomainKey bere jen název hostitele a další
    // new URL na dlaždici by výpis zdržoval
    const domainKey = Object.keys(this.domains).find((key) => this.domains[key].origin === origin) || null;
    return domainKey ? { url: url.href, key: this.getProductKey(domainKey, url.href) } : null;
  },

  // Tlačítko rozšíření na stránce Alzy, které zapisuje nebo ukazuje data: jen skutečný klik uživatele (event.isTrusted).
  // Klik vyvolaný skriptem stránky (element.click(), dispatchEvent) se ignoruje; Enter / mezerník na <button> vyvolá
  // skutečný klik, ovládání klávesnicí tedy funguje dál. Vrací prvek
  onTrustedClick(element, handler) {
    element.addEventListener("click", (event) => {
      if (!event?.isTrusted) return;
      handler(event);
    });
    return element;
  },

  // fetch se stránkou Alzy jako původcem: Firefox content.fetch (požadavek jako stránka – původ, cookies), jinde
  // obyčejný fetch (Chrome ho z content scriptu posílá s původem stránky sám)
  getPageFetch() {
    return typeof globalThis.content?.fetch === "function" ? globalThis.content.fetch.bind(globalThis.content) : fetch;
  },

  // Řádky bubliny „Hlídáte“ z getWatchReasons: „samostatně (od 12. 11.)“, „v seznamu Elektro“, „po nákupu – do …“.
  // translate(klíč, ...parametry) = slovník content scriptu (AlzaPriceTrackerTexts) v jazyce lang
  formatWatchReasons(reasons, translate, lang) {
    const lines = [];
    if (reasons.own) lines.push(reasons.own.since ? translate("watchReasonOwnSince", this.formatTextDate(reasons.own.since, lang)) : translate("watchReasonOwn"));
    if (reasons.lists.length > 0) lines.push(translate(reasons.lists.length > 1 ? "watchReasonLists" : "watchReasonList", reasons.lists.join(", ")));
    if (reasons.purchaseUntil) lines.push(translate("watchReasonPurchase", this.formatTextDate(reasons.purchaseUntil, lang)));
    return lines;
  },

  // Obsah hlídaného seznamu z API Alzy (getCommodityLists/{id} – stejný zdroj, ze kterého stránku seznamu vykresluje
  // React). previous = uložené položky { url: { name, image } }. Vrací { name, products, added, removed } (added /
  // removed = názvy), nebo null, když odpověď nesedí (chyba, jiný seznam, chybí položky) – pak zůstane uložený obsah.
  // Produkt, který už v seznamu byl, si nechá uloženou adresu (historie a cílové ceny se na ni váží)
  parseCommodityList(json, { domain, listId, products: previous = {} } = {}) {
    const origin = this.domains[domain]?.origin;
    if (!origin || !json || json.err !== 0 || !Array.isArray(json.data)) return null;
    const list = json.data.find((entry) => String(entry?.id) === String(listId));
    if (!list || !Array.isArray(list.items) || list.items.length !== list.itemCount) return null;

    const known = new Map(Object.keys(previous || {}).map((url) => [this.getProductKey(domain, url), url]));
    const products = {};
    const added = [];
    let unreadable = 0;
    for (const item of list.items) {
      const url = typeof item?.navigationUrl === "string" ? item.navigationUrl : null;
      if (!url || !this.isAlzaUrl(url) || new URL(url).origin !== origin || !this.getProductId(url)) {
        unreadable++;
        continue;
      }
      const key = this.getProductKey(domain, url);
      const name = typeof item.name === "string" && item.name.trim() ? item.name.trim() : previous?.[known.get(key)]?.name || url;
      const image = typeof item.img === "string" && /^https:\/\//.test(item.img) ? item.img : previous?.[known.get(key)]?.image || null;
      if (!known.has(key)) added.push(name);
      products[known.get(key) || url] = { name, image };
    }
    const current = new Set(Object.keys(products).map((url) => this.getProductKey(domain, url)));
    const removed = [...known].filter(([key]) => !current.has(key)).map(([, url]) => previous[url]?.name || url);
    // Položka, kterou neumíme přečíst (jiný tvar adresy po změně API), může být některá z „odebraných“ – nejde
    // to rozlišit, uložený obsah proto zůstane (jinak by se hlídané produkty přestaly kontrolovat)
    if (unreadable > 0 && removed.length > 0) return null;
    const name = typeof list.name === "string" && list.name.trim() ? list.name.trim() : null;
    return { name, products, added, removed };
  },

  getHistoryKey(domainKey, productUrl) {
    return `${this.storagePrefixes.history}${this.getProductKey(domainKey, productUrl)}`;
  },

  getPriceKey(domainKey, productUrl) {
    return `${this.storagePrefixes.price}${this.getProductKey(domainKey, productUrl)}`;
  },

  // "alzaPrice_alza_cz_123" / "alzaHistory_alza_cz_123" → { kind: "price" | "history", productKey, domain }; jinak null
  parseProductStorageKey(storageKey) {
    for (const kind of ["history", "price"]) {
      const prefix = this.storagePrefixes[kind];
      if (!storageKey.startsWith(prefix)) continue;
      const productKey = storageKey.slice(prefix.length);
      const domain = Object.keys(this.domains).find((key) => productKey.startsWith(`${key}_`));
      return domain ? { kind, productKey, domain } : null;
    }
    return null;
  },

  uiLanguages: ["cs", "sk", "hu", "en"],

  // Jazyk textů rozšíření na stránkách Alzy a v notifikacích ("cz" / "sk" / "hu" / "en"): volba v nastavení,
  // jinak jazyk domény. Stránka Alzy se čte vždy podle domény (dostupnost…) – tohle je jen zobrazení
  getDisplayLanguage(settings, domainLang) {
    const chosen = settings?.uiLanguage;
    if (!this.uiLanguages.includes(chosen)) return domainLang;
    return this.toTextLanguage(chosen);
  },

  // Datum do textu v jazyce textu (ne podle domény): anglická notifikace na alza.cz „until 18/11.“, ne „18. 11..“
  textLocales: { cz: "cs-CZ", sk: "sk-SK", hu: "hu-HU", en: "en-GB" },
  formatTextDate(time, lang, withYear = false) {
    return new Date(time).toLocaleDateString(this.textLocales[lang] || "cs-CZ", { day: "numeric", month: "numeric", ...(withYear && { year: "numeric" }) });
  },

  // Dva zápisy jazyka: uiLanguages / nastavení a nápověda "cs", slovníky textů a domény "cz"
  toTextLanguage(uiLanguage) {
    return uiLanguage === "cs" ? "cz" : uiLanguage;
  },

  // Jazyk popupu a nápovědy: volba v nastavení (uiLanguage), jinak jazyk prohlížeče; jiné jazyky → angličtina.
  // Texty na stránkách Alzy a notifikace jsou v jazyce domény – podle něj se čtou i texty stránky (dostupnost…)
  getUiLanguage(settings = null) {
    if (this.uiLanguages.includes(settings?.uiLanguage)) return settings.uiLanguage;
    const browser = chrome.i18n.getUILanguage().split("-")[0];
    return this.uiLanguages.includes(browser) ? browser : "en";
  },

  // Hlavní Alza: volba v nastavení (primaryDomain), jinak podle jazyka rozšíření (sk → alza.sk, hu → alza.hu, jinak alza.cz)
  getPrimaryDomain(settings = null) {
    if (Object.hasOwn(this.domains, settings?.primaryDomain)) return settings.primaryDomain;
    return { sk: "alza_sk", hu: "alza_hu" }[this.getUiLanguage(settings)] || "alza_cz";
  },

  // Web rozšíření, zdrojový kód a autor – odkazy v nastavení (boční panel) a v patičce nápovědy
  links: { website: "https://allyzap.cz/", repo: "https://github.com/Pnaky/AllyZap", author: "https://www.janpnakovic.cz" },

  // Web allyzap.cz v jazyce rozšíření (čeština bez prefixu, ostatní /sk/ /hu/ /en/)
  getWebsiteUrl(language = this.getUiLanguage()) {
    return this.links.website + ({ sk: "sk/", hu: "hu/", en: "en/" }[language] || "");
  },

  // Nápověda v daném jazyce (sk, hu a en jsou strojové překlady české)
  getHelpUrl(language = this.getUiLanguage()) {
    const file = { cs: "help.html", sk: "help-sk.html", hu: "help-hu.html" }[language] || "help-en.html";
    return chrome.runtime.getURL(`src/help/${file}`);
  },

  // Obchod, odkud je rozšíření nainstalované (odkaz Ohodnotit v nastavení a v novinkách) – podle adresy stránek
  // rozšíření: moz-extension = Firefox, safari-web-extension = Safari, jinak Chrome Web Store (i další Chromium).
  // Balíček pro Microsoft Edge Add-ons má packageStore "edge" (zásady Edge nedovolují odkazovat na jiný prohlížeč).
  // url = stránka recenzí / psaní hodnocení
  reviewStores: {
    chrome: { name: "Chrome Web Store", url: "https://chromewebstore.google.com/detail/allyzap/ndaheikijjhppooeiioljekolkekfgie/reviews" },
    edge: { name: "Microsoft Edge Add-ons", url: "https://microsoftedge.microsoft.com/addons/detail/allyzap/pgokjeffgjfcjkkdkgogijmaceanfnnh" },
    firefox: { name: "Firefox Add-ons", url: "https://addons.mozilla.org/firefox/addon/allyzap/reviews/" },
    safari: { name: "Mac App Store", url: "https://apps.apple.com/app/id6835245929?action=write-review" },
  },

  // Obchod, pro který je balíček sestavený – tools/package.js ho v balíčku pro Edge přepíše na "edge"
  packageStore: null,

  getReviewStore() {
    if (this.reviewStores[this.packageStore]) return this.reviewStores[this.packageStore];
    const protocol = chrome.runtime.getURL("").split(":")[0];
    return this.reviewStores[{ "moz-extension": "firefox", "safari-web-extension": "safari" }[protocol] || "chrome"];
  },

  async getSettings() {
    const { settings: settingsKey, extraPreview: previewKey } = this.storageKeys;
    const { [settingsKey]: stored, [previewKey]: preview } = await chrome.storage.local.get([settingsKey, previewKey]);
    globalThis.AlzaExtra?.applyPreview?.(preview); // Vývojová verze: Extra jako po vydání (storageKeys.extraPreview)
    return { ...this.defaultSettings, ...stored };
  },

  // Lhůta pro vrácení z nastavení (dny, celé číslo v purchaseReturnRange); neplatná hodnota = zákonných 14 dní
  getPurchaseReturnDays(settings) {
    const days = Number(settings?.purchaseReturnDays);
    const { min, max } = this.purchaseReturnRange;
    return Number.isInteger(days) && days >= min && days <= max ? days : this.purchaseReturnDays;
  },

  // Objekt s vlastnostmi (data z úložiště, zálohy, zprávy) – ne null ani pole. Jedna kontrola pro všechny části
  isPlainObject(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
  },

  // Kontrola na pozadí: perioda v minutách, daily = jednou denně ve zvolený čas (bez periody)
  checkSchedules: { "1h": 60, "3h": 180, "6h": 360, "12h": 720, daily: null },

  getCheckPeriodMinutes(settings) {
    const schedule = Object.hasOwn(this.checkSchedules, settings?.checkSchedule) ? settings.checkSchedule : this.defaultSettings.checkSchedule;
    return this.checkSchedules[schedule];
  },

  // Nejbližší čas "HH:MM" po now (dnes, nebo zítra) a poslední před ním – místní čas, takže i přes změnu
  // letního času. Neplatný čas = výchozí
  // Platný čas "HH:MM" (00:00–23:59) – nastavení, import, denní kontrola, tiché hodiny
  timePattern: /^([01]\d|2[0-3]):[0-5]\d$/,

  getDailyRunTimes(time, now = Date.now()) {
    const [hours, minutes] = (this.timePattern.test(time) ? time : this.defaultSettings.checkTime).split(":").map(Number);
    const next = new Date(now);
    next.setHours(hours, minutes, 0, 0);
    if (next.getTime() <= now) next.setDate(next.getDate() + 1);
    const previous = new Date(next);
    previous.setDate(previous.getDate() - 1);
    return { next: next.getTime(), previous: previous.getTime() };
  },

  // "22:00"–"07:00" přes půlnoc i "13:00"–"14:00" v rámci dne
  isQuietTime(settings, date = new Date()) {
    if (!settings.quietHours) return false;
    const toMinutes = (time) => {
      if (!this.timePattern.test(time)) return NaN;
      const [hours, minutes] = time.split(":").map(Number);
      return hours * 60 + minutes;
    };
    const now = date.getHours() * 60 + date.getMinutes();
    const from = toMinutes(settings.quietFrom);
    const to = toMinutes(settings.quietTo);
    if (Number.isNaN(from) || Number.isNaN(to) || from === to) return false;
    return from < to ? now >= from && now < to : now >= from || now < to;
  },

  // vatRate = zobrazit bez DPH (cena se uloženou sazbou produktu vydělí – volba „Zobrazovat ceny bez DPH“ v účtu
  // Alzy); bez ní cena, jak je
  formatPrice(price, domainKey, vatRate = null) {
    price = this.toNetPrice(price, vatRate);
    const { currency, locale } = this.domains[domainKey] || this.domains.alza_cz;
    // Kč a Ft bez desetinných míst, € se dvěma
    const digits = currency === "€" ? 2 : 0;
    const formatted = (Number(price) || 0).toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
    return `${formatted} ${currency}`;
  },

  // === Log chyb ===
  // console.error a nezachycené výjimky ze všech částí rozšíření (služba na pozadí, content scripty, popup,
  // nastavení) se ukládají do storage, aby je uživatel mohl poslat v diagnostice. Kód není minifikovaný:
  // stack ("src/content.js:1234:15") se podle verze dohledá přímo ve zdrojácích dané verze.
  errorLogQueue: [],
  errorLogTimer: null,
  errorLogInstalled: false,

  describeErrorArg(arg) {
    // Chyby i z jiného kontextu a objekty typu chrome.runtime.lastError ({ message }) – JSON by z nich dal "{}"
    if (arg && typeof arg === "object" && (typeof arg.stack === "string" || typeof arg.message === "string")) {
      return arg.stack || `${arg.name || "Error"}: ${arg.message}`;
    }
    if (typeof arg === "string") return arg;
    try {
      return JSON.stringify(arg);
    } catch {
      return String(arg);
    }
  },

  // Kde chyba vznikla: background, /src/popup/popup.html…, u content scriptu stránka Alzy (bez parametrů)
  getErrorSource() {
    if (typeof window === "undefined") return "background";
    const { protocol, hostname, pathname } = globalThis.location;
    // Stránky účtu jen jako „/my-account/“ – adresa detailu objednávky obsahuje její číslo
    if (!protocol.endsWith("-extension:")) return `${hostname}${pathname.replace(/^(\/my-account\/).*/i, "$1")}`; // chrome-extension: i moz-extension:
    return pathname.includes("_generated_background") ? "background" : pathname; // Firefox: stránka na pozadí
  },

  recordError(args) {
    const message = args.map((arg) => this.describeErrorArg(arg)).join(" ").slice(0, 2000);
    this.errorLogQueue.push({ t: Date.now(), source: this.getErrorSource(), version: chrome.runtime.getManifest().version, message });
    // Zápis dávkově – chyby chodí často v sériích (celý seznam produktů)
    if (!this.errorLogTimer) this.errorLogTimer = setTimeout(() => this.flushErrorLog().catch(() => {}), 1000);
  },

  // Zapisuje služba na pozadí (AlzaStore) – souběžné zápisy z více záložek by se jinak přepsaly.
  // Offscreen dokument AlzaStore nemá, chyby z něj se jen vypíšou do konzole
  async flushErrorLog() {
    this.errorLogTimer = null;
    const queued = this.errorLogQueue.splice(0);
    if (queued.length === 0 || typeof globalThis.AlzaStore === "undefined") return;
    await globalThis.AlzaStore.run({ type: "appendErrors", entries: queued });
  },

  // Volá se při načtení core.js. Chyby z kódu Alzy (stejné okno jako content script) se neukládají
  installErrorLog() {
    if (this.errorLogInstalled || typeof chrome === "undefined" || !chrome.storage?.local || !chrome.runtime?.getURL) return;
    this.errorLogInstalled = true;

    const originalError = console.error.bind(console);
    console.error = (...args) => {
      originalError(...args);
      try {
        this.recordError(args);
      } catch {
        // Log nesmí shodit volajícího (např. po aktualizaci rozšíření v otevřené stránce)
      }
    };

    // Adresa rozšíření jednou při instalaci – po aktualizaci rozšíření v otevřené stránce chrome.runtime.getURL
    // hází „Extension context invalidated“ a posluchač chyb by sám vyhodil chybu
    let ownPrefix = null;
    try {
      ownPrefix = chrome.runtime.getURL("") || null;
    } catch {
      return;
    }
    if (!ownPrefix) return;
    const isOwn = (text) => typeof text === "string" && text.includes(ownPrefix);
    globalThis.addEventListener?.("error", (event) => {
      try {
        if (isOwn(event.filename) || isOwn(event.error?.stack)) this.recordError([event.error || event.message]);
      } catch {
        // Log nesmí vyhodit chybu z posluchače chyb
      }
    });
    globalThis.addEventListener?.("unhandledrejection", (event) => {
      try {
        if (isOwn(event.reason?.stack)) this.recordError(["Unhandled rejection:", event.reason]);
      } catch {
        // Viz výše
      }
    });
  },

  // === Content scripty ===

  // Po aktualizaci nebo vypnutí rozšíření zůstane content script v otevřené stránce bez spojení s rozšířením
  // (chrome.* hází "Extension context invalidated") – pak už nic nedělat
  isContextAlive() {
    try {
      return Boolean(chrome.runtime?.id);
    } catch {
      return false;
    }
  },

  // Změna DOM jen v našich prvcích (třídy alza-price-tracker…) – na ni nereagovat, jinak by se vlastní
  // vykreslení samo znovu spouštělo
  // Prvky Alzy, kterým jen přidáváme třídu (buňka ceny, záložka seznamu, dostupnost – mají data-testid), naše
  // nejsou: když je React přepíše, reagovat se musí (obnova cen). Hledání nahoru končí na prvním prvku Alzy
  // s data-testid – naše třída na vzdálenějším předkovi Alzy (kontejner seznamu) celý podstrom za náš neudělá.
  // Na prvky Alzy bez data-testid (kontejner, <html>) dávat jen atributy data-alza-price-tracker-…, ne třídy
  isOwnMutation(record) {
    const isOwn = (node) => {
      const marked = (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)?.closest('[class*="alza-price-tracker"], [data-testid]');
      return Boolean(marked) && !marked.hasAttribute("data-testid");
    };
    if (record.type === "attributes") return isOwn(record.target);
    if (isOwn(record.target)) return true;
    return [...record.addedNodes, ...record.removedNodes].every(isOwn);
  },

  // MutationObserver, který se po zneplatnění kontextu rozšíření sám odpojí; ignoreOwn = přeskočit dávky
  // jen s vlastními změnami (isOwnMutation). Použití jako new MutationObserver(callback)
  createObserver(callback, { ignoreOwn = false } = {}) {
    const observer = new MutationObserver((records) => {
      if (!this.isContextAlive()) {
        observer.disconnect();
        return;
      }
      if (ignoreOwn && records.every((record) => this.isOwnMutation(record))) return;
      callback(records, observer);
    });
    return observer;
  },

  // Cena za kus na setiny jako u Alzy ("3,32 Kč")
  formatUnitPrice(price, domainKey, vatRate = null) {
    price = this.toNetPrice(price, vatRate);
    const { currency, locale } = this.domains[domainKey] || this.domains.alza_cz;
    return `${price.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
  },

  // Cíl za kus: { unit: true, packCount } u záznamu cílové ceny (price je i tak celková cena balení,
  // aby kontrola na pozadí nemusela nic přepočítávat). null = cíl je na celou cenu
  getTargetPackCount(target) {
    const count = target?.packCount;
    return target?.unit === true && Number.isInteger(count) && count > 0 ? count : null;
  },

  // Cena ve tvaru cílové ceny: u cíle za kus "2,50 Kč/ks (900 Kč)", jinak "900 Kč"
  formatTargetValue(value, target, domainKey, lang, vatRate = null) {
    const total = this.formatPrice(value, domainKey, vatRate);
    const packCount = this.getTargetPackCount(target);
    if (!packCount) return total;
    return `${this.formatUnitPrice(value / packCount, domainKey, vatRate)}/${this.translate(lang, "pieceUnit")} (${total})`;
  },

  // Převod libovolné hodnoty na číslo (umí i "9 549 Kč", "-5"): readNumber se znaménkem; NaN = není číslo.
  // Hodnota <input type="number"> (targets.js) je vždy zápis čísla JS – desetinná tečka, i „1e3“ – ten platí, jak je
  toNumber(val) {
    if (typeof val === "number") return Number.isFinite(val) ? val : NaN;
    if (val == null) return NaN;
    const text = String(val);
    const n = /^\s*[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?\s*$/i.test(text) ? Number(text) : this.readNumber(text, { signed: true });
    return Number.isFinite(n) ? n : NaN;
  },

  // Produkty navržené ke smazání ze snímku celého storage: nehlídané (seznam, detail, cílová cena) a déle
  // než staleDataDays bez kontroly – čas z historie i z uložených cen seznamu (otevřený seznam nebo detail
  // ho obnovuje); produkty uložené při procházení až po staleBrowsedDays.
  // Za hlídané se bere i zboží z Mých nákupů koupené za posledních alzaPlusMonths měsíců (na jeho historii cen stojí
  // Vyplatí se AlzaPlus+? a úspora proti běžné ceně) a zboží s neprošlou připomínkou registrace cashbacku
  // (removeProducts by ji smazal s ním).
  // [{ key, historyKey, priceKey, browsed, checkedAt }]
  findStaleProducts(all, now = Date.now()) {
    const cutoff = now - this.staleDataDays * this.dayMs;
    const browsedCutoff = now - this.staleBrowsedDays * this.dayMs;
    const browsed = all[this.storageKeys.browsed] || {};
    const tracked = new Set([...Object.keys(all[this.storageKeys.watchProducts] || {}), ...Object.keys(all[this.storageKeys.targets] || {})]);
    Object.values(all[this.storageKeys.watchLists] || {}).forEach((list) =>
      Object.keys(list?.products || {}).forEach((url) => tracked.add(this.getProductKey(list?.domain, url)))
    );
    const boughtSince = this.addMonths(now, -this.alzaPlusMonths);
    Object.entries(all[this.storageKeys.owned] || {}).forEach(([key, product]) => {
      if (Array.isArray(product?.buys) && product.buys.some((buy) => !buy?.ret && buy?.t >= boughtSince)) tracked.add(key);
    });
    Object.entries(all[this.storageKeys.cashbackReminders] || {}).forEach(([key, reminder]) => {
      if (this.getCashbackReminderStep(reminder, now) !== "expired") tracked.add(key);
    });

    const products = new Map();
    const get = (key) => {
      if (!products.has(key)) {
        const seenAt = Number(browsed[key]?.seenAt) || 0;
        products.set(key, { key, historyKey: null, priceKey: null, browsed: Object.hasOwn(browsed, key), checkedAt: seenAt });
      }
      return products.get(key);
    };
    Object.keys(browsed).forEach(get); // I bez historie (výpis bez cen) – smaže se jen záznam v přehledu
    Object.entries(all).forEach(([storageKey, value]) => {
      const parsed = this.parseProductStorageKey(storageKey);
      if (!parsed) return;
      const product = get(parsed.productKey);
      if (parsed.kind === "history") {
        product.historyKey = storageKey;
        const last = Array.isArray(value) ? value[value.length - 1] : null;
        product.checkedAt = Math.max(product.checkedAt, Number(last?.s) || 0);
      } else {
        product.priceKey = storageKey;
        product.checkedAt = Math.max(product.checkedAt, Number(value?.lastUpdated) || 0);
      }
    });
    return [...products.values()].filter(
      (product) => !tracked.has(product.key) && product.checkedAt < (product.browsed ? browsedCutoff : cutoff)
    );
  },

  // Sloučí nově stažené ceny do záznamu stránky seznamu (alzaPrices_<doména>): typy cen, historické
  // min/max, prodejní maximum, šipka změny (old/newLowestPrice) a čas aktualizace. Mění a vrací record.
  // Sdílí stránka seznamu i služba na pozadí – po kontrole na pozadí pak seznam ceny znovu nestahuje
  mergePriceRecord(record, incoming = {}, listId = null, now = Date.now()) {
    const keepKeys = new Set(this.metaKeys);
    const blockFromIncoming = new Set(["minPrice", "maxPrice", "maxLowestPrice", "oldLowestPrice", "newLowestPrice", "lastUpdated", "listId"]); // tyto nikdy nepřebírat z incoming
    const toNumber = (val) => this.toNumber(val);

    // očistit dynamické price klíče, ale ponechat meta (min/max, noPrice, url, listId, lastUpdated)
    Object.keys(record).forEach((k) => {
      if (!keepKeys.has(k)) delete record[k];
    });

    // sloučit nové hodnoty (discount, special, original, apod.)
    let productChanged = false;
    for (const [k, value] of Object.entries(incoming)) {
      if (blockFromIncoming.has(k)) continue; // min/max/listId/lastUpdated NIKDY nepřebírat z incoming
      const v = this.sanitizeRecordMeta(k, value);
      if (v === undefined) continue; // Neplatný počet kusů / záruka – v záznamu zůstane původní
      if (v !== null) {
        record[k] = v;
        productChanged = true;
      } else {
        delete record[k];
      }
    }

    // NORMALIZACE starých hodnot min/max (kdyby byly uložené jako stringy)
    if (record.minPrice && typeof record.minPrice.value !== "number") {
      const coerced = toNumber(record.minPrice.value);
      if (Number.isFinite(coerced)) record.minPrice.value = coerced;
    }
    if (record.maxPrice && typeof record.maxPrice.value !== "number") {
      const coerced = toNumber(record.maxPrice.value);
      if (Number.isFinite(coerced)) record.maxPrice.value = coerced;
    }

    // z incoming vyber všechny číselné ceny (discount/special/benefit/b2b/original/…),
    // meta klíče ignorujeme
    const numericValues = [];
    const payNowValues = []; // Bez cashbacku a výkupu – pro prodejní maximum
    for (const [k, v] of Object.entries(incoming)) {
      if (keepKeys.has(k)) continue;
      const n = typeof v === "object" && v !== null && "price" in v ? v.price : v;
      const num = toNumber(n);
      if (Number.isFinite(num)) {
        numericValues.push(num);
        if (!this.laterRefundTypes.includes(k)) payNowValues.push(num);
      }
    }

    // aktualizace historického min/max pouze pokud máme nové číselné ceny
    if (numericValues.length > 0) {
      delete record.noPrice; // produkt se znovu prodává
      const newMax = Math.max(...numericValues);
      // Nesmyslně nízká cena (getPlausibleLowest) se nepromítne do minima, prodejního maxima ani šipky
      const plausibleMin = this.getPlausibleLowest(numericValues);

      const currentMin = toNumber(record.minPrice?.value);
      const currentMax = toNumber(record.maxPrice?.value);

      // MIN – přepiš jen když je NOVĚ menší než dosavadní (bez nesmyslně nízkých cen, viz getPlausibleLowest,
      // a bez cashbacku a výkupu – platí jen za podmínek)
      const plausiblePayNow = payNowValues.length > 0 ? this.getPlausibleLowest(payNowValues) : null;
      if (plausiblePayNow !== null && (!Number.isFinite(currentMin) || plausiblePayNow < currentMin)) {
        record.minPrice = { value: plausiblePayNow, timestamp: now };
      }

      // MAX – přepiš jen když je NOVĚ větší než dosavadní
      if (!Number.isFinite(currentMax) || newMax > currentMax) {
        record.maxPrice = { value: newMax, timestamp: now };
      }

      // PRODEJNÍ MAX – nejvyšší z nejnižších cen k zaplacení, tj. nejvíc, za kolik šel produkt reálně koupit
      // (maxPrice bývá ceníková cena, za kterou se s benefitem/kódem nekupuje; cashback a výkup platí jen za podmínek)
      const currentMaxLowest = toNumber(record.maxLowestPrice?.value);
      if (plausiblePayNow !== null && (!Number.isFinite(currentMaxLowest) || plausiblePayNow > currentMaxLowest)) {
        record.maxLowestPrice = { value: plausiblePayNow, timestamp: now };
      }

      // Logika pro sledování změn ceny:
      // 1. Pokud existuje newLowestPrice z minulého fetch → přesuň do oldLowestPrice
      // 2. Pokud oldLowestPrice neexistuje (první uložení) → nastav ji
      // 3. Pokud se cena změnila → ulož do newLowestPrice (pro zobrazení šipky)
      // Šipka sleduje cenu k zaplacení – nový cashback / výkup není zlevnění (jen když jiná cena není, cenu s ním)
      const arrowPrice = plausiblePayNow ?? plausibleMin;
      const existingNewLowest = toNumber(record.newLowestPrice);

      if (Number.isFinite(existingNewLowest)) {
        // Existuje newLowestPrice z minulého fetch → přesun do oldLowestPrice
        record.oldLowestPrice = existingNewLowest;
        delete record.newLowestPrice;
      }

      // Po přesunu zkontroluj jestli se aktuální cena liší
      const currentOldLowest = toNumber(record.oldLowestPrice);

      if (!Number.isFinite(currentOldLowest)) {
        // První uložení - nastav oldLowestPrice
        record.oldLowestPrice = arrowPrice;
      } else if (arrowPrice !== currentOldLowest) {
        // Cena se změnila - ulož do newLowestPrice pro zobrazení šipky
        record.newLowestPrice = arrowPrice;
      }
    }

    // metadata + čas aktualizace
    if (productChanged || incoming.noPrice === true) {
      record.lastUpdated = now;
    }
    record.listId = listId ?? record.listId;
    return record;
  },

  // Metaúdaj nově načtené stránky ve tvaru, v jakém smí do záznamu ceny (mergePriceRecord) – stejná pravidla jako
  // zápis z detailu produktu (AlzaStore setPageMeta, setWarranty); obojí smí volat content script. Vrací hodnotu
  // k uložení, null = smazat (i neplatné ceny jiných stavů a množstevní slevy = produkt je nemá), undefined =
  // nepřevzít (neplatný počet kusů nebo záruka). Ostatní klíče (ceny, noPrice, url) beze změny
  sanitizeRecordMeta(key, value) {
    if (value === null || value === undefined) return null;
    if (key === "conditions") return this.sanitizeConditions(value);
    if (key === "quantityTiers") return this.getQuantityTiers({ quantityTiers: value });
    if (key === "packCount") return Number.isInteger(value) && value > 0 ? value : undefined;
    if (key === "vatRate") return Number.isInteger(value) && value >= 0 && value <= 30 ? value : undefined;
    if (key === "warranty") return Number.isInteger(value.m) && value.m > 0 && value.m <= 240 ? { m: value.m, b: Boolean(value.b) } : undefined;
    return value;
  },

  // Oprava záznamu ceny uloženého před 2026.11.16 (jednorázová oprava v úložišti a import starší zálohy), kdy se
  // historické minimum a šipka změny počítaly i s cashbackem a výkupem. Mění record, vrací true při změně.
  //   minPrice – z historie produktu jen z cen k zaplacení (getPlausiblePayNowPrice), ale jen když historie dobu
  //     minima pokrývá (začíná nejpozději v jeho čase; stejné pravidlo jako getHistoricExtreme v dialogu historie).
  //     Starší minimum není čím ověřit – zůstává; jen je-li to právě cena s cashbackem / výkupem ze záznamu (pod jeho
  //     cenou k zaplacení), nahradí ho cena k zaplacení ze záznamu (nic nižšího k zaplacení neznáme)
  //   old/newLowestPrice – stojí-li poslední uložená nejnižší cena na cashbacku / výkupu, nastaví se cena
  //     k zaplacení a šipka se zahodí (jinak by první načtení po opravě ukázalo „zdražení“ o výši cashbacku)
  repairPayNowRecord(record, entries) {
    if (!record || typeof record !== "object") return false;
    let changed = false;
    const stored = record.minPrice;
    const prices = this.toPriceMap(record);
    const payNow = this.getPlausiblePayNowPrice(prices);
    const history = (Array.isArray(entries) ? entries : []).filter((entry) => Number.isFinite(entry?.t) && entry.p && typeof entry.p === "object");
    if (Number.isFinite(stored?.value) && history.length > 0 && stored.timestamp >= history[0].t) {
      let best = null;
      history.forEach((entry) => {
        const value = this.getPlausiblePayNowPrice(entry.p);
        if (value !== null && (!best || value < best.value)) best = { value, timestamp: entry.t };
      });
      if (best && best.value !== stored.value) {
        record.minPrice = best;
        changed = true;
      }
    } else if (Number.isFinite(stored?.value) && payNow !== null && stored.value < payNow && this.laterRefundTypes.some((type) => prices[type] === stored.value)) {
      record.minPrice = { value: payNow, timestamp: Number.isFinite(record.lastUpdated) ? record.lastUpdated : stored.timestamp };
      changed = true;
    }
    const withRefund = this.getPlausibleMinPrice(prices);
    const latest = Number.isFinite(record.newLowestPrice) ? record.newLowestPrice : record.oldLowestPrice;
    if (payNow !== null && withRefund !== null && withRefund < payNow && latest === withRefund) {
      record.oldLowestPrice = payNow;
      delete record.newLowestPrice;
      changed = true;
    }
    return changed;
  },

  // Pokles pod 1 % s desetinným místem, pod 0,1 % s jednou platnou číslicí – "-0 %" u malé slevy mate
  formatPercent(percent, domainKey) {
    const { locale } = this.domains[domainKey] || this.domains.alza_cz;
    const options = percent > 0 && percent < 0.1 ? { maximumSignificantDigits: 1 } : { maximumFractionDigits: percent < 1 ? 1 : 0 };
    return percent.toLocaleString(locale, options);
  },

  // Text poklesu ceny: "Benefit: 2 253 Kč → 2 250 Kč (-3 Kč, -0,1 %)"
  // vatRate = zobrazit bez DPH (getNetDisplayRate); procenta se nemění
  formatPriceDrop(lang, label, previous, price, domainKey, vatRate = null) {
    const format = (value) => this.formatPrice(value, domainKey, vatRate);
    const percent = this.formatPercent(((previous - price) / previous) * 100, domainKey);
    return this.translate(lang, "notifyPriceDrop", label, format(previous), format(price), this.formatPriceDifference(previous, price, domainKey, vatRate), percent);
  },

  // Zdražení – jen do přehledu změn v popupu a logu (neoznamuje se)
  formatPriceRise(lang, label, previous, price, domainKey, vatRate = null) {
    const format = (value) => this.formatPrice(value, domainKey, vatRate);
    const percent = this.formatPercent(((price - previous) / previous) * 100, domainKey);
    return this.translate(lang, "notifyPriceRise", label, format(previous), format(price), this.formatPriceDifference(price, previous, domainKey, vatRate), percent);
  },

  changeTextMaxLength: 200, // Starý text poklesu (štítek ceny a dvě ceny) delší nebyl – delší se nepřevádí

  // Starší uložené texty poklesu "Benefit: 228 Kč → 226 Kč (-1 %)" (log, přehled změn) převést
  // na nový tvar s částkou a desetinným místem. Ostatní texty beze změny
  upgradePriceDropText(text, url) {
    // Starý text je krátký (štítek a dvě ceny) – delší se nečte, vzor by se na něm zdržel; cena šipku neobsahuje
    if (typeof text !== "string" || text.length > this.changeTextMaxLength) return text;
    const match = text.match(/^(.+): (\S[^→]*?) → (\S[^→]*?) \(-\d+ %\)$/);
    if (!match || !this.isAlzaUrl(url)) return text;
    const domainKey = this.getDomainKey(new URL(url).hostname);
    const previous = this.parsePrice(match[2]);
    const price = this.parsePrice(match[3]);
    if (!(previous > price)) return text;
    return this.formatPriceDrop(this.domains[domainKey].lang, match[1], previous, price, domainKey);
  },

  // Ikona řádku změny: warning = výstraha k podezřelé ceně (suspiciousGap / suspiciousJump), target = dosažená cílová
  // cena (notifyTargetReached), jinak null. Pozná texty ve všech jazycích podle jejich šablon; starší uložené řádky
  // začínají emoji (⚠️ / 🎯) – ty se poznají podle něj (zobrazení ho odstraní přes stripChangeEmoji)
  getChangeIcon(text) {
    if (typeof text !== "string") return null;
    if (text.startsWith("⚠️")) return "warning";
    if (text.startsWith("🎯")) return "target";
    this.changeIconPatterns ??= Object.entries({ warning: ["suspiciousGap", "suspiciousJump"], target: ["notifyTargetReached"] }).flatMap(([icon, keys]) =>
      ["cz", "sk", "hu", "en"].flatMap((lang) => keys.map((key) => ({ icon, parts: this.getTemplateParts(lang, key) })))
    );
    return this.changeIconPatterns.find(({ parts }) => this.matchesTemplate(text, parts))?.icon ?? null;
  },

  // Pevné části šablony textu (mezi parametry {0}, {1}, {2}) – pro matchesTemplate
  getTemplateParts(lang, key) {
    return this.translate(lang, key, "\u0001", "\u0001", "\u0001").split("\u0001");
  },

  // Odpovídá text šabloně (parts z getTemplateParts; parametr = aspoň jeden znak)? Postupné hledání pevných částí
  // zleva – lineární i na dlouhém cizím textu (regulární výraz s několika „.+?“ se na něm zdržel na sekundy).
  // Nejbližší výskyt každé střední části nechá nejvíc místa pro zbytek, takže shoda se nepřehlédne
  matchesTemplate(text, parts) {
    if (parts.length === 1) return text === parts[0];
    if (!text.startsWith(parts[0])) return false;
    let position = parts[0].length;
    for (const part of parts.slice(1, -1)) {
      const found = text.indexOf(part, position + 1);
      if (found < 0) return false;
      position = found + part.length;
    }
    const last = parts[parts.length - 1];
    return text.endsWith(last) && text.length - last.length >= position + 1;
  },

  // Text řádku změny bez emoji na začátku (starší uložené řádky – ikonu teď přidá zobrazení)
  stripChangeEmoji(text) {
    return typeof text === "string" ? text.replace(/^(?:⚠️|🎯)\s*/u, "") : text;
  },

  // Druh řádku změny podle jeho textu (notifyPriceDrop / notifyPriceRise / notifyTargetReached / notifyNewPrice /
  // notifyNewCode / notifyPurchaseDrop / notifyAvailability) ve všech jazycích textů: down = zlevnění, nová cena,
  // nový kód, zlevnění po nákupu, cílová cena, naskladnění; up = zdražení; off = jiná změna dostupnosti
  // (nedostupné, prodej skončil…); warning = výstraha k podezřelé ceně; jinak null
  getChangeTone(text) {
    if (typeof text !== "string") return null;
    const langs = ["cz", "sk", "hu", "en"];
    const icon = this.getChangeIcon(text); // Jednou – shoda se šablonami ve 4 jazycích se počítá pro každý řádek
    if (icon === "warning") return "warning";
    // Nový kód a zlevnění po nákupu celým textem – „Nový slevový kód“ nezačíná jako „Nově“ (cz/sk), hu/en ano
    this.downLineTemplates ??= langs.flatMap((lang) => ["notifyNewCode", "notifyPurchaseDrop"].map((key) => this.getTemplateParts(lang, key)));
    if (this.downLineTemplates.some((parts) => this.matchesTemplate(text, parts))) return "down";
    if (/\(\+[^()]*%\)$/.test(text)) return "up";
    // Začátky textu „Nově …“ ve všech jazycích – spočítat jednou (volá se pro každý řádek přehledu i čísla na ikoně)
    this.newPricePrefixes ??= langs.map((lang) => this.translate(lang, "notifyNewPrice", "", "").split(" ")[0] + " ");
    if (/\(-[^()]*%\)$/.test(text) || icon === "target" || this.newPricePrefixes.some((prefix) => text.startsWith(prefix))) return "down";
    const availability = text.match(/ → (.+)$/);
    if (availability) return langs.some((lang) => this.getAvailabilityLabel("in", lang) === availability[1]) ? "down" : "off";
    return null;
  },

  // Barva čísla na ikoně pro nové změny (kaskáda): down = aspoň jedno zlevnění (zdražení ani ukončení neřeší),
  // up = aspoň jedno zdražení (ukončení neřeší), off = jen ukončení / nedostupnost. recent = přehled změn
  // ({ key, lines }), keys = nové (neviděné) produkty
  getBadgeTone(recent = [], keys = []) {
    const tones = new Set(
      (Array.isArray(recent) ? recent : []).filter((item) => item && keys.includes(item.key)).flatMap((item) => (item.lines || []).map((text) => this.getChangeTone(text)))
    );
    return ["down", "up", "off"].find((tone) => tones.has(tone)) || "down";
  },

  // === Parsování stránky produktu ===

  // Cena z textu Alzy ("29 490,-", "1 299,90 €") bez znaménka – rozdíl ceny se znaménkem: parsePriceDifference,
  // obecné číslo: toNumber. Pravidla čtení čísla: readNumberParts
  parsePrice(priceText) {
    return this.readNumber(priceText);
  },

  // Číselný údaj v textu: číslice, mezi nimi mezera před trojicí číslic (tisíce – obyčejná, pevná, úzká i úzká pevná
  // mezera), tečka nebo čárka. Jen první údaj – číslice celého textu slepené dohromady dávaly nesmysl („1 299,- Kč/1 ks“
  // jako 1 299,1). Vzor bez nejednoznačnosti (každé opakování začíná oddělovačem) – i dlouhý cizí text projde jednou
  numberToken: /\d+(?:[ \u00a0\u2009\u202f]\d{3}(?!\d)|[.,]\d+)*/,
  numberSpaces: /[ \u00a0\u2009\u202f]/g,

  // Jediné čtení čísla z textu Alzy pro ceny, ceny za jednotku, velikosti balení i parametry → { value (NaN = není),
  // decimals (počet desetinných míst) }. Česky, slovensky a maďarsky Alza tisíce odděluje mezerou a desetinná je
  // čárka; v anglické verzi (i API objednávek pro účet s angličtinou) jsou tisíce s čárkou a desetinná tečka
  // („3,439,-“, „1,299.90 €“), maďarsky a v e-mailech i tečka („12.990,-“). Oddělovač tisíců: čárka i tečka, když
  // jsou v údaji obě (desetinný je ten poslední), týž oddělovač víckrát, nebo jediný oddělovač a za ním právě tři
  // číslice po celé části 1–999 (cena na tři desetinná místa na Alze není: Kč a Ft celé, € na dvě; „0,125“ je
  // desetinné). groups = false: jediný oddělovač je vždy desetinný (kapacity, spotřeba, váha – „1,250 kg“, „268.8 Wh“)
  readNumberParts(text, { groups = true } = {}) {
    const token = String(text ?? "").match(this.numberToken)?.[0];
    if (!token) return { value: NaN, decimals: 0 };
    const plain = token.replace(this.numberSpaces, "");
    const separators = plain.match(/[.,]/g) || [];
    let decimal = null;
    if (new Set(separators).size > 1) decimal = separators[separators.length - 1];
    else if (separators.length === 1 && !(groups && /^[1-9]\d{0,2}[.,]\d{3}$/.test(plain))) decimal = separators[0];
    if (!decimal) return { value: Number(plain.replace(/[.,]/g, "")), decimals: 0 };
    const at = plain.lastIndexOf(decimal);
    const fraction = plain.slice(at + 1);
    return { value: Number(`${plain.slice(0, at).replace(/[.,]/g, "")}.${fraction}`), decimals: fraction.length };
  },

  // Číslo z textu (readNumberParts); signed = minus na začátku textu (i pomlčka „–“ a matematické „−“) dělá číslo
  // záporným – „,-“ na konci je konec ceny, ne znaménko
  readNumber(text, { groups = true, signed = false } = {}) {
    const { value } = this.readNumberParts(text, { groups });
    return signed && this.startsWithMinus(text) ? -value : value;
  },

  startsWithMinus(text) {
    return /^\s*[-−–]/.test(String(text ?? ""));
  },

  // Ceny uložené do 2026.12.3 z anglické verze Alzy: parsePrice četl čárku tisíců jako desetinnou („3,439,-“ jako
  // 3,439 Kč, „1,000,-“ jako 1 Kč). Oprava při další kontrole produktu: uložená cena pod 1 000, která vynásobená
  // tisícem padne do ±50 % některé z nově načtených cen, je tisícina skutečné ceny. Skutečná cena se tisíckrát
  // nezmění a cena 999 (správně uložená) po vynásobení k ceně 1 049 nesedí. references = nově načtené ceny.
  // Hodnota rovná některé z nových cen je skutečná cena (akce za 1 Kč), ne tisícina. Opravují se jen data
  // uložená před opravou čtení (thousandsFixedAt) – jinak by se skutečné nízké ceny násobily pořád dokola
  isThousandsMisread(value, references) {
    return (
      typeof value === "number" &&
      value > 0 &&
      value < 1000 &&
      !references.includes(value) &&
      references.some((reference) => reference > 0 && Math.abs(value * 1000 - reference) <= reference * 0.5)
    );
  },

  // Nově načtené ceny (ceny stránky, mapa typ → cena, nebo záznam) jako seznam čísel pro isThousandsMisread
  getThousandsReferences(prices) {
    return Object.values(this.toPriceMap(prices || {})).filter((value) => value > 0);
  },

  // Opraví tisíciny v historii produktu (mění entries) podle nově načtených cen; vrací počet opravených hodnot.
  // Jen záznamy začaté před opravou čtení (thousandsFixedAt) – pozdější ceny četl už opravený parsePrice
  repairThousandsHistory(entries, prices) {
    const references = this.getThousandsReferences(prices);
    if (references.length === 0 || !Array.isArray(entries)) return 0;
    let repaired = 0;
    entries.forEach((entry) => {
      if (typeof entry?.t === "number" && entry.t >= this.thousandsFixedAt) return;
      Object.entries(entry?.p && typeof entry.p === "object" ? entry.p : {}).forEach(([type, value]) => {
        if (!this.isThousandsMisread(value, references)) return;
        entry.p[type] = Math.round(value * 1000 * 100) / 100;
        repaired++;
      });
    });
    return repaired;
  },

  // Totéž v záznamu ceny (mění record): ceny podle typů, minimum / maximum, ceny šipky změny, ceny jiných stavů
  // a množstevní slevy. Vrací počet opravených hodnot. Záznam zapsaný po opravě čtení (lastUpdated od
  // thousandsFixedAt) už opravou prošel při tom zápisu (AlzaStore mergePrices) – znovu se neopravuje
  repairThousandsRecord(record, prices) {
    const references = this.getThousandsReferences(prices);
    if (references.length === 0 || !record || typeof record !== "object") return 0;
    if (typeof record.lastUpdated === "number" && record.lastUpdated >= this.thousandsFixedAt) return 0;
    let repaired = 0;
    const fix = (value) => {
      if (!this.isThousandsMisread(value, references)) return value;
      repaired++;
      return Math.round(value * 1000 * 100) / 100;
    };
    Object.entries(record).forEach(([key, value]) => {
      if (this.metaKeys.includes(key)) return;
      if (typeof value === "number") record[key] = fix(value);
      else if (value && typeof value === "object" && typeof value.price === "number") value.price = fix(value.price);
    });
    ["minPrice", "maxPrice", "maxLowestPrice"].forEach((key) => {
      if (record[key] && typeof record[key] === "object") record[key].value = fix(record[key].value);
    });
    ["oldLowestPrice", "newLowestPrice"].forEach((key) => {
      if (typeof record[key] === "number") record[key] = fix(record[key]);
    });
    const conditionPrices = record.conditions?.prices;
    if (conditionPrices && typeof conditionPrices === "object") Object.keys(conditionPrices).forEach((key) => (conditionPrices[key] = fix(conditionPrices[key])));
    if (Array.isArray(record.quantityTiers)) record.quantityTiers.forEach((tier) => Array.isArray(tier) && (tier[2] = fix(tier[2])));
    return repaired;
  },

  // Cena z detailu produktu: prázdný nebo nečíselný text („Zdarma“) = žádná cena, ne NaN / 0 (jako ve výpisu)
  parsePositivePrice(priceText) {
    const price = this.parsePrice(priceText);
    return price > 0 ? price : null;
  },

  // Řádky „Koupit s kódem …“ pod cenou na detailu (data-type). discountcoupon = kód výrobce/akce
  // (OPPO Find X10: „Koupit s kódem OPPOX10256GB“), ostatní dva = slevové kódy Alzy
  discountPromoTypes: ["discountcode", "discountcoupon", "discountcouponpaywall"],

  findPromoPriceElement(doc, dataTypes) {
    // Pro každý typ hledat jeho vlastní row a price element
    const selector = dataTypes.map((type) => `.promo-action-prices__row[data-type="${type}"]`).join(",");
    const parent = doc.querySelector(selector);

    if (!parent) return { element: null, parent: null };

    const priceElement = parent.querySelector(".promo-action-prices__price");
    return { element: priceElement, parent };
  },

  // Slevový kód z řádku „Koupit s kódem …“: odkaz javascript:detailOrder(…, 'KOD'), jinak slovo za „kódem“
  // v textu řádku; null = nenalezen. Slovo z textu celé (ne „kedvezm“ z „kuponkóddal kedvezményesen“), ne číslo
  // ani cena („s kódem 1299,-“, „… 12 €“)
  getPromoCode(row) {
    if (!row) return null;
    const href = row.querySelector('a[href*="detailOrder"]')?.getAttribute("href") || "";
    const fromHref = href.match(/'([^']+)'\s*\)\s*;?\s*$/)?.[1];
    const textMatch = row.textContent
      .replace(/\s+/g, " ")
      .match(/(?:kódem|kódom|kóddal|code)\s+([A-Za-z0-9][A-Za-z0-9_-]{2,})(?![\p{L}\p{N}_-])(?!\s*(?:[,.]\d|,-|Kč|€|Ft(?!\p{L})|EUR|HUF|CZK))/iu)?.[1];
    const fromText = textMatch && !/^\d+$/.test(textMatch) ? textMatch : null;
    const code = (fromHref || fromText || "").trim();
    return /^[A-Za-z0-9_-]{3,40}$/.test(code) ? code : null;
  },

  // Řádek „Cena s CashBack“: odkaz na stránku akce (článek Alzy s podmínkami) a název akce z popisku
  // („Cashback znamená … vyžaduje registraci.\n\nZimní Cashback na vybrané produkty Canon“ – poslední odstavec).
  // terms = absolutní adresa, nebo cesta od kořene webu (dořeší updateCashbackRegistry podle domény)
  getCashbackPromo(row) {
    const href = row?.querySelector(".promo-action-prices__name[href], a[href]")?.getAttribute("href")?.trim() || "";
    const terms = /^https:\/\//i.test(href) || /^\/(?!\/)/.test(href) ? href.slice(0, 500) : null;
    const parts = (row?.querySelector(".js-promo-action-prices__description")?.textContent || "")
      .split(/\n\s*\n/)
      .map((part) => part.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    const title = parts.length > 1 ? parts.at(-1).slice(0, 120) : null;
    return { terms, title };
  },

  // Ikona jen z vlastního řádku: řádek „Koupit s kódem“ má kupón jako vložené SVG (promo-action-prices__voucher-icon),
  // ne obrázek – první obrázek na stránce by byl cashbacku a kód by v seznamu ukazoval jeho ikonu
  extractPromoPrice(element, parent) {
    if (!element || !parent) return null;

    const price = this.parsePositivePrice(element.textContent);
    return price === null ? null : { price, icon: parent.querySelector?.(".promo-action-prices__icon")?.getAttribute("src") || null };
  },

  extractOriginalPrice(element) {
    if (!element) return null;
    return this.parsePositivePrice(element.textContent);
  },

  getSpecialPriceIcon(container) {
    if (!container) return null;

    const imgElement = container.querySelector(".price-box__header img, .ads-pb__header img");
    return imgElement ? imgElement.getAttribute("src") : null;
  },

  getSpecialPriceText(element) {
    return element ? element.textContent.toLowerCase() : "";
  },

  processSpecialPrice(price, text, container, icon) {
    if (price === null) return {};

    if (text.includes("b2b")) {
      return {
        b2b: {
          price,
          icon: container ? icon : null,
        },
      };
    }

    if (text.includes("benefit")) {
      return { benefit: price };
    }

    return { special: price };
  },

  cleanPriceObject(prices) {
    const cleanedPrices = { ...prices };
    Object.keys(cleanedPrices).forEach((key) => {
      if (cleanedPrices[key] === null) delete cleanedPrices[key];
    });
    return cleanedPrices;
  },

  extractPricesFromDocument(doc) {
    // Přeškrtnutá cena jen z hlavního cenového boxu (starý i nový vzhled Alzy). Stránka má i cenové boxy jiných
    // produktů – u zboží, které není skladem, dočte skript Alzy záložku Alternativy se zlevněnými dlaždicemi – a jejich
    // přeškrtnutá cena by se uložila jako původní cena produktu (do 2026.12.21; oprava historie removeForeignCompareEntries).
    // Celá stránka jen bez hlavního boxu
    const mainPriceBoxWrapper = doc.querySelector(".js-price-detail__main-price-box-wrapper");
    const comparePriceElement = (mainPriceBoxWrapper || doc).querySelector(".price-box__compare-price, .js-compare-price, .ads-pb__original-price--strike");
    const originalPrice = this.extractOriginalPrice(comparePriceElement);

    // Find promo elements
    const discountInfo = this.findPromoPriceElement(doc, this.discountPromoTypes);
    const scrappageInfo = this.findPromoPriceElement(doc, ["scrappage"]);
    const cashbackInfo = this.findPromoPriceElement(doc, ["cashback"]);
    const applusInfo = this.findPromoPriceElement(doc, ["applus"]);

    // Extract promo prices
    const discount = this.extractPromoPrice(discountInfo.element, discountInfo.parent);
    const scrappage = this.extractPromoPrice(scrappageInfo.element, scrappageInfo.parent);
    const cashback = this.extractPromoPrice(cashbackInfo.element, cashbackInfo.parent);
    const applus = this.extractPromoPrice(applusInfo.element, applusInfo.parent);
    // Kód k ceně – v seznamu jde zkopírovat a vložit s ním zboží do košíku (cart-warning.js)
    const discountCode = discount ? this.getPromoCode(discountInfo.parent) : null;
    if (discountCode) discount.code = discountCode;
    // Stránka akce a její název – připomínka registrace po nákupu (updateCashbackRegistry)
    if (cashback) Object.assign(cashback, this.getCashbackPromo(cashbackInfo.parent));

    // Build prices object
    const prices = {
      discount,
      scrappage,
      cashback,
      applus,
      original: originalPrice,
    };

    // Process special prices - look for main price box only, excluding NEO and alternative boxes
    let specialPriceElement = null;
    let specialPriceHeader = null;
    let specialPriceHeaderContainer = null;
    let priceBox = null;

    if (mainPriceBoxWrapper) {
      specialPriceElement = mainPriceBoxWrapper.querySelector(this.mainPriceSelector);
      specialPriceHeader = mainPriceBoxWrapper.querySelector(".price-box__header-text, .ads-pb__header");
      specialPriceHeaderContainer = mainPriceBoxWrapper;
      priceBox = mainPriceBoxWrapper.querySelector(".price-box, .js-price-box, .ads-pb");
    }

    const specialPrice = specialPriceElement ? this.parsePositivePrice(specialPriceElement.textContent) : null;
    const specialPriceText = this.getSpecialPriceText(specialPriceHeader);
    const specialPriceIcon = this.getSpecialPriceIcon(specialPriceHeaderContainer);

    // Black Friday box: hlavní cena je typu blackfriday, ne special
    const { isBlackFriday, isNormal: isNormalPriceBox } = this.classifyPriceBox(priceBox);
    const blackFridayPrice = isBlackFriday ? specialPrice : null;
    const hasHeaderText = specialPriceText && specialPriceText.trim().length > 0;
    let specialPrices = {};

    if (blackFridayPrice === null) {
      if (hasHeaderText) {
        // Special prices with header (b2b, benefit, etc.) - even if in normal box
        specialPrices = this.processSpecialPrice(specialPrice, specialPriceText, specialPriceHeaderContainer, specialPriceIcon);
      } else if (isNormalPriceBox && specialPrice !== null && !originalPrice) {
        // Normal price box without compare price and without header - use it as original
        specialPrices = { original: specialPrice };
      } else if (specialPrice !== null && originalPrice && specialPrice < originalPrice) {
        // Hlavní cena pod přeškrtnutou, ale bez nadpisu akce – platí hlavní cena (jinak by se jako aktuální uložila
        // vyšší přeškrtnutá). Stejně ve výpisu (extractPricesFromListingItem) – typy cen musí sedět s detailem
        specialPrices = { special: specialPrice };
      }
    }

    // Merge prices and clean nulls
    return this.cleanPriceObject({
      ...prices,
      ...specialPrices,
      blackfriday: blackFridayPrice,
    });
  },

  // Výsledek fetchProductPage ({ ok: false, error, status }) – má smysl stahovat znovu? Síť, timeout, 429
  // a chyby serveru ano; 404, přesměrování mimo Alzu a jiné 4xx ne (opakování by jen zatěžovalo Alzu)
  isRetryableFetchError({ status = 0, offsite = false } = {}) {
    if (status === 429 || status >= 500) return true;
    return status === 0 && !offsite;
  },

  // Je to vůbec detail produktu? (jinak nejspíš přihlášení, captcha nebo chybová stránka)
  isProductDocument(doc) {
    return Boolean(doc.querySelector("#detailItem, #h1c h1, .js-price-detail__main-price-box-wrapper, [data-testid='component-availability']"));
  },

  // Ceny (benefit, B2B…) se liší podle účtu – bez přihlášení se nesmí nic zapsat. Více nezávislých
  // znaků, ať jedna změna na webu Alzy hned nerozbije detekci. Přísně: stačí jeden znak
  // nepřihlášení → false; true jen když ho aspoň jeden znak potvrdí; null = nepodařilo se poznat
  getLoginState(doc) {
    const signals = [];

    // Záhlaví: nepřihlášený má tlačítko "Přihlásit se"
    const headerToggle = doc.querySelector('[data-testid="headerContextMenuToggle"]');
    if (headerToggle) signals.push(!headerToggle.querySelector('[data-testid="headerContextMenuToggleLogin"]'));

    // Komponenta dostupnosti: třída userIsLogged a API pro uživatele/anonymního
    if (doc.querySelector(".userIsLogged, [data-api-url*='/v1/users/']")) signals.push(true);
    if (doc.querySelector("[data-api-url*='/v1/anonymous/']")) signals.push(false);

    // Konfigurace stránky v inline skriptu
    for (const script of doc.querySelectorAll("script")) {
      const match = script.textContent.match(/"isUserLogged"\s*:\s*(true|false)/);
      if (match) {
        signals.push(match[1] === "true");
        break;
      }
    }

    if (signals.includes(false)) return false;
    return signals.length > 0 ? true : null;
  },

  // Přepínač "Zobrazovat ceny bez DPH" prohodí hlavní a vedlejší cenu v boxu. Hlavní cena je s DPH,
  // když vedlejší říká "bez DPH". true = s DPH, false = bez DPH, null = nepodařilo se poznat
  getVatState(doc) {
    const text = this.getSecondaryPriceText(doc);
    if (!text) return null;
    if (this.vatTextPatterns.mainWithVat.test(text)) return true;
    if (this.vatTextPatterns.mainWithoutVat.test(text)) return false;
    return null;
  },

  // Vedlejší cena v boxu: "bez DPH 22 306,-" = hlavní cena je s DPH; "s DPH …" = hlavní je bez DPH (přepínač).
  // Anglická verze Alzy: "without VAT 19,734,-" (ověřeno 2026-12-07); opačný případ podle obvyklých anglických tvarů
  vatTextPatterns: {
    mainWithVat: /^(bez dph|áfa nélkül|nettó|without vat)/,
    mainWithoutVat: /^(s dph|vč\. dph|áfával|áfa-val|bruttó|with vat|incl\. vat|including vat)/,
  },

  // Hlavní cena v cenovém boxu detailu (starší i nový vzhled Alzy)
  mainPriceSelector: ".price-box__primary-price, .js-price-box__primary-price__value, .ads-pb__price-value",

  // Text vedlejší ceny („bez DPH 22 306,-“) malými písmeny s jednou mezerou: z hlavního cenového boxu, jinak první na
  // stránce; "" = není
  getSecondaryPriceText(doc) {
    const box = doc.querySelector(".js-price-detail__main-price-box-wrapper");
    const element = box?.querySelector(".js-secondary-price") || doc.querySelector(".js-secondary-price");
    return element?.textContent.replace(/\s+/g, " ").trim().toLowerCase() || "";
  },

  // Smí se ceny z dokumentu uložit? Vrací klíč textu s důvodem, nebo null. Bez přihlášení chybí
  // benefit/B2B ceny, s přepínačem bez DPH by se uložily ceny bez daně – obojí by rozbilo historii
  getSaveProblem(doc, prices) {
    const loggedIn = this.getLoginState(doc);
    if (loggedIn === false) return "notifyProblemNotLogged";
    if (loggedIn === null) return "notifyProblemLoginUnknown";

    if (this.getPriceEntries(prices).length > 0) {
      const withVat = this.getVatState(doc);
      if (withVat === false) return "notifyProblemWithoutVat";
      if (withVat === null) return "notifyProblemVatUnknown";
    }
    return null;
  },

  // Detail bez znaku DPH: cenový box má cenu, ale vedlejší cena („bez DPH …“) na stránce chybí – zboží s nulovou
  // sazbou (knihy), kde je cena s DPH i bez stejná. getVatState pak neví a getSaveProblem by ukládání zablokoval
  isVatSignMissing(doc) {
    const box = doc.querySelector(".js-price-detail__main-price-box-wrapper");
    return Boolean(box?.querySelector(".js-price-box__primary-price__value")) && !doc.querySelector(".js-secondary-price");
  },

  // „DPH nejde ověřit“ u detailu bez znaku DPH (isVatSignMissing) dořeší jako výpisy bez znaku (browsing.js
  // resolveVat): porovnání s uloženou historií produktu, jinak ověření DPH z jiné stránky za poslední hodinu.
  // Vrací klíč problému (nebo null = smí se uložit). Jen kde je chrome.storage (ne v offscreen dokumentu)
  async resolveSaveProblem(problem, vatSignMissing, prices, domainKey, url) {
    if (problem !== "notifyProblemVatUnknown" || !vatSignMissing || !this.isKnownDomain(domainKey)) return problem;
    const historyKey = this.getHistoryKey(domainKey, url);
    const vatKey = this.storageKeys.vatCheck;
    const data = await chrome.storage.local.get([historyKey, vatKey]);
    const entries = this.normalizeHistory(data[historyKey], this.domains[domainKey].lang);
    const withVat = this.getVatFromKnownPrices([{ prices: this.toPriceMap(prices), entries }], domainKey) ?? this.getRecentVatCheck(data[vatKey], domainKey);
    if (withVat === true) return null;
    return withVat === false ? "notifyProblemWithoutVat" : problem;
  },

  // === Ceny bez DPH (volba „Zobrazovat ceny bez DPH“ v účtu Alzy) ===
  // Stránka i stažené detaily pak ukazují ceny bez DPH, do historie ale patří ceny s DPH. Převod (× sazba) by se
  // spletl o 1 Kč (Alza ceny bez DPH zaokrouhluje: cashback 49 579 bez DPH je 59 990, ne 59 991). Ceny s DPH proto
  // dává anonymní API Alzy (commodity/v1 s ceníkem účtu, bez cookies a osobního identifikátoru): s DPH vždy, i když
  // má účet volbu zapnutou, a akční ceny nezaokrouhlené. Zatím jen alza.cz – SK a HU nejsou ověřené
  grossPriceApi: { alza_cz: { host: "webapi.alza.cz", country: "CZ" } },
  grossPriceTimeoutMs: 10000,

  // Adresa anonymního dotazu na ceny produktu z adresy API, kterou má na stránce cenový box (data-api-url):
  // číslo produktu a ceník (pgrik – volba bez DPH ho mění, ceny ceníku ale zůstávají). Osobní identifikátor
  // (ucik) se nepřenáší. productUrl = adresa produktu – API musí patřit jemu. null = nejde
  getGrossPriceApiUrl(doc, domainKey, productUrl = null) {
    const api = this.isKnownDomain(domainKey) ? this.grossPriceApi[domainKey] : null;
    if (!api) return null;
    const productId = productUrl ? this.getProductId(productUrl) : null;
    const elements = [doc.querySelector(".js-price-detail__main-price-box-wrapper [data-api-url]"), ...doc.querySelectorAll("[data-api-url]")];
    for (const element of elements) {
      let url;
      try {
        url = new URL(element?.getAttribute("data-api-url") || "");
      } catch {
        continue;
      }
      const id = url.pathname.match(/^\/api\/commodity\/v\d+\/(\d+)(?:\/|$)/)?.[1];
      const pgrik = url.searchParams.get("pgrik");
      if (url.protocol !== "https:" || url.hostname !== api.host || !id || !/^[\w-]{1,64}$/.test(pgrik || "")) continue;
      if (productId && id !== productId) continue;
      return `https://${api.host}/api/commodity/v1/${id}?country=${api.country}&pgrik=${pgrik}&ucik=null`;
    }
    return null;
  },

  // Hlavní cena stránky bez DPH a vedlejší cena s DPH („s DPH 381,-“): { net, gross }, jinak null (stránka s DPH,
  // nebo cenu nejde přečíst). Kontrola, že API ukazuje tentýž ceník jako stránka
  getVatPair(doc) {
    const box = doc.querySelector(".js-price-detail__main-price-box-wrapper");
    const text = this.getSecondaryPriceText(doc);
    if (!this.vatTextPatterns.mainWithoutVat.test(text)) return null;
    const net = this.parsePositivePrice(box?.querySelector(this.mainPriceSelector)?.textContent ?? "");
    const gross = this.parsePositivePrice(text);
    return net && gross && gross >= net ? { net, gross } : null;
  },

  // Sazba DPH produktu (procenta) ze stránky v kterémkoli režimu: hlavní cena a vedlejší („bez DPH 315,-“ / „s DPH
  // 381,-“), poměr přichycený na sazbu domény (vatRates). Bez vedlejší ceny u ceny na alza.cz 0 (knihy). null = nejde
  getDocumentVatRate(doc, domainKey) {
    const rates = this.isKnownDomain(domainKey) ? this.vatRates[domainKey] : null;
    const box = doc.querySelector(".js-price-detail__main-price-box-wrapper");
    const main = this.parsePositivePrice(box?.querySelector(this.mainPriceSelector)?.textContent ?? "");
    if (!rates || !main) return null;
    const text = this.getSecondaryPriceText(doc);
    if (!text) return rates.includes(0) ? 0 : null;
    const other = this.parsePositivePrice(text);
    if (!other) return null;
    if (this.vatTextPatterns.mainWithVat.test(text)) return this.snapVatRate(main, other, domainKey);
    if (this.vatTextPatterns.mainWithoutVat.test(text)) return this.snapVatRate(other, main, domainKey);
    return null;
  },

  // Sazba domény, na kterou vychází poměr ceny s DPH a bez DPH (obě zaokrouhlené jako na stránce); null = žádná
  snapVatRate(gross, net, domainKey) {
    const step = this.getCurrencyStep(domainKey);
    const fits = (this.vatRates[domainKey] || []).filter((rate) => Math.abs(net * (1 + rate / 100) - gross) <= step * (1 + rate / 100) + 1e-9);
    return fits.length === 1 ? fits[0] : null;
  },

  // Sazba pro zobrazení mimo stránku Alzy (popup, nastavení, notifikace): doména, kde poslední ověření DPH našlo ceny
  // bez DPH (volba v účtu Alzy – storageKeys.vatCheck) → sazba produktu (záznam ceny), jinak základní sazba domény;
  // null = ukazovat s DPH
  getNetDisplayRate(vatChecks, domainKey, record = null) {
    if (!this.isKnownDomain(domainKey) || vatChecks?.[domainKey]?.withVat !== false) return null;
    return this.getRecordVatRate(record) ?? this.domains[domainKey].vatRate ?? null;
  },

  // Sazby pro zobrazení bez DPH k produktům ({ domain, url }) v popupu a nastavení: načte ověření DPH a záznamy cen jen
  // domén v režimu bez DPH (jinak nic navíc) a vrátí funkci (doména, adresa) → sazba | null (s DPH)
  async loadNetDisplayRates(items) {
    const vatKey = this.storageKeys.vatCheck;
    const { [vatKey]: checks } = await chrome.storage.local.get(vatKey);
    const net = (items || []).filter((item) => item && checks?.[item.domain]?.withVat === false && this.isAlzaUrl(item.url));
    const records = net.length > 0 ? await chrome.storage.local.get([...new Set(net.map(({ domain, url }) => this.getPriceKey(domain, url)))]) : {};
    return (domain, url = null) => this.getNetDisplayRate(checks, domain, url && this.isAlzaUrl(url) ? records[this.getPriceKey(domain, url)] : null);
  },

  // Adresy domén, kde poslední ověření DPH našlo ceny bez DPH ("alza.cz") – poznámka u cen v popupu a nastavení
  getNetDisplayHosts(vatChecks) {
    return Object.keys(this.domains)
      .filter((domain) => vatChecks?.[domain]?.withVat === false)
      .map((domain) => new URL(this.domains[domain].origin).hostname.replace(/^www./, ""));
  },

  // Sazba DPH pro texty bez DPH (kontrola na pozadí je píše v obou verzích): sazba produktu, jinak základní sazba domény
  getTextVatRate(domainKey, record = null) {
    return this.getRecordVatRate(record) ?? this.domains[domainKey]?.vatRate ?? null;
  },

  // Texty změny ve verzi podle režimu zobrazení domény v okamžiku zobrazení (přehled změn v popupu, notifikace) –
  // přepnutí „Zobrazovat ceny bez DPH“ v účtu Alzy se tak projeví i u změn zjištěných dřív. item = { domain?, url,
  // lines, linesGross?, linesNet?, price?, priceGross?, priceNet? }; záznamy starších verzí mají jen lines a price
  getItemDomain(item) {
    if (this.isKnownDomain(item?.domain)) return item.domain;
    return item?.url && this.isAlzaUrl(item.url) ? this.getDomainKey(new URL(item.url).hostname) : null;
  },

  isNetDisplay(vatChecks, item) {
    const domain = this.getItemDomain(item);
    return Boolean(domain) && vatChecks?.[domain]?.withVat === false;
  },

  // rate = sazba produktu pro převod záznamu starší verze (jinak základní sazba domény)
  getVatLines(item, vatChecks, rate = null) {
    const net = this.isNetDisplay(vatChecks, item);
    const lines = net ? item?.linesNet : item?.linesGross;
    if (Array.isArray(lines) && lines.length > 0) return lines;
    const old = Array.isArray(item?.lines) ? item.lines : [];
    if (!net || Array.isArray(item?.linesGross)) return old;
    const domain = this.getItemDomain(item);
    return old.map((text) => this.toNetChangeText(text, domain, rate ?? this.getTextVatRate(domain)));
  },

  getVatPrice(item, vatChecks, rate = null) {
    const net = this.isNetDisplay(vatChecks, item);
    const price = net ? item?.priceNet : item?.priceGross;
    if (price) return price;
    if (!net || !item?.price || item.priceGross) return item?.price || null;
    const domain = this.getItemDomain(item);
    return this.toNetChangeText(item.price, domain, rate ?? this.getTextVatRate(domain));
  },

  // Text změny uložený starší verzí (jen jedna verze – s DPH: starší verze ceny bez DPH neukazovaly) → bez DPH:
  // každá částka sazbou (s desetinnými místy, má-li je – cena za kus), rozdíl „A → B (-D“ z převedených cen jako
  // formatPriceDrop. Procenta, data a ostatní text beze změny
  toNetChangeText(text, domainKey, vatRate) {
    if (typeof text !== "string" || !(vatRate > 0) || !this.isKnownDomain(domainKey)) return text;
    const { currency, locale } = this.domains[domainKey];
    const space = "[\\s\\u00a0\\u202f]";
    const amount = `\\d{1,3}(?:${space}\\d{3})*(?:,\\d+)?${space}${currency}`;
    // Částky napsal formatPrice / formatUnitPrice (mezera tisíců, desetinná čárka) – jediná čárka je vždy desetinná
    const read = (value) => {
      const { value: number, decimals } = this.readNumberParts(value, { groups: false });
      return { net: number / (1 + vatRate / 100), decimals };
    };
    const write = ({ net, decimals }) =>
      decimals > 0 ? `${net.toLocaleString(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })} ${currency}` : this.formatPrice(this.roundShownPrice(net, domainKey), domainKey);
    const pattern = new RegExp(`(${amount}) → (${amount}) \\(([-+])${amount}|(${amount})`, "g");
    return text.replace(pattern, (match, from, to, sign, single) => {
      if (single) return write(read(single));
      const [a, b] = [read(from), read(to)].map(({ net }) => this.roundShownPrice(net, domainKey));
      return `${this.formatPrice(a, domainKey)} → ${this.formatPrice(b, domainKey)} (${sign}${this.formatPrice(Math.abs(b - a), domainKey)}`;
    });
  },

  // Stažená stránka v režimu bez DPH → ceny s DPH bez API (kontrola na pozadí nemá oprávnění k webapi.alza.cz):
  // hlavní cena s DPH je na stránce (vedlejší cena), ostatní ceny sazbou produktu (page.vatRate). Alza ceny bez DPH
  // zaokrouhluje, převod se tak může o krok měny splést – cena o krok jiná než uložená (lastPrices) se bere jako
  // uložená, ať nevzniká falešná změna. Přesné ceny doplní stránka seznamu nebo detail (API). null = nejde
  convertPageToGross(page, lastPrices, domainKey) {
    const pair = page?.grossSource?.pair;
    const rate = page?.vatRate;
    if (!pair || !Number.isInteger(rate) || this.snapVatRate(pair.gross, pair.net, domainKey) !== rate) return null;
    const step = this.getCurrencyStep(domainKey);
    const prices = {};
    for (const [type, value] of Object.entries(page.prices || {})) {
      const net = this.getNumericPrice(value);
      if (net === null || this.metaKeys.includes(type)) {
        prices[type] = value;
        continue;
      }
      const last = lastPrices?.[type];
      let gross = net === pair.net ? pair.gross : this.roundShownPrice(net * (1 + rate / 100), domainKey);
      if (typeof last === "number" && gross !== last && Math.abs(gross - last) <= step + 1e-9) gross = last;
      prices[type] = typeof value === "number" ? gross : { ...value, price: gross };
    }
    return { prices, ...this.toGrossMeta(page, 1 + rate / 100, domainKey) };
  },

  // Sazba DPH produktu ze záznamu ceny (null = neznámá – zobrazení pak základní sazbou domény)
  getRecordVatRate(record) {
    return Number.isInteger(record?.vatRate) ? record.vatRate : null;
  },

  // Cena bez DPH k uložené ceně s DPH (vatRate v procentech); bez sazby cena beze změny. Nezaokrouhluje – to
  // udělá formátování (formatPrice)
  toNetPrice(price, vatRate) {
    return typeof vatRate === "number" && vatRate > 0 && typeof price === "number" ? price / (1 + vatRate / 100) : price;
  },

  // Cena, jak se ukáže: bez DPH zaokrouhlená jako ceny Alzy, jinak beze změny
  toShownPrice(price, vatRate, domainKey) {
    return typeof vatRate === "number" && vatRate > 0 && typeof price === "number" ? this.roundShownPrice(this.toNetPrice(price, vatRate), domainKey) : price;
  },

  // Rozdíl dvou uložených cen (a − b) v režimu zobrazení – z ukázaných cen, ne převodem rozdílu: 2 392 → 2 389 Kč
  // s DPH je bez DPH 1 977 → 1 974 Kč, rozdíl 3 Kč (převod rozdílu by dal 2,48 → 2 Kč a text by nesouhlasil)
  formatPriceDifference(a, b, domainKey, vatRate = null) {
    return this.formatPrice(this.toShownPrice(a, vatRate, domainKey) - this.toShownPrice(b, vatRate, domainKey), domainKey);
  },

  // A zpět: cena s DPH k ceně bez DPH, kterou zadal uživatel (cílová cena), zaokrouhlená jako ceny Alzy
  toGrossPrice(price, vatRate, domainKey) {
    return typeof vatRate === "number" && vatRate > 0 ? this.roundShownPrice(price * (1 + vatRate / 100), domainKey) : price;
  },

  // Nejmenší krok ceny, jak ji Alza ukazuje: 1 Kč / 1 Ft, 1 cent (tolerance zaokrouhlení cen bez DPH)
  getCurrencyStep(domainKey) {
    return this.domains[domainKey]?.currency === "€" ? 0.01 : 1;
  },

  // Cena z hodnoty ceny v záznamu nebo na stránce (číslo, nebo { price, icon, code… }); null = není cena
  getNumericPrice(value) {
    if (typeof value === "number") return value;
    return this.isPlainObject(value) && typeof value.price === "number" ? value.price : null;
  },

  // Cena tak, jak ji Alza ukazuje: Kč a Ft celé, € na centy
  roundShownPrice(value, domainKey) {
    const step = this.domains[domainKey]?.currency === "€" ? 100 : 1;
    return Math.round(value * step) / step;
  },

  // Ceny s DPH z odpovědi API: { rate, values: [{ exact, shown }] } nebo null. rate = poměr ceny s DPH a bez DPH
  // hlavní ceny (sazba produktu, i snížená), exact = cena s DPH na haléře, shown = jak ji Alza ukazuje.
  // Hlavní cena (u ceny s AlzaPlus+ ta bez členství), přeškrtnutá a ceny akcí (kód, cashback, AlzaPlus+…)
  readGrossPrices(json, domainKey) {
    const info = json?.priceInfo;
    const gross = Number(info?.priceNoCurrency);
    const net = Number(info?.priceWithoutVatNoCurrency);
    if (!(gross > 0) || !(net > 0)) return null;
    const rate = gross / net;
    if (!(rate >= 1 && rate <= 1.3)) return null;
    const values = [];
    const add = (exact, text) => {
      const value = Number(exact);
      const shown = this.parsePositivePrice(String(text ?? "")) || (value > 0 ? this.roundShownPrice(value, domainKey) : null);
      if (shown) values.push({ exact: value > 0 ? value : shown, shown });
    };
    add(gross, info.priceWithVat);
    if (info.comparePrice || info.comparePriceValueRounded) add(info.comparePriceValueRounded, info.comparePrice);
    (Array.isArray(info.promoPrices) ? info.promoPrices : []).forEach((promo) => add(promo?.unformattedPrice, promo?.formattedPrice));
    return { rate, values };
  },

  // Cena s DPH k ceně bez DPH ze stránky: ta cena API, která po odečtení DPH vychází na cenu stránky (podle hodnoty,
  // ne převodem). Tolerance krok měny – Alza cenu bez DPH zaokrouhluje a přeškrtnutou cenu API dává jen zaokrouhlenou.
  // null = žádná, nebo dvě různé stejně blízko (raději neuložit)
  findGrossPrice(net, gross, domainKey) {
    const step = this.getCurrencyStep(domainKey);
    const close = gross.values
      .map((value) => ({ shown: value.shown, diff: Math.abs(value.exact / gross.rate - net) }))
      .filter(({ diff }) => diff <= step + 1e-9)
      .sort((a, b) => a.diff - b.diff);
    if (close.length === 0) return null;
    const rival = close.find(({ shown }) => shown !== close[0].shown);
    if (rival && rival.diff <= step / 2 + 1e-9) return null;
    return close[0].shown;
  },

  // Ceny stránky bez DPH ({ typ: cena | { price, … } }) → s DPH podle API, stejné typy a údaje. Hlavní cena musí
  // vyjít na vedlejší cenu s DPH ze stránky (pair), jinak API ukazuje jiný ceník. null = některá cena nesedí
  toGrossPrices(prices, gross, pair, domainKey) {
    if (!gross || !pair || this.findGrossPrice(pair.net, gross, domainKey) !== pair.gross) return null;
    const result = {};
    for (const [type, value] of Object.entries(prices || {})) {
      const net = this.getNumericPrice(value);
      if (net === null || this.metaKeys.includes(type)) {
        result[type] = value;
        continue;
      }
      const shown = this.findGrossPrice(net, gross, domainKey);
      if (shown === null) return null;
      result[type] = typeof value === "number" ? shown : { ...value, price: shown };
    }
    return result;
  },

  // Metaúdaje záznamu bez historie (ceny jiných stavů, množstevní slevy) jsou jiné produkty a řádky, API je nemá –
  // převod sazbou hlavní ceny (případná koruna rozdílu nevadí, nic se z nich neoznamuje)
  toGrossMeta({ conditions = null, quantityTiers = null }, rate, domainKey) {
    const convert = (value) => (typeof value === "number" ? this.roundShownPrice(value * rate, domainKey) : value);
    return {
      conditions: conditions?.prices ? { ...conditions, prices: Object.fromEntries(Object.entries(conditions.prices).map(([key, value]) => [key, convert(value)])) } : conditions,
      quantityTiers: Array.isArray(quantityTiers) ? quantityTiers.map((tier) => (Array.isArray(tier) ? [tier[0], tier[1], convert(tier[2])] : tier)) : quantityTiers,
    };
  },

  // Stránka v režimu bez DPH (živá nebo stažená) → ceny s DPH z API. source = { apiUrl, pair, prices, conditions,
  // quantityTiers }; vrací { prices, conditions, quantityTiers } s DPH, nebo null (nejde – ceny se neuloží jako
  // dosud). Volá se ze stránky Alzy (content script): API povoluje dotazy z www.alza.cz, ve Firefoxu proto
  // content.fetch (fetch content scriptu by šel z adresy rozšíření)
  async fetchGrossPrices(source, domainKey) {
    if (!source?.apiUrl || !source.pair) return null;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.grossPriceTimeoutMs);
    try {
      const pageFetch = typeof globalThis.content?.fetch === "function" ? globalThis.content.fetch.bind(globalThis.content) : fetch;
      const response = await pageFetch(source.apiUrl, { credentials: "omit", signal: controller.signal });
      if (!response.ok) return null;
      const gross = this.readGrossPrices(await response.json(), domainKey);
      const prices = this.toGrossPrices(source.prices, gross, source.pair, domainKey);
      return prices ? { prices, ...this.toGrossMeta(source, gross.rate, domainKey) } : null;
    } catch (error) {
      console.warn("AllyZap – ceny s DPH z API Alzy se nepodařilo načíst:", error?.message || error);
      return null;
    } finally {
      clearTimeout(timeoutId);
    }
  },

  getProductImage(doc) {
    const url = doc.querySelector('meta[property="og:image"]')?.getAttribute("content");
    return this.isAlzaImageUrl(url) ? url : null;
  },

  // Nadpis stránky produktu – zdroj názvu do historie pro seznam, službu na pozadí i detail (stejné znění)
  getProductName(doc) {
    return (doc.querySelector("#h1c h1") || doc.querySelector("h1"))?.textContent.replace(/\s+/g, " ").trim() || null;
  },

  // Nejnovější název z historie (záznam ho má jen tam, kde se změnil)
  getLatestName(entries) {
    for (let i = (entries?.length || 0) - 1; i >= 0; i--) {
      if (entries[i].n) return entries[i].n;
    }
    return null;
  },

  // Historie pro zobrazení (tabulka, počet změn, graf): záznamy lišící se jen názvem sloučit – ukazují
  // se změny cen a dostupnosti. Vrací kopie, uložená historie se nemění
  getPriceChangeHistory(entries) {
    // Přes díru ve sledování se neslučuje (mergeSameEntries) – stejná cena po dlouhé pauze není souvislé sledování
    return this.mergeSameEntries(entries || [], { names: false, copy: true });
  },

  // Dostupnost na detailu produktu (v seznamu se čte z položky seznamu). Alza markup mění,
  // proto více variant: React komponenta (přihlášený), starší span (anonymní HTML), schema.org
  extractAvailabilityFromDocument(doc) {
    const element = doc.querySelector('[data-testid*="availabilityText"], .avlVal');
    const text = element?.textContent.replace(/\s+/g, " ").trim();
    if (text) return text;

    const schemaCodes = { InStock: "in", PreOrder: "order", BackOrder: "order", OutOfStock: "out", SoldOut: "out", Discontinued: "ended" };
    for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
      const match = script.textContent.match(/"availability"\s*:\s*"https?:\/\/schema\.org\/(\w+)"/);
      if (match && schemaCodes[match[1]]) return schemaCodes[match[1]];
    }
    return null;
  },

  // === Dostupnost a historie ===

  // Text dostupnosti → kód (in/order/expected/out/ended); neznámý text se uloží zkrácený. Texty jazyka domény,
  // pak anglické – anglická verze Alzy („In stock > 5 pcs“) je na stejné doméně
  classifyAvailability(raw, lang) {
    if (raw === null || raw === undefined) return null;
    if (this.availabilityCodes.includes(raw)) return raw;
    if (typeof raw !== "string") return null;

    const text = raw.toLowerCase();
    for (const textLang of lang === "en" ? ["en"] : [lang, "en"]) {
      const startsWith = (key) => text.startsWith(this.translate(textLang, key).toLowerCase());
      if (startsWith("saleEnded")) return "ended";
      if (startsWith("inStock")) return "in";
      if (startsWith("onOrder")) return "order";
      if (startsWith("expected") || startsWith("inTransit")) return "expected";
      if (startsWith("currentlyUnavailable") || startsWith("notAvailable")) return "out";
    }
    return raw.slice(0, 40);
  },

  getAvailabilityLabel(code, lang) {
    if (code === null || code === undefined) return "–";
    const keys = { in: "inStock", order: "onOrder", expected: "expected", out: "notAvailable", ended: "saleEnded" };
    return keys[code] ? this.translate(lang, keys[code]) : code;
  },

  // Ceny záznamu jako [{ type, price, icon, code }] vzestupně podle ceny (code = slevový kód u ceny s kódem)
  getPriceEntries(prices) {
    const result = [];

    for (const [key, value] of Object.entries(prices)) {
      if (this.metaKeys.includes(key) || this.ignoredPriceTypes.includes(key)) continue;

      const numericPrice = this.getNumericPrice(value);
      if (numericPrice === null || Number.isNaN(numericPrice)) continue;

      result.push({
        price: numericPrice,
        type: key,
        icon: typeof value === "object" && value?.icon ? value.icon : null,
        code: typeof value === "object" && typeof value?.code === "string" ? value.code : null,
        // Cashback: stránka akce a název akce – tooltip ukáže termíny nákupu a registrace (price-card.js)
        ...(typeof value?.terms === "string" && { terms: value.terms, title: typeof value.title === "string" ? value.title : null }),
      });
    }

    return result.sort((a, b) => a.price - b.price);
  },

  toPriceMap(prices) {
    return Object.fromEntries(this.getPriceEntries(prices || {}).map(({ type, price }) => [type, price]));
  },

  isSamePriceMap(a, b) {
    a = a || {};
    b = b || {};
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
  },

  // Stejná data (objekty a pole do hloubky) bez ohledu na pořadí klíčů – úložiště ho nezaručuje a porovnání
  // textů JSON by kvůli němu hlásilo změnu, která není
  isSameData(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && this.isSameData(a[key], b[key]));
  },

  // Prodejní cena = nejnižší z nabízených cen ({ typ: cena }), null = produkt se neprodává
  getLowestPrice(priceMap) {
    const values = Object.values(priceMap || {});
    return values.length > 0 ? Math.min(...values) : null;
  },

  // Cena k zaplacení při nákupu: nejnižší bez cashbacku a výkupu (ty se vrací až potom); null = jen takové ceny
  getPayNowPrice(priceMap) {
    const values = Object.entries(priceMap || {})
      .filter(([type]) => !this.laterRefundTypes.includes(type))
      .map(([, price]) => price);
    return values.length > 0 ? Math.min(...values) : null;
  },

  // Nejnižší cena platí jen s cashbackem / výkupem (cena k zaplacení je vyšší): jeho typ, jinak null
  getLaterRefundType(priceMap) {
    const lowest = this.getLowestPrice(priceMap);
    const payNow = this.getPayNowPrice(priceMap);
    if (lowest === null || (payNow !== null && payNow <= lowest)) return null;
    return this.laterRefundTypes.find((type) => priceMap[type] === lowest) ?? null;
  },

  // Cena s poznámkou „s cashbackem“ / „s výkupem“, když platí jen s ním (getLaterRefundType)
  withLaterRefundNote(lang, text, priceMap) {
    const type = this.getLaterRefundType(priceMap);
    return type ? this.translate(lang, `priceWith_${type}`, text) : text;
  },

  // Běžná cena se přeškrtne, jen když jde opravdu zaplatit míň (benefit, AlzaPlus+, kód, akce). Cashback a výkup
  // platí jen za podmínek (registrace, odevzdání starého zařízení) a peníze se vrací až potom – běžná cena dál platí
  isOriginalSuperseded(priceMap) {
    const original = priceMap?.original;
    const payNow = this.getPayNowPrice(priceMap);
    return typeof original === "number" && payNow !== null && payNow < original;
  },

  // Množstevní slevy ze záznamu – i z importu zálohy, proto kontrola tvaru; null = produkt je nemá
  getQuantityTiers(record) {
    const tiers = record?.quantityTiers;
    const valid = Array.isArray(tiers) && tiers.length > 1 && tiers.every(
      (tier) => Array.isArray(tier) && tier.length === 3 && tier.every(Number.isFinite) && tier[0] >= 1 && tier[1] >= tier[0] && tier[2] > 0
    );
    return valid ? tiers : null;
  },

  // Cena za kus při daném počtu kusů: stupeň množstevní slevy, ale nejvýš nejnižší nabízená cena. Jestli se
  // slevový kód nebo AlzaPlus+ se stupni sčítá, nevíme – počítáme opatrně tu nižší z obou
  getQuantityUnitPrice(tiers, lowest, quantity) {
    const tier = tiers?.find(([from, to]) => quantity >= from && quantity <= to);
    return tier && tier[2] < lowest ? tier[2] : lowest;
  },

  // Zrušená objednávka nebo vrácené zboží (stav v jazyce domény: „Vráceno“, „Vrátené“, „Visszaküldve“,
  // „Returned“) – do hlídání po nákupu nepatří
  isCancelledOrder(state) {
    return /zru[sš]|storn|cancel|t[oö]r[oö]l/i.test(String(state || "")) || this.isReturnedItem(state);
  },

  // Jen vrácené zboží (ne zrušená objednávka) – v Mých nákupech zůstává v přehledu se stavem „vráceno“
  isReturnedItem(state) {
    return /vr[aá]cen|vr[aá]ten|visszak[uü]ld|visszav[eé]t|return|refund/i.test(String(state || ""));
  },

  // Nejmenší rozdíl ceny, který není jen zaokrouhlení: 1 Kč / 1 Ft, ale 5 centů (1 € by u levného zboží bylo i 5 %)
  getPriceTolerance(domainKey) {
    return this.domains[domainKey]?.currency === "€" ? 0.05 : 1;
  },

  // Koupené zboží z detailu objednávky (API „Moje objednávky“, parts[].items[]): [{ key, url, name, image, price,
  // count, boughtAt, returnUntil }] – price = cena za kus („428 Kč/ks“), returnUntil = boughtAt + returnDays (lhůta z nastavení).
  // Objednávka s jediným zbožím: záporné řádky (slevový kód je zvláštní řádek objednávky) se odečtou od ceny –
  // kromě těch, které jen ruší cenu služby (doprava 69 + sleva na dopravné −69). S víc zbožím jen procentní sleva
  // k položce, kterou jde jednoznačně přiřadit podle částky (parseOrderDiscountPercent).
  // Dárkový šek („Sleva na zboží – dárkový šek“) je platba, ne sleva – cenu kusu nesnižuje (giftVoucherLine).
  // Vrácené zboží (stav položky, banner „Produkt byl vrácen“, dobropis) se nevrací – hlídání po nákupu by u něj dál
  // radilo „vraťte a kupte znovu“. includeReturned = i s ním (Moje nákupy potřebují jeho cenu, aby ji odečetly
  // z výdajů; části-dobropisy si vynechají samy)
  giftVoucherLine: /dárkov|darčekov|ajándék|gift/i, // Řádek objednávky s dárkovým šekem (i párování poukazů – matchVoucherUses)
  parseOrderPurchases(detail, domainKey, { includeReturned = false, returnDays = this.purchaseReturnDays } = {}) {
    const origin = this.domains[domainKey]?.origin;
    const result = [];
    const allParts = Array.isArray(detail?.parts) ? detail.parts : [];
    const parts = includeReturned ? allParts : this.getOrderGoodsParts(detail, domainKey);
    // Zboží z vynechaných dobropisů a zboží s bannerem vratky
    const credited = new Set(allParts.filter((part) => !parts.includes(part)).flatMap((part) => (Array.isArray(part?.items) ? part.items : []).map((item) => Number(item?.commodityId))));
    const returnBanner = (item) => (Array.isArray(item?.warrantyClaimMessageBanners) ? item.warrantyClaimMessageBanners : []).some((banner) => /ReturnGoods/i.test(String(banner?.warrantyClaimIconUri || "")));
    // Položka, která se nepočítá: zrušená vždy; vrácená jen pro hlídání po nákupu
    const dropped = (item) =>
      includeReturned
        ? this.isCancelledOrder(item?.status) && !this.isReturnedItem(item?.status)
        : this.isCancelledOrder(item?.status) || returnBanner(item) || credited.has(Number(item?.commodityId));
    const tolerance = this.getPriceTolerance(domainKey);
    const lineOf = (item) => {
      const text = String(item?.pricePerItem || "");
      const price = this.parsePositivePrice(text);
      const count = Number(item?.count) || 1;
      return price ? { negative: this.startsWithMinus(text), total: price * count } : null;
    };
    parts.forEach((part) => {
      const boughtAt = Date.parse(part?.created || detail?.created);
      if (!Number.isFinite(boughtAt) || !origin) return;
      (Array.isArray(part?.items) ? part.items : []).forEach((item) => {
        // Jen zboží: služby (doprava) a poukazy (sleva na dopravné, záporná cena) adresu produktu nemají
        const priceText = String(item?.pricePerItem || "");
        const price = this.startsWithMinus(priceText) ? null : this.parsePositivePrice(priceText);
        if (!price || dropped(item)) return;
        // Adresa musí sedět s číslem zboží (getOrderItemUrl – i skupina variant „…?dq=123“)
        const url = this.getOrderItemUrl(item, origin);
        if (!url) return;
        const id = Number(item.commodityId);
        result.push({
          key: `${domainKey}_${id}`,
          url,
          name: typeof item.commodityName === "string" ? item.commodityName : null,
          image: this.isAlzaImageUrl(item.imageUrl) ? item.imageUrl : null,
          price,
          count: Number(item.count) || 1,
          boughtAt,
          returnUntil: boughtAt + returnDays * this.dayMs,
        });
      });
    });
    const items = parts.flatMap((part) => (Array.isArray(part?.items) ? part.items : []));
    // Zrušená (vrácená) položka mezi zboží nepatří – jinak by se slevový kód jedinému zbylému zboží neodečetl
    const goods = items.filter((item) => item?.commodityUrl && lineOf(item) && !lineOf(item).negative && !dropped(item));
    const services = items.filter((item) => !item?.commodityUrl && lineOf(item) && !lineOf(item).negative).map((item) => lineOf(item).total);
    const discounts = [];
    items.forEach((item) => {
      const line = lineOf(item);
      if (!line?.negative) return;
      // Dárkový šek je způsob platby – zboží stálo stejně, jen se část zaplatila šekem
      if (this.giftVoucherLine.test(String(item?.commodityName || ""))) return;
      const service = services.findIndex((total) => Math.abs(total - line.total) < 0.01);
      if (service >= 0) services.splice(service, 1);
      else discounts.push({ total: line.total, name: String(item?.commodityName || ""), percent: this.parseOrderDiscountPercent(item?.commodityName) });
    });
    // Kód produktu („WR173b1“) API u zboží nemá – jen v adrese obrázku (image.alza.cz/products/WR173b1/WR173b1.jpg)
    const codeOf = (item) => String(item?.imageUrl || "").match(/\/products\/([A-Za-z0-9]+)\//)?.[1]?.toLowerCase() || null;
    const subtract = (purchase, discount) => {
      const total = purchase.price * purchase.count;
      if (discount > 0 && discount < total) purchase.price = Math.round(((total - discount) / purchase.count) * 100) / 100;
    };
    if (result.length === 1 && goods.length === 1) {
      subtract(result[0], discounts.reduce((sum, { total }) => sum + total, 0));
    } else if (goods.length > 1) {
      // Víc zboží: sleva k položce („Sleva 30% k položce CIS1415“ – AlzaPlus+) patří zboží s tímto kódem; bez shody
      // kódu procentní sleva tomu jedinému zboží, u kterého částka odpovídá procentu z ceny řádku nebo jednoho kusu.
      // Ostatní slevy (pevná částka bez kódu, sleva na celou objednávku) nepřiřadíme
      discounts.forEach(({ total, name, percent }) => {
        const words = new Set((name.match(/[A-Za-z0-9]{4,}/g) || []).map((word) => word.toLowerCase()));
        let matches = goods.filter((item) => words.has(codeOf(item)));
        if (matches.length !== 1 && percent) {
          const fits = (amount) => Math.abs((amount * percent) / 100 - total) <= Math.max(tolerance, total * 0.02);
          matches = goods.filter((item) => fits(lineOf(item).total) || fits(lineOf(item).total / (Number(item.count) || 1)));
        }
        if (matches.length !== 1) return;
        const purchase = result.find(({ key }) => key === `${domainKey}_${Number(matches[0].commodityId)}`);
        if (purchase) subtract(purchase, total);
      });
    }
    return result;
  },

  // === Moje nákupy: všechno koupené z archivu objednávek (volba ownedItems, AlzaOwned v shared/orders.js) ===
  // Archiv „Moje objednávky“ (…/orders/archive?offset=&limit=) vrací objednávky od nejnovější, u zboží adresu, název,
  // značku a kategorii – cenu kusu a možnost reklamace až detail objednávky (parseOwnedDetails).
  ownedPageSize: 100, // Objednávek na jeden dotaz do archivu
  ownedMaxPages: 30, // Nejvýš tolik dotazů do archivu za jedno načtení (první načtení dlouhé historie pokračuje příště)
  ownedDetailsPerRun: 20, // Detailů objednávek (cena kusu, reklamace) za jeden běh na pozadí
  ownedDetailMonths: 25, // Detaily jen u objednávek z této doby – starší už v běžné záruce nejsou
  ownedDetailVersion: 2, // Zvýšit po změně čtení detailu: načtené detaily se postupně načtou znovu (2 = dobropisy, reklamace, kusy)
  ownedSyncHours: 12, // Nové objednávky v archivu se hledají nejvýš jednou za tuto dobu
  warrantyMonths: 24, // Zákonná odpovědnost za vady; delší záruku pozná API („lze reklamovat“ i po této době)
  warrantyReminderDays: 30, // Připomínka konce záruky tolik dní předem
  warrantyRecheckDays: 60, // Po konci běžné záruky se detail načte ještě jednou – delší záruka (stále „lze reklamovat“)
  warrantyExtendedRecheckDays: 90, // Delší záruka se pak ověřuje znovu po této době, dokud reklamovat jde
  ownedSettleDays: 30, // Detail načtený dřív než tolik dní po nákupu se pak načte znovu (vrácení, první reklamace)
  ownedClaimRecheckDays: 30, // Rozpracovaná reklamace se ověřuje znovu po této době
  // Připomínka konce záruky jen u dražšího zboží (za kus) – jinak by chodila i kvůli bateriím a kabelům
  warrantyReminderMinPrice: { Kč: 1000, "€": 40, Ft: 15000 },

  // Stránka objednávky v „Můj účet“ podle čísla objednávky; null = neznámá doména nebo číslo
  getOrderUrl(domainKey, order) {
    const origin = this.domains[domainKey]?.origin;
    return origin && /^\d{1,20}$/.test(String(order || "")) ? `${origin}/my-account/order-details-${order}.htm` : null;
  },

  // Adresa zboží z položky objednávky (commodityUrl + commodityId); null = není zboží Alzy nebo adresa nesedí s číslem
  getOrderItemUrl(item, origin) {
    const id = Number(item?.commodityId);
    if (!Number.isInteger(id) || id <= 0 || !item?.commodityUrl || !origin) return null;
    try {
      const link = new URL(String(item.commodityUrl), origin);
      if (!this.isAlzaUrl(link.href) || this.getProductId(link.pathname + link.search) !== String(id)) return null;
      // Skupina variant („…?dq=123“) – číslo produktu je jen v parametru, ten musí zůstat
      return this.getProductId(link.pathname) === String(id) ? link.origin + link.pathname : `${link.origin}${link.pathname}?dq=${id}`;
    } catch {
      return null; // Poškozená adresa – položka se přeskočí
    }
  },

  // Jedna stránka archivu objednávek → { total (objednávek v archivu), count (na této stránce), orders: [{ id, t,
  // total (částka objednávky), cancelled, items: [{ key, url, name, image, brand, cat: [..], n }] }] }; null = odpověď nesedí
  parseArchivePage(json, domainKey) {
    const origin = this.domains[domainKey]?.origin;
    if (!origin || !json || typeof json !== "object" || !Array.isArray(json.value)) return null;
    const text = (value) => (typeof value === "string" && value.trim() ? value.trim() : null);
    const orders = [];
    json.value.forEach((order) => {
      const id = String(order?.orderId || "");
      const t = Date.parse(order?.created);
      if (!/^\d{1,20}$/.test(id) || !Number.isFinite(t)) return;
      const items = [];
      (Array.isArray(order.items) ? order.items : []).forEach((item) => {
        // Vrácené zboží v přehledu zůstává (stav „vráceno“, odečte se z výdajů); zrušená položka koupená nebyla
        const returned = this.isReturnedItem(item?.status);
        const url = this.isCancelledOrder(item?.status) && !returned ? null : this.getOrderItemUrl(item, origin);
        if (!url) return;
        const key = `${domainKey}_${Number(item.commodityId)}`;
        // count = kusů v této objednávce; purchasedPiecesCount je součet za všechny objednávky zboží, ne za tuto
        const n = Number(item.count) > 0 ? Number(item.count) : 1;
        // Totéž zboží na dvou řádcích objednávky = jeden nákup, kusy se sčítají
        const same = items.find((other) => other.key === key);
        if (same) {
          same.n += n;
          if (!returned) delete same.ret;
          return;
        }
        items.push({
          key,
          url,
          name: text(item.commodityName),
          image: this.isAlzaImageUrl(item.imageUrl) ? item.imageUrl : null,
          brand: text(item.brand),
          cat: [item.categorySegment1, item.categorySegment2, item.categorySegment3].map(text).filter(Boolean),
          n,
          ...(returned && { ret: true }),
        });
      });
      orders.push({ id, t, total: this.parsePositivePrice(String(order.totalPrice || "")) || null, cancelled: this.isCancelledOrder(order.state), items });
    });
    const total = Number(json.paging?.size);
    return { total: Number.isFinite(total) && total >= 0 ? total : null, count: json.value.length, orders };
  },

  // Zapíše objednávky z archivu do přehledu koupeného zboží (owned: { klíč produktu: { url, domain, name, image, brand,
  // cat, buys: [{ t, n, o }] } }) a do přehledu objednávek domény (orders: { číslo: [čas, částka] }). Nákup = produkt
  // v jedné objednávce (o = číslo objednávky). Zrušená objednávka své nákupy odebere. Vrací počet nových nákupů
  mergeOwnedOrders(owned, orders, parsed, domainKey) {
    let added = 0;
    parsed.forEach((order) => {
      if (order.cancelled) {
        if (!orders[order.id]) return;
        delete orders[order.id];
        Object.entries(owned).forEach(([key, product]) => {
          if (product?.domain !== domainKey || !Array.isArray(product.buys)) return;
          product.buys = product.buys.filter((buy) => buy.o !== order.id);
          if (product.buys.length === 0) delete owned[key];
        });
        return;
      }
      if (order.items.length === 0) return; // Jen služby (dárkový poukaz, doprava…)
      // Místo doručení (třetí položka) zjistil detail objednávky – archiv ho nemá, zůstává
      const place = Array.isArray(orders[order.id]) && typeof orders[order.id][2] === "string" ? [orders[order.id][2]] : [];
      orders[order.id] = [order.t, order.total, ...place];
      order.items.forEach((item) => {
        const product = owned[item.key] && typeof owned[item.key] === "object" ? owned[item.key] : { url: item.url, domain: domainKey, buys: [] };
        if (!Array.isArray(product.buys)) product.buys = [];
        const newest = !product.buys.some((buy) => buy.t > order.t);
        // Název, obrázek a zařazení z nejnovějšího nákupu (Alza zboží přejmenovává)
        if (newest || !product.name) Object.assign(product, { url: item.url, name: item.name || product.name || null, image: item.image || product.image || null, brand: item.brand || product.brand || null, cat: item.cat.length ? item.cat : product.cat || [] });
        const known = product.buys.find((buy) => buy.o === order.id);
        if (known) known.n = Math.max(known.n || 0, item.n);
        else {
          product.buys.push({ t: order.t, n: item.n, o: order.id });
          product.buys.sort((a, b) => a.t - b.t);
          added++;
        }
        // Vrácené podle archivu (stav položky) – i u nákupu, který už v přehledu je a vrátil se až později
        if (item.ret) (known || product.buys.find((buy) => buy.o === order.id)).ret = true;
        owned[item.key] = product;
      });
    });
    return added;
  },

  // Části objednávky bez dobropisů. Vrácené zboží je v detailu dvakrát: ve faktuře (s bannerem „Produkt byl vrácen …“)
  // a znovu v dobropisu – tam bez banneru a bez možnosti reklamace, i se svými slevovými řádky. Název části („Dobropis“)
  // je v každém jazyce jiný, proto podle obsahu: dobropis = každé jeho zboží je i v jiné části, kde ho jde reklamovat
  // nebo má banner
  getOrderGoodsParts(detail, domainKey) {
    const origin = this.domains[domainKey]?.origin;
    const live = (item) => item.onClaimItemGuideClick?.enabled === true || (Array.isArray(item.warrantyClaimMessageBanners) && item.warrantyClaimMessageBanners.length > 0);
    const parts = (Array.isArray(detail?.parts) ? detail.parts : []).map((part) => ({ part, goods: (Array.isArray(part?.items) ? part.items : []).filter((item) => this.getOrderItemUrl(item, origin)) }));
    const elsewhere = (item, index) => parts.some((other, otherIndex) => otherIndex !== index && other.goods.some((candidate) => candidate.commodityId === item.commodityId && live(candidate)));
    return parts.filter(({ goods }, index) => goods.length === 0 || !goods.every((item) => !live(item) && elsewhere(item, index))).map(({ part }) => part);
  },

  // Detail objednávky → { klíč produktu: { p (cena kusu po slevách; null = nezjištěna), claim (lze reklamovat),
  // ret (zboží z této objednávky už nemáte: ikona ReturnGoods nebo dobropis na ně – odstoupení i reklamace vyřízená
  // vrácením peněz či náhradním kusem v jiné objednávce), rma (šlo o reklamaci, ne o odstoupení: ikona WarrantyClaim
  // nebo číslo případu jiné řady než vratky „AVRA…“ – texty banneru jsou v každém jazyce jiné), n (kusů) } }.
  // Zboží na víc řádcích: jde-li aspoň jeden kus reklamovat, nákup trvá. Zboží ve víc částech, které nikde nejde
  // reklamovat a nemá banner = zaplacená objednávka, která se vrací bez převzetí (faktura + účetní dobropis) – také ret
  parseOwnedDetails(detail, domainKey) {
    const origin = this.domains[domainKey]?.origin;
    const parts = this.getOrderGoodsParts(detail, domainKey);
    const keyOf = (item) => `${domainKey}_${Number(item.commodityId)}`;
    // Zboží z vynechaných dobropisů – peníze za ně se vrátily nebo započetly do jiné objednávky
    const credited = new Set((Array.isArray(detail?.parts) ? detail.parts : []).filter((part) => !parts.includes(part)).flatMap((part) => part.items.filter((item) => this.getOrderItemUrl(item, origin)).map(keyOf)));
    const prices = Object.fromEntries(this.parseOrderPurchases({ ...detail, parts }, domainKey, { includeReturned: true }).map((purchase) => [purchase.key, purchase.price]));
    // Firemní nákup (fakturační údaje s IČO) – jen příznak, údaje se neukládají. Záruka pro firmy bývá jiná
    const biz = (Array.isArray(detail?.parts) ? detail.parts : []).some((part) => String(part?.billingAddress?.identificationNumber || "").trim() !== "");
    const found = {};
    parts.forEach((part) => {
      (Array.isArray(part?.items) ? part.items : []).forEach((item) => {
        if (!this.getOrderItemUrl(item, origin)) return;
        const key = keyOf(item);
        // Banner: ikona + řada čísla případu („AVRA262…“ = vratka, „ASRE…“ / „ASKU…“ = reklamace)
        const banners = (Array.isArray(item.warrantyClaimMessageBanners) ? item.warrantyClaimMessageBanners : []).map((banner) => ({
          icon: String(banner?.warrantyClaimIconUri || "").split("/").pop(), // jen název souboru – složka se jmenuje „warrantyClaims“
          series: String(banner?.message?.actions?.warrantyClaimDetail?.name || "").replace(/[^a-z]/gi, ""),
        }));
        const entry = (found[key] ||= { claim: false, back: false, claimed: false, counts: new Map() });
        entry.claim ||= item.onClaimItemGuideClick?.enabled === true;
        entry.back ||= this.isCancelledOrder(item.status) || banners.some(({ icon }) => /ReturnGoods/i.test(icon));
        entry.claimed ||= banners.some(({ icon, series }) => /WarrantyClaim/i.test(icon) || (series !== "" && !/VRA/i.test(series)));
        entry.counts.set(part, (entry.counts.get(part) || 0) + (Number(item.count) > 0 ? Number(item.count) : 1));
      });
    });
    return Object.fromEntries(
      Object.entries(found).map(([key, { claim, back, claimed, counts }]) => {
        const pieces = [...counts.values()];
        const refunded = !claim && !back && !claimed && pieces.length > 1;
        const n = refunded ? Math.max(...pieces) : pieces.reduce((sum, count) => sum + count, 0);
        // guess = „vráceno“ jen z odhadu (zboží ve víc částech bez možnosti reklamace) – po konci záruky nejde
        // reklamovat nic, tam odhad neplatí (applyOwnedDetails)
        const guess = refunded && !credited.has(key);
        return [key, { p: prices[key] ?? null, claim, ret: !claim && (back || refunded || credited.has(key)), rma: !claim && claimed, n, ...(biz && { biz: true }), ...(guess && { guess: true }) }];
      })
    );
  },

  // Doplní nákupům z jedné objednávky údaje z jejího detailu (at = čas načtení detailu – i u zboží, které v něm chybí;
  // dv = verze čtení detailu, viz ownedDetailVersion; biz = firemní nákup). warranties = { klíč produktu: { m, b } }
  // – záruka z detailu produktu (getDocumentWarranty, uložená se záznamem ceny): nákup si ji vezme (w = měsíce), když
  // sedí druh nákupu (b = „pro firemní nákupy“)
  applyOwnedDetails(owned, orderId, details, domainKey, now = Date.now(), warranties = {}) {
    Object.entries(owned).forEach(([key, product]) => {
      if (product?.domain !== domainKey || !Array.isArray(product.buys)) return;
      const buy = product.buys.find((candidate) => candidate.o === orderId);
      if (!buy) return;
      const found = details[key];
      if (found) {
        // Po konci záruky nejde reklamovat nic – odhad vratky (guess) by z běžného nákupu udělal vrácený
        const ret = found.guess && now >= this.getWarrantyEnd(buy) ? Boolean(buy.ret) : found.ret;
        Object.assign(buy, { claim: found.claim, ret }, found.p ? { p: found.p } : {}, found.n > 0 ? { n: found.n } : {});
        if (found.rma) buy.rma = true;
        else delete buy.rma;
        if (found.biz) buy.biz = true;
        else delete buy.biz;
      }
      Object.assign(buy, { at: now, dv: this.ownedDetailVersion });
      if (warranties?.[key]) this.applyOwnedWarranty({ buys: [buy] }, warranties[key]);
    });
  },

  // „24 měsíců“, „Záruka 3 roky“, „36 mesiacov“, „24 hónap“, „2 years“ → měsíce; null = délka se nedá přečíst
  parseWarrantyText(text) {
    const match = String(text ?? "").replace(/\s+/g, " ").match(/(\d{1,3})\s*(m[eě]s[ií]c|mesiac|h[oó]nap|month|let\b|rok|[eé]v\b|year)/i);
    if (!match) return null;
    const months = Number(match[1]) * (/^(m[eě]s|mesiac|h[oó]nap|month)/i.test(match[2]) ? 1 : 12);
    return months > 0 && months <= 240 ? months : null;
  },

  // Záruka z API detailu produktu (…/api/router/legacy/catalog/product/<id> → data.warranty „24 měsíců“) – platí pro
  // přihlášený účet (firemnímu vrací záruku pro firemní nákupy). Měsíce, nebo null
  ownedWarrantiesPerRun: 15, // Produktů za jeden běh na pozadí (po kliknutí v nastavení trojnásobek)
  ownedWarrantyMonths: 60, // Jen u nákupů z této doby – starší už v záruce nejsou
  ownedWarrantyRetryDays: 30, // Produkt, u kterého se záruku nepodařilo zjistit, se zkusí znovu po této době
  getProductApiUrl(domainKey, productId) {
    const origin = this.domains[domainKey]?.origin;
    return origin && /^\d+$/.test(String(productId)) ? `${origin}/api/router/legacy/catalog/product/${productId}` : null;
  },

  parseProductWarranty(json) {
    return json && typeof json === "object" && json.err === 0 ? this.parseWarrantyText(json.data?.warranty) : null;
  },

  // Produkty, u kterých se má zjistit délka záruky: nevrácený nákup z posledních ownedWarrantyMonths bez záruky (w)
  // a produkt, na který jsme se ještě neptali (wa) nebo naposledy před ownedWarrantyRetryDays. Od nejnovějších
  // nákupů. [{ key, id }]
  getOwnedWarrantyQueue(owned, domainKey, now = Date.now()) {
    const since = this.addMonths(now, -this.ownedWarrantyMonths);
    const retry = this.ownedWarrantyRetryDays * this.dayMs;
    return Object.entries(owned || {})
      .filter(([, product]) => product?.domain === domainKey && Array.isArray(product.buys) && !(now - (product.wa || 0) < retry))
      .map(([key, product]) => ({ key, id: key.slice(domainKey.length + 1), t: Math.max(0, ...product.buys.filter((buy) => !buy.ret && !(buy.w > 0) && buy.t >= since).map((buy) => buy.t)) }))
      .filter(({ id, t }) => /^\d+$/.test(id) && t > 0)
      .sort((a, b) => b.t - a.t)
      .map(({ key, id }) => ({ key, id }));
  },

  // Výsledek dotazu na záruku produktu: wa = kdy jsme se ptali; měsíce dostanou nákupy, které záruku ještě nemají
  applyOwnedWarrantyResult(owned, key, months, now = Date.now()) {
    const product = owned?.[key];
    if (!product || typeof product !== "object") return false;
    product.wa = now;
    if (months > 0) this.applyOwnedWarranty(product, { m: months });
    return true;
  },

  // Záruka ke koupeným kusům, které ji ještě nemají (w = měsíce). Z detailu produktu na stránce (b = platí „pro
  // firemní nákupy“ / pro ostatní): jen u nákupu s načteným detailem objednávky (víme, jestli byl firemní) a stejného
  // druhu. Z API produktu (b neuvedeno): platí pro účet, tedy pro všechny jeho nákupy. Později zjištěná záruka
  // starší nákup nepřepíše – mohla se mezitím změnit. Vrací true, když se něco změnilo
  applyOwnedWarranty(product, warranty) {
    const months = Number(warranty?.m);
    if (!Number.isInteger(months) || months <= 0 || !Array.isArray(product?.buys)) return false;
    let changed = false;
    product.buys.forEach((buy) => {
      if (buy?.w > 0) return;
      if (warranty.b !== undefined && (!buy?.at || Boolean(buy.biz) !== Boolean(warranty.b))) return;
      buy.w = months;
      changed = true;
    });
    return changed;
  },

  // Konec záruky nákupu: měsíce z detailu produktu (buy.w), jinak warrantyMonths
  getWarrantyEnd(buy) {
    return this.addMonths(buy.t, Number.isInteger(buy?.w) && buy.w > 0 ? buy.w : this.warrantyMonths);
  },

  // Záruka z detailu produktu: { m: měsíce, b: jen „pro firemní nákupy“ } nebo null. Nefiremní účet ji má v řádku
  // „Záruka 24 měsíců“ (more-info-warranty), firemní v bloku výhod pod tlačítky („Pro firemní nákupy: Záruka
  // 24 měsíců“ – dokreslí se až v prohlížeči, v HTML ze serveru není)
  getDocumentWarranty(doc) {
    const read = (element) => this.parseWarrantyText(element?.textContent);
    const personal = read(doc.querySelector('[data-testid="more-info-warranty"]'));
    if (personal) return { m: personal, b: false };
    const words = /z[aá]ruk|garanci|j[oó]t[aá]ll|warrant/i;
    const rows = [...doc.querySelectorAll('[data-testid="component-uniqueSellingPropositions"] a')].map((link) => link.parentElement).filter((row) => row && words.test(row.textContent));
    for (const row of rows) {
      const months = read(row);
      if (months) return { m: months, b: true };
    }
    return null;
  },

  // O tolik měsíců později; den v měsíci, který cíl nemá (31. 8. + 6 měsíců), se zkrátí na jeho poslední den
  addMonths(time, months) {
    const date = new Date(time);
    const day = date.getDate();
    date.setDate(1);
    date.setMonth(date.getMonth() + months);
    date.setDate(Math.min(day, new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()));
    return date.getTime();
  },

  // Stav záruky nákupu: { state, until, daysLeft }. until = nákup + warrantyMonths (odhad – přesnou délku API neuvádí)
  //   claimed = reklamováno (z této objednávky už reklamovat nejde; i reklamace vyřízená vrácením nebo náhradním
  //   kusem v jiné objednávce) · returned = vráceno (odstoupení) · active / ending (do
  //   warrantyReminderDays) = v záruce · extended = po běžné době, ale detail načtený až po ní říká, že reklamovat
  //   stále jde (delší záruka) · expired = po záruce · none = v běžné době, ale reklamovat nejde (licence, služba)
  getWarrantyState(buy, now = Date.now()) {
    const until = this.getWarrantyEnd(buy);
    const daysLeft = Math.ceil((until - now) / this.dayMs);
    if (buy.rma) return { state: "claimed", until, daysLeft };
    if (buy.ret) return { state: "returned", until, daysLeft };
    // „Delší záruka“ platí, jen dokud je ověření čerstvé (ověřuje se znovu po warrantyExtendedRecheckDays – fronta
    // detailů); bez nového ověření (vypnutá funkce, chyba načtení) po dvojnásobku doby skončí
    const verified = buy.claim === true && buy.at >= until && now - buy.at <= 2 * this.warrantyExtendedRecheckDays * this.dayMs;
    if (now >= until) return { state: verified ? "extended" : "expired", until, daysLeft };
    if (buy.claim === false && buy.at) return { state: "none", until, daysLeft };
    return { state: daysLeft <= this.warrantyReminderDays ? "ending" : "active", until, daysLeft };
  },

  // Domény, kde Moje nákupy mají částky přečtené z anglické verze Alzy jako tisíciny (parsePrice do 2026.12.3:
  // „4,108 Kč“ = 4,108 Kč). Poznají se podle desetinných míst, která Alza nemá: částka objednávky v Kč / Ft
  // necelá, v € na víc než dvě místa; cena kusu na víc než dvě místa (po odečtení slevy se zaokrouhluje na dvě).
  // owned / orders = storageKeys.owned / ownedOrders
  getThousandsMisreadOwnedDomains(owned, orders) {
    const places = (value, digits) => typeof value === "number" && value > 0 && value < 1000 && Math.abs(value * 10 ** digits - Math.round(value * 10 ** digits)) > 1e-6;
    return Object.keys(this.domains).filter((domainKey) => {
      const totalDigits = this.domains[domainKey].currency === "€" ? 2 : 0;
      const totals = orders?.[domainKey] && typeof orders[domainKey] === "object" ? Object.values(orders[domainKey]) : [];
      if (totals.some((order) => Array.isArray(order) && places(order[1], totalDigits))) return true;
      return Object.values(owned && typeof owned === "object" ? owned : {}).some(
        (product) => product?.domain === domainKey && Array.isArray(product.buys) && product.buys.some((buy) => places(buy?.p, 2))
      );
    });
  },

  // Objednávky, jejichž detail je potřeba načíst: nákupy z posledních ownedDetailMonths bez detailu (nebo s detailem
  // načteným starší verzí čtení – ownedDetailVersion) a nákupy těsně po konci běžné záruky (jedno ověření delší
  // záruky). Nejdřív ty, kterým záruka brzy končí, pak od nejnovějších. Vrací čísla objednávek
  getOwnedDetailQueue(owned, domainKey, now = Date.now()) {
    const since = this.addMonths(now, -this.ownedDetailMonths);
    const queue = new Map(); // číslo objednávky → { urgent, t }
    Object.values(owned).forEach((product) => {
      if (product?.domain !== domainKey || !Array.isArray(product.buys)) return;
      product.buys.forEach((buy) => {
        const until = this.getWarrantyEnd(buy);
        const age = (days) => now - (buy.at || 0) >= days * this.dayMs;
        const fresh = buy.t >= since && (!buy.at || (buy.dv || 1) < this.ownedDetailVersion);
        const recheck = !buy.ret && now >= until && now - until <= this.warrantyRecheckDays * this.dayMs && !(buy.at >= until);
        // Detail se nečte jen jednou – stav se mění i po prvním načtení:
        // settle = po lhůtě pro vrácení (detail načtený hned po nákupu vratku ani první reklamaci nezná)
        const settle = Boolean(buy.at) && !buy.ret && buy.at < buy.t + this.ownedSettleDays * this.dayMs && now >= buy.t + this.ownedSettleDays * this.dayMs && now < until;
        // claimCheck = rozpracovaná reklamace (po vyřízení jde zboží znovu reklamovat)
        const claimCheck = Boolean(buy.rma) && now < until + this.warrantyRecheckDays * this.dayMs && age(this.ownedClaimRecheckDays);
        // beforeEnd = před připomínkou konce záruky (getWarrantyReminders ji bez čerstvého detailu nepošle)
        const beforeEnd = Boolean(buy.at) && !buy.ret && now < until && until - now <= 2 * this.warrantyReminderDays * this.dayMs && buy.at < until - 2 * this.warrantyReminderDays * this.dayMs;
        // extended = delší záruka ověřená po běžné době – ověřovat dál, jinak by „stále jde reklamovat“ neskončilo
        const extended = !buy.ret && now >= until && buy.claim === true && buy.at >= until && age(this.warrantyExtendedRecheckDays);
        if (!fresh && !recheck && !settle && !claimCheck && !beforeEnd && !extended) return;
        const urgent = recheck || beforeEnd || (now < until && until - now <= 2 * this.warrantyReminderDays * this.dayMs);
        const previous = queue.get(buy.o);
        queue.set(buy.o, { urgent: urgent || Boolean(previous?.urgent), t: buy.t });
      });
    });
    return [...queue].sort((a, b) => b[1].urgent - a[1].urgent || b[1].t - a[1].t).map(([order]) => order);
  },

  // Nákupy, kterým končí záruka a ještě o tom nepřišla připomínka: zboží od warrantyReminderMinPrice za kus, s načteným
  // detailem (cena, reklamace možná). [{ key, product, buy, until, daysLeft }]
  getWarrantyReminders(owned, now = Date.now()) {
    const result = [];
    Object.entries(owned).forEach(([key, product]) => {
      const minPrice = this.warrantyReminderMinPrice[this.domains[product?.domain]?.currency];
      if (!minPrice || !Array.isArray(product.buys)) return;
      product.buys.forEach((buy) => {
        if (buy.notified || !buy.at || buy.claim !== true || !(buy.p >= minPrice)) return;
        const { state, until, daysLeft } = this.getWarrantyState(buy, now);
        // Jen s detailem načteným krátce před koncem záruky – starý by nevěděl o vrácení ani reklamaci
        // (getOwnedDetailQueue ho před připomínkou načte znovu)
        if (state === "ending" && buy.at >= until - 2 * this.warrantyReminderDays * this.dayMs) result.push({ key, product, buy, until, daysLeft });
      });
    });
    return result.sort((a, b) => a.until - b.until);
  },

  // Procento ze slevového řádku objednávky („Sleva 30% k položce …“, „Zľava 30 %“, „30% kedvezmény“); null = bez procenta
  parseOrderDiscountPercent(name) {
    const match = String(name || "").match(/(\d{1,2}(?:[.,]\d+)?)\s*%/);
    const percent = match ? Number(match[1].replace(",", ".")) : NaN;
    return percent > 0 && percent < 100 ? percent : null;
  },

  // Zlevnění po nákupu: nejnižší cena k zaplacení je pod nákupní (aspoň o 0,5 % / 1 Kč) a pod cenou, o které už
  // přišlo upozornění. Cena z objednávky bývá bez slevového kódu (zvláštní řádek objednávky) a dnešní cena může
  // být s AlzaPlus+, které uživatel mít nemusí – s historií produktu (historyEntries, bez právě načtené ceny) se
  // proto srovnává s nejnižší cenou k zaplacení kolem data nákupu (getPurchaseReferencePrice): upozorní jen na
  // skutečné zlevnění od nákupu. Prázdná historie = cenu z doby nákupu neznáme → nic; bez historie (null) jen
  // proti ceně z objednávky. { lowest, saving, reference } (reference = cena, proti které se srovnává) nebo null
  getPurchaseDrop(purchase, priceMap, now = Date.now(), historyEntries = null) {
    // Víc nákupů téhož zboží (buys z AlzaOrders.sync): každý zvlášť, platí ten, který jde ještě vrátit a ušetří nejvíc –
    // cena, čas nákupu i lhůta z téže objednávky
    if (Array.isArray(purchase?.buys) && purchase.buys.length > 1) {
      let best = null;
      purchase.buys.forEach((buy) => {
        const single = { ...purchase, buys: null, price: buy?.price, boughtAt: buy?.boughtAt, returnUntil: buy?.returnUntil };
        const drop = this.getPurchaseDrop(single, priceMap, now, historyEntries);
        if (drop && (!best || drop.saving > best.saving)) best = { ...drop, returnUntil: single.returnUntil };
      });
      return best;
    }
    if (!purchase || !(purchase.price > 0) || !(purchase.returnUntil > now)) return null;
    // Jen cena k zaplacení – cashback / výkup bez ní není cena, za kterou jde zboží znovu koupit
    const lowest = this.getPayNowPrice(priceMap);
    let reference = purchase.price;
    if (Array.isArray(historyEntries) && Number.isFinite(purchase.boughtAt)) {
      const atPurchase = this.getPurchaseReferencePrice(historyEntries, purchase.boughtAt);
      if (atPurchase === null) return null;
      reference = Math.min(reference, atPurchase);
    }
    if (!(lowest > 0) || lowest > reference - Math.max(this.getPriceTolerance(purchase.domain), reference * 0.005)) return null;
    if (purchase.notifiedPrice > 0 && lowest >= purchase.notifiedPrice) return null;
    return { lowest, saving: reference - lowest, reference };
  },

  // Nejnižší cena k zaplacení z historie kolem nákupu: stavy platné kdykoli den před nákupem až do nákupu; když
  // historie začíná až po nákupu, první známá cena po něm – jen do purchaseReferenceLateDays (pozdější cena už
  // o době nákupu nic neříká a skutečné zlevnění mezi nákupem a ní by schovala). Ze záznamů do dne po nákupu se
  // přidá jen cena s kupónem (kód, AlzaPlus+ – výpis je neukazuje všechny, detail je najde až další kontrolou), ne
  // nová akční cena – ta je skutečné zlevnění po nákupu. Staré pozorování, které nikdo nepotvrdil ani priceGapDays
  // před dnem nákupu (produkt viděný kdysi při procházení), cenou z doby nákupu není (getEntryEnd).
  // null = v historii žádná cena z doby nákupu ani po něm; Infinity = cena z doby nákupu neznámá (historie začíná
  // pozdě) – platí cena z objednávky
  getPurchaseReferencePrice(entries, boughtAt) {
    const priced = (Array.isArray(entries) ? entries : [])
      .filter((entry) => entry && Number.isFinite(entry.t) && entry.p && typeof entry.p === "object")
      .sort((a, b) => a.t - b.t)
      .map((entry) => ({ t: entry.t, s: entry.s, p: entry.p, price: this.getPayNowPrice(entry.p) }));
    const from = boughtAt - this.dayMs;
    const to = boughtAt + this.dayMs;
    // Stav platí od zjištění do dalšího záznamu (záznam bez ceny = produkt se neprodával, ale ukončí předchozí),
    // nejdéle priceGapDays po posledním potvrzení
    const atPurchase = priced.filter((entry, i) => entry.t <= boughtAt && this.getEntryEnd(priced, i, true) > from && entry.price > 0).map((entry) => entry.price);
    if (atPurchase.length === 0) {
      const first = priced.find((entry) => entry.t > boughtAt && entry.price > 0);
      if (first && first.t > boughtAt + this.purchaseReferenceLateDays * this.dayMs) return Infinity;
      if (first) atPurchase.push(first.price);
    }
    if (atPurchase.length === 0) return null;
    const coupons = priced
      .filter((entry) => entry.t > boughtAt && entry.t <= to)
      .flatMap((entry) => ["discount", "applus"].map((type) => entry.p[type]))
      .filter((price) => typeof price === "number" && price > 0);
    return Math.min(...atPurchase, ...coupons);
  },

  // Trezor slevových kódů: zapíše / odebere kód produktu podle záznamu ceny (discount.code). since = kdy jsme
  // kód poprvé viděli (při změně kódu znovu), seenAt = poslední uložení (posun jen o méně než
  // registrySeenRefreshMs se nezapisuje). Kódy neviděné codeSeenDays se mažou. Vrací true, když se trezor změnil.
  // prune = false: úklid starých kódů už udělal volající jednou za celou dávku (pruneRegistry s codeSeenDays) –
  // průchod celým trezorem u každého produktu dávky je zbytečný
  updateCodeRegistry(registry, productKey, record, url, domain, now = Date.now(), { prune = true } = {}) {
    let changed = prune ? this.pruneRegistry(registry, this.codeSeenDays, now) : false;
    const discount = record?.discount;
    const code = discount && typeof discount === "object" && typeof discount.code === "string" ? discount.code : null;
    const previous = registry[productKey];
    if (!code) {
      if (!previous) return changed;
      delete registry[productKey];
      return true;
    }
    const next = { code, price: discount.price, url, domain, since: previous?.code === code ? previous.since : now, seenAt: now };
    if (this.isSameRegistryEntry(previous, next)) return changed;
    registry[productKey] = next;
    return true;
  },

  // Smaže z přehledu (trezor kódů, cashbacky) záznamy neviděné déle než days. Vrací true, když něco smazal
  pruneRegistry(registry, days, now = Date.now()) {
    let changed = false;
    Object.entries(registry).forEach(([key, entry]) => {
      if (!(entry?.seenAt > now - days * this.dayMs)) {
        delete registry[key];
        changed = true;
      }
    });
    return changed;
  },

  // Záznam přehledu se liší jen čerstvým seenAt (méně než registrySeenRefreshMs) – nepřepisovat celý přehled kvůli
  // každému uložení ceny
  isSameRegistryEntry(previous, next) {
    if (!previous || !(next.seenAt - previous.seenAt < this.registrySeenRefreshMs)) return false;
    const keys = new Set([...Object.keys(previous), ...Object.keys(next)]);
    keys.delete("seenAt");
    return [...keys].every((key) => previous[key] === next[key]);
  },

  // === Připomínka cashbacku ===

  // Odkaz na stránku akce z řádku cashbacku (absolutní, nebo cesta od kořene webu) → adresa na Alze bez
  // parametrů; null = chybí / mimo Alzu
  resolveCashbackTerms(terms, domain) {
    if (!terms) return null;
    try {
      const url = new URL(String(terms), this.domains[domain]?.origin);
      // Alza odkazuje i bez „www“ (https://alza.cz/ziskejte-penize-zpet-…) – přesměruje na www
      if (/^alza\.(cz|sk|hu)$/i.test(url.hostname)) url.hostname = `www.${url.hostname.toLowerCase()}`;
      return this.isAlzaUrl(url.href) ? url.origin + url.pathname : null;
    } catch {
      return null; // Poškozená adresa
    }
  },

  // Klíč termínů akce: stejná stránka může mít víc akcí – čte se jen ta s názvem z detailu
  getCashbackTermsKey(url, title) {
    return `${url}|${String(title || "").replace(/\s+/g, " ").trim()}`;
  },

  // Cashback ze záznamu ceny (cashback: { price, terms, title }) do přehledu viděných cashbacků. Když cashback
  // zmizí, záznam zůstane (nákup se k němu přiřadí i po konci akce) – smaže se po cashbackSeenDays.
  // refund = o kolik vrátí výrobce (cena k zaplacení − cena po cashbacku; u € i s centy). since = začátek akce:
  // při jiné stránce akce nebo jiném názvu (nová akce) znovu – nákup před ní k ní nepatří (getPurchaseCashback).
  // Vrací true, když se přehled změnil (jen posun seenAt o méně než registrySeenRefreshMs ne). prune = false: úklid
  // udělal volající jednou za dávku (pruneRegistry s cashbackSeenDays) – jako updateCodeRegistry
  updateCashbackRegistry(registry, productKey, record, domain, now = Date.now(), { prune = true } = {}) {
    const changed = prune ? this.pruneRegistry(registry, this.cashbackSeenDays, now) : false;
    const cashback = record?.cashback;
    if (!cashback || typeof cashback !== "object" || !(cashback.price > 0)) return changed;
    const terms = this.resolveCashbackTerms(cashback.terms, domain);
    const title = typeof cashback.title === "string" ? cashback.title : null;
    const payNow = this.getPayNowPrice(this.toPriceMap(record));
    const previous = registry[productKey];
    const newPromo = Boolean(previous) && ((terms && previous.terms && terms !== previous.terms) || (title && previous.title && title !== previous.title));
    const next = {
      terms: terms || previous?.terms || null,
      title: title ?? previous?.title ?? null,
      price: cashback.price,
      refund: payNow > cashback.price ? Math.round((payNow - cashback.price) * 100) / 100 : null,
      domain,
      since: newPromo ? now : (previous?.since ?? now),
      seenAt: now,
    };
    if (this.isSameRegistryEntry(previous, next)) return changed;
    registry[productKey] = next;
    return true;
  },

  // Cashback, který platil při nákupu: naposledy viděný nejvýš cashbackMatchDays před nákupem a poprvé nejpozději
  // cashbackLateDays po něm (akce, která začala až po nákupu, se nepočítá); null = nákup bez cashbacku
  getPurchaseCashback(purchase, entry) {
    if (!purchase || !entry || !(entry.price > 0) || !(purchase.boughtAt > 0)) return null;
    if (!(entry.seenAt >= purchase.boughtAt - this.cashbackMatchDays * this.dayMs)) return null;
    if (!(entry.since <= purchase.boughtAt + this.cashbackLateDays * this.dayMs)) return null;
    return entry;
  },

  createCashbackReminder(purchase, entry) {
    return {
      url: purchase.url,
      domain: purchase.domain,
      name: purchase.name || null,
      image: purchase.image || null,
      terms: entry.terms || null,
      title: entry.title || null,
      refund: entry.refund || null,
      boughtAt: purchase.boughtAt,
      registerFrom: null,
      registerUntil: null,
      termsRead: false,
      termsTries: 0,
    };
  },

  // Data v textu podmínek: „31. 01. 2027“, „12. 10.“ (rok podle následujícího data, jinak podle nákupu) i maďarské
  // „2027. 01. 31.“ → [{ index, end, time }] – time = konec dne (registrace platí celý poslední den)
  // Měsíce slovy („od 2. listopadu 2026 do 3. ledna 2027“): český a slovenský 2. pád, maďarsky 1. pád
  termMonths: [
    ["ledna", "januára", "január"],
    ["února", "februára", "február"],
    ["března", "marca", "március"],
    ["dubna", "apríla", "április"],
    ["května", "mája", "május"],
    ["června", "júna", "június"],
    ["července", "júla", "július"],
    ["srpna", "augusta", "augusztus"],
    ["září", "septembra", "szeptember"],
    ["října", "októbra", "október"],
    ["listopadu", "novembra", "november"],
    ["prosince", "decembra", "december"],
  ],

  // lang = jazyk textu ("hu": krátké datum je měsíc.den – „2026. 11. 01. – 12. 05.“ končí 5. prosince); refTime =
  // rok k datům bez roku, když ho nedá sousední datum
  findTermDates(text, refTime, lang = null) {
    const names = this.termMonths.flat().join("|");
    const pattern = new RegExp(
      `(?<![\\d.])(\\d{4})\\.\\s?(\\d{1,2})\\.\\s?(\\d{1,2})\\.?|(?<![\\d.])(\\d{1,2})\\.\\s?(\\d{1,2})\\.(?:\\s?(\\d{4}))?|(?<![\\d.])(\\d{1,2})\\.\\s?(${names})(?!\\p{L})(?:\\s(\\d{4}))?|(?<![\\d.])(\\d{4})\\.\\s?(${names})\\s(\\d{1,2})\\.?`,
      "giu"
    );
    const monthOf = (name) => this.termMonths.findIndex((forms) => forms.includes(name.toLowerCase())) + 1;
    const monthFirst = lang === "hu";
    const found = [];
    for (const match of text.matchAll(pattern)) {
      const year = Number(match[1] || match[6] || match[9] || match[10]) || null;
      const [short1, short2] = monthFirst ? [match[5], match[4]] : [match[4], match[5]];
      const month = match[8] ? monthOf(match[8]) : match[11] ? monthOf(match[11]) : Number(match[2] || short2);
      const day = Number(match[3] || short1 || match[7] || match[12]);
      if (month < 1 || month > 12 || day < 1 || day > 31) continue;
      found.push({ index: match.index, end: match.index + match[0].length, year, month, day });
    }
    const refYear = new Date(refTime).getFullYear();
    return found.map((date, i) => {
      let year = date.year;
      if (!year) {
        // „od 12. 10. do 31. 12. 2026“ – rok z nejbližšího dalšího data s rokem (pozdější měsíc = rok předtím)
        const next = found.slice(i + 1, i + 3).find((other) => other.year && other.index - date.end < 40);
        // „2026. 11. 01. – 12. 05.“, „od 1. 10. 2026 do 31. 1.“ – rok z předchozího data (dřívější měsíc = rok potom)
        const previous = found.slice(Math.max(0, i - 2), i).reverse().find((other) => other.year && date.index - other.end < 40);
        if (next) year = date.month > next.month ? next.year - 1 : next.year;
        else if (previous) year = date.month < previous.month ? previous.year + 1 : previous.year;
        else {
          year = refYear;
          // „do 15. 1.“ čtené v prosinci – datum přes půl roku zpátky je příští rok
          if (new Date(year, date.month - 1, date.day, 23, 59, 59).getTime() < refTime - 183 * this.dayMs) year++;
        }
      }
      // Neexistující den (31. 2.) by Date tiše posunul na jiné datum (3. 3.) – takové datum se zahodí
      const time = new Date(year, date.month - 1, date.day, 23, 59, 59);
      if (time.getMonth() !== date.month - 1) return null;
      return { index: date.index, end: date.end, time: time.getTime() };
    }).filter(Boolean);
  },

  // Jazyk textu podmínek akce pro findTermDates: zadaný, jinak maďarština podle maďarských slov / data rok.měsíc.den
  getTermsLanguage(text, lang = null) {
    if (lang) return lang;
    return /regisztr|határid|vásárl|akció|(?<![\d.])\d{4}\.\s?\d{1,2}\.\s?\d{1,2}\./iu.test(text) ? "hu" : null;
  },

  // Termíny akce s cashbackem z textu stránky akce (článek Alzy psaný volně). title = název akce z detailu – na
  // stránce s víc akcemi se čte jen text od jejího názvu. Registrace: data kousek za slovem „registrace / žádost“
  // („Registrace nejpozději do: 31. 01. 2027“, „Registrace: 19. 09. 2026 – 15. 01. 2027“, „žádosti … musí být
  // obdrženy nejpozději do půlnoci dne 28. 2. 2027“), i „nejdříve po 30 dnech od nákupu“ / „do 60 dnů od nákupu“.
  // Nákup: konec období za „Nákup v období / Platnost nákupu / Zakupte … v období od … do …“.
  // refTime = rok k datům bez roku („od 12. 10. do …“ bez dalšího data s rokem). lang = jazyk stránky ("hu" –
  // krátké datum měsíc.den; bez něj se maďarština pozná z textu, getTermsLanguage).
  // → { purchaseEnds: [čas], registerEnds: [{ until, from }], registerDays, waitDays } – všechny kandidáty;
  // konkrétní data k danému dni vybere getCashbackDates (tooltip dnes, připomínka k datu nákupu)
  readCashbackTerms(text, title = null, refTime = Date.now(), lang = null) {
    let source = String(text || "").replace(/\s+/g, " ");
    const heading = String(title || "").replace(/\s+/g, " ").trim().toLowerCase();
    if (heading.length >= 6) {
      const index = source.toLowerCase().indexOf(heading);
      if (index >= 0) source = source.slice(index, index + 5000);
    }
    const dates = this.findTermDates(source, refTime, this.getTermsLanguage(source, lang));
    const keyword = /registr|regisztr|žádost|žádosti|žiadost|igényl|claim|uplatn/giu;
    // Termín nákupu („Nákup v období: 12. 10. 2026 – 31. 12. 2026“) mezi slovem „registrace“ a datem – datum
    // patří k nákupu, ne k registraci
    // Platnost celé akce („Akce je platná od 1. 5. 2026 do 31. 1. 2027“, „Termín akce“) = období nákupu
    const purchaseMarker = /nákup v období|nákupu v období|(?<!\p{L})v období od|(?<!\p{L})v termínu od|platnost nákupu|nákup v termínu|zakupte|nakupte|(?<!\p{L})kupte|kúpte|zakúpte|nakúpte|pořiďte|(?:pro)?akce (?:je )?platná|(?:pro)?akce platí|platnost (?:pro)?akce|termín (?:pro)?akce|doba (?:trvání|konání) akce|(?:pro)?akcia (?:je )?platná|platnosť (?:pro)?akcie|termín (?:pro)?akcie|az akció érvényes|akció időtartama|vásárolj|vásárlás időszak|promotion (?:is )?valid|promotion period|purchase period|(?<!\p{L})buy (between|from)/iu;
    // „Regisztráció határideje: 2027. 01. 31.“ / „határidő:“
    const deadlineBefore = /((?<!\p{L})(nejpozději|najneskôr|najneskor|legkésőbb|határid\p{L}*|půlnoci|polnoci|ne později než|nie neskôr ako|no later than|until|by|deadline|do))\s*(dne|dňa|dna|of)?\s*:?\s*$/iu;
    const rangeBefore = /(\d{4}|\d{1,2}\.)\s*(–|-|—|(?<!\p{L})do|(?<!\p{L})až)\s*$/iu;
    const units = "(den|dn|dní|dni|dň|nap|day|týd|týž|hét|week)";
    // Čekání po nákupu („Počkejte minimálně 30 dní od data nákupu“) bývá i ve větě před „Zaregistrujte“ – hledá se
    // v celém textu akce, jen ve spojení s nákupem
    const waitPattern = new RegExp(
      `(nejdříve|najskôr|najskor|minimálně|minimálne|legkorábban|legalább|at least|earliest)[^.]{0,40}?(\\d{1,3})\\.?\\s*${units}[^.]{0,30}?(nákup|nákup|purchase|vásárl)`,
      "giu"
    );
    const relativeDeadline = new RegExp(`((?<!\\p{L})do|within|belül|ne později než|nie neskôr ako|no later than)\\s*(\\d{1,3})\\s*${units}\\p{L}*\\s*(od|po|from|after|a)\\s*(data\\s*|dátumu\\s*|the\\s*|date of\\s*)?(nákup|zakoup|kúp|purchase|vásárl)`, "iu");
    const daysOf = (count, unit) => Number(count) * (/^(týd|týž|hét|week)/i.test(unit) ? 7 : 1);

    // Zmínky o nákupním období – kromě „Zaregistrujte svůj nákup v období od 19. 9. do 15. 1. 2027“ (slovo
    // registrace ve stejné větě kousek před ním: období registrace, ne nákupu)
    const purchaseStarts = [...source.matchAll(new RegExp(purchaseMarker.source, "giu"))]
      .map((match) => match.index)
      .filter((start) => {
        const lead = source.slice(Math.max(0, start - 40), start);
        const last = [...lead.matchAll(new RegExp(keyword.source, "giu"))].at(-1);
        return !last || /[.:!?]/.test(lead.slice(last.index));
      });

    const registerEnds = [];
    const relativeDays = [];
    let waitDays = 0;
    for (const wait of source.matchAll(waitPattern)) waitDays = Math.max(waitDays, daysOf(wait[2], wait[3]));
    for (const match of source.matchAll(keyword)) {
      const start = match.index;
      const window = source.slice(start, start + 180);
      const relative = window.match(relativeDeadline);
      if (relative && !/(nejdříve|najskôr|minimálně|minimálne|legkorábban|at least|earliest)\s*$/i.test(window.slice(0, relative.index))) {
        relativeDays.push(daysOf(relative[2], relative[3]));
      }
      dates
        .filter((date) => date.index >= start && date.index < start + 180 && !purchaseStarts.some((at) => at >= start && at < date.index))
        .forEach((date, i, inWindow) => {
          const before = source.slice(Math.max(start, date.index - 30), date.index);
          if (rangeBefore.test(before) && i > 0) {
            // Konec rozmezí „19. 09. 2026 – 15. 01. 2027“ – začátek je začátek registrace
            registerEnds.push({ until: date.time, from: inWindow[i - 1].time - this.dayMs + 1000 });
          } else if (deadlineBefore.test(before)) {
            registerEnds.push({ until: date.time, from: null });
          }
        });
    }

    // Konec nákupního období: konec rozmezí nebo datum za „do“ – jen v textu před nejbližší zmínkou o registraci
    // („Nákup v období: 12. 10. 2026 – 31. 12. 2026 Registrace nejpozději do: 31. 01. 2027“)
    const purchaseEnds = [];
    for (const start of purchaseStarts) {
      const rest = source.slice(start, start + 160);
      const stop = rest.slice(1).search(keyword);
      const end = start + (stop >= 0 ? stop + 1 : rest.length);
      dates
        .filter((date) => date.index >= start && date.end <= end)
        .forEach((date, i) => {
          const before = source.slice(Math.max(start, date.index - 30), date.index);
          if ((rangeBefore.test(before) && i > 0) || deadlineBefore.test(before)) purchaseEnds.push(date.time);
        });
    }

    return {
      purchaseEnds: [...new Set(purchaseEnds)].sort((a, b) => a - b),
      registerEnds: [...new Map(registerEnds.map((entry) => [`${entry.until}|${entry.from}`, entry])).values()].sort((a, b) => a.until - b.until),
      registerDays: relativeDays.length > 0 ? Math.min(...relativeDays) : null,
      waitDays,
    };
  },

  // Doplní termíny ze stránky akce termíny z jiného zdroje (popisek řádku cashbacku na detailu: „Akce platí do
  // 3. 1. 2027“) – jen to, co stránka nemá. Vrací nový objekt
  mergeCashbackTerms(base, extra) {
    const merged = { purchaseEnds: [], registerEnds: [], registerDays: null, waitDays: 0, ...base };
    if (!extra) return merged;
    if (merged.purchaseEnds.length === 0) merged.purchaseEnds = extra.purchaseEnds || [];
    if (merged.registerEnds.length === 0) merged.registerEnds = extra.registerEnds || [];
    if (!(merged.registerDays > 0)) merged.registerDays = extra.registerDays ?? null;
    if (!(merged.waitDays > 0)) merged.waitDays = extra.waitDays || 0;
    return merged;
  },

  // Má záznam termínů aspoň jeden termín?
  hasCashbackTerms(terms) {
    return Boolean(terms?.purchaseEnds?.length || terms?.registerEnds?.length || terms?.registerDays > 0 || terms?.waitDays > 0);
  },

  // Data akce k danému dni z readCashbackTerms: purchaseUntil = nejbližší konec nákupu od toho dne, purchaseEnded =
  // nákupní období už skončilo; registrace pro nákup v ten den – registerUntil = nejbližší pevná lhůta nebo
  // registerDays od nákupu (co je dřív, připomenout raději dřív než pozdě), registerFrom = začátek registrace / konec
  // čekání po nákupu (null = hned). Pro tooltip před nákupem refTime = teď, pro připomínku = čas nákupu
  getCashbackDates(terms, refTime = Date.now()) {
    const day = new Date(refTime);
    const refDay = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
    const purchaseEnds = Array.isArray(terms?.purchaseEnds) ? terms.purchaseEnds.filter(Number.isFinite) : [];
    const registerEnds = Array.isArray(terms?.registerEnds) ? terms.registerEnds.filter((entry) => Number.isFinite(entry?.until)) : [];
    const fixed = registerEnds.filter((entry) => entry.until >= refDay).sort((a, b) => a.until - b.until)[0] || null;
    const relative = terms?.registerDays > 0 ? refTime + terms.registerDays * this.dayMs : null;
    const registerUntil = [fixed?.until, relative].filter(Boolean).sort((a, b) => a - b)[0] ?? null;
    const opens = Math.max(fixed?.from || 0, terms?.waitDays > 0 ? refTime + terms.waitDays * this.dayMs : 0);
    return {
      purchaseUntil: purchaseEnds.find((time) => time >= refDay) ?? null,
      // Nákupní období skončilo (Alza cashback ještě může ukazovat) – kdy naposledy
      purchaseEnded: purchaseEnds.length > 0 && purchaseEnds.every((time) => time < refDay) ? Math.max(...purchaseEnds) : null,
      registerFrom: opens > refTime ? opens : null,
      registerUntil,
    };
  },

  // Co teď s připomínkou: "expired" = lhůta prošla (smazat), "open" = registrace je otevřená a ještě jsme
  // neupozornili, "soon" = do konce registrace zbývá cashbackSoonDays, null = nic (hotovo / ještě se nedá registrovat)
  getCashbackReminderStep(reminder, now = Date.now()) {
    if (!reminder || !(reminder.boughtAt > 0)) return "expired";
    const until = reminder.registerUntil > 0 ? reminder.registerUntil : null;
    if (until ? now > until : now > reminder.boughtAt + this.cashbackKeepDays * this.dayMs) return "expired";
    if (reminder.done) return null;
    // Podmínky akce se zatím nenačetly (zkusí se při další kontrole) – upozornění počká na lhůtu registrace
    if (reminder.terms && !reminder.termsRead && (reminder.termsTries || 0) < this.cashbackTermsTries) return null;
    if (now < Math.max(reminder.boughtAt, reminder.registerFrom || 0)) return null;
    if (!reminder.notifiedOpen) return "open";
    if (until && !reminder.notifiedSoon && now >= until - this.cashbackSoonDays * this.dayMs) return "soon";
    return null;
  },

  // Už koupené zboží (košík „Už to máte“): z Mých nákupů (product = owned[klíč], jen se zapnutou volbou ownedItems)
  // a z hlídání po nákupu (purchase = purchases[klíč] – nákupy za posledních 14 dní). Vrácené se nepočítá.
  // { at (poslední nákup), pieces (kusů v něm), price (cena kusu nebo null), times (kolikrát koupeno), order } nebo null
  getOwnedSummary(product, purchase) {
    const buys = (Array.isArray(product?.buys) ? product.buys : [])
      .filter((buy) => Number.isFinite(buy?.t) && !buy.ret)
      .map((buy) => ({ at: buy.t, pieces: Number(buy.n) || 1, price: buy.p > 0 ? buy.p : null, order: buy.o || null }));
    // Nákup z hlídání po nákupu, který v Mých nákupech ještě není (stejný den = stejný nákup)
    if (Number.isFinite(purchase?.boughtAt) && !buys.some((buy) => Math.abs(buy.at - purchase.boughtAt) < this.dayMs)) {
      buys.push({ at: purchase.boughtAt, pieces: Number(purchase.count) || 1, price: purchase.price > 0 ? purchase.price : null, order: null });
    }
    if (buys.length === 0) return null;
    const last = buys.reduce((latest, buy) => (buy.at > latest.at ? buy : latest));
    return { ...last, times: buys.length };
  },

  // Souhrn hodnocení položek košíku: rows = [{ level ("high" | "good" | "usual" | null), current, typical, count,
  // wait, warn }] → { high: { n, amount }, good: { n, amount }, wait, warn } (amount = rozdíl proti obvyklé ceně
  // za všechny kusy, kladné číslo)
  summarizeBasket(rows) {
    const result = { high: { n: 0, amount: 0 }, good: { n: 0, amount: 0 }, wait: 0, warn: 0 };
    rows.forEach(({ level, current, typical, count = 1, wait, warn }) => {
      if ((level === "high" || level === "good") && current > 0 && typical > 0) {
        result[level].n++;
        result[level].amount += Math.abs(current - typical) * (count || 1);
      }
      if (wait) result.wait++;
      if (warn) result.warn++;
    });
    result.high.amount = Math.round(result.high.amount * 100) / 100;
    result.good.amount = Math.round(result.good.amount * 100) / 100;
    return result;
  },

  // Výdaje z částek objednávek se zbožím (včetně dopravy, bez zrušených) – každá Alza ve své měně. Vrácené zboží se
  // odečte (cena kusu × kusy u nákupů ve stavu „vráceno“; známe jen u objednávek s načteným detailem). Společné pro
  // Moje nákupy a přehled roku, ať ukazují stejná čísla. orders = storageKeys.ownedOrders, rows = [{ product, buy }],
  // inPeriod(čas) omezí součet na období, groupOf(čas) určí skupinu (výchozí rok; u grafu měsíců číslo měsíce).
  // [{ year (skupina), domain, count, total (už bez vráceného), returned }]
  getOwnedSpending(orders, rows, inPeriod = () => true, groupOf = (time) => new Date(time).getFullYear()) {
    const isObject = (value) => this.isPlainObject(value);
    const groups = new Map(); // "skupina|doména" → záznam
    const entryOf = (time, domain) => {
      const year = groupOf(time);
      if (!groups.has(`${year}|${domain}`)) groups.set(`${year}|${domain}`, { year, domain, count: 0, total: 0, returned: 0 });
      return groups.get(`${year}|${domain}`);
    };
    Object.entries(isObject(orders) ? orders : {}).forEach(([domain, list]) => {
      if (!this.isKnownDomain(domain) || !isObject(list)) return;
      Object.values(list).forEach((order) => {
        const [time, total] = Array.isArray(order) ? order : [];
        if (!Number.isFinite(time) || !inPeriod(time)) return;
        const entry = entryOf(time, domain);
        entry.count++;
        entry.total += Number(total) || 0;
      });
    });
    (Array.isArray(rows) ? rows : []).forEach(({ product, buy }) => {
      if (buy?.ret && buy.p > 0 && inPeriod(buy.t) && groups.has(`${groupOf(buy.t)}|${product?.domain}`)) entryOf(buy.t, product.domain).returned += buy.p * (buy.n || 1);
    });
    return [...groups.values()].map((entry) => ({ ...entry, returned: Math.min(entry.returned, entry.total), total: Math.max(0, entry.total - entry.returned) }));
  },

  // Místo doručení z detailu objednávky (název způsobu doručení první části se zbožím – výdejní místo, AlzaBox, kurýr);
  // "" = Alza ho neuvádí
  getOrderPlace(detail, domainKey) {
    const parts = this.getOrderGoodsParts(detail, domainKey);
    return parts.map((part) => String(part?.deliveryName || "").replace(/\s+/g, " ").trim().slice(0, 120)).find(Boolean) || "";
  },

  // Částka rozpočtu zadaná rukou → celé číslo, nebo null (neplatná). Tečka i čárka může být oddělovač tisíců (skupiny
  // po třech číslicích) i desetinná čárka / tečka: „1 500“, „1.500“, „1.500,50“, „1,500.50“, „1500 Kč“
  parseBudgetAmount(text) {
    let value = String(text ?? "").replace(/[^\d.,]/g, ""); // Mezery, nezlomitelné mezery i „Kč“ pryč
    if (!/\d/.test(value)) return null;
    const last = Math.max(value.lastIndexOf("."), value.lastIndexOf(","));
    // Poslední oddělovač je desetinný, pokud za ním nejsou právě tři číslice (nebo jsou použité oba druhy)
    const decimal = last >= 0 && (value.length - last - 1 !== 3 || (value.includes(".") && value.includes(",")));
    value = decimal ? value.slice(0, last).replace(/[.,]/g, "") + "." + value.slice(last + 1).replace(/[.,]/g, "") : value.replace(/[.,]/g, "");
    const amount = Math.round(Number(value));
    return Number.isFinite(amount) && amount > 0 && amount <= 100000000 ? amount : null;
  },

  // Upoutávka na AllyZap Extra v popupu (jen s vypnutým Extra): ne u nové instalace (graceDays – průvodce Extra právě
  // nabídl), po „Teď ne“ na snoozeDays, a jen se skutečným číslem – letošní úspora od minSaved, jinak aspoň minOrders
  // objednávek. Prázdná data = žádná upoutávka
  extraTeaser: { graceDays: 14, snoozeDays: 60, minOrders: 5, minSaved: { "Kč": 200, "€": 8, "Ft": 3000 } },
  // → null | { kind: "saved" | "orders", value }
  getExtraTeaser({ state = {}, stats = null, currency, now = Date.now() }) {
    const rules = this.extraTeaser;
    // Letošní přehled roku už viděný (year.js zapisuje extraState.yearSeen) – upoutávka splnila účel
    if (!stats || Number(state.yearSeen) === new Date(now).getFullYear()) return null;
    if (Number(state.installedAt) > 0 && now - state.installedAt < rules.graceDays * this.dayMs) return null;
    if (Number(state.teaserUntil) > now) return null;
    const minSaved = rules.minSaved[currency];
    if (minSaved && stats.saved?.total >= minSaved) return { kind: "saved", value: Math.round(stats.saved.total * 100) / 100 };
    if (stats.orders >= rules.minOrders) return { kind: "orders", value: stats.orders };
    return null;
  },

  // Výdaje v kalendářním měsíci (now) na doméně z přehledu objednávek Mých nákupů (storageKeys.ownedOrders):
  // { "<doména>": { "<číslo>": [čas, částka] } } → součet částek objednávek z tohoto měsíce
  getMonthSpending(ownedOrders, domainKey, now = Date.now()) {
    const date = new Date(now);
    const from = new Date(date.getFullYear(), date.getMonth(), 1).getTime();
    const to = new Date(date.getFullYear(), date.getMonth() + 1, 1).getTime();
    const orders = ownedOrders?.[domainKey];
    return Math.round(
      Object.values(orders && typeof orders === "object" ? orders : {})
        .filter((order) => Array.isArray(order) && order[0] >= from && order[0] < to && Number.isFinite(order[1]))
        .reduce((sum, order) => sum + order[1], 0) * 100
    ) / 100;
  },

  // Faktura k nákupu (Moje nákupy → tlačítko Faktura): PDF z části objednávky, ve které je produkt (dobropisy ne). Odkaz
  // nese přístupový token – zjišťuje se až po kliknutí a nikam se neukládá. Jen https na pdf.alza.cz / .sk / .hu.
  // productKey = "<doména>_<číslo produktu>"; null = doklad není
  pickOrderInvoice(detail, domainKey, productKey = null) {
    const productId = productKey ? Number(String(productKey).split("_").pop()) : null;
    const isPdf = (href) => {
      try {
        const url = new URL(String(href));
        return url.protocol === "https:" && /^pdf\.alza\.(cz|sk|hu)$/.test(url.hostname);
      } catch {
        return false;
      }
    };
    // Název dokladu bez diakritiky a malými: „Faktúra“ (sk) i „Számla“ (hu) pak najde jeden vzor
    const nameOf = (document) => String(document?.name || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    const parts = this.getOrderGoodsParts(detail, domainKey);
    const withProduct = parts.filter((part) => (Array.isArray(part?.items) ? part.items : []).some((item) => Number(item?.commodityId) === productId));
    for (const part of [...withProduct, ...parts]) {
      // Dobropis / opravný doklad se nevrací nikdy – ani jako náhrada, když část jiný doklad nemá
      const documents = (Array.isArray(part?.documents) ? part.documents : []).filter((document) => isPdf(document?.self?.href) && !this.invoiceCreditPattern.test(nameOf(document)));
      const invoice = documents.find((document) => this.invoiceNamePattern.test(nameOf(document))) || documents[0];
      if (invoice) return invoice.self.href;
    }
    return null;
  },
  // Vzory nad názvem bez diakritiky: faktura / faktúra / invoice / számla / daňový doklad; dobropis, opravný doklad,
  // credit note, jóváírás, storno, helyesbítő számla
  invoiceNamePattern: /faktur|invoice|szaml|danovy doklad/,
  invoiceCreditPattern: /dobropis|opravn|credit|jovair|storn|helyesbit/,

  // === Dochází vám? (Moje nákupy) ===
  restockMinBuys: 3, // Rytmus až od tolika nákupů (různé dny)
  restockSoonDays: 21, // Seznam „brzy dojde“: další nákup do tolika dní
  restockMaxVariation: 0.6, // Rozptyl výdrže jednoho kusu (směrodatná odchylka / průměr), do kterého je rytmus pravidelný
  restockPriceMaxAgeDays: 3, // Cena „teď“ v seznamu jen ze záznamu historie potvrzeného v posledních tolika dnech (starší s datem)

  // Rytmus opakovaného nákupu produktu (vrácené ne, nákupy do 2 dnů od sebe = jeden, kusy se sečtou). Počítá se
  // s kusy: odstup po nákupu / počet kusů v něm = výdrž jednoho kusu – 12 ks naráz nevydrží stejně jako 1 ks.
  // { interval (medián odstupů mezi nákupy, dny), last, pieces (kusů v posledním nákupu), supply (na kolik dní poslední
  // nákup vystačí = medián výdrže kusu × pieces), next (last + supply), buys } nebo null (málo nákupů, nepravidelná
  // výdrž kusu, odstupy mimo 7–365 dní)
  getRestockRhythm(product) {
    const buys = [];
    (Array.isArray(product?.buys) ? product.buys : [])
      .filter((buy) => Number.isFinite(buy?.t) && !buy.ret)
      .map((buy) => ({ t: buy.t, n: Number(buy.n) > 0 ? Number(buy.n) : 1 }))
      .sort((a, b) => a.t - b.t)
      .forEach((buy, index, all) => {
        if (index === 0 || buy.t - all[index - 1].t > 2 * this.dayMs) buys.push({ ...buy });
        else buys.at(-1).n += buy.n;
      });
    if (buys.length < this.restockMinBuys) return null;
    const median = (values) => {
      const sorted = [...values].sort((a, b) => a - b);
      const middle = Math.floor(sorted.length / 2);
      return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    };
    const gaps = buys.slice(1).map((buy, index) => (buy.t - buys[index].t) / this.dayMs);
    const perPiece = gaps.map((gap, index) => gap / buys[index].n);
    const interval = median(gaps);
    const mean = perPiece.reduce((sum, days) => sum + days, 0) / perPiece.length;
    const deviation = Math.sqrt(perPiece.reduce((sum, days) => sum + (days - mean) ** 2, 0) / perPiece.length);
    if (interval < 7 || interval > 365 || deviation / mean > this.restockMaxVariation) return null;
    const { t: last, n: pieces } = buys.at(-1);
    const supply = Math.max(1, Math.round(median(perPiece) * pieces));
    return { interval: Math.round(interval), last, pieces, supply, next: last + supply * this.dayMs, buys: buys.length };
  },

  // Dny do odhadu dalšího nákupu (záporné = odhad už prošel); null = prošel o víc než půl doby, na kterou poslední
  // nákup vystačí – déle už zboží nejspíš nekupujete (seznam ani detail produktu pak rytmus neukazují)
  getRestockDays(rhythm, now = Date.now()) {
    if (!rhythm) return null;
    const days = Math.round((rhythm.next - now) / this.dayMs);
    return -days <= rhythm.supply / 2 ? days : null;
  },

  // Poslední nákup je jinak velký než obvykle (výdrž se od obvyklého odstupu liší o víc než pětinu) – k odhadu
  // patří i počet kusů, jinak by „kupujete každých 30 dní – další za rok“ nedávalo smysl
  isRestockUnusual(rhythm) {
    return Boolean(rhythm) && Math.abs(rhythm.supply - rhythm.interval) > rhythm.interval * 0.2;
  },

  // Zboží, které brzy dojde: další nákup podle rytmu do restockSoonDays dní, nebo nedávno prošel (getRestockDays).
  // [{ key, product, interval, last, pieces, supply, next, buys, days }] podle data
  getRestockList(owned, now = Date.now()) {
    return Object.entries(owned && typeof owned === "object" ? owned : {})
      .map(([key, product]) => {
        const rhythm = this.isKnownDomain(product?.domain) ? this.getRestockRhythm(product) : null;
        const days = this.getRestockDays(rhythm, now);
        return days !== null && days <= this.restockSoonDays ? { key, product, ...rhythm, days } : null;
      })
      .filter(Boolean)
      .sort((a, b) => a.next - b.next);
  },

  // Úspora nákupu proti běžné (ceníkové) ceně v den nákupu: (původní cena − zaplacená) × kusy; null = nevíme
  // (bez ceny kusu nebo bez historie z doby nákupu), 0 = koupeno za běžnou cenu
  getOwnedSaving(buy, entries, domainKey) {
    if (!(buy?.p > 0) || buy.ret) return null;
    const entry = this.getEntryAt(entries, buy.t);
    if (!entry) return null;
    const original = Number(entry.p.original);
    if (!(original > 0)) return null;
    const saving = original - buy.p;
    return saving > this.getPriceTolerance(domainKey) ? Math.round(saving * (Number(buy.n) || 1) * 100) / 100 : 0;
  },

  // === Vyplatí se AlzaPlus+? (Moje nákupy) ===
  alzaPlusMonths: 12, // Období odhadu

  // Záznam historie platný v čase nákupu (getOwnedSaving, getPricesAt): poslední, který začal nejpozději v čase
  // nákupu a platil ještě nejvýš týden před ním. Jen když takový není, první záznam do dne po nákupu (historie začala
  // až kontrolou po nákupu) – pozdější záznam nesmí mít přednost: konec akce nebo nová cena s AlzaPlus+ pár hodin po
  // nákupu v době nákupu neplatily. null = cenu kolem nákupu neznáme
  getEntryAt(entries, time) {
    const list = (Array.isArray(entries) ? entries : []).filter((item) => Number.isFinite(item?.t) && item.p && typeof item.p === "object");
    const before = list.filter((item) => item.t <= time).at(-1);
    if (before && Math.max(before.s || 0, before.t) >= time - 7 * this.dayMs) return before;
    return list.find((item) => item.t > time && item.t <= time + this.dayMs) ?? null;
  },

  // Ceny z historie produktu v čase nákupu (getEntryAt). { public (nejnižší cena pro všechny), applus, applusOnly
  // (cenu AlzaPlus+ nemá v záznamu žádná jiná cena k zaplacení – např. slevový kód na stejnou částku, s odchylkou
  // nejvýš tolerance) } nebo null = cenu kolem nákupu neznáme
  getPricesAt(entries, time, tolerance = 0) {
    const entry = this.getEntryAt(entries, time);
    if (!entry) return null;
    const publicPrices = this.publicPriceTypes.map((type) => Number(entry.p[type])).filter((price) => price > 0);
    if (publicPrices.length === 0) return null;
    const applus = Number(entry.p.applus);
    if (!(applus > 0)) return { public: Math.min(...publicPrices), applus: null, applusOnly: false };
    const applusOnly = !Object.entries(this.getPayNowPriceMap(entry.p)).some(([type, price]) => type !== "applus" && Math.abs(Number(price) - applus) <= tolerance);
    return { public: Math.min(...publicPrices), applus, applusOnly };
  },

  // Odhad AlzaPlus+ z nákupů za posledních alzaPlusMonths měsíců (owned = storageKeys.owned, histories = { klíč
  // produktu: historie }). Počítají se jen nákupy se známou cenou kusu (buy.p – bez ní nevíme, co se zaplatilo)
  // a s oběma cenami z doby nákupu v historii. Rozdíl = (cena pro všechny − cena s AlzaPlus+) × kusy.
  // member = podle zaplacených cen to vypadá na členství (víc nákupů za cenu AlzaPlus+ než za běžnou); nákup za
  // částku, kterou měl v záznamu i slevový kód, členství nedokládá.
  // saving = u člena jen nákupy zaplacené za cenu AlzaPlus+ („ušetřili jste“), u nečlena to, oč zaplatil víc než
  // s AlzaPlus+ („ušetřili byste“), jinak rozdíl obou cen; missed = u člena to, oč zaplatil víc u ostatních nákupů.
  // → { buys, known, cheaper, saving: { "<doména>": částka }, missed: { … }, member: true | false | null }
  estimateAlzaPlus(owned, histories, now = Date.now()) {
    const since = this.addMonths(now, -this.alzaPlusMonths);
    const result = { buys: 0, known: 0, cheaper: 0, saving: {}, missed: {}, member: null };
    const sums = { all: {}, saved: {}, missed: {} };
    const add = (sum, domain, amount) => (sum[domain] = Math.round(((sum[domain] || 0) + amount) * 100) / 100);
    let paidPlus = 0;
    let paidPublic = 0;
    Object.entries(owned && typeof owned === "object" ? owned : {}).forEach(([key, product]) => {
      if (!this.isKnownDomain(product?.domain) || !Array.isArray(product.buys)) return;
      const tolerance = this.getPriceTolerance(product.domain);
      product.buys
        .filter((buy) => Number.isFinite(buy?.t) && buy.t >= since && buy.t <= now && !buy.ret)
        .forEach((buy) => {
          result.buys++;
          const prices = buy.p > 0 ? this.getPricesAt(histories?.[key], buy.t, tolerance) : null;
          if (!prices) return;
          result.known++;
          if (!(prices.applus > 0) || prices.applus >= prices.public - tolerance) return;
          result.cheaper++;
          const pieces = Number(buy.n) || 1;
          add(sums.all, product.domain, (prices.public - prices.applus) * pieces);
          if (Math.abs(buy.p - prices.applus) <= tolerance) {
            add(sums.saved, product.domain, (prices.public - prices.applus) * pieces);
            if (prices.applusOnly) paidPlus++;
            return;
          }
          // Zaplaceno víc než s AlzaPlus+ – nejvýš o rozdíl obou cen (dražší nákup než cena z historie nic nedokládá)
          const over = Math.min(buy.p, prices.public) - prices.applus;
          if (over > tolerance) add(sums.missed, product.domain, over * pieces);
          if (Math.abs(buy.p - prices.public) <= tolerance) paidPublic++;
        });
    });
    if (paidPlus + paidPublic > 0) result.member = paidPlus > paidPublic;
    result.saving = result.member === true ? sums.saved : result.member === false ? sums.missed : sums.all;
    if (result.member === true) result.missed = sums.missed;
    return result;
  },

  // === Recenze naruby (karta na detailu) ===
  // Recenze z veřejného API Alzy (webapi.alza.*/api/catalog/v2/commodities/<id>/reviews – stejné, jaké načítá stránka)
  reviewPageSize: 100,
  reviewMaxPages: 3, // Nejvýš tolik stránek (pořadí určuje Alza – dotaz řazení nežádá)
  reviewRecentDays: 90, // „Poslední 3 měsíce“ proti staršímu hodnocení
  reviewTimeoutMs: 15000, // Časový limit jedné stránky recenzí
  reviewRetryAfterMs: 60000, // Odstup po HTTP 403 / 429, než se načtení zkusí znovu
  reviewCriticalRating: 3, // Hodnocení do tolika ★ = nespokojený zákazník – jeho výtka váží v pořadí dvojnásob
  // Zápory, které nic neříkají („Zatím jsem na nic nepřišel“, „Žádné zápory“, „Nincs negatívum“, „No cons so far“),
  // se poznají podle obsahu (isEmptyReviewNegative): samá slova z těchto tří skupin a mezi nimi zápor nebo pochvala.
  // Vzory platí pro slovo malými písmeny bez diakritiky (normalizeReviewWord).
  // Zápor: nic, žádné, bez, nenašel, nevím, nemám… / nič, žiadne… / nincs, semmi, nem / no, none, nothing
  reviewNegationWords:
    /^(?:nic|nicim|nicem|nicoho|nicom|zadn\w*|ziadn\w*|bez|nevim|neviem|nemam|nemame|neni|nie|niet|ne|nenas(?:el|la|li|iel)|nenachazim|nenalezl\w*|nepris(?:el|la|li|iel)|nenapad\w*|nenarazil\w*|neshledal\w*|nezjistil\w*|nezistil\w*|nezaznamenal\w*|nevsiml\w*|nevsimol|nepozor\w*|nepostrehl\w*|neobjevil\w*|neobjavil\w*|nevidim|nemuzu|nemohu|nemozem|nechybi|nechyba|nevadi|no|none|nothing|not|nil|cant|cannot|dont|didnt|havent|nincs\w*|semmi\w*|nem|sem)$/,
  // Pochvala místo výtky: „OK“, „Spokojenost“, „Vše v pořádku“
  reviewPraiseWords: /^(?:ok|okej|oukej|super|spokojen\w*|spokojn\w*|poradku|good|great|fine|perfect|elegedett|rendben)$/,
  // Vata kolem záporu a obecná slova pro výtku (zápory, výhrady, problémy, hiba, cons, issues…)
  reviewFillerWords:
    /^(?:zatim|zatial|prozatim|dosud|doteraz|dosial|momentalne|aktualne|jsem|jsme|som|sme|jsou|je|su|na|o|k|ke|ku|mi|me|mne|ma|si|se|sa|to|tu|tam|by|bych|co|a|i|ani|az|uz|vubec|vobec|opravdu|naozaj|absolutne|uplne|asi|snad|zrejme|ja|osobne|u|v|ve|vo|z|ze|zo|s|so|tom|tomto|teto|tohoto|toho|ten|ta|tohle|nejak\w*|vytknout|vytknut|vytkl\w*|napsat|napisat|rict|povedat|uvest|uviest|ktere|ktery|ktory|ktore|bylo|bolo|byly|vse|vsechno|vsetko|produkt\w*|vyrobk\w*|vyrobek|veci|vec|zbozi|tovar\w*|zapor\w*|vyhrad\w*|vytk\w*|vytek|problem\w*|nedostat\w*|negativ\w*|minus\w*|chyb[auy]?|vad[auy]?|eddig|egyelore|meg|talaltam|talaltunk|talalok|tapasztaltam|tudok|ilyen|ilyet|az|egy|ra|jutott|eszembe|semmilyen|vele|benne|rajta|rola|hatran\w*|hiba\w*|kifogas\w*|panasz\w*|far|yet|any|anything|found|find|have|has|ve|to|report|mention|speak|of|at|all|really|that|can|think|about|the|there|are|is|were|was|for|now|as|it|with|this|cons?|issues?|complain\w*|drawbacks?|downsides?|faults?|flaws?)$/,
  // Slova bez výpovědi pro výtky (spojky, předložky, obecná slova recenzí)
  reviewStopWords: new Set(
    (
      "jsem jsou bylo byla jako jenom pouze trochu trošku moc velmi docela celkem není nebyl nebyla nebylo který která které když kdyby proto protože ještě také tedy přes pro pri při podle mezi oproti " +
      "aby ale než nebo jinak taky tak zase hodně více méně dost hlavně spíš spíše víc hned potom pak teď tady tam tento tato toto tyto těch tím tom toho jeho její jejich svůj své svého " +
      "telefon telefonu chybí chybějící absence produkt produktu výrobek výrobku zboží věc věci vůbec docela trošičku občas někdy časem zatím nic žádné nevím nemám všechno vše všem všechny ostatní ostatních " +
      "špatná špatný špatné špatně horší slabá slabý slabé slabší vyšší nižší větší menší prostě bohužel možná zlá zlý zlé slabšia horšia vyššia rossz gyenge poor weak " +
      "je sa som sú bol bola bolo ako len iba trocha veľmi celkom nie ktorý ktorá ktoré keď preto pretože ešte tiež teda podľa trochu viac menej " +
      "nagyon csak kicsit egy egyik nem van volt lehet lenne kell mint ami amely hogy mert még már sem is és vagy de " +
      "the and but not very only little bit with without for from that this have has had was were too more less"
    ).split(" ")
  ),

  // Slovo malými písmeny bez diakritiky – pro vzory výš a pro kmen slova
  normalizeReviewWord(word) {
    return String(word).toLocaleLowerCase("cs").normalize("NFD").replace(/\p{M}/gu, "");
  },

  isReviewFillerWord(word) {
    return this.reviewNegationWords.test(word) || this.reviewPraiseWords.test(word) || this.reviewFillerWords.test(word);
  },

  // Zápor bez výtky: žádné slovo („-“, „n/a“), nebo samá vata se záporem či pochvalou („Zatím jsem na nic nepřišel“,
  // „Žádné zápory jsem nenašel“, „Bez výhrad“, „Vše OK“). „Zatím nic, jen vyšší cena“ výtka je – má slovo navíc.
  // Zápor i pochvala dohromady („Není v pořádku“, „Not good“) je výtka – při pochybnosti se text nechává
  isEmptyReviewNegative(text) {
    const words = (this.normalizeReviewWord(text).replace(/['’]/g, "").match(/\p{L}+/gu) || []).filter((word) => word.length > 1);
    if (words.length === 0) return true;
    if (!words.every((word) => this.isReviewFillerWord(word))) return false;
    return words.some((word) => this.reviewNegationWords.test(word)) !== words.some((word) => this.reviewPraiseWords.test(word));
  },

  // Hrubý kmen slova, ať se sečtou tvary téže výtky (baterie / baterka / baterii / baterky → „bater“, cena / cenou →
  // „cen“): bez diakritiky, bez pádové koncovky a koncových samohlásek, nejvýš 5 písmen. Záměrně hrubé – občas spojí
  // i příbuzná slova (nabíjení / nabíječka); chip ukazuje nejčastější tvar a příklad věty
  getReviewStem(word) {
    const normalized = this.normalizeReviewWord(word);
    const base = normalized.replace(/(?:ami|emi|ich|ych|imi|ymi|ove|ovi|ach|ech|eho|emu|ou|em|om|am|um|im|ym|mi|ho|mu)$/, "").replace(/[aeiouy]+$/, "");
    return (base.length >= 3 ? base : normalized).slice(0, 5);
  },

  // Texty záporů recenze: API vrací pole řetězců; jediný řetězec nebo položky { text } se čtou také
  getReviewNegatives(review) {
    const raw = Array.isArray(review?.negatives) ? review.negatives : typeof review?.negatives === "string" ? [review.negatives] : [];
    return raw
      .map((item) => (typeof item === "string" ? item : typeof item?.text === "string" ? item.text : "").trim())
      .filter((text) => text && !this.isEmptyReviewNegative(text));
  },

  // Stránka odpovědi API recenzí: { reviews, more (je další stránka) }; null = nečekaný tvar odpovědi – to není
  // „produkt nemá recenze“ (prázdné value)
  parseReviewsPage(data) {
    if (!data || typeof data !== "object" || !Array.isArray(data.value)) return null;
    return { reviews: data.value, more: data.value.length >= this.reviewPageSize && Boolean(data.paging?.next) };
  },

  // Rozbor recenzí: { count, verified, average, recent: { average, count }, older: { average, count }, complaints:
  // [{ word, count, critical, example }], worst: [{ rating, date, text, verified }] (nejhorší ověřené recenze
  // s textem) }. reviews = položky value[] z API.
  // complaints = výtky, které se v záporech opakují aspoň ve dvou recenzích; tvary slova se sčítají podle kmene
  // (getReviewStem), word = nejčastější tvar, count = počet recenzí, critical = z toho s hodnocením do
  // reviewCriticalRating ★, example = věta z nejhůř hodnocené recenze. Počítají se zápory ze všech recenzí – u dobře
  // hodnoceného zboží je skoro všechny píšou spokojení zákazníci a jen z kritických recenzí by nezbylo nic; kritické
  // ale váží dvojnásob (pořadí podle count + critical)
  analyzeReviews(reviews, now = Date.now()) {
    const list = (Array.isArray(reviews) ? reviews : []).filter((review) => Number(review?.rating) >= 1 && Number(review.rating) <= 5);
    const average = (items) => (items.length ? Math.round((items.reduce((sum, review) => sum + Number(review.rating), 0) / items.length) * 10) / 10 : null);
    const dated = list.map((review) => ({ review, time: Date.parse(review.reviewDate) }));
    const recent = dated.filter(({ time }) => now - time <= this.reviewRecentDays * this.dayMs).map(({ review }) => review);
    const older = dated.filter(({ time }) => now - time > this.reviewRecentDays * this.dayMs).map(({ review }) => review);
    const stems = new Map();
    list.forEach((review) => {
      const rating = Number(review.rating);
      const seen = new Set();
      this.getReviewNegatives(review).forEach((text) => {
        (text.toLocaleLowerCase("cs").match(/\p{L}{4,}/gu) || [])
          .filter((word) => !this.reviewStopWords.has(word) && !this.isReviewFillerWord(this.normalizeReviewWord(word)))
          .forEach((word) => {
            const stem = this.getReviewStem(word);
            const entry = stems.get(stem) || { forms: new Map(), count: 0, critical: 0, example: null, exampleRating: Infinity };
            stems.set(stem, entry);
            if (!seen.has(stem)) {
              seen.add(stem);
              entry.count++;
              if (rating <= this.reviewCriticalRating) entry.critical++;
              if (rating < entry.exampleRating) Object.assign(entry, { example: text.length > 120 ? `${text.slice(0, 117)}…` : text, exampleRating: rating });
            }
            entry.forms.set(word, (entry.forms.get(word) || 0) + 1);
          });
      });
    });
    const complaints = [...stems.values()]
      .filter((entry) => entry.count >= 2)
      .map(({ forms, count, critical, example }) => {
        // Nejčastější tvar; při shodě kratší, pak podle abecedy
        const [word] = [...forms.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length || a[0].localeCompare(b[0], "cs"))[0];
        return { word, count, critical, example };
      })
      .sort((a, b) => b.count + b.critical - (a.count + a.critical) || b.count - a.count || a.word.localeCompare(b.word, "cs"))
      .slice(0, 8);
    const worst = list
      .filter((review) => review.verifiedPurchaseTag && Number(review.rating) <= 3)
      .map((review) => {
        const negatives = this.getReviewNegatives(review);
        const text = [negatives.join(" · "), String(review.description || "")].filter(Boolean).join(" – ").trim();
        return { rating: Number(review.rating), date: Date.parse(review.reviewDate) || null, text: text.length > 240 ? `${text.slice(0, 237)}…` : text, verified: true };
      })
      .filter((review) => review.text)
      .sort((a, b) => a.rating - b.rating || (b.date || 0) - (a.date || 0))
      .slice(0, 3);
    return {
      count: list.length,
      verified: list.filter((review) => review.verifiedPurchaseTag).length,
      average: average(list),
      recent: { average: average(recent), count: recent.length },
      older: { average: average(older), count: older.length },
      complaints,
      worst,
    };
  },

  // Adresa stránky recenzí produktu v API (country = CZ / SK / HU podle domény)
  getReviewsApiUrl(domainKey, productId, offset = 0) {
    const country = { alza_cz: "CZ", alza_sk: "SK", alza_hu: "HU" }[domainKey];
    const host = { alza_cz: "webapi.alza.cz", alza_sk: "webapi.alza.sk", alza_hu: "webapi.alza.hu" }[domainKey];
    if (!country || !/^\d+$/.test(String(productId))) return null;
    return `https://${host}/api/catalog/v2/commodities/${productId}/reviews?country=${country}&ucik=null&offset=${offset}&limit=${this.reviewPageSize}`;
  },

  // === Paměť prohlížení (listing-memory.js) ===
  noteMaxLength: 500,

  // Úhlopříčka na začátku názvu televizí a monitorů („55" Samsung…“, „23,8" Rapture…“) – značka je až za ní.
  // Jen číslo se značkou palců: samotné číslo bývá součást značky („7 Days“), tam se značka raději neurčí
  brandSizePattern: /^\d+(?:[.,]\d+)?(?:["″”“]|['’´]{2})$/u,
  // První slova názvu, která sama celá značka nejsou („New Balance“ × „New Era“, „La Roche-Posay“ × „La Prairie“,
  // „The North Face“ × „The Ordinary“) – značka se pak bere ze dvou slov. Bez tečky na konci („Dr.“ = „dr“)
  brandPrefixes: new Set(
    "new old the la le les los las el dr mr mrs ms san santa saint st sv de del della di du van von be under uncle royal red big mad air black".split(" ")
  ),

  // Slovo názvu bez ®™© a bez interpunkce na konci
  cleanBrandWord(word) {
    return String(word || "").replace(/[®™©]/g, "").replace(/[,:;]+$/, "");
  },

  // Klíč značky: název malými písmeny, bez ®™©, s jednou mezerou mezi slovy („Mobile  Origin®“ → „mobile origin“)
  getBrandKey(name) {
    return String(name || "").replace(/[®™©]/g, "").replace(/\s+/g, " ").trim().toLocaleLowerCase("cs");
  },

  // Slova, za kterými v názvu následuje značka zařízení, pro které produkt je („Kryt pro Apple iPhone“), ne výrobce
  brandCompatibilityWords: new Set("pro pre na k ke do s se for with to für az a".split(" ")),
  // Z nich ta, která říkají „určeno pro“: za nimi bývá ještě obecné slovo a teprve pak značka zařízení („Kryt na
  // mobil Samsung…“, „Pouzdro pro notebooky Apple…“). U ostatních („s“, „a“, „do“) by se tak ztratil i výrobce
  // („Sada s nabíječkou Baseus“, „Klávesnice a myš Logitech“)
  brandPurposeWords: new Set("pro pre na for für".split(" ")),

  // Slovo bez interpunkce na okrajích: „(pro“ → „pro“, „15)“ → „15“, samotná interpunkce („/“) → „“
  trimBrandWord(word) {
    return word.replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu, "");
  },

  // Je slovo názvu spojka ze seznamu? Jen psaná malými písmeny (první slovo názvu i s velkým): „Pro“, „SE“, „S“
  // a „A“ uvnitř názvu bývají označení modelu („iPhone 15 Pro“, „iPhone SE“). Anglické „For“ / „With“ a název celý
  // velkými písmeny (caseless) platí i tak
  isBrandLinkWord(set, word, first, caseless) {
    const lower = word.toLocaleLowerCase("cs");
    return set.has(lower) && (first || caseless || word === lower || /^(?:for|with|für)$/.test(lower));
  },

  // Značka připravená k hledání v názvech: { key, name (jak ji píše Alza) }; null = jedno písmeno nebo bez písmen
  toBrandEntry(name) {
    const key = this.getBrandKey(name);
    return key.length >= 2 && /\p{L}/u.test(key) ? { key, name: String(name).replace(/\s+/g, " ").trim() } : null;
  },

  // Seznam značek připravený k hledání jednou pro všechny názvy (listing-memory.js readProducers): klíče značek se
  // nepočítají znovu u každé dlaždice. Už připravený seznam vrací beze změny
  preparedBrandLists: new WeakSet(),
  prepareBrands(names) {
    if (!Array.isArray(names)) return [];
    if (this.preparedBrandLists.has(names)) return names;
    const entries = names.map((name) => this.toBrandEntry(name)).filter(Boolean);
    this.preparedBrandLists.add(entries);
    return entries;
  },

  // Uložené skryté značky (storageKeys.hiddenBrands) jako seznam k hledání v názvech: key = klíč k hledání, id = klíč
  // v úložišti, startOnly = klíč, který sám celá značka není („new“, „the“, „dr.“ – uložený starším způsobem,
  // getLegacyBrandKey) a platí proto jen na začátku názvu. Počítá se jednou pro objekt z úložiště (po změně přijde nový)
  storedBrandLists: new WeakMap(),
  getStoredBrandEntries(brands) {
    const ids = Object.keys(brands);
    const cached = this.storedBrandLists.get(brands);
    if (cached?.count === ids.length) return cached.entries;
    const entries = ids
      .map((id) => ({ key: this.getBrandKey(id), id, name: brands[id]?.name || id }))
      .filter(({ key }) => key.length >= 2 && /\p{L}/u.test(key))
      .map((entry) => ({ ...entry, startOnly: this.brandPrefixes.has(entry.key.replace(/\.$/, "")) }));
    this.storedBrandLists.set(brands, { count: ids.length, entries });
    return entries;
  },

  // Název rozebraný pro hledání značek: text = klíč názvu (getBrandKey), words = jeho slova tak, jak jsou napsaná
  // (velikost písmen odliší obecné slovo od značky a modelu), bez interpunkce na okrajích; sized = název začíná
  // úhlopříčkou, caseless = název nemá malá písmena
  parseBrandName(name) {
    const clean = String(name || "").replace(/[®™©]/g, "").replace(/\s+/g, " ").trim();
    const raw = clean.split(" ");
    return {
      text: clean.toLocaleLowerCase("cs"),
      words: raw.map((word) => this.trimBrandWord(word)),
      sized: raw.length > 1 && this.brandSizePattern.test(raw[0]),
      caseless: !/\p{Ll}/u.test(clean),
    };
  },

  // Je značka na místě slova č. index značkou zařízení, pro které produkt je, ne výrobcem? Hned před ní je spojka
  // („pro Apple“, „(pro Apple“), nebo „určeno pro“ a nejvýš dvě obecná slova malými písmeny („na mobil Samsung“,
  // „pro mobilní telefony Apple“). Slovo s velkým písmenem nebo číslicí (model, jiná značka) hledání ukončí –
  // „… pro Apple iPhone 15 Spigen“ je Spigen výrobce. Cena: „Držák na kolo Thule“ výrobce nepozná (raději žádná
  // značka než skrytí cizího příslušenství se značkou zařízení)
  isDeviceBrandAt({ words, caseless }, index) {
    let generic = 0;
    for (let at = index - 1; at >= 0; at--) {
      const word = words[at];
      if (!word) continue; // Samotná interpunkce
      if (this.isBrandLinkWord(generic === 0 ? this.brandCompatibilityWords : this.brandPurposeWords, word, at === 0, caseless)) return true;
      if (generic === 2 || !/^\p{Ll}+$/u.test(word)) return false;
      generic++;
    }
    return false;
  },

  // Stojí slovo č. index tam, kde názvy mívají výrobce? Na začátku názvu (za úhlopříčkou), za obecným označením
  // zboží – první slovo a za ním jen slova malými písmeny („Tvrzené sklo AlzaGuard“) – nebo kdekoli za takovým
  // označením se spojkou „určeno pro“ („Kryt na mobil Samsung Galaxy S24 Spigen“). Jinde je značka nejspíš zařízení,
  // pro které produkt je („Spigen Liquid Air Samsung Galaxy S24“ není od Samsungu). Jedno slovo před značkou
  // nestačí – bývá to druh zboží i jiná značka („Kryt AlzaGuard“ × „PanzerGlass Samsung Galaxy S24“)
  isBrandPosition({ words, sized, caseless }, index) {
    const before = words.slice(sized ? 1 : 0, index).filter(Boolean);
    if (before.length === 0) return true;
    const purpose = before.findIndex((word, at) => this.isBrandLinkWord(this.brandPurposeWords, word, at === 0, caseless));
    const head = purpose < 0 ? before : before.slice(0, purpose);
    if (head.length < (purpose < 0 ? 2 : 1) || !/^\p{L}+$/u.test(head[0])) return false;
    return head.slice(1).every((word) => /^\p{Ll}+$/u.test(word));
  },

  // Nejlepší výskyt značky ze seznamu (prepareBrands, getStoredBrandEntries) v rozebraném názvu (parseBrandName):
  // celým slovem a ne jako značka zařízení (isDeviceBrandAt); ten, který je v názvu nejdřív, při shodě místa delší
  // („New Balance“ před „New“). strict = značku nepotvrzuje filtr výpisu: musí stát na místě výrobce
  // (isBrandPosition), značka s startOnly jen na začátku názvu. { index, length, entry } nebo null
  findBrandMatch(parsed, entries, strict = false) {
    const { text } = parsed;
    const isWordChar = (char) => Boolean(char) && /[\p{L}\d]/u.test(char);
    let best = null;
    entries.forEach((entry) => {
      const { key } = entry;
      for (let index = text.indexOf(key); index >= 0; index = text.indexOf(key, index + 1)) {
        if (best && index > best.index) break;
        if (isWordChar(text[index - 1]) || isWordChar(text[index + key.length])) continue;
        const before = text.slice(0, index);
        const word = before.split(" ").length - 1;
        // Značka přilepená k předchozímu slovu („Samsung/Apple“, „pro-Apple“): slova před ní nejsou oddělená mezerou
        const glued = this.trimBrandWord(before.slice(before.lastIndexOf(" ") + 1));
        if (glued ? strict || this.brandCompatibilityWords.has(glued) : this.isDeviceBrandAt(parsed, word)) continue;
        if (strict && !glued && !(entry.startOnly ? word === (parsed.sized ? 1 : 0) : this.isBrandPosition(parsed, word))) continue;
        if (!best || index < best.index || key.length > best.length) best = { index, length: key.length, entry };
        break;
      }
    });
    return best;
  },

  // Značka produktu podle seznamu značek, který výpis Alzy sám nabízí ve filtru „Značka“ (#producers – čte ho
  // listing-memory.js): značka, která je v názvu celým slovem nejdřív, při shodě místa ta delší („New Balance“ před
  // „New“). Značka zařízení za slovem „pro“, „na“, „for“… se přeskočí (isDeviceBrandAt). Řeší víceslovné značky
  // („Mobile Origin“, „Tempered Glass Protector“) i názvy začínající obecným slovem („Tvrzené sklo AlzaGuard…“).
  // { key, name (jak ji píše Alza) } nebo null (seznam chybí nebo žádná značka v názvu není)
  findProducerBrand(name, producers) {
    const match = this.findBrandMatch(this.parseBrandName(name), this.prepareBrands(producers));
    return match ? { key: match.entry.key, name: match.entry.name } : null;
  },

  // Značka z názvu produktu ve výpisu: podle značek z filtru výpisu (findProducerBrand), jinak odhad ze začátku
  // názvu – Alza dává výrobce na začátek („Samsung Galaxy…“, „LEGO® Technic…“), u televizí a monitorů za úhlopříčku.
  // Dlaždice výpisu sama údaj o výrobci nemá (jen data-id a data-code).
  // { key (malými, bez ®™), name } nebo null (název bez písmen)
  getBrandFromName(name, producers = null) {
    const known = this.findProducerBrand(name, producers);
    if (known) return known;
    // Výpis své značky zná a žádná v názvu není (hračka „Harry Potter Interaktivní sova“, hra, kniha) – raději žádná
    // značka než první slovo názvu
    if (Array.isArray(producers) && producers.length > 0) return null;
    const words = String(name || "").trim().split(/\s+/);
    if (words.length > 1 && this.brandSizePattern.test(words[0])) words.shift();
    const first = this.cleanBrandWord(words[0]);
    if (!/\p{L}/u.test(first) || first.length < 2) return null;
    const second = this.brandPrefixes.has(first.toLocaleLowerCase("cs").replace(/\.$/, "")) ? this.cleanBrandWord(words[1]) : "";
    const brand = /[\p{L}\d]/u.test(second) ? `${first} ${second}` : first;
    return { key: brand.toLocaleLowerCase("cs"), name: brand };
  },

  // Klíč značky, jak ho ukládaly verze do 2026.11.16: první slovo názvu, bez přeskočení úhlopříčky a bez dvouslovných
  // značek. null = název tehdy značku neměl
  getLegacyBrandKey(name) {
    const word = this.cleanBrandWord(String(name || "").trim().split(/\s+/)[0]);
    return /\p{L}/u.test(word) && word.length >= 2 ? word.toLocaleLowerCase("cs") : null;
  },

  // Uložená skrytá značka, která skrývá produkt s tímto názvem: { key (klíč v brands), name } nebo null.
  // Uložené značky se v názvu hledají přímo (findBrandMatch) – skrytí tak nezávisí na tom, jestli stránka má filtr
  // „Značka“ (producers), ani na tom, jak byl klíč uložen: „alzaguard“ skryje „Tvrzené sklo AlzaGuard…“ i bez filtru,
  // „the north“ uložené bez filtru skryje „The North Face…“ i tam, kde filtr zná celou značku. Skrývá uložená značka,
  //   1. kterou filtr výpisu určil jako značku produktu (první značka filtru v názvu, která není značka zařízení),
  //   2. nebo která v názvu stojí na místě výrobce (isBrandPosition) a žádná značka filtru není dřív – značka
  //      zařízení za výrobcem neskrývá („Spigen Liquid Air Samsung Galaxy S24“ se skrytým Samsungem zůstane),
  //   3. jinak odhad ze začátku názvu (jen když název žádnou známou značku nemá) a klíč uložený starším způsobem
  //      (getLegacyBrandKey) – ten skrývá přesně to, co skrýval dřív („new“ dál skryje New Balance i New Era, dokud
  //      ho uživatel nevrátí), nic navíc
  getHiddenBrand(brands, name, producers = null) {
    if (!brands || typeof brands !== "object") return null;
    const stored = (key, fallback) => (key && Object.hasOwn(brands, key) ? { key, name: brands[key]?.name || fallback } : null);
    const parsed = this.parseBrandName(name);
    const known = this.findBrandMatch(parsed, this.prepareBrands(producers));
    if (known && Object.hasOwn(brands, known.entry.key)) return stored(known.entry.key, known.entry.name);
    const own = this.findBrandMatch(parsed, this.getStoredBrandEntries(brands), true);
    if (own && (!known || own.index <= known.index)) return stored(own.entry.id, own.entry.name);
    // Název se známou značkou z filtru: odhad ze začátku názvu se nepoužije, kdyby ukazoval na jinou značku
    // („Tvrzené sklo AlzaGuard“ není značka „Tvrzené“) – starý klíč (první slovo) ale platí dál
    const guess = known ? null : this.getBrandFromName(name);
    const legacy = this.getLegacyBrandKey(name);
    return stored(guess?.key, guess?.name) || stored(legacy, legacy);
  },

  // Je produkt skrytý? "product" / "brand" / null. hidden = storageKeys.hidden, brands = storageKeys.hiddenBrands; skrytá
  // značka platí pro všechny produkty stejné značky (getHiddenBrand)
  isHiddenListing(hidden, brands, key, name, producers = null) {
    if (hidden && typeof hidden === "object" && Object.hasOwn(hidden, key)) return "product";
    return this.getHiddenBrand(brands, name, producers) ? "brand" : null;
  },

  // === Peněženka poukazů (storageKeys.vouchers) ===

  // Kód poukazu bez mezer, velkými písmeny (Alza kódy nerozlišuje podle velikosti)
  normalizeVoucherCode(code) {
    return String(code || "").replace(/\s+/g, "").toUpperCase().slice(0, 50);
  },

  // Kód k zobrazení mimo stránku rozšíření (bublina v košíku na stránce Alzy, notifikace): jen konec kódu –
  // „••••KFPE“. Celý kód by na stránce Alzy přečetl jakýkoli její skript; krátký kód ukáže méně znaků
  maskVoucherCode(code) {
    const value = this.normalizeVoucherCode(code);
    const visible = value.length >= 8 ? 4 : value.length >= 5 ? 2 : value.length >= 3 ? 1 : 0;
    return `••••${visible ? value.slice(-visible) : ""}`;
  },

  // Čím poukaz popsat v notifikaci vedle hodnoty: poznámka (zkrácená), bez ní maskovaný kód – celý kód na zamčenou
  // obrazovku a do centra oznámení nepatří
  getVoucherLabel(voucher) {
    const note = typeof voucher?.note === "string" ? voucher.note.replace(/\s+/g, " ").trim() : "";
    if (!note) return this.maskVoucherCode(voucher?.code);
    return note.length > 40 ? `${note.slice(0, 39)}…` : note;
  },

  // Měna → doména (poukaz z textu e-mailu): Kč = alza.cz, € = alza.sk, Ft = alza.hu. Klíč = začátek zápisu měny
  voucherCurrencyDomains: { kč: "alza_cz", czk: "alza_cz", korun: "alza_cz", "€": "alza_sk", eur: "alza_sk", ft: "alza_hu", huf: "alza_hu", forint: "alza_hu" },

  // Data v textu po řadě: [{ index, time }], time = konec dne v místním čase. „21.1.2027“, „21. 1. 2027“,
  // „2027-01-21“, „2027. 01. 21.“, „21/1/2027“ (den / měsíc). Datum bez roku („do 30. 11.“) = nejbližší takový den,
  // který neskončil před víc než voucherYearlessPastDays dny – poukaz prošlý před pár dny zůstane prošlý (a nastavení
  // na to upozorní), ne platný do příštího roku. Dvouciferný rok a měsíc slovem se nečtou (raději nevyplnit)
  voucherYearlessPastDays: 31,
  voucherDatePattern:
    /(?<![\d./-])(?:(\d{1,2})\.\s{0,2}(\d{1,2})\.\s{0,2}(\d{4})(?!\d)|(\d{4})\s{0,2}[-.]\s{0,2}(\d{1,2})\s{0,2}[-.]\s{0,2}(\d{1,2})(?!\d)|(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)|(\d{1,2})\.\s{0,2}(\d{1,2})\.(?!\s{0,2}\d(?!\d?:\d)))/g,
  scanVoucherDates(text, now = Date.now()) {
    const endOfDay = (year, month, day) => {
      const date = new Date(year, month - 1, day, 23, 59, 59, 999);
      return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date.getTime() : null;
    };
    const result = [];
    for (const match of String(text || "").slice(0, this.voucherTextLimit).matchAll(this.voucherDatePattern)) {
      const part = match.slice(1).map((value) => (value === undefined ? null : Number(value)));
      let time = null;
      if (part[0] !== null) time = endOfDay(part[2], part[1], part[0]);
      else if (part[3] !== null) time = endOfDay(part[3], part[4], part[5]);
      else if (part[6] !== null) time = endOfDay(part[8], part[7], part[6]);
      else {
        const year = new Date(now).getFullYear();
        const limit = now - this.voucherYearlessPastDays * this.dayMs;
        time = [year - 1, year, year + 1].map((candidate) => endOfDay(candidate, part[10], part[9])).find((candidate) => candidate !== null && candidate >= limit) ?? null;
      }
      if (time !== null) result.push({ index: match.index, time });
    }
    return result;
  },

  // První datum z textu (políčko data ve formuláři, buňka platnosti v košíku) → konec toho dne; null = nejde
  parseVoucherDate(text, now = Date.now()) {
    return this.scanVoucherDates(text, now)[0]?.time ?? null;
  },

  // Částky a procenta v textu po řadě: [{ index, end, kind: "amount" | "percent", value, domain (null = měnu
  // neznáme), bare (číslo bez měny) }]. „100 Kč“, „1 500 Kč“, „1.500 Kč“ a „5.000 Ft“ (tečka před trojicí číslic =
  // tisíce), „100,- Kč“, „500,-“, „12,50 €“, „€ 10“, „10 %“. Nejasný zápis („2,000 Ft“, „1.5000 Kč“) se nevrací.
  // Vzor nemá povinný konec za číslem – dlouhá řada číslic nebo pomlček se projde jednou (ne od každého znaku znovu)
  voucherTextLimit: 100000, // Delší vložený text se dál nečte
  voucherAmountPattern:
    /(?<![\d.,])(?:(€|eur)[ \t ]?)?(\d{1,3}(?:[    ]\d{3})+|\d{1,3}(?:\.\d{3})+|\d+)(?:[.,](\d{1,2}))?(?!\d)(,-|,–)?(?:[ \t  ]?(kč(?![a-zà-ž])|czk(?![a-zà-ž])|korun[a-zà-ž]{0,3}|€|eur[a-zà-ž]{0,3}|ft(?![a-zà-ž])|huf(?![a-zà-ž])|forint[a-zà-ž]{0,4}|%))?/gi,
  scanVoucherAmounts(text, { bare = false } = {}) {
    const result = [];
    for (const match of String(text || "").slice(0, this.voucherTextLimit).matchAll(this.voucherAmountPattern)) {
      const [, prefix, whole, decimals, dash, suffix] = match;
      const unit = (suffix || prefix || "").toLowerCase();
      const value = whole.length > 12 ? NaN : Number(`${whole.replace(/\D/g, "")}.${decimals || "0"}`);
      if (!(value > 0) || value > 10_000_000) continue;
      const position = { index: match.index, end: match.index + match[0].length };
      if (unit === "%") {
        if (value < 100) result.push({ ...position, kind: "percent", value, domain: null, bare: false });
        continue;
      }
      const currency = Object.keys(this.voucherCurrencyDomains).find((key) => unit.startsWith(key));
      if (!currency && !dash && !bare) continue;
      result.push({ ...position, kind: "amount", value, domain: currency ? this.voucherCurrencyDomains[currency] : null, bare: !currency && !dash });
    }
    return result;
  },

  // Slova před částkou, podle kterých se pozná, co částka znamená (cs, sk, hu, en): min = minimální hodnota objednávky,
  // minPhrase = totéž i se slovem o poukazu za ním („minimální hodnota objednávky pro uplatnění slevy“),
  // cap = strop slevy nebo DPH, order = částka objednávky, strong / weak = hodnota poukazu
  voucherWords: {
    minPhrase: /minim[a-zà-ž]*\s+(?:hodnot|částk|čiastk|výš|objedn|nákup|rendelés|vásárl|érték|összeg|order|purchase|value|amount|spend)/g,
    min:/minim|min\.|nejmén|najmen|alespoň|aspoň|legalább|at least|od hodnoty|při nákupu|pri nákupe|(?<![a-zà-ž])(?:nad|over|above)\s|(?<![a-zà-ž])(?:od|from)\s*$/g,
    cap: /max|dph|áfa|(?<![a-zà-ž])vat(?![a-zà-ž])/g,
    order: /objednáv|rendelés|order (?:total|value|amount|worth|of)|faktur|zaplat|uhrad|celkem|összesen|total|(?<![a-zà-ž])cen[auyeě](?![a-zà-ž])|doprav|szállít|shipping/g,
    strong: /slev|zľav|poukaz|poukáž|kupon|kupón|kedvezm|utalvány|voucher|discount|coupon|dárk|darč|ajándék|gift|šek/g,
    weak: /hodnot|výš|érték|összeg|value|amount|worth/g,
  },
  voucherMinAfter: /^\s{0,2}(?:felett|és több|a více|a viac|or more|and over)/i, // „10 000 Ft felett“ – slovo až za částkou

  // Co částka znamená podle textu před ní (malými písmeny, od začátku věty nebo od předchozí částky): "min" =
  // minimální hodnota objednávky, "skip" = strop slevy, DPH nebo částka objednávky, "named" = hodnota poukazu
  // (jmenuje ji slovo jako sleva, poukaz, hodnota), "value" = částka bez popisu
  getVoucherAmountRole(before) {
    const last = (pattern) => {
      let index = -1;
      for (const match of before.matchAll(pattern)) index = match.index;
      return index;
    };
    const words = this.voucherWords;
    const strong = last(words.strong);
    const min = last(words.min);
    if ((min >= 0 && min > strong) || last(words.minPhrase) >= 0) return "min";
    if (last(words.cap) > strong) return "skip";
    // „Objednávka v hodnotě 5 990 Kč“ – ale „sleva na příští objednávku 100 Kč“ je hodnota poukazu
    if (strong < 0 && last(words.order) >= 0) return "skip";
    return strong >= 0 || last(words.weak) >= 0 ? "named" : "value";
  },

  // Částky řádku s rolí (getVoucherAmountRole): [{ …scanVoucherAmounts, role, coded }] – coded = věta před částkou
  // jmenuje kód nebo poukaz („slevový kód v hodnotě 100 Kč“), ne jen slevu („členství se slevou 20 %“)
  classifyVoucherAmounts(line) {
    const text = String(line || "");
    let from = 0;
    return this.scanVoucherAmounts(text).map((amount) => {
      let before = text.slice(Math.max(from, amount.index - 80), amount.index);
      from = amount.end;
      let sentence = -1;
      for (const match of before.matchAll(/[.!?]\s+(?=\p{Lu})/gu)) sentence = match.index + match[0].length;
      if (sentence >= 0) before = before.slice(sentence);
      let role = this.getVoucherAmountRole(before.toLowerCase());
      if (role !== "min" && amount.kind === "amount" && this.voucherMinAfter.test(text.slice(amount.end, amount.end + 20))) role = "min";
      return { ...amount, role, coded: before.search(this.voucherCodeLabel) >= 0 };
    });
  },

  // Slova textu s pozicí: [{ index, word }] – písmena a číslice, pomlčka jen uvnitř slova („ABCD-1234-EFGH“ je jedno
  // slovo, „použijte“ také – úlomek za písmenem s diakritikou se neoddělí). Adresy a e-maily se vynechají
  scanVoucherWords(text) {
    const result = [];
    for (const chunk of String(text || "").matchAll(/\S+/g)) {
      if (/:\/\/|@|^www\./i.test(chunk[0])) continue;
      for (const word of chunk[0].matchAll(/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*/gu)) result.push({ index: chunk.index + word.index, word: word[0] });
    }
    return result;
  },

  // Může být slovo kódem poukazu? Jen velká písmena a číslice (pomlčky uvnitř), aspoň jedno písmeno a jedna číslice –
  // „2026“, „VANOCE“, „použijte“ ani částka „10EUR“ kódem nejsou. anyCase = i malými písmeny (jediné slovo za „Kód:“)
  isVoucherCodeWord(word, { anyCase = false, min = 4 } = {}) {
    const value = anyCase ? String(word).toUpperCase() : String(word);
    if (value.length < min || value.length > 30 || /^\d+(?:EUR|CZK|HUF|FT)$/.test(value)) return false;
    return /^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(value) && /[A-Z]/.test(value) && /\d/.test(value);
  },

  voucherCodeLabel: /k[oó]d|code|kupon|kupón|voucher|poukaz|poukáž|utalvány/gi,
  voucherCodeGap: 30, // Kód nejvýš tolik znaků za popiskem („poukaz v hodnotě 500 Kč, kód ABCD-1234“)
  voucherLabelGap: 30, // Částka nejvýš tolik znaků za popiskem hodnoty, datum nejvýš dvakrát tolik za slovem o platnosti
  voucherValueLabel: /(?:výše|výška|hodnota|sleva|zľava|kedvezmény|érték|összeg|amount|value|discount)[^:\t\d]{0,25}[:\t]/gi,
  voucherUntilLabel: /(?<![a-zà-ž])(?:plat[íi](?![a-zà-ž])|platn|érvényes|lejár|valid|expir)/gi,

  // Poukaz z textu e-mailu (omluva za zpoždění, dárkový poukaz): { code, kind, value, domain, until, minOrder } – co
  // se nenašlo nebo není jednoznačné, je null (pole formuláře zůstane prázdné; špatně vyplněný poukaz stojí peníze).
  // moreCodes: true = v textu je víc kódů, vrací se první.
  // Kód: slovo z velkých písmen a číslic za popiskem (kód, poukaz, kupon…) na kterémkoli řádku, případně samotné na
  // řádku pod ním; bez popisku jen když je takové slovo (aspoň 6 znaků) v textu jediné – část názvu zboží kódem není.
  // Hodnota: za popiskem (Výše slevy:, Hodnota:), jinak jediná částka, která není minimem objednávky, stropem slevy
  // ani částkou objednávky (při víc částkách ta z věty o kódu nebo poukazu). Platnost: jen z řádku o platnosti, ne datum objednávky
  parseVoucherText(text, now = Date.now()) {
    const lines = String(text || "")
      .slice(0, this.voucherTextLimit)
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const hasText = (value) => /[\p{L}\p{N}]/u.test(value);
    // Jen krátký text – na dlouhé řadě teček by hledání konce trvalo
    const unpunctuated = (value) => (value.length <= 41 ? value.replace(/[.,;!]+$/, "") : "");
    // Nejvýš 20 popisků na řádek (text bez konců řádků s tisíci popisků by se procházel zbytečně dlouho)
    const firstLabels = (line, pattern) => {
      const result = [];
      for (const match of line.matchAll(pattern)) if (result.push(match) >= 20) break;
      return result;
    };

    const words = lines.map((line) => this.scanVoucherWords(line));
    const codes = [];
    const addCode = (word) => {
      const code = this.normalizeVoucherCode(word);
      if (!codes.includes(code)) codes.push(code);
    };
    lines.forEach((line, i) => {
      const labels = firstLabels(line, this.voucherCodeLabel);
      if (labels.length === 0) return;
      const before = codes.length;
      labels.forEach((label) => {
        const end = label.index + label[0].length;
        const hit = words[i].find(({ index, word }) => index >= end && index - end <= this.voucherCodeGap && this.isVoucherCodeWord(word));
        if (hit) addCode(hit.word);
      });
      if (codes.length > before) return;
      const lastLabel = labels[labels.length - 1];
      const end = lastLabel.index + lastLabel[0].length;
      // Jediné slovo za popiskem platí i malými písmeny („Kód: sleva10x“, „kód abcd1234“)
      const single = line.slice(end).match(/^(?:[^:\t]{0,25}[:\t])?\s{0,5}(\S{1,40})$/)?.[1];
      if (single && this.isVoucherCodeWord(unpunctuated(single), { anyCase: true })) {
        addCode(unpunctuated(single));
        return;
      }
      // Kód samotný na dalším řádku („Slevový kód:“ a pod ním kód); za větou s popiskem jen velkými písmeny
      const next = unpunctuated(lines[i + 1] || "");
      const labelOnly = !words[i].some(({ index }) => index >= end);
      if (/^\S{1,40}$/.test(next) && this.isVoucherCodeWord(next, { anyCase: labelOnly })) addCode(next);
    });
    if (codes.length === 0) {
      const loose = [...new Set(words.flat().filter(({ word }) => this.isVoucherCodeWord(word, { min: 6 })).map(({ word }) => word))];
      if (loose.length === 1) codes.push(loose[0]);
    }

    const amounts = lines.map((line) => this.classifyVoucherAmounts(line));
    const isValue = ({ role }) => role === "named" || role === "value";
    let amount = null;
    for (let i = 0; i < lines.length && !amount; i++) {
      for (const label of firstLabels(lines[i], this.voucherValueLabel)) {
        const end = label.index + label[0].length;
        // „Minimální hodnota objednávky:“ ani „Hodnota objednávky:“ popiskem hodnoty poukazu nejsou
        if (["min", "skip"].includes(this.getVoucherAmountRole(lines[i].slice(Math.max(0, end - 80), end).toLowerCase()))) continue;
        // Částka hned za popiskem; když popiskem řádek končí, na řádku pod ním
        const rest = amounts[i].filter(({ index }) => index >= end && index - end <= this.voucherLabelGap);
        amount = rest.find(isValue) || (rest.length === 0 && !hasText(lines[i].slice(end)) ? (amounts[i + 1] || []).find(isValue) : null) || null;
        if (amount) break;
      }
    }
    if (!amount) {
      const all = amounts.flat().filter(isValue);
      const named = all.filter(({ role }) => role === "named");
      const single = (pool) => new Set(pool.map(({ kind, value, domain }) => `${kind}|${value}|${domain}`)).size === 1;
      // Víc různých pojmenovaných částek: rozhodne věta, která jmenuje kód nebo poukaz („slevový kód v hodnotě 100 Kč“
      // vedle „členství se slevou 20 %“); když ani tak není jediná, hodnota zůstane prázdná
      const coded = named.filter((found) => found.coded);
      const pool = named.length > 0 ? named : all;
      if (single(pool)) amount = pool[0];
      else if (single(coded)) amount = coded[0];
    }
    const min = amounts.flat().find(({ role, kind }) => role === "min" && kind === "amount");

    let until = null;
    for (let i = 0; i < lines.length && until === null; i++) {
      for (const label of firstLabels(lines[i], this.voucherUntilLabel)) {
        // Datum kousek za popiskem a v téže větě („Platí na vše. Objednáno 1. 11. 2026“ platnost není)
        const rest = lines[i].slice(label.index + label[0].length).slice(0, 120);
        const sentence = rest.search(/[.!?]\s+\p{Lu}/u);
        const dates = this.scanVoucherDates(sentence < 0 ? rest : rest.slice(0, sentence + 1), now).filter(({ index }) => index <= 2 * this.voucherLabelGap);
        // „Platnost od 1. 11. 2026 do 30. 11. 2026“ – první datum je začátek platnosti
        const range = dates.length > 1 && /(?:^|[^a-zà-ž])(?:od|from)[\s:]{0,3}$/i.test(rest.slice(0, dates[0].index));
        until = (range ? dates[1] : dates[0])?.time ?? null;
        // Datum na začátku dalšího řádku jen za samotným popiskem („Platnost do:“), ne za větou
        if (until === null && /^[^:\t\d.]{0,12}[:\t]?\s{0,5}$/.test(rest)) until = this.scanVoucherDates(lines[i + 1], now).find(({ index }) => index <= 3)?.time ?? null;
        if (until !== null) break;
      }
    }
    return {
      code: codes[0] || null,
      kind: amount?.kind || null,
      value: amount?.value || null,
      domain: amount?.domain || min?.domain || null,
      until,
      minOrder: min?.value || null,
      ...(codes.length > 1 && { moreCodes: true }),
    };
  },

  // Řádek poukazu v tabulce košíku Alzy → { kind, value, minOrder }. Hodnota jen z buňky částky („100 Kč“, „-100,-“,
  // „5 %“; víc čísel v buňce = null), z textu podmínky jen minimální hodnota objednávky – ne hodnota poukazu
  parseBasketVoucherRow(amountText, conditionText) {
    const found = this.scanVoucherAmounts(amountText, { bare: true });
    const certain = found.filter((amount) => !amount.bare);
    const pool = certain.length > 0 ? certain : found;
    const amount = pool.length === 1 ? pool[0] : null;
    const min = this.classifyVoucherAmounts(conditionText).find(({ role, kind }) => role === "min" && kind === "amount");
    return { kind: amount?.kind || null, value: amount?.value || null, minOrder: min?.value || null };
  },

  // Stav poukazu: { state: "active" | "expired" | "used", daysLeft (null = platnost neznáme; 1 = poslední den) }
  getVoucherState(voucher, now = Date.now()) {
    const daysLeft = voucher?.until > 0 ? Math.ceil((voucher.until - now) / this.dayMs) : null;
    if (voucher?.usedAt) return { state: "used", daysLeft };
    if (voucher?.until > 0 && now > voucher.until) return { state: "expired", daysLeft };
    return { state: "active", daysLeft };
  },

  // Počet dní se správným tvarem slova: „1 den“, „3 dny“, „5 dní“ (sk deň / dni / dní, hu nap, en day / days)
  formatDays(lang, days) {
    const n = Math.max(0, Math.round(Number(days) || 0));
    const few = n >= 2 && n <= 4;
    if (lang === "cz") return `${n} ${n === 1 ? "den" : few ? "dny" : "dní"}`;
    if (lang === "sk") return `${n} ${n === 1 ? "deň" : few ? "dni" : "dní"}`;
    if (lang === "hu") return `${n} nap`;
    return `${n} ${n === 1 ? "day" : "days"}`;
  },

  // Hodnota poukazu k zobrazení: „100 Kč“ / „10 %“
  formatVoucherValue(voucher) {
    if (voucher?.kind === "percent") return `${String(voucher.value).replace(".", ",")} %`;
    return this.formatPrice(voucher?.value, voucher?.domain);
  },

  // Aktivní poukazy domény pro košík – nejdřív končící, bez platnosti na konec: [{ id, voucher, daysLeft }]
  getActiveVouchers(vouchers, domainKey, now = Date.now()) {
    return Object.entries(vouchers && typeof vouchers === "object" ? vouchers : {})
      .filter(([, voucher]) => voucher?.code && voucher.domain === domainKey && this.getVoucherState(voucher, now).state === "active")
      .map(([id, voucher]) => ({ id, voucher, daysLeft: this.getVoucherState(voucher, now).daysLeft }))
      .sort((a, b) => (a.voucher.until || Infinity) - (b.voucher.until || Infinity));
  },

  // Kolik v košíku chybí do minimální hodnoty objednávky poukazu (0 = stačí nebo poukaz minimum nemá)
  getVoucherShortfall(voucher, total) {
    return voucher?.minOrder > 0 && Number.isFinite(total) && total < voucher.minOrder ? Math.round((voucher.minOrder - total) * 100) / 100 : 0;
  },

  // Slevové řádky objednávky (záporná cena) bez slev na dopravu: [{ amount (za celý řádek), percent, name }]
  voucherShippingLine: /doprav|doruč|poštov|szállít|shipping|delivery/i,
  parseOrderVoucherLines(detail) {
    return (Array.isArray(detail?.parts) ? detail.parts : [])
      .flatMap((part) => (Array.isArray(part?.items) ? part.items : []))
      .filter((item) => /^\s*[-−]/.test(String(item?.pricePerItem || item?.price || "")) && !this.voucherShippingLine.test(String(item?.commodityName || "")))
      .map((item) => {
        const total = this.parsePositivePrice(String(item.price || ""));
        const unit = this.parsePositivePrice(String(item.pricePerItem || ""));
        return { amount: total ?? (unit ? unit * (Number(item.count) || 1) : null), percent: this.parseOrderDiscountPercent(item.commodityName), name: String(item.commodityName || "") };
      })
      .filter((line) => line.amount > 0);
  },

  // Košík: co zapsat k poukazům domény podle tabulky uplatněných poukazů (appliedCodes = kódy z ní). seen = poukaz
  // v tabulce je a čas uplatnění (applied) chybí nebo je starší než voucherAppliedRefreshMs; gone = čas uplatnění má,
  // ale v tabulce není (Alza ho odmítla, uživatel ho odebral) – applied se smaže, jinak by ho další objednávka se
  // stejně vysokou slevou označila za použitý. Samotné kliknutí na „Vložit“ uplatnění neznamená
  getBasketVoucherChanges(vouchers, domainKey, appliedCodes, now = Date.now()) {
    const codes = new Set(appliedCodes || []);
    const seen = [];
    const gone = [];
    Object.entries(vouchers && typeof vouchers === "object" ? vouchers : {}).forEach(([id, voucher]) => {
      if (!voucher?.code || voucher.domain !== domainKey || voucher.usedAt) return;
      if (!codes.has(voucher.code)) {
        if (voucher.applied > 0) gone.push(id);
      } else if (!(Math.abs(now - (voucher.applied || 0)) < this.voucherAppliedRefreshMs)) seen.push(id);
    });
    return { seen, gone };
  },

  // Poukazy z peněženky použité v objednávce: uplatněné v košíku (applied – poukaz byl v tabulce poukazů košíku) před
  // objednávkou, nejvýš voucherUseWindowDays před ní, a se slevovým řádkem stejné hodnoty (Alza kód v objednávce
  // neuvádí – dárkový poukaz je „Sleva na zboží – dárkový šek“). Objednávka vytvořená před uplatněním se nepáruje
  // (jen voucherClockToleranceMs na rozdíl hodin počítače a Alzy). Sleva „k položce“ (AlzaPlus+ „Sleva 30% k položce
  // …“) poukazem není. Každý řádek jen jednomu poukazu; ze dvou poukazů stejné hodnoty má přednost ten uplatněný
  // později. Dárkový poukaz vyšší než řádek dárkového šeku (objednávka levnější než poukaz) až po poukazech se
  // shodnou částkou a jen když je takový kandidát jediný. → [{ id, usedAt, usedOrder }] v pořadí poukazů
  voucherClockToleranceMs: 15 * 60 * 1000,
  voucherItemLine: /k\s+polo[žz]|tételhez|termékhez|(?:to|for) item/i, // cs / sk podle skutečných objednávek, hu / en odhadem
  matchVoucherUses(vouchers, domainKey, { created, orderNumber = null, lines = [] }) {
    if (!Number.isFinite(created)) return [];
    const tolerance = this.getPriceTolerance(domainKey);
    const entries = Object.entries(vouchers && typeof vouchers === "object" ? vouchers : {});
    const candidates = entries
      .filter(([, voucher]) => voucher?.domain === domainKey && !voucher.usedAt && voucher.applied > 0)
      .filter(([, voucher]) => created >= voucher.applied - this.voucherClockToleranceMs && created <= voucher.applied + this.voucherUseWindowDays * this.dayMs)
      .sort(([, a], [, b]) => b.applied - a.applied);
    const free = [...(Array.isArray(lines) ? lines : [])];
    const used = new Set();
    candidates.forEach(([id, voucher]) => {
      const index = free.findIndex((line) => {
        const itemLine = this.voucherItemLine.test(String(line?.name || ""));
        if (voucher.kind === "percent") return line?.percent === voucher.value && !itemLine;
        return Math.abs(line?.amount - voucher.value) <= tolerance && !(itemLine && line.percent !== null && line.percent !== undefined);
      });
      if (index < 0) return;
      free.splice(index, 1);
      used.add(id);
    });
    free
      .filter((line) => this.giftVoucherLine.test(String(line?.name || "")))
      .forEach((line) => {
        const higher = candidates.filter(([id, voucher]) => !used.has(id) && voucher.kind !== "percent" && voucher.value > line.amount + tolerance);
        if (higher.length === 1) used.add(higher[0][0]);
      });
    return entries.filter(([id]) => used.has(id)).map(([id]) => ({ id, usedAt: created, usedOrder: orderNumber ? String(orderNumber) : null }));
  },

  // Připomínky konce platnosti: [{ id, voucher, step: "soon" | "last", daysLeft }] – poslední den přebije první
  // připomínku (poukaz přidaný den před koncem dostane jen jednu)
  getVoucherReminders(vouchers, now = Date.now()) {
    return Object.entries(vouchers && typeof vouchers === "object" ? vouchers : {})
      .map(([id, voucher]) => {
        const { state, daysLeft } = this.getVoucherState(voucher, now);
        if (state !== "active" || daysLeft === null || !this.isKnownDomain(voucher.domain)) return null;
        if (daysLeft <= 1 && !voucher.notifiedLast) return { id, voucher, step: "last", daysLeft };
        if (daysLeft <= this.voucherSoonDays && !voucher.notifiedSoon && !voucher.notifiedLast) return { id, voucher, step: "soon", daysLeft };
        return null;
      })
      .filter(Boolean)
      .sort((a, b) => a.voucher.until - b.voucher.until);
  },

  // Poukaz z formuláře / košíku / zálohy → uložitelný záznam, nebo null (chybí kód, hodnota, doména)
  sanitizeVoucher(input, now = Date.now()) {
    if (!input || typeof input !== "object") return null;
    const code = this.normalizeVoucherCode(input.code);
    const kind = input.kind === "percent" ? "percent" : "amount";
    const value = Number(input.value);
    if (!/^[A-Z0-9-]{3,50}$/.test(code) || !this.isKnownDomain(input.domain) || !(value > 0) || (kind === "percent" && value >= 100) || value > 10_000_000) return null;
    const time = (field) => (Number.isFinite(input[field]) && input[field] > 0 ? input[field] : null);
    const minOrder = Number(input.minOrder);
    const note = typeof input.note === "string" ? input.note.trim().slice(0, 200) : "";
    return {
      code,
      domain: input.domain,
      kind,
      value,
      ...(minOrder > 0 && minOrder <= 100_000_000 && { minOrder }),
      ...(time("until") && { until: time("until") }),
      ...(note && { note }),
      addedAt: time("addedAt") && input.addedAt <= now + this.dayMs ? input.addedAt : now,
      ...(time("applied") && { applied: time("applied") }),
      ...(time("usedAt") && { usedAt: time("usedAt") }),
      ...(typeof input.usedOrder === "string" && /^\d{1,20}$/.test(input.usedOrder) && { usedOrder: input.usedOrder }),
      ...(input.notifiedSoon === true && { notifiedSoon: true }),
      ...(input.notifiedLast === true && { notifiedLast: true }),
    };
  },

  // Klíč poukazu – doména a kód (stejný kód podruhé = úprava, ne nový řádek)
  getVoucherId(domainKey, code) {
    return `${domainKey}_${this.normalizeVoucherCode(code)}`;
  },

  // Další stupeň množstevní slevy kousek nad aktuálním počtem kusů (nejvýš o maxGap) – nápověda v košíku
  // „Přidejte 1 ks → 389 Kč/ks“. { from, add, unit, current, saving } (saving = za všechny kusy nového počtu)
  // nebo null, když žádný blízký výhodnější stupeň není
  getNextQuantityTier(tiers, lowest, quantity, maxGap = 2) {
    if (!tiers || !(lowest > 0) || !(quantity >= 1)) return null;
    const current = this.getQuantityUnitPrice(tiers, lowest, quantity);
    const next = tiers.find(([from, , price]) => from > quantity && from - quantity <= maxGap && price < current);
    if (!next) return null;
    const [from, , unit] = next;
    return { from, add: from - quantity, unit, current, saving: Math.round((current - unit) * from * 100) / 100 };
  },

  // Nejnižší cena pro historické minimum: cena pod polovinou nejbližší vyšší ceny z téhož načtení je
  // chyba čtení (dřív např. měsíční pronájem NEO 776 Kč u telefonu za 29 490 Kč), ne sleva. Minimum se
  // jen snižuje, taková hodnota by v něm zůstala navždy. Srovnává se s nejbližší vyšší cenou, ne
  // s ceníkovou – slevový kód pod polovinou ceníkové ceny (3mk: 73 Kč z 199 Kč, benefit 145 Kč) je skutečný
  getPlausibleLowest(values) {
    const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
    let index = 0;
    while (index < sorted.length - 1 && sorted[index] < sorted[index + 1] * this.minPlausibleRatio) index++;
    return sorted.length > 0 ? sorted[index] : null;
  },

  getPlausibleMinPrice(priceMap) {
    return this.getPlausibleLowest(Object.values(priceMap || {}));
  },

  // Ceny bez nesmyslně nízkých (getPlausibleLowest) – pro odvozené údaje: šipku změny, hodnocení ceny,
  // podezřelou slevu, nejnižší cenu za 30 dní. Zobrazují se dál všechny ceny, podezřelé s výstrahou
  getPlausiblePriceMap(priceMap) {
    const plausible = this.getPlausibleMinPrice(priceMap);
    return Object.fromEntries(Object.entries(priceMap || {}).filter(([, price]) => price >= plausible));
  },

  // Podezřelé ceny (možná chyba čtení): ukážou se s ikonou výstrahy a upozornění se pošle s ní – neschovají
  // se, ať se neztratí skutečná sleva. [{ type, price, reason, reference }] vzestupně podle ceny
  //   gap  = pod polovinou nejbližší vyšší ceny z téhož načtení – do minima, šipky, hodnocení ceny ani
  //          podezřelé slevy se nepočítá (reference = nejnižší věrohodná cena)
  //   jump = věrohodná cena pod polovinou obvyklé ceny za posledních 30 dní (cena se skokově propadla) –
  //          jen výstraha, počítá se normálně: skutečné zlevnění o víc než polovinu se nesmí ztratit.
  //          Po ustálení nové ceny (víc než půlku okna) výstraha zmizí (reference = obvyklá cena)
  // Hranice „gap“ u cen k zaplacení jen z cen k zaplacení (getPlausiblePayNowPrice – stejná jako u minima, šipky
  // a hodnocení ceny): cashback mezi běžnou cenou a chybně přečtenou cenou by ji jinak zakryl. Cashback a výkup
  // se dál srovnávají se všemi cenami – pod cenou k zaplacení jsou vždy
  getSuspiciousPrices(entries, priceMap, now = Date.now()) {
    const prices = this.getPriceEntries(priceMap || {});
    if (prices.length === 0) return [];
    const plausibleAll = this.getPlausibleLowest(prices.map(({ price }) => price));
    const plausiblePayNow = this.getPlausiblePayNowPrice(Object.fromEntries(prices.map(({ type, price }) => [type, price]))) ?? plausibleAll;
    const typical = this.getWeightedMedian(this.getPriceSegments(entries, this.discountWindowDays, now));

    const result = [];
    prices.forEach(({ type, price }) => {
      const plausible = this.laterRefundTypes.includes(type) ? plausibleAll : plausiblePayNow;
      if (price < plausible) result.push({ type, price, reason: "gap", reference: plausible });
      else if (typical !== null && price < typical * this.minPlausibleRatio) result.push({ type, price, reason: "jump", reference: typical });
    });
    return result;
  },

  formatSuspiciousPrice(lang, { type, price, reason, reference }, domainKey, vatRate = null) {
    const key = reason === "gap" ? "suspiciousGap" : "suspiciousJump";
    return this.translate(lang, key, this.translate(lang, `type_${type}`), this.formatPrice(price, domainKey, vatRate), this.formatPrice(reference, domainKey, vatRate));
  },

  // Cílová cena se ohlásí jednou při poklesu na ni nebo pod ni. Znovu až poté, co cena vystoupá nad
  // cíl a zase klesne. Vrací { below, reached } – reached = právě teď hranici překročila směrem dolů
  evaluateTarget(target, lowest) {
    if (!target || lowest === null) return { below: Boolean(target?.below), reached: false };
    const below = lowest <= target.price;
    return { below, reached: below && !target.below };
  },

  // Ceny k zaplacení při nákupu – bez cashbacku a výkupu (laterRefundTypes): ty platí jen za podmínek
  // (registrace, odevzdání starého zařízení, dokud nedojde kapacita) a peníze se vrací až potom
  getPayNowPriceMap(priceMap) {
    return Object.fromEntries(Object.entries(priceMap || {}).filter(([type]) => !this.laterRefundTypes.includes(type)));
  },

  // Nejnižší věrohodná cena k zaplacení (getPayNowPriceMap + getPlausibleMinPrice); null = jen cashback / výkup
  getPlausiblePayNowPrice(priceMap) {
    return this.getPlausibleMinPrice(this.getPayNowPriceMap(priceMap));
  },

  // Dokdy platí záznam historie entries[index] – jediné místo, které určuje konec úseku ceny: nejdéle do dalšího
  // záznamu a nejdéle priceGapDays po posledním potvrzení (s). Delší mezera mezi dvěma pozorováními je díra, ve
  // které cenu neznáme (produkt viděný při procházení před 150 dny a dnes nemá 150 dní známé ceny). Poslední záznam
  // končí posledním potvrzením; open = i on platí ještě priceGapDays po něm (cena v čase nákupu)
  // Je mezi posledním potvrzením záznamu a časem `time` díra ve sledování (déle než priceGapDays)? Stejná cena viděná
  // po takové pauze se nezapisuje jako pokračování záznamu, ale jako nový záznam – jinak by jeden záznam tvrdil
  // souvislé sledování přes měsíce, kdy cenu nikdo neviděl (appendHistory, appendListingObservation, slučování)
  isHistoryGap(entry, time) {
    return time - Math.max(Number(entry?.s) || 0, Number(entry?.t) || 0) > this.priceGapDays * this.dayMs;
  },

  getEntryEnd(entries, index, open = false) {
    const entry = entries[index];
    const confirmed = Math.max(Number(entry.s) || 0, entry.t);
    const known = confirmed + this.priceGapDays * this.dayMs;
    const next = entries[index + 1]?.t;
    if (!Number.isFinite(next)) return open ? known : confirmed;
    return Math.min(next, known);
  },

  // Díry ve sledování mezi záznamy historie: [{ index, from, to }] – od konce známé ceny záznamu entries[index]
  // (getEntryEnd) do začátku dalšího záznamu. Graf historie je kreslí jako pás „nesledováno“, tabulka jako řádek
  getHistoryGaps(entries) {
    return entries.map((entry, index) => ({ index, from: this.getEntryEnd(entries, index), to: entries[index + 1]?.t })).filter(({ from, to }) => to > from);
  },

  // Kolikrát se v historii změnila cena nebo dostupnost („Změn: N“ v dialogu historie). Stejný stav viděný po díře
  // ve sledování je sice nový záznam (isHistoryGap), ale změna to není – počet záznamů minus jedna by ji započítal
  countHistoryChanges(entries) {
    return (entries || []).filter((entry, index) => index > 0 && (entry.a !== entries[index - 1].a || !this.isSamePriceMap(entry.p, entries[index - 1].p))).length;
  },

  // Nejnižší cena k zaplacení v posledních `days` dnech historie (cena platí až do další změny, nejdéle getEntryEnd;
  // bez nesmyslně nízkých cen a bez cashbacku / výkupu – getPlausiblePayNowPrice).
  // { value, at = kdy naposledy platila, days = kolik dní okna historie pokrývá (bez děr v pozorování),
  // complete = celé okno bez děr }
  getLowestInWindow(entries, days = this.discountWindowDays, now = Date.now()) {
    if (!entries?.length) return null;
    const from = now - days * this.dayMs;
    let best = null;
    let unknown = 0; // Díry v pozorování uvnitř okna

    entries.forEach((entry, index) => {
      const end = this.getEntryEnd(entries, index);
      const next = entries[index + 1]?.t;
      if (next > end) unknown += Math.max(0, next - Math.max(end, from));
      if (end < from) return;
      const lowest = this.getPlausiblePayNowPrice(entry.p);
      if (lowest === null) return;
      if (!best || lowest < best.value || (lowest === best.value && end > best.at)) best = { value: lowest, at: end };
    });
    // Konec okna po posledním potvrzení: cenu známe ještě priceGapDays (getEntryEnd open), pak už ne – produkt
    // naposledy viděný před 20 dny nemá 30 známých dní
    unknown += Math.max(0, now - Math.max(this.getEntryEnd(entries, entries.length - 1, true), from));

    if (!best) return null;
    const start = Math.max(entries[0].t, from);
    return { ...best, days: Math.max(0, Math.floor((now - start - unknown) / this.dayMs)), complete: entries[0].t <= from && unknown === 0 };
  },

  // Loni touhle dobou: nejnižší cena k zaplacení v období [před rokem, před rokem + days] – co se s cenou dělo loni
  // v nadcházejícím měsíci (Black Friday, AlzaDny…). Jen když historie sahá před začátek období a ceny v něm známe.
  // { lowest, at (kdy platila), then (cena přesně před rokem; null = neznáme), lower, cheaper } nebo null.
  // lower = loni v období bylo znatelně levněji než current; cheaper = navíc tam cena opravdu klesla – znatelně pod
  // cenu z jeho začátku (then). Samotné „loni bylo levněji“ k radě počkat nestačí: trvalé zdražení od loňska není
  // loňská akce (lower bez cheaper – není co radit ani tvrdit, že levněji nebylo)
  lastYearDays: 30,
  getLastYearOutlook(entries, current, now = Date.now(), days = this.lastYearDays) {
    if (!Array.isArray(entries) || entries.length === 0 || !(current > 0)) return null;
    const from = now - 365 * this.dayMs;
    const to = from + days * this.dayMs;
    if (!(entries[0].t <= from)) return null;
    let best = null;
    let then = null;
    entries.forEach((entry, index) => {
      const end = this.getEntryEnd(entries, index);
      if (entry.t > to || end < from) return;
      const price = this.getPlausiblePayNowPrice(entry.p);
      if (price === null) return;
      if (entry.t <= from) then = price;
      if (!best || price < best.lowest) best = { lowest: price, at: Math.max(entry.t, from) };
    });
    if (!best) return null;
    const noticeable = 1 - this.verdictTolerancePercent / 100;
    const lower = best.lowest < current * noticeable;
    const cheaper = lower && then !== null && best.lowest < then * noticeable;
    return { ...best, then, lower, cheaper };
  },

  // Podezřelá sleva: produkt je ve slevě (víc cen k zaplacení), ale za posledních 30 dní šel znatelně levněji
  // koupit. Srovnávají se jen ceny k zaplacení – cashback a výkup nejsou prodejní cena (getPayNowPriceMap).
  // Vrací výsledek getLowestInWindow + current (aktuální cena k zaplacení), null = sleva v pořádku / není s čím srovnat
  getDiscountWarning(entries, currentPriceMap, now = Date.now()) {
    const values = Object.values(this.getPlausiblePriceMap(this.getPayNowPriceMap(currentPriceMap)));
    if (values.length < 2) return null;
    const current = Math.min(...values);
    if (current >= Math.max(...values)) return null;

    const lowest = this.getLowestInWindow(entries, this.discountWindowDays, now);
    return lowest && lowest.value < current * (1 - this.discountWarningMinPercent / 100) ? { ...lowest, current } : null;
  },

  // Úseky ceny k zaplacení (bez nesmyslně nízkých a bez cashbacku / výkupu – getPlausiblePayNowPrice) v posledních `days` dnech:
  // [{ from, to, value, resume? }]. Cena platí do další změny, nejdéle priceGapDays po posledním potvrzení
  // (getEntryEnd), poslední do poslední kontroly; záznamy bez ceny (neprodává se) se vynechají.
  // resume = čas dalšího záznamu, když úsek skončil dřív než on (díra v pozorování – cenu v ní neznáme)
  getPriceSegments(entries, days, now = Date.now()) {
    const from = now - days * this.dayMs;
    const result = [];
    (entries || []).forEach((entry, index) => {
      const value = this.getPlausiblePayNowPrice(entry.p);
      const end = this.getEntryEnd(entries, index);
      if (value === null || end < from) return;
      const next = entries[index + 1]?.t;
      result.push({ from: Math.max(entry.t, from), to: end, value, ...(next > end && { resume: next }) });
    });
    return result;
  },

  // Počet dní, kdy byla cena známá (součet úseků getPriceSegments – díry v pozorování se nepočítají)
  getCoveredDays(segments) {
    return segments.reduce((sum, segment) => sum + Math.max(0, segment.to - segment.from), 0) / this.dayMs;
  },

  // Medián vážený dobou platnosti – krátká akce obvyklou cenu nestáhne, dlouhodobá cena ano
  getWeightedMedian(segments) {
    const total = segments.reduce((sum, segment) => sum + segment.to - segment.from, 0);
    if (total <= 0) return null;
    const sorted = [...segments].sort((a, b) => a.value - b.value);
    let accumulated = 0;
    for (const segment of sorted) {
      accumulated += segment.to - segment.from;
      if (accumulated >= total / 2) return segment.value;
    }
    return sorted[sorted.length - 1].value;
  },

  // Je aktuální prodejní cena dobrá? Srovnání s obvyklou cenou za posledních 180 dní historie.
  // { level, typical, lowest, days, complete, sales: { count, days } }, null = málo historie
  //   level: lowest = nejnižší za sledované období, good = pod obvyklou, usual, high = nad obvyklou
  //   sales = kolikrát byl produkt levnější než obvykle a kolik dní to v průměru trvalo
  getPriceVerdict(entries, current, now = Date.now()) {
    return this.getPriceAnalysis(entries, current, now)?.verdict ?? null;
  },

  // Hodnocení ceny (getPriceVerdict) i s podklady pro rytmus akcí (getSaleCycle): { verdict, cheap = hranice akce,
  // runs = akce z getSaleRuns }, null = málo historie. Kdo potřebuje obojí, spočítá úseky a akce jednou a výsledek
  // předá getSaleCycle (analysis)
  getPriceAnalysis(entries, current, now = Date.now()) {
    if (typeof current !== "number") return null;
    const segments = this.getPriceSegments(entries, this.typicalWindowDays, now);
    if (segments.length === 0) return null;
    // Dny se známou cenou, ne rozpětí historie – úseky bez ceny (neprodávalo se) hodnocení nepodpírají
    const days = Math.floor(this.getCoveredDays(segments));
    const typical = this.getWeightedMedian(segments);
    if (days < this.verdictMinDays || typical === null) return null;

    const tolerance = this.verdictTolerancePercent / 100;
    const cheap = typical * (1 - tolerance);
    const lowest = Math.min(...segments.map((segment) => segment.value));

    const runs = this.getSaleRuns(segments, cheap);
    const sales = runs.map((sale) => sale.duration);

    let level = "usual";
    if (current < cheap) level = current <= lowest ? "lowest" : "good";
    else if (current > typical * (1 + tolerance)) level = "high";

    const verdict = {
      level,
      typical,
      lowest,
      days,
      complete: segments[0].from <= now - this.typicalWindowDays * this.dayMs,
      sales: {
        count: sales.length,
        days: sales.length > 0 ? sales.reduce((sum, duration) => sum + duration, 0) / sales.length / this.dayMs : 0,
      },
    };
    return { verdict, cheap, runs };
  },

  // Akce = souvislý úsek prodejní ceny pod hranicí cheap (přerušený výpadkem prodeje se počítá zvlášť). Krátká díra
  // v pozorování (do saleBridgeDays, např. týden vypnutý počítač) mezi dvěma zlevněnými úseky akci nerozdělí.
  // [{ from, to, lowest, duration = součet délek úseků, openStart = běžela už na začátku historie }]
  getSaleRuns(segments, cheap) {
    const runs = [];
    segments.forEach((segment, index) => {
      if (segment.value >= cheap) return;
      const previous = segments[index - 1];
      const last = runs[runs.length - 1];
      const duration = segment.to - segment.from;
      const bridged = previous?.resume === segment.from && segment.from - previous.to <= this.saleBridgeDays * this.dayMs;
      if (last && previous && previous.value < cheap && (previous.to >= segment.from || bridged)) {
        last.to = segment.to;
        last.lowest = Math.min(last.lowest, segment.value);
        last.duration += duration;
      } else {
        runs.push({ from: segment.from, to: segment.to, lowest: segment.value, duration, openStart: index === 0 });
      }
    });
    return runs;
  },

  // Rytmus akcí z historie (posledních typicalWindowDays dní): jak často, na jak dlouho a jak hluboko bývá produkt
  // pod obvyklou cenou a kdy se dá čekat další akce. null = málo historie nebo méně než saleCycleMinSales akcí
  // se známým začátkem (akce, která běžela už na začátku historie, se do rytmu nepočítá).
  // { count, interval, duration, depth, regular, onSale, lastStart, nextAt, wait }
  //   interval / duration ve dnech, depth = podíl pod obvyklou cenou (0,15 = −15 %),
  //   nextAt = kdy se čeká další akce (jen bez běžící akce a při pravidelném rytmu), wait = vyplatí se počkat.
  // analysis = už spočítaný getPriceAnalysis se stejnými entries, current a now (i null) – bez něj se spočítá
  getSaleCycle(entries, current, now = Date.now(), analysis = undefined) {
    const parts = analysis === undefined ? this.getPriceAnalysis(entries, current, now) : analysis;
    if (!parts) return null;
    const { verdict, cheap, runs: sales } = parts;
    const started = sales.filter((sale) => !sale.openStart);
    if (started.length < this.saleCycleMinSales) return null;

    const average = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
    const gaps = started.slice(1).map((sale, index) => (sale.from - started[index].from) / this.dayMs);
    const interval = average(gaps);
    const deviation = Math.sqrt(average(gaps.map((gap) => (gap - interval) ** 2)));
    const regular = interval > 0 && deviation / interval <= this.saleCycleMaxVariation;
    const onSale = typeof current === "number" && current < cheap;
    // Délka jen u skončených akcí – běžící by průměr zkreslila
    const finished = onSale ? sales.slice(0, -1) : sales;
    const duration = average((finished.length > 0 ? finished : sales).map((sale) => (sale.to - sale.from) / this.dayMs));
    const depth = average(sales.map((sale) => (verdict.typical - sale.lowest) / verdict.typical));
    const lastStart = started[started.length - 1].from;

    let nextAt = null;
    if (!onSale && regular) {
      nextAt = lastStart + interval * this.dayMs;
      // Rytmus zjevně skončil (další akce se nekoná už přes polovinu odstupu) – nic nepředpovídat
      if (now - nextAt > (interval / 2) * this.dayMs) nextAt = null;
    }
    const wait = nextAt !== null && nextAt - now <= this.saleCycleWaitDays * this.dayMs && depth >= this.saleCycleMinDepth;
    return { count: started.length, interval, duration, depth, regular, onSale, lastStart, nextAt, wait };
  },

  // Cena pro všechny (hlavní cenový box): akce nebo Black Friday, jinak běžná cena; null = není
  getPublicPrice(priceMap) {
    const values = this.publicPriceTypes.map((type) => priceMap?.[type]).filter((value) => typeof value === "number");
    return values.length > 0 ? Math.min(...values) : null;
  },

  // Vymyšlená přeškrtnutá cena: produkt je v akci, ale za přeškrtnutou cenu se za sledování nikdy
  // neprodával (never), nebo naposledy před víc než 90 dny. Srovnává se jen veřejná cena – členské
  // a benefitní ceny přeškrtnutou cenu nezpochybňují.
  // { claimed, never, at = kdy naposledy platila, highest = nejvyšší veřejná cena, days = délka historie }
  getStrikethroughWarning(entries, priceMap, now = Date.now()) {
    const currentPriceMap = this.getPlausiblePriceMap(priceMap);
    const claimed = currentPriceMap.original;
    const publicNow = this.getPublicPrice(currentPriceMap);
    if (typeof claimed !== "number" || publicNow === null || publicNow >= claimed * 0.99) return null;
    if (!entries?.length) return null;
    // Dny se známou cenou (ne rozpětí historie) – „nikdy se za ni neprodával“ musí stát na skutečném sledování
    const days = Math.floor(this.getCoveredDays(this.getPriceSegments(entries, Infinity, now)));
    if (days < this.verdictMinDays) return null;

    let highest = null;
    let lastCharged = null;
    entries.forEach((entry, index) => {
      const value = this.getPublicPrice(entry.p);
      if (value === null) return;
      const end = this.getEntryEnd(entries, index);
      if (!highest || value > highest.value) highest = { value, at: end };
      if (value >= claimed * 0.99) lastCharged = end; // 1 % tolerance na zaokrouhlení
    });

    if (!highest) return null; // Starší historie bez veřejných cen – není s čím srovnat
    if (lastCharged === null) return { claimed, never: true, at: null, highest, days };
    if (now - lastCharged > this.strikethroughStaleDays * this.dayMs) return { claimed, never: false, at: lastCharged, highest, days };
    return null;
  },

  // Starší záznamy mohou mít dostupnost jako text (např. "Na cestě 1 ks") – překlasifikovat
  // a sloučit sousední záznamy, které se tím stanou shodnými (uloží se při dalším zápisu)
  normalizeHistory(entries, lang) {
    // Poškozený záznam (null, bez cen) nesmí shodit celý produkt
    const valid = (Array.isArray(entries) ? entries : []).filter((entry) => entry && typeof entry === "object");
    valid.forEach((entry) => {
      entry.p = entry.p && typeof entry.p === "object" ? entry.p : {};
      entry.a = this.classifyAvailability(entry.a, lang);
    });
    // Záznam se změnou názvu zůstává samostatný; stejně tak záznam po díře ve sledování (mergeSameEntries)
    return this.mergeSameEntries(valid);
  },

  // Sloučí sousední záznamy historie se stejnými cenami a dostupností do prvního (s = pozdější z potvrzení) – jediné
  // pravidlo pro všechna slučování. Nikdy přes díru ve sledování (isHistoryGap): stejná cena po dlouhé pauze není
  // souvislé sledování. names = záznam se změnou názvu (n) zůstává samostatný (uložená historie; zobrazení změn
  // cen ho slučuje), looseAvailability = neznámá dostupnost (null) se shoduje s kteroukoli a doplní se (opravy
  // historie), copy = vrací kopie záznamů (zobrazení – uložená historie se nemění), jinak mění záznamy entries.
  // Vrací nové pole
  mergeSameEntries(entries, { names = true, looseAvailability = false, copy = false } = {}) {
    const result = [];
    entries.forEach((entry) => {
      const prev = result[result.length - 1];
      const sameAvailability = looseAvailability ? (prev?.a ?? entry.a) === (entry.a ?? prev?.a) : prev?.a === entry.a;
      if (prev && !(names && entry.n) && sameAvailability && this.isSamePriceMap(prev.p, entry.p) && !this.isHistoryGap(prev, entry.t)) {
        // Pozdější potvrzení vyhrává (ne prostě to další – starší data mají i záznamy s kratším s); bez čísla beze změny
        if (typeof entry.s === "number" && !(prev.s >= entry.s)) prev.s = entry.s;
        if (looseAvailability) prev.a ??= entry.a;
      } else {
        result.push(copy ? { ...entry } : entry);
      }
    });
    return result;
  },

  // Přidá kontrolu do historie (mění entries). Záznam { t, s, p, a, n? }:
  //   t = kdy byl stav poprvé zjištěn, s = poslední kontrola se stejným stavem,
  //   p = { typ: cena }, a = kód dostupnosti (in/order/expected/out, jinak text, null = neznámá),
  //   n = název produktu – jen u záznamu, kde se název změnil (Alza přidává a odebírá akce);
  //       změna názvu založí nový záznam i při stejných cenách
  appendHistory(entries, prices, availability, previousRecord, { now = Date.now(), name = null } = {}) {
    const snapshot = this.toPriceMap(prices);

    // První záznam navážeme na dosud uložené ceny, aby byla případná změna vidět hned
    if (entries.length === 0 && previousRecord?.lastUpdated) {
      const seed = this.toPriceMap(previousRecord);
      if (Object.keys(seed).length > 0) {
        entries.push({ t: previousRecord.lastUpdated, s: previousRecord.lastUpdated, p: seed, a: null, ...(name && { n: name }) });
      }
    }

    const last = entries[entries.length - 1];
    const sameAvailability = !last || last.a === null || availability === null || last.a === availability;
    // Starší historie ještě bez názvu – první zjištěný název připsat k poslednímu záznamu (bez nového řádku)
    if (name && last && this.getLatestName(entries) === null) last.n = name;
    const nameChanged = Boolean(name) && name !== this.getLatestName(entries);

    // Stejný stav po díře ve sledování = nový záznam (stejná cena, ale mezitím ji nikdo neviděl)
    const sameState = Boolean(last) && sameAvailability && !nameChanged && this.isSamePriceMap(last.p, snapshot);
    if (sameState && !this.isHistoryGap(last, now)) {
      last.s = now;
      last.a ??= availability;
    } else {
      // Po díře bez zjištěné dostupnosti zůstává ta poslední známá (stav je jinak stejný)
      entries.push({ t: now, s: now, p: snapshot, a: availability ?? (sameState ? last.a : null), ...(nameChanged && { n: name }) });
      this.trimHistory(entries);
    }

    return entries;
  },

  // === Ceny z výpisů (kategorie, vyhledávání) ===
  // Box produktu ve výpisu má stejný cenový box jako detail (ads-pb), jen místo řádků akcí (promo-action-prices)
  // ukazuje kupóny (coupon-block). Typy cen se určují stejně jako v extractPricesFromDocument, ať se historie
  // z výpisu a z detailu nestřídá

  // Cenový box produktu ve výpisu (browsing.js, category.js) – starý (price-box) i nový (ads-pb) vzhled Alzy
  // Sleva produktu ve výpisu kategorie (filtr v liště, category.js): nejnižší cena k zaplacení (i s AlzaPlus+
  // a slevovým kódem) proti obvyklé ceně z historie, bez ní (historie kratší než verdictMinDays) proti
  // přeškrtnuté ceně. Procenta dolů – filtr „aspoň 20 %“ nesmí pustit 19,6 %.
  // { percent, price, reference, source: "typical" | "strikethrough" | null, coupon } | null = bez ceny
  getListingDiscount(priceMap, entries = [], now = Date.now()) {
    const price = this.getPayNowPrice(priceMap);
    if (price === null) return null;
    const coupon = ["applus", "discount"].some((type) => typeof priceMap[type] === "number");
    const typical = entries.length > 0 ? (this.getPriceVerdict(entries, price, now)?.typical ?? null) : null;
    const strikethrough = priceMap.original > price ? priceMap.original : null;
    const reference = typical ?? strikethrough;
    // V haléřích / centech celými čísly – 6,30 → 4,41 € je přesně 30 %, v plovoucí čárce 29,999… → 29
    const refCents = Math.round(reference * 100);
    const priceCents = Math.round(price * 100);
    const percent = refCents > priceCents ? Math.floor(((refCents - priceCents) * 100) / refCents) : 0;
    return { percent, price, reference, source: typical !== null ? "typical" : strikethrough !== null ? "strikethrough" : null, coupon };
  },

  listingSelectors: {
    box: ".ads-pb, .price-box, .js-price-box",
    primaryPrice: ".js-price-box__primary-price__value, .ads-pb__price-value, .price-box__primary-price",
    comparePrice: ".js-compare-price, .ads-pb__original-price--strike, .price-box__compare-price", // přeškrtnutá cena
    nonMemberPrice: ".ads-pb__original-price:not(.ads-pb__original-price--strike)", // "Bez členství: 499,-" u ceny s AlzaPlus+
    priceHeader: ".ads-pb__header, .price-box__header, .price-box__header-text", // "BLACK FRIDAY -10 %", "-14 % S ALZAPLUS+"
    coupon: ".coupon-block", // AlzaPlus+, slevový kód, výkup… pod názvem produktu
    couponPrice: ".coupon-block__price",
  },

  // Druh cenového boxu (detail i výpis): Black Friday, nebo běžný box bez akce (hlavní cena = původní cena)
  classifyPriceBox(box) {
    const classes = box?.classList;
    if (!classes) return { isBlackFriday: false, isNormal: false };
    const isBlackFriday = classes.contains("price-box--black-friday") || classes.contains("ads-pb--black-friday");
    const isNormal =
      classes.contains("price-box--normal") || !["ads-pb--discount", "ads-pb--benefit", "price-box--black-friday", "ads-pb--black-friday"].some((name) => classes.contains(name));
    return { isBlackFriday, isNormal };
  },

  // Dlaždice s množstevní slevou (ikona „Kup víc, zaplať míň“): cena „od 76,-“ je cena kusu v nejvyšším stupni
  // (3 a více ks), ne cena jednoho kusu – do historie nepatří, jinak by se střídala s cenou z detailu (89 → 76 → 89)
  listingQuantityDiscount: "[data-name='QuantityDiscount'], img[src*='buy-more-pay-less']",

  hasListingQuantityDiscount(item) {
    return Boolean(item?.querySelector(this.listingQuantityDiscount));
  },

  listingCouponTypes: { scrappage: "scrappage", applus: "applus", discountcode: "discount", discountcoupon: "discount", discountcouponpaywall: "discount" },
  listingMainTypes: ["original", "special", "blackfriday", "benefit", "b2b"], // Z cenového boxu – výpis je ukazuje vždy

  // Filtr „Typ ceny“ ve výpisu (issue #7) – jen podle toho, co Alza na dlaždici ukazuje: třídy cenového boxu
  // (ads-pb--benefit = sleva cenové hladiny účtu „Benefit Sleva -X %“, ads-pb--discount = s přeškrtnutou cenou)
  // a kupóny pod názvem (coupon-block--…). Pořadí = pořadí zaškrtávátek
  listingPriceTypes: ["benefit", "bomb", "super", "discount", "blackfriday", "alzaplus", "code", "cashback"],

  // Typy ceny dlaždice: classes = třídy cenového boxu, couponNames = přípony tříd kupónů (coupon-block--applus → applus).
  // Cenu s AlzaPlus+ Alza ukazuje místo slevy cenové hladiny (box ads-pb--alza-plus ads-pb--basic) – „Moje sleva“
  // u ní poznat nejde
  getListingPriceTypes(classes, couponNames) {
    const box = new Set(classes || []);
    const coupons = new Set(couponNames || []);
    const found = {
      benefit: box.has("ads-pb--benefit"),
      bomb: box.has("ads-pb--price-bomb"),
      super: box.has("ads-pb--super-price"),
      discount: box.has("ads-pb--discount") && !box.has("ads-pb--benefit"), // „Zlevněno“; Benefit s přeškrtnutou je Moje sleva
      blackfriday: box.has("ads-pb--black-friday") || box.has("price-box--black-friday"),
      alzaplus: box.has("ads-pb--alza-plus") || coupons.has("applus"),
      code: box.has("ads-pb--code") || this.discountPromoTypes.some((type) => coupons.has(type)),
      cashback: coupons.has("cashback"),
    };
    return this.listingPriceTypes.filter((type) => found[type]);
  },

  // Sleva v % z „Ušetříte N,-“ (Super cena, Cenová bomba – Alza procento neukazuje) proti ceně před slevou
  // (cena + úspora). null = údaj nedává smysl
  getSavePercent(price, saved) {
    if (!(price > 0) || !(saved > 0)) return null;
    const percent = Math.round((saved / (price + saved)) * 100);
    return percent >= 1 && percent <= 99 ? percent : null;
  },

  extractPricesFromListingItem(item) {
    const priceOf = (element) => {
      const price = element ? this.parsePrice(element.textContent) : NaN;
      return price > 0 ? price : null;
    };
    const selectors = this.listingSelectors;
    const primary = priceOf(item.querySelector(selectors.primaryPrice));
    const original = priceOf(item.querySelector(selectors.comparePrice));
    const header = this.getSpecialPriceText(item.querySelector(selectors.priceHeader)).trim();
    const box = item.querySelector(selectors.box);
    const { isBlackFriday, isNormal: isNormalBox } = this.classifyPriceBox(box);

    let main = {};
    let fallbackOriginal = null;
    // Box se slevovým kódem (karusely na homepage a detailu: „Slevový kód -25 %“, „69 990,-“, „Bez kódu 93 320,-“):
    // hlavní cena je cena s kódem, nepřeškrtnutá „Bez kódu“ cena bez něj – jako na detailu kód + původní (akční,
    // je-li pod přeškrtnutou). Jako akční cena by se v historii střídala s cenami z detailu při každé kontrole
    if (box?.classList?.contains("ads-pb--code")) {
      const withoutCode = priceOf(item.querySelector(selectors.nonMemberPrice));
      main = { discount: primary };
      if (withoutCode !== null && original && withoutCode < original) main.special = withoutCode;
      else fallbackOriginal = withoutCode;
    } else if (isBlackFriday) main = { blackfriday: primary };
    else if (header) main = this.processSpecialPrice(primary, header, null, null);
    else if (isNormalBox && primary !== null && !original) main = { original: primary };
    // Hlavní cena pod přeškrtnutou bez nadpisu akce – jako na detailu (extractPricesFromDocument)
    else if (primary !== null && original && primary < original) main = { special: primary };

    const coupons = {};
    item.querySelectorAll(selectors.coupon).forEach((coupon) => {
      const name = [...coupon.classList].find((className) => className.startsWith("coupon-block--"))?.slice("coupon-block--".length);
      const type = this.listingCouponTypes[name];
      const price = priceOf(coupon.querySelector(selectors.couponPrice));
      if (type && price !== null) coupons[type] = price;
    });

    return this.cleanPriceObject({ original: original ?? fallbackOriginal, ...main, ...coupons });
  },

  // Ceny dlaždice pro filtr slev (ne do historie – typy cen se tam nemění): členovi AlzaPlus+ ukazuje Alza jeho cenu
  // jako hlavní ("-14 % S ALZAPLUS+") a cenu pro všechny jako "Bez členství: 499,-". Pro filtr typy jako u nečlena
  // (applus + original) – jinak by „Sleva aspoň X %“ členovi právě tyto produkty skryly
  getListingFilterPrices(item, prices = this.extractPricesFromListingItem(item)) {
    const header = this.getSpecialPriceText(item.querySelector(this.listingSelectors.priceHeader));
    if (!/alza\s*plus/.test(header) || typeof prices.special !== "number") return prices;
    const { special, ...rest } = prices;
    const nonMember = this.parsePrice(item.querySelector(this.listingSelectors.nonMemberPrice)?.textContent ?? "");
    return { ...rest, applus: special, ...(typeof rest.original !== "number" && nonMember > special && { original: nonMember }) };
  },

  // Jsou ceny výpisu s DPH? Patička boxu ukazuje druhou cenu ("bez DPH 22 306,-" = hlavní je s DPH).
  // true / false / null = nejde poznat (bez patičky). Stačí jediný box bez DPH → false
  getListingVatState(root) {
    let state = null;
    for (const footer of root.querySelectorAll(".ads-pb__footer, .js-secondary-price")) {
      const text = footer.textContent.replace(/\s+/g, " ").trim().toLowerCase();
      if (this.vatTextPatterns.mainWithoutVat.test(text)) return false;
      if (this.vatTextPatterns.mainWithVat.test(text)) state = true;
    }
    return state;
  },

  // Stránka bez znaku DPH (homepage – patičky boxů prázdné): ceny s DPH, když se aspoň jeden produkt shoduje
  // s nedávno uloženou cenou (ta je vždy s DPH); bez DPH, když žádný nesedí přesně a aspoň jeden vychází na uloženou
  // cenu po odečtení základní sazby. Přesná shoda vyhrává: volba bez DPH platí pro celý účet, takže přesně sedící
  // cena ji vylučuje – produkt zlevněný shodou zhruba o poměr DPH by jinak přehlasoval libovolný počet shod.
  // pairs = [{ prices: { typ: cena } z boxu, entries: historie produktu }]; true / false / null = nejde poznat
  getVatFromKnownPrices(pairs, domainKey, now = Date.now()) {
    const rate = 1 + (this.domains[domainKey]?.vatRate || 0) / 100;
    if (rate === 1) return null;
    const step = this.domains[domainKey].currency === "€" ? 0.02 : 1;
    let withVat = 0;
    let withoutVat = 0;
    pairs.forEach(({ prices, entries }) => {
      const last = entries?.[entries.length - 1];
      if (!last || now - last.s > this.vatCompareMaxAgeDays * this.dayMs) return;
      const types = this.listingMainTypes.filter((type) => prices[type] !== undefined && last.p[type] !== undefined);
      if (types.length === 0) return;
      if (types.every((type) => prices[type] === last.p[type])) withVat++;
      // Tolerance zaokrouhlení DPH: krok měny (Kč a Ft celé, € centy), ne 1 € – jinak by běžná změna ceny vypadala jako cena bez DPH
      else if (types.every((type) => Math.abs(prices[type] * rate - last.p[type]) <= Math.max(step, last.p[type] * 0.002))) withoutVat++;
    });
    if (withVat > 0) return true;
    return withoutVat > 0 ? false : null;
  },

  // Platné ověření DPH z jiné stránky (storageKeys.vatCheck) – true / false / null = žádné nebo staré
  getRecentVatCheck(vatChecks, domainKey, now = Date.now()) {
    const check = vatChecks?.[domainKey];
    return check && now - check.at <= this.vatCheckMaxAgeMs ? check.withVat : null;
  },

  // Zapíše výsledek ověření DPH (content script, služba na pozadí). Stejný výsledek nejvýš jednou za
  // vatCheckRefreshMs – kontrola na pozadí ověřuje u každého produktu
  // Zápis přes AlzaStore (operace recordVatCheck) – ověřují souběžně záložky i služba na pozadí
  async recordVatCheck(domainKey, withVat, now = Date.now()) {
    if (typeof withVat !== "boolean" || !this.isKnownDomain(domainKey)) return;
    await globalThis.AlzaStore.run({ type: "recordVatCheck", domain: domainKey, withVat, now });
  },

  // Nový stav ověření DPH, nebo null = beze změny (stejný výsledek mladší než vatCheckRefreshMs)
  nextVatChecks(checks, domainKey, withVat, now) {
    const previous = checks?.[domainKey];
    if (previous?.withVat === withVat && now - previous.at < this.vatCheckRefreshMs) return null;
    return { ...checks, [domainKey]: { withVat, at: now } };
  },

  // Pozorování z výpisu do historie (mění entries; vrací true, když se něco zapsalo). Výpis ukazuje jen část
  // cen detailu (bez cashbacku, ne vždy všechny kupóny), proto se srovnává jen to, co ukázal: ceny z boxu
  // (listingMainTypes) přesně, kupóny jen když je výpis ukazuje. Shoda → jen se posune poslední kontrola;
  // jinak nový záznam s cenami z výpisu. Název se zapíše jen produktu bez názvu (detail ho má přesnější)
  appendListingObservation(entries, prices, availability, { now = Date.now(), name = null } = {}) {
    const snapshot = this.toPriceMap(prices);
    if (Object.keys(snapshot).length === 0) return false;
    const last = entries[entries.length - 1];

    const sameMain = last && this.listingMainTypes.every((type) => last.p[type] === snapshot[type]);
    const sameCoupons = last && Object.entries(snapshot).every(([type, price]) => last.p[type] === price);
    const sameAvailability = !last || last.a === null || availability === null || last.a === availability;
    // Shoda po díře ve sledování = nový záznam s cenami posledního (výpis neukazuje všechny ceny detailu)
    if (last && sameMain && sameCoupons && sameAvailability && this.isHistoryGap(last, now)) {
      entries.push({ t: now, s: now, p: { ...last.p }, a: availability ?? last.a ?? null });
      this.trimHistory(entries);
      return true;
    }
    if (last && sameMain && sameCoupons && sameAvailability) {
      last.s = Math.max(last.s, now);
      last.a ??= availability;
      if (name && this.getLatestName(entries) === null) last.n = name;
      return true;
    }

    const withName = name && this.getLatestName(entries) === null ? { n: name } : {};
    entries.push({ t: now, s: now, p: snapshot, a: availability ?? last?.a ?? null, ...withName });
    this.trimHistory(entries);
    return true;
  },

  quantityTierFixedAt: Date.UTC(2026, 10, 9), // Vydání 2026.11.9 – výpis už cenu „od …“ jako cenu produktu neukládá
  // Oprava čtení anglické Alzy (čárka tisíců – parsePrice) vyšla ve vydání 2026.12.3 (3. 12.). Obchody ji schválí
  // a prohlížeče stáhnou s odstupem, proto hranice až 10. 12. (místní čas): data uložená od ní četl už opravený
  // parsePrice a tisíciny se v nich neopravují (repairThousandsHistory / Record)
  thousandsFixedAt: new Date(2026, 11, 10).getTime(),

  // Oprava historie po chybě do 2026.11.8.10: výpis kategorie u produktů s množstevní slevou ukazuje „od 76,-“
  // (cena kusu v nejvyšším stupni) a ta se ukládala jako cena produktu. Smaže záznamy, jejichž cena z cenového
  // boxu (listingMainTypes) je cena nejvyššího stupně (pod cenou 1 ks) a které nemají cenu, jakou výpis neukazuje
  // (cashback… = záznam z detailu); kód nebo AlzaPlus+ shodou rovný stupni záznam nesmaže. Sousední záznamy se
  // stejnými cenami sloučí – jen se stejnou dostupností, bez změny názvu a ne přes díru ve sledování
  // (mergeSameEntries). Vrací počet smazaných.
  // Jen záznamy ve tvaru, jaký chyba zapisovala (jediná cena z boxu, žádná přeškrtnutá), a jen z doby před
  // opravou (quantityTierFixedAt) – pozdější záznam se stejnou cenou je skutečná akce, ne chyba čtení
  removeQuantityTierEntries(entries, quantityTiers) {
    const tiers = this.getQuantityTiers({ quantityTiers });
    if (!tiers || !Array.isArray(entries)) return 0;
    const tierPrice = tiers[tiers.length - 1][2];
    if (!(tierPrice < tiers[0][2])) return 0;
    const listingTypes = new Set([...this.listingMainTypes, ...Object.values(this.listingCouponTypes)]);
    const before = entries.length;
    const kept = entries.filter((entry) => {
      const prices = Object.entries(entry?.p || {}).filter(([, value]) => typeof value === "number");
      const main = prices.filter(([type]) => this.listingMainTypes.includes(type)).map(([, value]) => value);
      const fromListing = prices.every(([type]) => listingTypes.has(type));
      const beforeFix = typeof entry?.t === "number" && entry.t < this.quantityTierFixedAt;
      return !(beforeFix && fromListing && main.length === 1 && main[0] === tierPrice);
    });
    if (kept.length === before) return 0;
    entries.splice(0, entries.length, ...this.mergeSameEntries(kept, { looseAvailability: true }));
    return before - kept.length;
  },

  // Oprava historie po chybě do 2026.12.5: box se slevovým kódem v karuselech (homepage, detail) se četl jako akční
  // cena bez původní ceny (extractPricesFromListingItem) – záznam { special: X } se pak střídal se záznamy z detailu
  // (kód X + původní…). Smaže záznamy s jedinou cenou, akční X, když nejbližší jiný záznam před nebo za nimi má
  // cenu s kódem X (skutečná akční cena by na detailu měla i přeškrtnutou). Záznam se změnou názvu zůstane.
  // Sousední záznamy se stejnými cenami a dostupností pak sloučí (ne přes díru ve sledování). Vrací počet smazaných
  removeListingCodeEntries(entries) {
    if (!Array.isArray(entries)) return 0;
    const codeOnly = (entry) => {
      const prices = Object.entries(entry?.p || {}).filter(([, value]) => typeof value === "number");
      return prices.length === 1 && prices[0][0] === "special" && !entry.n ? prices[0][1] : null;
    };
    const neighbour = (index, step) => {
      for (let i = index + step; i >= 0 && i < entries.length; i += step) {
        if (codeOnly(entries[i]) === null) return entries[i];
      }
      return null;
    };
    const kept = entries.filter((entry, index) => {
      const price = codeOnly(entry);
      return price === null || ![neighbour(index, -1), neighbour(index, 1)].some((other) => other?.p?.discount === price);
    });
    const removed = entries.length - kept.length;
    if (removed === 0) return 0;
    entries.splice(0, entries.length, ...this.mergeSameEntries(kept, { looseAvailability: true }));
    return removed;
  },

  // Ceny záznamu bez cizí přeškrtnuté ceny – jak by je přečetl opravený detail (extractPricesFromDocument): bez původní
  // ceny (box s nadpisem akce, Black Friday), a byla-li akční cena pod přeškrtnutou, hlavní cena jako původní (běžný
  // box). Záznam se změnou názvu, bez původní ceny nebo s jedinou původní cenou žádnou opravu nemá
  getForeignCompareFixes(entry) {
    const prices = entry?.p;
    if (!prices || typeof prices !== "object" || typeof prices.original !== "number" || entry.n) return [];
    const { original, ...rest } = prices;
    const fixes = Object.keys(rest).length > 0 ? [rest] : [];
    if (typeof rest.special === "number" && rest.special < original) {
      const { special, ...others } = rest;
      fixes.push({ ...others, original: special });
    }
    return fixes;
  },

  // Oprava historie po chybě do 2026.12.21: detail produktu bral přeškrtnutou cenu odkudkoli ze stránky – u zboží,
  // které není skladem, ze záložky Alternativy (zlevněná dlaždice jiného produktu). Otevřená stránka (skript Alzy
  // alternativy dočte) tak ukládala { special: 1 949, original: 2 799 } a kontrola na pozadí (stažené HTML je nemá)
  // { original: 1 949 } – v historii se střídaly. Cizí je přeškrtnutá cena, u které se to aspoň jednou střídalo:
  // záznam s ní má po obou stranách záznam s opravenými cenami (getForeignCompareFixes). Smažou se všechny záznamy
  // s cizí cenou, které mají opravené ceny vedle sebe (i poslední záznam historie), dokud nějaké jsou; sousední
  // záznamy se stejnými cenami se sloučí (ne přes díru ve sledování). Jednorázová změna přeškrtnuté ceny se nestřídá
  // a zůstane. Vrací cizí přeškrtnuté ceny (prázdné pole = beze změny); mění entries
  removeForeignCompareEntries(entries) {
    if (!Array.isArray(entries)) return [];
    const fixedBy = (entry, other) => Boolean(other?.p) && this.getForeignCompareFixes(entry).some((prices) => this.isSamePriceMap(prices, other.p));
    const foreign = new Set();
    entries.forEach((entry, index) => {
      if (fixedBy(entry, entries[index - 1]) && fixedBy(entry, entries[index + 1])) foreign.add(entry.p.original);
    });
    if (foreign.size === 0) return [];
    let current = entries;
    for (;;) {
      const kept = current.filter((entry, index) => !(foreign.has(entry?.p?.original) && (fixedBy(entry, current[index - 1]) || fixedBy(entry, current[index + 1]))));
      if (kept.length === current.length) break;
      current = this.mergeSameEntries(kept, { looseAvailability: true });
    }
    entries.splice(0, entries.length, ...current);
    return [...foreign];
  },

  // Záznam ceny po removeForeignCompareEntries (entries = opravená historie, foreign = cizí přeškrtnuté ceny): poslední
  // načtené ceny s cizí přeškrtnutou cenou se opraví podle posledního záznamu historie (jinak by další kontrola
  // ohlásila „Původní cena: 2 799 → 1 949“ znovu) a nejvyšší ceníková cena (maxPrice) rovná cizí ceně se přepočítá
  // z historie, když historie dobu maxima pokrývá. Mění record, vrací true při změně
  repairForeignCompareRecord(record, entries, foreign) {
    if (!record || typeof record !== "object" || !Array.isArray(foreign) || foreign.length === 0) return false;
    const history = (Array.isArray(entries) ? entries : []).filter((entry) => Number.isFinite(entry?.t) && entry.p && typeof entry.p === "object");
    let changed = false;
    const current = this.toPriceMap(record);
    const last = history[history.length - 1];
    if (foreign.includes(current.original) && last) {
      const fix = this.getForeignCompareFixes({ p: current }).find((prices) => this.isSamePriceMap(prices, last.p));
      if (fix && Object.hasOwn(fix, "original")) {
        record.original = record.special;
        delete record.special;
        changed = true;
      } else if (fix) {
        delete record.original;
        changed = true;
      }
    }
    const max = record.maxPrice;
    if (foreign.includes(max?.value) && history.length > 0 && max.timestamp >= history[0].t) {
      let best = null;
      const consider = (prices, timestamp) => {
        const values = Object.values(prices).filter((value) => Number.isFinite(value));
        if (values.length === 0) return;
        const value = Math.max(...values);
        if (!best || value > best.value) best = { value, timestamp };
      };
      history.forEach((entry) => consider(entry.p, entry.t));
      consider(this.toPriceMap(record), Number.isFinite(record.lastUpdated) ? record.lastUpdated : max.timestamp);
      if (best && best.value !== max.value) {
        record.maxPrice = best;
        changed = true;
      }
    }
    return changed;
  },

  // Nejvýš historyMaxEntries nejnovějších záznamů (mění entries). Zahozením nejstarších se nesmí ztratit
  // platný název – záznam s ním mohl být jediný
  trimHistory(entries) {
    if (entries.length <= this.historyMaxEntries) return entries;
    const latestName = this.getLatestName(entries);
    entries.splice(0, entries.length - this.historyMaxEntries);
    if (latestName && !this.getLatestName(entries)) entries[0] = { ...entries[0], n: latestName };
    return entries;
  },

  // Dvě historie téhož produktu dohromady (import zálohy) podle času zjištění, ať import starší zálohy nesmaže
  // novější záznamy. Stejný čas = stejný záznam, ponechá se ten s pozdější kontrolou. Vrací novou historii
  mergeHistories(existing, imported) {
    const byTime = new Map();
    [...(Array.isArray(existing) ? existing : []), ...(Array.isArray(imported) ? imported : [])].filter(Boolean).forEach((entry) => {
      const current = byTime.get(entry.t);
      if (!current || entry.s > current.s) byTime.set(entry.t, entry);
    });
    return this.trimHistory([...byTime.values()].sort((a, b) => a.t - b.t));
  },

  // Cena za jednotku z výpisu Alzy: "3,50 Kč/ks" → { value: 3.5, decimals: 2, suffix: "Kč/ks", unit: "ks" }, anglicky
  // "1,299.50 Kč/l" (čtení čísla readNumberParts); null = neznámý formát. Text je krátký – delší cizí se nečte celý
  parseUnitPrice(text) {
    const match = this.clipProductName(text).match(/^(\d+(?: \d{3}(?!\d)|[.,]\d+)*)\s*(\S*\s?\/\s*(\S.*))$/);
    if (!match) return null;
    const { value, decimals } = this.readNumberParts(match[1]);
    if (!(value > 0)) return null;
    return { value, decimals, suffix: match[2], unit: match[3].trim().toLowerCase() };
  },

  // Počet kusů v balení z popisku nebo názvu ("360 ks v balení", "(200 ks)", "70 kusů v balení").
  // Ověří se proti Alzině ceně za kus: počet × cena za kus musí vyjít mezi minPrice a maxPrice (Alza ji
  // počítá z ceny pro všechny – zaokrouhlenou na desetinná místa ceny za kus). null = nic nesedí
  getPackCount(texts, unitPrice, minPrice, maxPrice) {
    const step = 0.5 * 10 ** -unitPrice.decimals;
    // Údaj začíná jen na začátku čísla (ne uprostřed řady číslic nebo skupiny tisíců) – dlouhý text se projde jednou;
    // anglicky "pcs" / "pc", tisíce i s čárkou ("1,000 pcs")
    const pattern = /(?<!\d|\d[ \u00a0\u202f,])(\d+(?:[ \u00a0\u202f,]\d{3})*)\s*(?:ks|kusů|kusy|kus|db|pcs|pc)(?!\p{L})/giu;
    for (const text of texts) {
      for (const match of String(text || "").slice(0, this.parseTextMaxLength).matchAll(pattern)) {
        // "vel. 4 152 ks" – mezera může být oddělovač tisíců i konec předchozího čísla, zkusit obojí
        for (const count of new Set([this.readNumber(match[1]), Number(match[1].split(/\D/).at(-1))])) {
          if (!(count > 0)) continue;
          const total = count * unitPrice.value;
          const tolerance = count * step + 1; // zaokrouhlení ceny za kus + celé koruny u ceny
          if (total >= minPrice - tolerance && total <= maxPrice + tolerance) return count;
        }
      }
    }
    return null;
  },

  // === Cena za parametr (výpisy kategorií, category.js) ===
  // Hlavní parametr produktu z popisku dlaždice: u úložišť a baterií ho Alza píše hned za druh zboží, ve všech
  // jazycích stejně – "SSD disk 4000 GB - M.2…", "SSD meghajtó 2000 GB-os tárolókapacitás - …", "Powerbanka
  // bezdrátová 20000 mAh - …", "Operační paměť - 2 × 16GB v balení", "Nabíjecí stanice - baterie LiFePo4
  // o kapacitě 288 Wh"; u pevných disků je kapacita jen v názvu ("Pevný disk - 3.5"…" + "WD Red Plus 4TB").
  // Jinde kapacita cenu neurčuje (telefon "256GB" v názvu, konzole "… - SSD 1024 GB") → null.
  // { quantity, unit, amount, amountUnit } – cena / quantity = cena za unit ("TB", "GB", "1000 mAh", "Wh");
  // amount + amountUnit = údaj z popisku ("4000" + "GB") do tooltipu
  parameterPatterns: {
    // Druh zboží bez číslic a pomlček, pak údaj; za jednotkou smí být maďarské "-os tárolókapacitás"
    headline: /^([^\d–-]{2,40}?)\s(\d{1,3}(?: \d{3})+|\d+(?:[.,]\d+)?)\s?(TB|GB|mAh)(?:-\p{L}+)?(?:\s[^\d–,-]{1,30})?\s[–-]\s/u,
    type: /^([^\d–-]{2,40}?)\s[–-]\s/u,
    modules: /^[^\d–-]{2,40}?\s[–-]\s(\d+)\s?[×x]\s?(\d+(?:[.,]\d+)?)\s?GB(?![\p{L}\d])/iu, // "2 × 16GB v balení"
    energy: /^[^\d–-]{2,40}?\s[–-]\s[^,]*?(?<![\p{L}\d.,])(\d{1,3}(?: \d{3})+|\d+(?:[.,]\d+)?)\s?Wh(?![\p{L}\d])/u, // do první čárky; ne "4" z "LiFePo4" ani "8" z "268.8"
    pack: /(?<![\d.,])\d+\s?(?:ks|kus[yů]?|db|pcs)(?![\p{L}\d])/iu, // "4 ks v balení" – cena za 1000 mAh jednoho článku by klamala
    nameCapacity: /(\d+(?:[.,]\d+)?)\s?(TB|GB)(?![\p{L}\d])/giu,
    disk: /dis[kc]|lemez|meghajt/iu, // Disky v Kč/TB, ostatní úložiště (flash disk, karta, RAM) v Kč/GB
    flash: /flash/iu,
    hardDisk: /^(pevný disk|merevlemez)$/iu, // Kapacita jen v názvu
    battery: /stanic|bat[eé]ri|töltőállomás|akkumul/iu, // Wh jen u nabíjecích stanic a baterií (ne elektrokola…)
    powerBank: /power\s?bank/iu, // "Powerbanka", "Power Bank" (hu, en)
    // Kapacita powerbanky v první části popisku (do první čárky – čárka mezi číslicemi je oddělovač tisíců):
    // "Powerbanka - 10000 mAh s bezpečnější…", "Power Bank - kapacita 15 000 mAh, výstupy…"
    powerBankCapacity: /^[^\d–-]{2,40}?\s[–-]\s(?:[^,]|,(?=\d))*?(?<![\p{L}\d.,])(\d{1,3}(?: \d{3})+|\d+(?:[.,]\d+)?)\s?mAh(?![\p{L}\d])/u,
    nameMah: /(?<![\d.,])(\d{1,3}(?:[ .]\d{3})+|\d+)\s?mAh(?![\p{L}\d])/giu, // "AlzaPower Onyx Gen2 5000mAh", "16.000 mAh"
    nameWh: /(?<![\d.,])(\d+(?:[.,]\d+)?)\s?Wh(?![\p{L}\d])/giu, // "Sandberg Startovací zdroj 420-98, 12V, 2000A, 37Wh"
    // Popisek bez druhu zboží, rovnou kapacitou: "5200 mAh - Qi (1, generace), …" (Epico powerbanka pro Apple Watch)
    leadingMah: /^(\d{1,3}(?: \d{3})+|\d+)\s?mAh\s[–-]\s/u,
    // Powerbanka v Ah: "Powerbanka 1,5 Ah - …", v názvu i s napětím "BLACK+DECKER USB baterie 12V (1,5 Ah)"
    ampereHours: /(?<![\d.,])(\d+(?:[.,]\d+)?)\s?Ah(?![\p{L}\d])/u,
    voltage: /(?<![\d.,])(\d+(?:[.,]\d+)?)\s?V(?![\p{L}\d])/u,
    set: /^(?:set|sada|szett|kit|bundle)$/iu, // "Set - obsahuje powerbanku (…) a nabíječku (…)"
    // Kapacita powerbanky v závorce za ní: "powerbanku (Li-ion, 5 000 mAh (18 Wh, 3,6 V), …"
    setPowerBank: /power\s?bank\p{L}*\s?\((?:[^()]|\([^()]*\))*?(?<![\p{L}\d.,])(\d{1,3}(?: \d{3})+|\d+)\s?mAh(?![\p{L}\d])/iu,
    jumpStarter: /[sš]tartovac|jump\s?start|indító/iu, // Startovací zdroje – powerbanky se startováním auta
    accumulator: /^(?:akumulátor|akkumulátor|accumulator|battery pack)$/iu, // Akumulátor k pumpě / nářadí, který je i powerbankou
  },
  // Powerbanky (mAh) a nabíjecí stanice (Wh) jsou srovnatelné přes jmenovité napětí článku 3,6 V, ze kterého výrobci
  // powerbanek mAh uvádějí ("5 000 mAh (18 Wh, 3,6 V)"); u jiných mAh (tužkové baterie 1,2 V, nářadí 18 V) neplatí
  batteryVoltage: 3.6,
  maxCellVoltage: 4.5, // Napětí nad tímto už není jeden článek (12 V, 18 V) – Ah se přepočítá přes Wh

  getListingParameter(name, description) {
    const patterns = this.parameterPatterns;
    const text = String(description || "").slice(0, this.parseTextMaxLength).replace(/\s+/g, " ").trim();
    // Kapacita a výdrž: jediný oddělovač je desetinný ("3.84 TB"); tisíce u mAh a Wh řeší whole
    const number = (value) => this.readNumber(value, { groups: false });
    // mAh a Wh: tečka / čárka před právě třemi číslicemi odděluje tisíce ("10.000 mAh"), jinak desetiny ("268.8 Wh")
    const whole = (value) => number(String(value ?? "").replace(/[.,](?=\d{3}$)/, ""));
    const storage = (type, amount, unit) => {
      const gigabytes = unit.toUpperCase() === "TB" ? amount * 1000 : amount;
      if (!(gigabytes > 0)) return null;
      const perTerabyte = patterns.disk.test(type) && !patterns.flash.test(type);
      return { quantity: perTerabyte ? gigabytes / 1000 : gigabytes, unit: perTerabyte ? "TB" : "GB", amount, amountUnit: unit.toUpperCase() };
    };

    // energyWh: kapacita ve Wh pro srovnání powerbanek s nabíjecími stanicemi (getBatteryParameter)
    const capacity = (amount, powerBank) => {
      if (!(amount > 0)) return null;
      const parameter = { quantity: amount / 1000, unit: "1000 mAh", amount, amountUnit: "mAh" };
      return powerBank ? { ...parameter, energyWh: (amount * this.batteryVoltage) / 1000 } : parameter;
    };
    const headline = text.match(patterns.headline);
    if (headline) {
      const [, type, value, unit] = headline;
      if (unit !== "mAh") return storage(type, number(value), unit);
      if (patterns.pack.test(text)) return null;
      return capacity(whole(value), patterns.powerBank.test(type));
    }

    const type = text.match(patterns.type)?.[1].trim();
    const title = String(name || "").slice(0, this.parseTextMaxLength);
    const mah = (value) => whole(String(value ?? "").replace(/[ .](?=\d{3})/g, ""));
    const nameMah = () => [...title.matchAll(patterns.nameMah)].at(-1)?.[1];
    const energy = (amount) => (amount > 0 ? { quantity: amount, unit: "Wh", amount, amountUnit: "Wh", energyWh: amount } : null);
    // Powerbanka s kapacitou dál v popisku, jinak v názvu (vlastní značka Alzy: "AlzaPower Onyx Gen2 5000mAh"
    // a popisek "Powerbanka - s podporou rychlonabíjení…" nebo bez pomlčky "Powerbanka 2xUSB-A (max 2A), …")
    if (patterns.powerBank.test(type ?? text.match(/^\S+(?: \S+)?/)?.[0] ?? "")) {
      if (patterns.pack.test(text) || patterns.pack.test(title)) return null;
      const value = text.match(patterns.powerBankCapacity)?.[1] ?? nameMah();
      if (value) return capacity(mah(value), true);
      return this.getAmpereHourParameter(text, title);
    }
    // Popisek rovnou kapacitou ("5200 mAh - Qi…"), že jde o powerbanku, říká jen název
    const leading = !type && patterns.powerBank.test(title) ? text.match(patterns.leadingMah) : null;
    if (leading) return patterns.pack.test(title) ? null : capacity(mah(leading[1]), true);
    if (!type) return null;
    // Sada s powerbankou (powerbanka + nabíječka, vak…): cena za celou sadu, v tooltipu poznámka (set)
    if (patterns.set.test(type)) {
      const value = text.match(patterns.setPowerBank)?.[1];
      const parameter = value && !patterns.pack.test(title) ? capacity(mah(value), true) : null;
      return parameter ? { ...parameter, set: true } : null;
    }
    // Startovací zdroj: kapacita v popisku nebo v názvu, v mAh ("Jump Starter, 16.000 mAh") nebo ve Wh ("12V, 2000A, 37Wh")
    if (patterns.jumpStarter.test(type)) {
      const value = text.match(patterns.powerBankCapacity)?.[1] ?? nameMah();
      if (value) return capacity(mah(value), true);
      return energy(whole(text.match(patterns.energy)?.[1] ?? [...title.matchAll(patterns.nameWh)].at(-1)?.[1]));
    }
    const modules = text.match(patterns.modules);
    if (modules) return storage(type, number(modules[1]) * number(modules[2]), "GB");
    // Akumulátor, který je i powerbankou, s kapacitou v mAh při vyšším napětí ("Akumulátor - přenosná baterie
    // a powerbanka k elektrickým pumpám…, kapacita 4 000 mAh…, autozásuvka 12 V") – přes Wh při nejvyšším napětí
    // v popisku (výstup; vstup bývá nižší)
    if (patterns.accumulator.test(type) && patterns.powerBank.test(text)) {
      const value = [...text.matchAll(patterns.nameMah)][0]?.[1];
      const voltages = [...text.matchAll(new RegExp(patterns.voltage, "gu"))].map((match) => number(match[1])).filter((volts) => volts > 0);
      if (value) return this.getBatteryCapacity(mah(value), voltages.length ? Math.max(...voltages) : null);
    }
    if (patterns.battery.test(type)) return energy(whole(text.match(patterns.energy)?.[1]));
    if (patterns.hardDisk.test(type)) {
      const capacity = [...String(name || "").matchAll(patterns.nameCapacity)].at(-1);
      return capacity ? storage(type, number(capacity[1]), capacity[2]) : null;
    }
    return null;
  },

  // Powerbanka s kapacitou v Ah (v popisku před pomlčkou nebo v názvu). Napětí nad napětím článku (nářadí 12 V,
  // 18 V) se přepočte přes Wh na mAh při 3,6 V, ať jde srovnat s ostatními: 1,5 Ah při 12 V = 18 Wh = 5 000 mAh.
  // Bez napětí (nebo napětí článku) je Ah jen jiný zápis mAh: 10 Ah = 10 000 mAh
  getAmpereHourParameter(text, title) {
    const patterns = this.parameterPatterns;
    const number = (value) => this.readNumber(value, { groups: false });
    const head = String(text || "").split(/\s[–-]\s/)[0];
    const ampereHours = number((head.match(patterns.ampereHours) ?? title.match(patterns.ampereHours))?.[1]);
    if (!(ampereHours > 0)) return null;
    const voltage = number((title.match(patterns.voltage) ?? head.match(patterns.voltage))?.[1]);
    return this.getBatteryCapacity(ampereHours * 1000, voltage, { amount: ampereHours, unit: "Ah" });
  },

  // Kapacita baterie v mAh jako parametr ceny za 1000 mAh. Napětí nad napětím článku (12 V, 18 V) = přepočet přes
  // Wh na mAh při 3,6 V (converted, voltage – tooltip „5 000 mAh (1,5 Ah při 12 V)“); original = údaj, jak je zadaný
  // ({ amount, unit }, výchozí mAh). Bez napětí nebo s napětím článku je to prostá kapacita
  getBatteryCapacity(mah, voltage = null, original = null) {
    if (!(mah > 0)) return null;
    const source = original || { amount: mah, unit: "mAh" };
    if (!(voltage > this.maxCellVoltage)) return { quantity: mah / 1000, unit: "1000 mAh", amount: mah, amountUnit: "mAh", energyWh: (mah * this.batteryVoltage) / 1000 };
    const energyWh = (mah / 1000) * voltage;
    const amount = Math.round((energyWh * 1000) / this.batteryVoltage);
    return { quantity: amount / 1000, unit: "1000 mAh", amount: source.amount, amountUnit: source.unit, energyWh, voltage, converted: { amount, unit: "mAh" } };
  },

  // Ručně zadaná kapacita nebo spotřeba produktu (storageKeys.unitOverrides – karta detailu, štítek ve výpisu).
  // Druhy: battery (mAh, Ah – volitelně s napětím, Wh), storage (TB, GB), energy (kWh za rok)
  unitOverrideUnits: { mAh: "battery", Ah: "battery", Wh: "battery", TB: "storage", GB: "storage", kWh: "energy" },
  unitOverrideMax: { mAh: 10000000, Ah: 10000, Wh: 100000, TB: 10000, GB: 10000000, kWh: 100000 },

  // Druh hodnoty pro cenu za jednotku: parametr výpisu (powerbanka / stanice, úložiště) nebo spotřeba → druh, jinak null
  getUnitFamily(parameter, energy = null) {
    if (parameter?.energyWh) return "battery";
    if (parameter && ["TB", "GB"].includes(parameter.unit)) return "storage";
    if (energy) return "energy";
    return null;
  },

  // Druh ceny za jednotku výpisu z počtů dlaždic { battery, storage, energy, none } (none = bez údaje): nejčastější
  // druh, jen když ho má aspoň polovina dlaždic – jinak null (výpis televizí před „Spočítat provoz“, smíšené výsledky
  // vyhledávání). Podle něj dostanou dlaždice bez údaje odkaz na ruční doplnění
  getListFamily(counts) {
    const [family, count] = Object.entries(counts || {})
      .filter(([name]) => name !== "none")
      .sort((a, b) => b[1] - a[1])[0] || [null, 0];
    return family && count > 0 && count >= (counts.none || 0) ? family : null;
  },

  // Ruční údaj z formuláře nebo zálohy → { amount, unit, voltage? } nebo null (neznámá jednotka, nesmyslné číslo).
  // Napětí jen u mAh a Ah, a jen nad napětím článku (jinak by nic neměnilo)
  normalizeUnitOverride(entry) {
    const unit = Object.hasOwn(this.unitOverrideUnits, entry?.unit) ? entry.unit : null;
    const amount = Number(entry?.amount);
    if (!unit || !(amount > 0) || amount > this.unitOverrideMax[unit]) return null;
    const result = { amount: Math.round(amount * 1000) / 1000, unit };
    const voltage = Number(entry.voltage);
    if ((unit === "mAh" || unit === "Ah") && voltage > this.maxCellVoltage && voltage <= 1000) result.voltage = Math.round(voltage * 100) / 100;
    return result;
  },

  // Ruční údaj jako parametr výpisu ({ parameter }) nebo spotřeba ({ energy: { kwh, per: "year" } }); manual = ručně.
  // storageUnit = jednotka, ve které výpis / produkt úložiště počítá ("TB" u disků, jinak "GB") – zadané GB u disku
  // se přepočtou na TB, ať se řadí s ostatními. Neplatný údaj → null
  getUnitOverrideValue(entry, { storageUnit = null } = {}) {
    const clean = this.normalizeUnitOverride(entry);
    if (!clean) return null;
    const { amount, unit, voltage } = clean;
    if (unit === "kWh") {
      const [min, max] = this.energyLimits.year;
      return amount >= min && amount <= max ? { energy: { kwh: amount, per: "year", manual: true } } : null;
    }
    if (unit === "TB" || unit === "GB") {
      const gigabytes = unit === "TB" ? amount * 1000 : amount;
      const perTerabyte = (storageUnit || unit) === "TB";
      return { parameter: { quantity: perTerabyte ? gigabytes / 1000 : gigabytes, unit: perTerabyte ? "TB" : "GB", amount, amountUnit: unit, manual: true } };
    }
    if (unit === "Wh") return { parameter: { quantity: amount, unit: "Wh", amount, amountUnit: "Wh", energyWh: amount, manual: true } };
    const mah = unit === "Ah" ? amount * 1000 : amount;
    const parameter = this.getBatteryCapacity(mah, voltage, { amount, unit });
    return parameter ? { parameter: { ...parameter, manual: true } } : null;
  },

  // Parametr ceny za jednotku na stránce produktu: název (h1) a popisek pod ním (.nameextc – stejný text jako dlaždice
  // výpisu), stejný rozbor jako ve výpisech
  getDocumentParameter(doc) {
    const description = doc.querySelector(".nameextc")?.textContent || "";
    return description ? this.getListingParameter(this.getProductName(doc) || "", description) : null;
  },

  // Powerbanka nebo nabíjecí stanice v jednotce, kterou má většina výpisu ("1000 mAh" | "Wh"), přes 3,6 V:
  // stanice 288 Wh ve výpisu powerbanek = 80 000 mAh. Přepočtený údaj má converted ({ amount, unit }) do tooltipu.
  // Jiný parametr nebo stejná jednotka beze změny
  getBatteryParameter(parameter, unit) {
    if (!parameter?.energyWh || !unit || parameter.unit === unit) return parameter;
    if (unit === "Wh") {
      const amount = Math.round(parameter.energyWh * 10) / 10;
      return { ...parameter, quantity: parameter.energyWh, unit, converted: { amount, unit: "Wh" } };
    }
    if (unit === "1000 mAh") {
      const amount = Math.round((parameter.energyWh * 1000) / this.batteryVoltage);
      return { ...parameter, quantity: amount / 1000, unit, converted: { amount, unit: "mAh" } };
    }
    return parameter;
  },

  // Jednotka většiny powerbanek a stanic ve výpisu z počtů { "1000 mAh": n, Wh: m }; při shodě zůstává current
  getBatteryUnit(counts, current = null) {
    const mah = counts["1000 mAh"] || 0;
    const wh = counts.Wh || 0;
    if (mah === wh) return mah ? current || "1000 mAh" : current;
    return mah > wh ? "1000 mAh" : "Wh";
  },

  // "1 995 Kč/TB", "3,12 Kč/GB", "74,90 €/TB" – od stovky bez desetinných míst; pod 1 (€/GB u karet a flash disků)
  // víc míst, jinak by "0,074" a "0,084" bylo "0,07" a "0,08" a rozdíl 13 % by nebyl vidět
  formatParameterPrice(value, unit, domainKey) {
    const { currency, locale } = this.domains[domainKey] || this.domains.alza_cz;
    const digits = value >= 100 ? 0 : value >= 1 ? 2 : value >= 0.1 ? 3 : 4;
    return `${value.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits })} ${currency}/${unit}`;
  },

  // === Cena provozu (výpisy kategorií, category.js; volba energyCost) ===
  // Spotřeba z popisku dlaždice: lednice a mrazáky "roční spotřeba 140 kWh/rok" (i bez "/rok"), pračky a sušičky
  // "(váž.) spotřeba energie 33 kWh/100 cyklů" / "… kWh (na 100 cyklů)". Popisek se dvěma různými údaji (set pračka +
  // sušička, pračka se sušičkou "49 a 300 kWh / 100 cyklů") je nejednoznačný → null.
  // { kwh, per: "year" | "cycles" } – per cycles = na 100 cyklů
  energyPatterns: {
    // (?<![\d.,]) – údaj začíná jen na začátku čísla, dlouhá řada číslic se neprochází od každé znovu
    year: /(?<![\d.,])(\d+(?:[.,]\d+)?)\s?kWh\s?\/\s?(?:rok|annum|év)(?!\p{L})/giu,
    yearWord: /ro[čc]n[áíe]\s+spot[řr]eba\s+(?:energie\s+)?(\d+(?:[.,]\d+)?)\s?kWh(?![\p{L}/]|\s?\/)/giu,
    yearThousands: /(ro[čc]n[áíe]\s+spot[řr]eba\s+(?:energie\s+)?\d{1,3}) (\d{3})(?=\s?kWh)/giu,
    cycles: /(?<![\d.,])(\d+(?:[.,]\d+)?)\s?kWh\s?(?:\/|\(na)\s?100\s?(?:cykl|cikl)/giu,
    pair: /\d\s*(?:\s(?:a|és|and)\s|\/)\s*\d+(?:[.,]\d+)?\s?kWh/iu, // "49 a 300 kWh", "49 / 300 kWh"
    set: /^\s*(?:set|szett)(?!\p{L})/iu, // Set pračka + sušička s jediným údajem – provoz jen jednoho spotřebiče by klamal
    // Hodnoty parametrů na detailu produktu (getDocumentEnergy): "140 kWh/annum", "33 kWh/100 c.", "75 kWh/1000h"
    // (maďarsky by to bylo "75 kWh/1000 óra" – tvar na alza.hu není ověřený, vzor bere obojí)
    valueYear: /^(\d+(?:[.,]\d+)?)\s?kWh\s?\/\s?(?:rok|annum|év)$/iu,
    valueCycles: /^(\d+(?:[.,]\d+)?)\s?kWh\s?\/\s?100\s?c/iu,
    valueHours: /^(\d+(?:[.,]\d+)?)\s?kWh\s?\/\s?1000\s?(?:h|ó)/iu,
    hdr: /HDR/u, // Televize a monitory: počítá se běžný (SDR) režim, ne HDR
  },
  // Mimo rozsah = překlep v údajích Alzy (myčka „0,75 kWh/100 c.“ je spotřeba jednoho cyklu)
  energyLimits: { year: [20, 3000], cycles: [5, 1000], hours: [5, 2000] },
  daysPerYear: 365,
  weeksPerYear: 52,
  energyPriceKeys: { Kč: "energyPriceCZK", "€": "energyPriceEUR", Ft: "energyPriceHUF" }, // Nastavení ceny za kWh podle měny

  getListingEnergy(description) {
    const patterns = this.energyPatterns;
    // Mezera tisíců jen hned za "roční spotřeba" ("1 250 kWh" → "1250 kWh"); jinde by se k údaji přilepilo cizí číslo.
    // Popisek zkrácený (parseTextMaxLength) – dlouhý cizí text by vzory zdržel
    const text = String(description || "").slice(0, this.parseTextMaxLength).replace(/\s+/g, " ").replace(patterns.yearThousands, "$1$2");
    if (patterns.pair.test(text) || patterns.set.test(text)) return null;
    const values = (pattern) => [...new Set([...text.matchAll(pattern)].map((match) => this.readNumber(match[1], { groups: false })))];
    const year = [...new Set([...values(patterns.year), ...values(patterns.yearWord)])];
    const cycles = values(patterns.cycles);
    if (year.length + cycles.length !== 1) return null;
    const per = year.length ? "year" : "cycles";
    const kwh = year[0] ?? cycles[0];
    const [min, max] = this.energyLimits[per];
    return kwh >= min && kwh <= max ? { kwh, per } : null;
  },

  energyCacheDays: 60, // Spotřeba v mezipaměti (storageKeys.energy) platí tolik dní, „bez údaje“ také
  // Dlaždice výpisu, u které má smysl hledat spotřebu na stránce produktu: televize a monitory (v popisku spotřebu
  // nemají). Rozhoduje druh zboží na začátku popisku – „Televize - Mini LED…“, „Monitor - IPS…“, „LCD monitor - …“,
  // starší tvar „Televize SMART OLED, 139cm“ (sk Televízor, hu Televízió / TV, en Television / TV). Slovo kdekoli
  // v názvu nebo popisku nestačí: „Držák na TV“, „Stojan na televizi“, „Monitor dechu“, „Multimediální centrum“
  // (Apple TV) ani „TV box“ spotřebu na stránce nemají a zbytečně by se stahovaly
  energyCandidatePattern:
    /^\s*(?:(?:smart|okos|lcd|led|oled|qled|hern[íý]|gamer|gaming)\s+){0,2}(?:televize|televízor|televízia|televízió|tévé|television|tv|monitor)(?:\s+(?:smart|android|google|led|oled|qled|qned|lcd|mini|neo|nanocell|4k|8k|uhd))*\s*(?:[-–—,:]|$)/iu,
  // name se nepoužívá (název televize začíná úhlopříčkou a značkou, druh zboží v něm není); bez popisku raději ne
  isEnergyCandidate(name, description) {
    return this.energyCandidatePattern.test(String(description || ""));
  },

  // Stáří záznamu mezipaměti spotřeby je v mezích: ne starší než energyCacheDays a ne z budoucnosti (posunuté hodiny,
  // ruční úprava zálohy) – takový by jinak platil napořád
  isEnergyEntryFresh(entry, now = Date.now()) {
    const age = now - Number(entry?.at);
    return age >= 0 && age < this.energyCacheDays * this.dayMs;
  },

  // Platný záznam mezipaměti spotřeby: { kwh, per } / { none: true } / null (není, je starý nebo má čas v budoucnosti)
  getCachedEnergy(cache, key, now = Date.now()) {
    const entry = cache && typeof cache === "object" && Object.hasOwn(cache, key) ? cache[key] : null;
    if (!entry || !this.isEnergyEntryFresh(entry, now)) return null;
    if (entry.none) return { none: true };
    const [min, max] = this.energyLimits[entry.per] || [];
    return Number(entry.kwh) >= min && Number(entry.kwh) <= max ? { kwh: Number(entry.kwh), per: entry.per } : null;
  },

  // Klíče záznamů mezipaměti spotřeby, které už neplatí (staré, s časem v budoucnosti, poškozené) – zahodí se při
  // dalším zápisu do mezipaměti (category.js fetchEnergy), ať mapa neroste napořád
  getExpiredEnergyKeys(cache, now = Date.now()) {
    if (!cache || typeof cache !== "object") return [];
    return Object.keys(cache).filter((key) => !this.isEnergyEntryFresh(cache[key], now));
  },

  // Nastavení ceny provozu pro doménu: { enabled, price (za kWh v měně domény), years, cyclesPerWeek, hoursPerDay }.
  // Neplatné hodnoty (ruční úprava zálohy) = výchozí
  getEnergySettings(settings, domainKey) {
    const inRange = (key, min, max) => (Number(settings?.[key]) >= min && Number(settings[key]) <= max ? Number(settings[key]) : this.defaultSettings[key]);
    return {
      enabled: Boolean(settings?.energyCost),
      price: this.getEnergyPrice(settings, domainKey),
      years: inRange("energyYears", 1, 30),
      cyclesPerWeek: inRange("energyCyclesPerWeek", 1, 21),
      hoursPerDay: inRange("energyHoursPerDay", 0.5, 24),
    };
  },

  // Cena elektřiny za kWh v měně domény (nastavení energyPrice…; neplatná hodnota = výchozí)
  getEnergyPrice(settings, domainKey) {
    const key = this.energyPriceKeys[this.domains[domainKey]?.currency];
    const value = Number(settings?.[key]);
    return value > 0 ? value : this.defaultSettings[key];
  },

  // Spotřeba ze stránky produktu: popisek pod názvem (stejný text jako dlaždice výpisu), jinak parametry –
  // "Roční spotřeba energie… 140 kWh/annum", "Spotřeba energie (praní) 33 kWh/100 c.", u televizí a monitorů
  // "Spotřeba v SDR režimu 75 kWh/1000h" (per: "hours" = na 1000 hodin). Parametry jsou ve stránce i bez rozkliknutí.
  // Dva různé údaje stejného druhu (pračka se sušičkou) → null
  getDocumentEnergy(doc) {
    const description = doc.querySelector(".nameextc")?.textContent || "";
    const fromDescription = this.getListingEnergy(description);
    if (fromDescription) return fromDescription;
    const patterns = this.energyPatterns;
    if (patterns.set.test(description.replace(/\s+/g, " "))) return null;
    const found = { year: new Set(), cycles: new Set(), hours: new Set() };
    doc.querySelectorAll(".typeName").forEach((label) => {
      const row = label.closest(".row") || label.parentElement?.parentElement;
      const value = row?.querySelector(".value")?.textContent.replace(/\s+/g, " ").trim() || "";
      const read = (kind, pattern) => {
        const match = value.match(pattern);
        if (!match) return;
        const amount = this.readNumber(match[1], { groups: false });
        // Myčky: Alza pod „kWh/100 c.“ vede spotřebu jednoho cyklu („0,75 kWh/100 c.“) – pod 5 kWh na 100 cyklů
        // žádný spotřebič nemá, je to tedy 75 kWh/100 cyklů
        found[kind].add(kind === "cycles" && amount < this.energyLimits.cycles[0] ? Math.round(amount * 1000) / 10 : amount);
      };
      read("year", patterns.valueYear);
      read("cycles", patterns.valueCycles);
      if (!patterns.hdr.test(label.textContent)) read("hours", patterns.valueHours);
    });
    const kinds = Object.entries(found).filter(([, values]) => values.size > 0);
    if (kinds.length !== 1 || kinds[0][1].size !== 1) return null;
    const [per, values] = kinds[0];
    const [kwh] = [...values];
    const [min, max] = this.energyLimits[per];
    return kwh >= min && kwh <= max ? { kwh, per } : null;
  },

  // Spotřeba a cena provozu: { yearlyKwh, yearly (cena za rok), cost (za years let) }. U praček a sušiček podle
  // počtu cyklů týdně (cyclesPerWeek), u televizí a monitorů podle hodin denně (hoursPerDay)
  getEnergyCost(energy, { price, years, cyclesPerWeek, hoursPerDay }) {
    const yearlyKwh =
      energy.per === "year"
        ? energy.kwh
        : energy.per === "hours"
          ? (energy.kwh / 1000) * hoursPerDay * this.daysPerYear
          : (energy.kwh / 100) * cyclesPerWeek * this.weeksPerYear;
    const yearly = yearlyKwh * price;
    return { yearlyKwh, yearly, cost: yearly * years };
  },

  // Cena v hlavním cenovém boxu detailu (ta, ke které Alza vztahuje rozdíly cen ve výběru velikosti); null = není
  getDocumentMainPrice(doc) {
    const box = doc.querySelector(".js-price-detail__main-price-box-wrapper");
    const element = box?.querySelector(this.mainPriceSelector);
    const price = element ? this.parsePrice(element.textContent) : NaN;
    return price > 0 ? price : null;
  },

  // Velikost balení z popisku varianty: "150 ks" → { amount: 150, unit: "ks" }, "500 g" → { amount: 0.5, unit: "kg" },
  // "1,5 l" → { amount: 1.5, unit: "l" }, "50 cm" → { amount: 0.5, unit: "m" }; množství může být i za názvem
  // ("Sparkle 120 ks") a s násobky ("2× 60 ks" → 120 ks, "2 × 3 × 4 ks" → 24 ks, "2 balení po 60 ks" → 120 ks);
  // null = není množství (barva…) ani rozměry ("20 × 30 × 40 cm" není délka 12 m). Tisíce s mezerou ("1 500 g"),
  // anglicky "pcs" / "pc". Popisek je text stránky – zkrácený (clipProductName), dlouhý cizí text by vzor zdržel
  parseVariantSize(text) {
    const match = this.clipProductName(text).match(
      /(?:^|[^\p{L}\d.,])(?:(\d+)\s*(?:balení|balenia|balenie|bal\.)\s+po\s+)?((?:\d+\s*[x×]\s*)+)?(?<![\d.,])(\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?!\d)|\d+(?:[.,]\d+)?)\s*(ks|db|pcs|pc|kg|g|ml|l|mm|cm|m)(?![\p{L}\d²])/iu
    );
    if (!match) return null;
    const unit = match[4].toLowerCase();
    if (match[2] && ["mm", "cm", "m"].includes(unit)) return null;
    const factors = [match[1], ...(match[2] || "").split(/[x×]/i)].map((part) => parseInt(part, 10)).filter((value) => value > 0);
    const amount = factors.reduce((total, factor) => total * factor, this.readNumber(match[3], { groups: false }));
    if (!(amount > 0)) return null;
    if (unit === "g") return { amount: amount / 1000, unit: "kg" };
    if (unit === "ml") return { amount: amount / 1000, unit: "l" };
    if (unit === "cm") return { amount: amount / 100, unit: "m" };
    if (unit === "mm") return { amount: amount / 1000, unit: "m" };
    return { amount, unit: ["db", "pcs", "pc"].includes(unit) ? "ks" : unit };
  },

  // Rozdíl ceny ve výběru varianty: "+ 105,-" → 105, "- 72,-" / "– 72,-" → -72 (znaménko jen na začátku – „,-“ je
  // konec ceny)
  parsePriceDifference(text) {
    const value = this.readNumber(String(text || ""), { signed: true });
    return Number.isFinite(value) ? value : 0;
  },

  // Stejný produkt v jiném stavu – přepínač Nový / Rozbalený / Zánovní na detailu (každý stav je samostatný produkt).
  // { current, prices: { new, unpacked, used } } – ceny jednotlivých stavů z přepínače (bez členských slev, srovnávat
  // jen mezi sebou); null = přepínač není nebo nejde poznat aktuální stav
  conditionPatterns: {
    new: /^(nov|új|new)/i,
    unpacked: /^(rozbal|kibont|bontott|unpack|open)/i,
    used: /^(zánov|újszerű|használt|like new|used)/i,
  },

  getDocumentConditions(doc, url = "") {
    // Živá stránka má data-testid, HTML ze serveru (stahování seznamu) jen třídy
    const buttons = [...doc.querySelectorAll('[data-testid="component-detailVariants"] button, .component.detailVariants button')]
      .map((button) => {
        const label = button.querySelector("div[aria-label]");
        const text = label?.firstChild?.textContent.trim() || "";
        const condition = Object.keys(this.conditionPatterns).find((key) => this.conditionPatterns[key].test(text));
        const price = this.parsePrice(label?.nextElementSibling?.textContent || "");
        return condition && price > 0 ? { button, condition, price } : null;
      })
      .filter(Boolean);
    if (buttons.length < 2) return null;

    // Zvolený stav má jednu třídu navíc (název třídy je generovaný); záloha podle adresy (-levne- / -sleva-)
    const classCounts = buttons.map(({ button }) => button.classList.length);
    const most = Math.max(...classCounts);
    const marked = classCounts.filter((count) => count === most).length === 1 ? buttons[classCounts.indexOf(most)] : null;
    const fromUrl = /-levne-d\d+\.htm/i.test(url) ? "unpacked" : /-sleva-d\d+\.htm/i.test(url) ? "used" : null;
    const current = marked?.condition || fromUrl || (buttons.some(({ condition }) => condition === "new") ? "new" : null);
    if (!current) return null;

    const prices = {};
    buttons.forEach(({ condition, price }) => (prices[condition] = price));
    return prices[current] ? { current, prices } : null;
  },

  // Ceny jiných stavů ve správném tvaru – zápis z detailu produktu (AlzaStore setPageMeta) nesmí do záznamu ceny
  // dostat nic jiného než { current, prices: { new, unpacked, used } } s kladnými cenami; null = nejsou / neplatné
  sanitizeConditions(value) {
    const known = Object.keys(this.conditionPatterns);
    if (!value || typeof value !== "object" || !known.includes(value.current) || !value.prices || typeof value.prices !== "object") return null;
    const prices = Object.fromEntries(known.filter((key) => Number.isFinite(value.prices[key]) && value.prices[key] > 0).map((key) => [key, value.prices[key]]));
    return prices[value.current] && Object.keys(prices).length > 1 ? { current: value.current, prices } : null;
  },

  // Co se z načtené stránky produktu (shared/product-page.js) zapisuje do záznamu ceny: ceny a metaúdaje bez historie.
  // Počet kusů, který detail tentokrát nemá, zůstane původní; množstevní slevy a ceny jiných stavů se přepíšou vždy
  // (null je smaže). Sdílí stránka seznamu i kontrola na pozadí – kontrola dřív zapsala jen ceny a čas, takže cena
  // jiného stavu zůstala v čerstvě vypadajícím záznamu stará (košík: „Levněji rozbalený: 69 056 Kč“ při 72 690 Kč)
  getPageRecordInput(page) {
    return {
      ...page.prices,
      ...(page.packCount && { packCount: page.packCount }),
      ...(Number.isInteger(page.vatRate) && { vatRate: page.vatRate }),
      quantityTiers: page.quantityTiers ?? null,
      conditions: page.conditions ?? null,
    };
  },

  // Levnější stavy proti aktuálnímu: [{ condition, price, diff, percent }] od nejlevnějšího; prázdné = žádný.
  // ownPrice = nejnižší cena, kterou za tento produkt zaplatíte (i s AlzaPlus+, benefitem, kódem) – nový kus
  // s ní bývá levnější než rozbalený nebo zánovní; bez ní se srovná cena z přepínače
  getCheaperConditions(conditions, ownPrice = null) {
    if (!conditions?.prices) return [];
    const own = ownPrice > 0 ? ownPrice : conditions.prices[conditions.current];
    if (!(own > 0)) return [];
    return Object.entries(conditions.prices)
      .filter(([condition, price]) => condition !== conditions.current && price < own)
      .map(([condition, price]) => ({ condition, price, diff: own - price, percent: Math.round(((own - price) / own) * 100) }))
      .sort((a, b) => a.price - b.price);
  },

  // Množstevní slevy „Kup víc, zaplať míň“ ze stránky produktu: [[od, do, cena za kus], …] vzestupně, poslední
  // stupeň má „do“ 100000 (= a více). Tabulka je ve stránce i bez rozkliknutí. null = produkt je nemá
  getDocumentQuantityTiers(doc) {
    const tiers = [...doc.querySelectorAll(".quantityRepeater .row[data-cntfrom]")]
      .map((row) => [parseInt(row.dataset.cntfrom, 10), parseInt(row.dataset.cntto, 10), this.parsePrice(row.querySelector(".colValue")?.textContent || "")])
      .sort((a, b) => a[0] - b[0]);
    return this.getQuantityTiers({ quantityTiers: tiers });
  },

  // Počet kusů v balení ze stránky produktu: parametr "Počet kusů: 360 ks", jinak popis "360 ks v balení -
  // 3,50 Kč/1 ks" ověřený cenami. null = produkt se neprodává po kusech (nebo to nepoznáme)
  getDocumentPackCount(doc, prices) {
    for (const label of doc.querySelectorAll(".typeName")) {
      if (!/počet\s+kus|darabszám/i.test(label.textContent)) continue;
      const value = label.parentElement?.nextElementSibling?.textContent.replace(/\s+/g, " ").trim() || "";
      const match = value.match(/^(\d[\d ]*)\s*(?:ks|db|pcs|pc)$/i);
      const count = match ? parseInt(match[1].replace(/\D/g, ""), 10) : NaN;
      if (count > 0) return count;
    }

    // Popisek zkrácený (parseTextMaxLength); cena za kus i anglicky ("1,299.50 Kč/pc" – čtení čísla parseUnitPrice)
    const description = (doc.querySelector(".nameextc")?.textContent || "").slice(0, this.parseTextMaxLength).replace(/\s+/g, " ");
    const unitMatch = description.match(/(?<![\d.,])(\d+(?:[.,]\d+)*)\s*(\S+)\/\s*1?\s*(ks|db|pcs|pc)(?!\p{L})/u);
    const unitPrice = unitMatch && this.parseUnitPrice(`${unitMatch[1]} ${unitMatch[2]}/${unitMatch[3]}`);
    const values = this.getPriceEntries(prices || {}).map(({ price }) => price);
    if (!unitPrice || values.length === 0) return null;
    return this.getPackCount([description], unitPrice, Math.min(...values), Math.max(...values));
  },
};

globalThis.AlzaCore = AlzaCore;
AlzaCore.installErrorLog();
