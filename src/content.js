// Content script: ceny, historie a hlídání cen v nákupních seznamech a na detailu produktu Alzy.
// Základ objektu AlzaPriceTracker (nastavení, stav, načítání seznamu, zobrazení cen); další části
// v src/content/ se k němu přidají přes Object.assign, spustí ho content/start.js
const AlzaPriceTracker = {
  config: {
    targetUrlPattern: /https:\/\/www\.(alza\.cz|alza\.sk|alza\.hu)\/Order1\.htm(\?.*)?/,
    cacheValidityMs: 15 * 60 * 1000, // 15 minut
    batchSize: 3,
    failedBatchRetryDelay: 2000, // Zpoždění před opětovným pokusem o načtení dávky
    maxBatchRetryAttempts: 3, // Maximální počet pokusů o načtení celé dávky
    // Barvy čar v grafu historie (odpovídají barvám boxů v css/main.css)
    historyTypes: {
      original: "#e53935",
      blackfriday: "#212121",
      special: "#0094e7",
      benefit: "#5b7fb5",
      b2b: "#2fa585",
      applus: "#f29400",
      discount: "#d4a900",
      cashback: "#2e7d32",
      scrappage: "#689700",
    },
    // Barvy dostupnosti podle Alzy (skladem zelená, na cestě modrá, nedostupné i na objednávku oranžová);
    // prodej skončil = šedá, produkt "zamrzne" bez cen
    historyAvailabilityColors: {
      in: "#5cb82e",
      order: "#f26b1d",
      expected: "#0094e7",
      out: "#f26b1d",
      ended: "#9e9e9e",
      other: "#cfcfcf",
    },
    // Zvoneček v záložce seznamu (::after) – musí odpovídat .alza-price-tracker-watch-tab v css/main.css
    watchBell: { right: 8, size: 18, tolerance: 3 },
    // Po přepnutí záložky Alza změní adresu hned, položky nového seznamu vykreslí až po ~300 ms – tak dlouho
    // nejvýš čekat, než se položky na stránce vymění (jinak by se položky starého seznamu přiřadily novému)
    listSwitchTimeoutMs: 3000,
    historyMilestoneColors: {
      min: "#2e7d32",
      max: "#8e24aa",
      target: "#ef6c00",
    },
    // Hodnocení aktuální ceny vůči obvyklé (AlzaCore.getPriceVerdict)
    verdictColors: {
      lowest: "#2e7d32",
      good: "#2e7d32",
      usual: "#757575",
      high: "#c62828",
    },
  },

  // Překlady (cz/sk/hu) – společné texty z AlzaCore + texty stránky
  translations: AlzaPriceTrackerTexts, // content/texts.js
  state: {
    currencySymbol: null,
    locale: null,
    language: null, // Jazyk domény – podle něj se čte stránka Alzy (dostupnost…)
    uiLanguage: null, // Jazyk zobrazených textů (AlzaCore.getDisplayLanguage – volba v nastavení, jinak jazyk domény)
    saveBrowsing: false, // Volba „Ukládat ceny z procházení“ – detail se pak zapíše i u nehlídaného produktu
    listId: null,
    listSignature: null, // Položky naposledy zpracovaného seznamu (rememberListState)
    loadedListName: null, // Jeho vybraná záložka
    listSwitchWait: null, // Zrušení čekání na položky po přepnutí záložky (loadList)
    missingPricesIntervalId: null,
    // Upozornění o průběhu načítání cen (content/notices.js); cheaper / pricier = zlevněné a zdražené v tomto kole
    loading: {
      isLoading: false,
      itemsToLoad: 0,
      itemsLoaded: 0,
      cheaper: 0,
      pricier: 0,
      doneTimer: null,
    },
    priceRecords: new Map(), // Záznamy cen (klíč produktu → záznam) načtené pro stránku; obnovuje storage.onChanged
    urlObserver: null, // Jediný observer pro sledování změn URL
    itemsObserver: null, // Čekání na vykreslení položek seznamu
    emptyListTimer: null, // Kontrola opravdu prázdného seznamu (reloadPrices)
    inFlightItems: new WeakSet(), // Položky, pro které právě probíhá načítání (prevence duplicit)
    historyTriggers: new WeakSet(), // Prvky s listenerem pro otevření historie
    cashbackLinks: new WeakMap(), // Cena s cashbackem → { url, title } stránky akce pro kartu ceny (price-card.js)
    // Historie řádků seznamu a košíku pro zobrazení (history.js getDisplayHistories): klíč produktu → záznamy (null =
    // mezipaměť ještě neběží); historyReading = klíče, které se právě čtou, historyDirty = z nich ty, které se mezitím
    // změnily (storage.onChanged) – přečtené se pak do mezipaměti nezapíše; historyBatch = čtení čekající na konec průchodu
    historyCache: null,
    historyReading: null,
    historyDirty: null,
    historyBatch: null,
    noPriceUrls: new Set(), // Neprodávané produkty – prázdná cena u nich není chybějící cena k dotažení
    savedRecords: new Map(), // Právě uložené záznamy (productUrl → record) pro zobrazení bez dalšího čtení storage
    watchMarkerFocus: null, // Zvoneček položky seznamu, na který uživatel klikl s fokusem klávesnice (watch.js)
    scheduledFrames: new Set(), // Úlohy naplánované na příští snímek (scheduleFrame)
    variantStats: null, // Výběr velikosti na detailu: { záhlaví výběru: ceny variant } přečtené z rozbalených nabídek
    quantityTotalResize: false, // Posluchač změny velikosti okna pro sloupec součtu už je
    cartWarningsReady: false, // Zachytávání vložení do košíku už je nastavené
    cartWarningBypass: false, // Uživatel v upozornění zvolil „Přesto vložit“ – další klik projde
    closeCartWarning: null, // Zavření otevřeného upozornění před vložením do košíku
    saveBlocked: null, // Důvod pozastavení ukládání (nepřihlášen, ceny bez DPH…) – platí do dalšího načtení seznamu
    grossNoticeShown: false, // Upozornění „Ceny AllyZap jsou s DPH“ (Alza ukazuje bez DPH) už se na stránce ukázalo
    grossPrices: null, // Detail v režimu bez DPH: { url, prices } – ceny stránky s DPH z API (loadGrossPrices)
    // Zobrazení bez DPH (Alza ukazuje ceny bez DPH – volba v účtu): netPrices = převádět uložené ceny při zobrazení;
    // sazba (procenta): vatRateContext = řádek, který se právě kreslí (withVatRate), dialogVatRate = otevřený dialog
    // historie, displayVatRate = produkt na detailu; jinak základní sazba domény (getDisplayVatRate)
    netPrices: false,
    vatRateContext: null,
    dialogVatRate: null,
    displayVatRate: null,
    updateCheckTimer: null, // Pravidelná kontrola, jestli se rozšíření neaktualizovalo (content/notices.js)
    watchLists: {}, // Hlídané seznamy (kopie alzaWatchLists) pro vykreslení zvonečků bez čtení storage
    // Zvoneček u položek seznamu (watch.js setupItemWatch): kopie alzaWatchProducts a alzaPurchases, volba
    // watchPurchases; watchIndex = hlídané seznamy podle čísla produktu (spočítaný z watchIndexSource)
    watchProducts: {},
    purchases: {},
    watchPurchases: true,
    itemWatchReady: false,
    watchVersion: 0, // Zvýší se po každé změně hlídání (seznamy, produkty, nákupy, volba) – watch.js addMissingWatchMarkers
    watchMarkerRows: new WeakMap(), // Řádek → { signature, marker } naposledy vykresleného zvonečku (getWatchMarkerSignature)
    watchIndex: null,
    watchIndexSource: null,
    targets: {}, // Cílové ceny (kopie alzaTargets)
    itemData: new WeakMap(), // Položka seznamu → { url, priceMap, change, packCount, discountWarning, strikethroughWarning, verdict }
    listView: { filter: "all", sort: "default" }, // Filtr a řazení v liště nad seznamem
    toolbarElement: null,
    product: null, // Detail produktu: { url, name, image }
    productData: null, // Uložený záznam ceny ze seznamu (je-li)
    productPanelTimeout: null,
    productSaveProblem: null, // Důvod, proč se ceny z detailu neukládají (resolveSaveProblem); null = ukládají se
  },

  // === Selektory na jednom místě ===
  selectors: {
    listItem: '[data-testid="shoppingListItem"]', // wrapper položky
    productLink: '[data-testid="shoppingListItem_name"]', // odkaz na produkt
    image: '[data-testid="shoppingListItem_image"]', // obrázek
    priceContainer: '[data-testid="shoppingListItem_price"]', // hlavní cena
    availability: '[data-testid="shoppingListItem_availability"]', // dostupnost
    quantityInput: '[data-testid="slider/valueInput"]', // počet ks
    addToCartButton: '[data-testid="shoppingListItem_addToCartButton"]', // vložit položku do košíku
    buyAllButton: '[data-testid="shoppingListItem_buyAllButton"]', // přidat vše do košíku
    listTab: '[data-testid="shoppingListsTabs_item"], [data-testid="shoppingListsTabs_selectedItem"]', // záložka seznamu (i v menu "…")
    selectedListTab: '[data-testid="shoppingListsTabs_selectedItem"]',
    listTabName: '[data-testid="shoppingListsTabs_itemName"]',
    listTabCount: '[data-testid="shoppingListsTabs_itemCount"]', // "(11)" – počet položek seznamu
  },

  init() {
    // Content script se vkládá na všechny stránky Alzy (výpisy kategorií obsluhuje category.js) – tady
    // jen seznamy (Order1.htm) a detail produktu (*-d<číslo>.htm). Ostatní stránky nechat být
    const isListPage = this.config.targetUrlPattern.test(window.location.href);
    const isProductPage = !isListPage && Boolean(AlzaCore.getProductId(window.location.pathname + window.location.search)) && AlzaCore.isProductDocument(document);
    // Firefox po aktualizaci rozšíření vloží skript do otevřené stránky znovu – plovoucí prvky předchozí verze
    // (karta tooltipu, bublina množstevní slevy, upozornění u košíku, upozornění dole vlevo) by zůstaly viset bez posluchačů
    document
      .querySelectorAll(".alza-price-tracker-price-card, .alza-price-tracker-tiers-bubble, .alza-price-tracker-cart-warning, .alza-price-tracker-vouchers, .alza-price-tracker-notices")
      .forEach((element) => element.remove());
    // Na každé stránce Alzy (ne na stránce nastavení, která content script načítá kvůli dialogu historie): po aktualizaci
    // rozšíření upozornění s obnovením stránky (content/notices.js)
    if (AlzaCore.isAlzaUrl(window.location.href)) {
      this.setupUpdateNotice();
      this.setupExtraLook();
    }
    // Jinde (výpisy kategorií, vyhledávání, úvodní stránka) jen naše tooltipy – štítky ceny za kus a lišta
    // kategorie (category.js) mají nápovědu v title; místo systémového tooltipu karta jako na seznamu
    if (!isListPage && !isProductPage) {
      this.setupPriceCards();
      return;
    }

    if (!chrome?.storage?.local) {
      console.error("❌ Rozšíření nemůže být inicializováno - chrome.storage.local není dostupné");
      return;
    }

    // Firefox po aktualizaci rozšíření vloží skript do otevřené stránky znovu – prvky předchozí verze jsou mrtvé
    // (lišta, oznámení) a dostupnost by měla starý příznak, takže by se k ní historie znovu nepřipojila
    document.querySelectorAll(".alza-price-tracker-toolbar:not(.alza-price-tracker-unit-toolbar)").forEach((element) => element.remove());
    document.querySelectorAll(".alza-price-tracker-history-trigger").forEach((element) => element.classList.remove("alza-price-tracker-history-trigger"));

    const { currency, locale, lang } = AlzaCore.domains[this.getAlzaDomain()];
    this.state.currencySymbol = currency;
    this.state.locale = locale;
    this.state.language = lang;
    this.state.uiLanguage = lang;

    // Jazyk textů z nastavení ještě před prvním vykreslením
    AlzaCore.getSettings()
      .then((settings) => {
        this.state.uiLanguage = AlzaCore.getDisplayLanguage(settings, lang);
        this.state.saveBrowsing = settings.saveBrowsing;
      })
      .catch((error) => console.error("Error loading settings:", error))
      .then(() => this.loadVatMode(isProductPage))
      .catch((error) => console.error("AllyZap – režim DPH:", error))
      .finally(() => this.start(isListPage));
  },

  // AllyZap Extra na stránce Alzy: tmavá Alza (src/dark-alza.js – AllyZapDark) a barvy prvků AllyZap podle motivu
  // (proměnné --azx-* v css/main.css; výchozí motiv = původní barvy). Po změně nastavení hned i na otevřené stránce
  setupExtraLook() {
    const apply = (settings) => {
      globalThis.AllyZapDark?.set(AlzaExtra.darkAlzaOn(settings));
      const theme = AlzaExtra.getTheme(settings);
      const root = document.documentElement.style;
      const vars = theme.name === AlzaExtra.defaultTheme ? {} : { "--azx-text": theme.accent, "--azx-icon": theme.accent, "--azx-line": theme.line, "--azx-pill": theme.line };
      ["--azx-text", "--azx-icon", "--azx-line", "--azx-pill"].forEach((name) => (vars[name] ? root.setProperty(name, vars[name]) : root.removeProperty(name)));
    };
    // Rozpočty seznamů (lišta seznamu – updateListBudget) jen s Extra
    const budgetsKey = AlzaCore.storageKeys.listBudgets;
    const loadBudgets = async (settings) => {
      this.state.extraOn = AlzaExtra.isOn(settings);
      const { [budgetsKey]: budgets = {} } = await chrome.storage.local.get(budgetsKey);
      this.state.listBudgets = budgets;
      if (typeof this.scheduleListToolbar === "function") this.scheduleListToolbar();
    };
    AlzaCore.getSettings()
      .then((settings) => {
        apply(settings);
        return loadBudgets(settings);
      })
      .catch(() => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      const change = changes[AlzaCore.storageKeys.settings];
      if (change) apply({ ...AlzaCore.defaultSettings, ...change.newValue });
      if (change || changes[budgetsKey]) AlzaCore.getSettings().then(loadBudgets).catch(() => {});
    });
    // Tmavá Alza „podle vzhledu rozšíření“ s vzhledem podle systému: přepnutí systému / prohlížeče hned platí i tady
    window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener?.("change", () => AlzaCore.getSettings().then(apply).catch(() => {}));
  },

  start(isListPage) {
    try {
      this.setupMessageListener();
      this.setupTargets();
      this.logExtensionInfo();

      if (isListPage) {
        this.observePageChanges().catch((error) => console.error("Error observing page changes:", error));
        this.setupWatchBells();
        this.setupItemWatch();
        this.setupCartWarnings();
        this.setupPriceCards();
        this.setupBasketCodes();
        this.setupBasketInsights();
        this.setupBasketVouchers();
        this.watchPriceRecords();
        this.removeLegacyPriceChanges().catch((error) => console.error("Error removing legacy keys:", error));
      } else {
        this.setupProductPage().catch((error) => console.error("Error setting up product page:", error));
        this.setupPriceCards(); // Tooltipy karty na detailu (dlaždice, srovnávače, hlídání)
      }
    } catch (error) {
      console.error("Chyba při inicializaci:", error);
    }
  },

  // Pomocná metoda pro překlady s parametry
  translate(key, ...params) {
    return AlzaCore.translateFrom(this.translations, this.state.uiLanguage || this.state.language || "cz", key, params);
  },

  // Položky otevřeného seznamu jako text adres produktů – pozná, že se po přepnutí seznamu vyměnily
  getListSignature() {
    return [...document.querySelectorAll(this.selectors.listItem)].map((item) => item.querySelector(this.selectors.productLink)?.href || "").join("\n");
  },

  // Naposledy zpracovaný seznam (položky + záložka) – loadList podle něj pozná přepnutí na jiný seznam
  rememberListState() {
    this.state.listSignature = this.getListSignature();
    this.state.loadedListName = this.getSelectedListName();
  },

  getAlzaDomain() {
    return AlzaCore.getDomainKey(window.location.hostname);
  },

  async observePageChanges() {
    let lastUrl = window.location.href;

    // Přepnutí záložky: Alza mění adresu a položky v různém pořadí (adresa někdy hned, položky až po ~300 ms,
    // jindy obojí najednou). Položky ID seznamu nenesou – nový seznam se pozná podle toho, že jsou na stránce
    // jiné položky než v naposledy zpracovaném seznamu. Do té doby čekat; když se nevymění (stejný seznam,
    // nebo už se vyměnily dřív, než se změnila adresa), ceny zobrazit, ale hlídaný seznam nepřepisovat –
    // položky starého seznamu by se uložily pod nový listId. Nové načtení stránky adresu vždy odpovídá
    const loadList = (switched = false) => {
      // Jiný seznam (i přes záložku Košík) = filtr v liště zpět na „Vše“ – filtr patří k jednomu seznamu, řazení zůstává
      const viewKey = window.location.search;
      if (this.state.listViewKey !== undefined && this.state.listViewKey !== viewKey) this.state.listView.filter = "all";
      this.state.listViewKey = viewKey;
      if (!window.location.href.includes("Order1.htm?listId=")) return;
      const listId = new URLSearchParams(window.location.search).get("listId") || "Neznámé ID";
      this.state.listId = listId;
      this.state.listSwitchWait?.();

      const load = (syncWatched) => {
        this.state.listSwitchWait = null;
        if (this.state.listId !== listId) return;
        this.reloadPrices(listId, { syncWatched }).catch((error) => console.error("Error reloading prices:", error));
        // Po načtení hlavních cen nastavit pozorovatele pro detekci chybějících cen
        setTimeout(() => this.setupMissingPricesObserver(), 3000);
      };
      const previous = this.state.listSignature;
      if (!switched || this.getListSignature() !== previous) {
        load(true);
        return;
      }

      const waitObserver = AlzaCore.createObserver(() => {
        if (this.getListSignature() !== previous) finish(true);
      });
      const timer = setTimeout(() => finish(false), this.config.listSwitchTimeoutMs);
      const stop = () => {
        waitObserver.disconnect();
        clearTimeout(timer);
      };
      const finish = (changed) => {
        stop();
        load(changed);
      };
      this.state.listSwitchWait = stop; // Další přepnutí čekání zruší
      waitObserver.observe(document.body, { childList: true, subtree: true });
    };

    loadList();

    // Observer pro změny URL stačí jeden
    if (this.state.urlObserver) return;

    // Vlastní vykreslení (ceny, lišta) observer nespouští – reaguje jen na změny Alzy
    const observer = AlzaCore.createObserver(() => {
      // Lištu nad seznamem mohl React při překreslení odstranit
      if (this.state.toolbarElement) this.scheduleListToolbar();
      this.scheduleRestorePrices();

      if (window.location.href !== lastUrl) {
        lastUrl = window.location.href;
        loadList(true);
        return;
      }
      // Odebrání / přidání položky ve stejném seznamu – zapamatované položky obnovit (při přepnutí záložky se mění
      // i vybraná záložka, takže položky nového seznamu se sem nedostanou). Čtení všech položek a záložky jednou
      // za snímek, ne po každé dávce změn DOM; mezitím změněná adresa patří loadList
      const url = lastUrl;
      this.scheduleFrame("listSignature", () => {
        if (window.location.href !== url || this.state.listSwitchWait || !this.state.loadedListName) return;
        if (this.getSelectedListName() === this.state.loadedListName) this.state.listSignature = this.getListSignature();
      });
    }, { ignoreOwn: true });

    observer.observe(document.body, { childList: true, subtree: true });
    this.state.urlObserver = observer;
  },

  setupMissingPricesObserver() {
    // Zrušit případnou předchozí kontrolu, aby neběželo více intervalů současně
    if (this.state.missingPricesIntervalId) {
      clearInterval(this.state.missingPricesIntervalId);
      this.state.missingPricesIntervalId = null;
    }

    // Kontrola chybějících cen každých 5 sekund, dokud nejsou všechny načteny
    const checkInterval = 5000; // 5 sekund
    const maxChecks = 5; // Maximální počet kontrol (celkově 25 sekund)
    let checkCount = 0;

    const checkAndLoadMissingPrices = () => {
      checkCount++;

      // Najít všechny produkty bez zobrazených cen
      const items = document.querySelectorAll(this.selectors.listItem);
      const missingPriceItems = Array.from(items).filter((item) => {
        if (this.state.inFlightItems.has(item)) return false; // už se načítá
        if (this.state.noPriceUrls.has(item.querySelector(this.selectors.productLink)?.href)) return false;
        const priceContainer = item.querySelector(this.selectors.priceContainer);
        return priceContainer && priceContainer.textContent.trim() === "";
      });

      if (missingPriceItems.length === 0) {
        return true; // Všechno načteno
      }

      if (checkCount > maxChecks) {
        return true; // Ukončit i když nejsou všechny načteny
      }

      // Připravit seznam produktů pro opětovné načtení
      const productsToFetch = missingPriceItems
        .map((item) => {
          const productLink = item.querySelector(this.selectors.productLink);
          return {
            productUrl: productLink ? productLink.href : null,
            item,
          };
        })
        .filter((product) => product.productUrl);

      if (productsToFetch.length > 0) {
        this.batchFetchPrices(productsToFetch, this.state.listId).catch((error) => console.error("Error fetching missing prices:", error));
      }

      return false; // Ještě nejsou všechny načteny
    };

    // Okamžitá první kontrola
    const allLoaded = checkAndLoadMissingPrices();

    // Pokud nejsou všechny načteny, nastavit interval
    if (!allLoaded) {
      const intervalId = setInterval(() => {
        const allLoaded = checkAndLoadMissingPrices();
        if (allLoaded) {
          clearInterval(intervalId);
        }
      }, checkInterval);

      // Uložit ID intervalu pro případné ruční vyčištění
      this.state.missingPricesIntervalId = intervalId;
    }
  },

  // Metoda pro přidání spinneru k položce - varianta B (hned za cenou)
  addSpinnerToItem(itemElement) {
    // Přidat třídu pro indikaci načítání
    itemElement.classList.add("alza-price-tracker-loading-item");

    // Najít samotný element s cenou
    const priceContainer = itemElement.querySelector(this.selectors.priceContainer);
    if (!priceContainer) return;

    // Zabránit duplicitám – pokud už je hned za cenou spinner, nic nedělej
    if (priceContainer.querySelector(".alza-price-tracker-spinner-container")) return;

    // Vytvořit spinner container
    const spinnerContainer = document.createElement("div");
    spinnerContainer.className = "alza-price-tracker-spinner-container";

    // Vytvořit spinner
    const spinner = document.createElement("div");
    spinner.className = "alza-price-tracker-spinner";
    spinnerContainer.appendChild(spinner);

    // Připojit spinner přímo ZA cenu
    // Ukotvit spinner k ceně tak, aby neovlivnil layout (absolutní pozice vůči ceně)
    priceContainer.style.position = "relative";
    // pro jistotu vytvořit inline kontext – bez změny šířky řádku
    if (getComputedStyle(priceContainer).display === "inline") {
      priceContainer.style.display = "inline-block";
    }
    priceContainer.appendChild(spinnerContainer);
  },

  removeSpinnerFromItem(itemElement) {
    // Odstranit třídu indikace načítání
    itemElement.classList.remove("alza-price-tracker-loading-item");

    // Najít a odstranit spinner (kdekoliv v položce)
    const spinnerContainer = itemElement.querySelector(
      `${this.selectors.priceContainer} .alza-price-tracker-spinner-container`
    );
    if (spinnerContainer) spinnerContainer.remove();
  },

  // syncWatched = false: položky na stránce nemusí patřit seznamu listId (loadList) – hlídaný seznam nepřepisovat
  async reloadPrices(listId, { syncWatched = true } = {}) {
    this.unblockSaving();

    const items = document.querySelectorAll(this.selectors.listItem);

    // Čekání na položky předchozího seznamu zrušit – jinak by se při přepínání prázdných seznamů
    // observery hromadily a po vykreslení položek zpracovaly seznam vícekrát
    this.state.itemsObserver?.disconnect();
    this.state.itemsObserver = null;
    clearTimeout(this.state.emptyListTimer);

    if (items.length > 0) {
      this.processItems(items, listId, syncWatched);
    } else {
      const observer = AlzaCore.createObserver((mutations, obs) => {
        const updatedItems = document.querySelectorAll(this.selectors.listItem);
        if (updatedItems.length > 0) {
          obs.disconnect();
          this.state.itemsObserver = null;
          this.processItems(updatedItems, listId, syncWatched);
        }
      });

      observer.observe(document.body, { childList: true, subtree: true });
      this.state.itemsObserver = observer;
      // Seznam, ze kterého uživatel odebral všechno: po ustálení stránky stále bez položek a záložka ukazuje „(0)“ –
      // hlídaný seznam se vyprázdní (jinak by se dál hlídaly produkty, které v něm už nejsou). Jen přihlášenému
      // a když se vybraná záložka jmenuje jako hlídaný seznam (syncWatchedList → isOwnEmptyList) – adresa s listId
      // hlídaného seznamu může ukazovat cizí prázdnou záložku
      if (syncWatched) {
        this.state.emptyListTimer = setTimeout(() => {
          if (this.state.itemsObserver !== observer || document.querySelectorAll(this.selectors.listItem).length > 0) return;
          if (this.getSelectedListCount() !== 0) return;
          this.syncWatchedList(listId, { allowEmpty: true }).catch((error) => console.error("Error syncing watched list:", error));
        }, AlzaCore.emptyListSettleMs);
      }
    }
  },

  processItems(items, listId, syncWatched = true) {
    this.rememberListState();
    if (syncWatched) this.syncWatchedList(listId).catch((error) => console.error("Error syncing watched list:", error));
    this.markListSeen(items);

    const urls = [...items].map((item) => item.querySelector(this.selectors.productLink)?.href).filter(Boolean);
    this.getPriceRecords(urls).then((storedPrices) => {
      let productsToFetch = [];

      items.forEach((item) => {
        const productUrl = item.querySelector(this.selectors.productLink)?.href;
        if (!productUrl) return;
        const productData = storedPrices[productUrl];

        // Čerstvý záznam (mladší než 15 minut) se zobrazí bez stahování; neprodávaný produkt nemá co zobrazit
        // Čas v budoucnosti (posunuté hodiny) za čerstvý nepovažovat – produkt by se už nikdy nestáhl
        const age = Date.now() - productData?.lastUpdated;
        if (productData && age >= 0 && age < this.config.cacheValidityMs) {
          if (AlzaCore.getPriceEntries(productData).length > 0) {
            this.displayAllPrices(item, null, productData, productUrl);
          } else {
            this.state.noPriceUrls.add(productUrl);
            this.removeSpinnerFromItem(item);
          }
          return;
        }

        // Ceny jsou staré nebo chybí - načíst nové
        productsToFetch.push({ productUrl, item });
        this.addSpinnerToItem(item);
      });

      // Zkrácení textů dostupnosti + klik na historii i u položek, které se nezobrazí přes displayAllPrices
      this.scheduleAvailabilityText();

      if (productsToFetch.length > 0) {
        // Zobrazit notifikaci o načítání
        this.showLoadingNotification(productsToFetch.length, 0);
        this.batchFetchPrices(productsToFetch, listId).catch((error) => console.error("Error fetching prices:", error));
      }
    }).catch((error) => console.error("Error processing list items:", error));
  },

  // Helper method for updating loading notification
  updateLoadingNotification() {
    if (this.state.loading.isLoading) {
      this.state.loading.itemsLoaded++;
      this.showLoadingNotification(this.state.loading.itemsToLoad, this.state.loading.itemsLoaded);

      // Pokud jsou všechny položky načteny, skrýt notifikaci
      if (this.state.loading.itemsLoaded >= this.state.loading.itemsToLoad) {
        setTimeout(() => this.hideLoadingNotification(), 1000);
      }
    }
  },

  // Stažení a rozbor stránky produktu ve službě na pozadí (shared/product-page.js – v Chromu offscreen dokument):
  // HTML se neparsuje na hlavním vlákně Alzy, má timeout a cookies se pošlou jen Alze (i po přesměrování).
  // Vrací výsledek fetchProductPage; přechodnou chybu (síť, timeout, 429, 5xx) vyhodí – kolo stahování ji
  // zopakuje (retryFailedProducts). Trvalou (404, přesměrování mimo Alzu, není detail) vrátí { ok: false }
  async fetchProductPage(url) {
    const result = await chrome.runtime.sendMessage({ action: "fetchProductPage", url });
    if (!result) throw new Error("Služba na pozadí neodpověděla");
    if (!result.ok && AlzaCore.isRetryableFetchError(result)) throw new Error(result.error);
    return result;
  },

  // Stránka produktu v režimu bez DPH (volba v účtu Alzy) → ceny s DPH z API Alzy (AlzaCore.fetchGrossPrices; mění
  // page). Povedlo se: problém zmizí a ceny se uloží jako vždy s DPH. Nepovedlo se u domény, kde to umíme (jen
  // tento produkt nesedí nebo API neodpovědělo): produkt se přeskočí bez pozastavení celého seznamu. SK a HU
  // (zatím neověřené) zůstávají u pozastavení s upozorněním na volbu bez DPH
  async applyGrossPrices(page) {
    const domainKey = this.getAlzaDomain();
    if (!AlzaCore.grossPriceApi[domainKey]) return;
    const gross = await AlzaCore.fetchGrossPrices({ ...page.grossSource, prices: page.prices, conditions: page.conditions, quantityTiers: page.quantityTiers }, domainKey);
    if (!gross) {
      page.saveProblem = "grossPriceFailed";
      return;
    }
    Object.assign(page, gross, { saveProblem: null });
    this.showGrossPricesNotice();
  },

  // Stažení stránky produktu, ceny, uložení a zobrazení. Přechodná chyba se vyhodí (opakuje ji kolo stahování)
  async fetchOriginalPrice(productUrl, itemElement, listId) {
    // Ukládání je pozastavené – další produkty už zbytečně nestahovat
    if (this.state.saveBlocked) {
      this.removeSpinnerFromItem(itemElement);
      return { skipped: true };
    }

    let page;
    try {
      page = await this.fetchProductPage(productUrl);
    } catch (error) {
      this.removeSpinnerFromItem(itemElement);
      throw error;
    }
    if (!page.ok || !page.isProduct) {
      // Trvalá chyba – opakování nepomůže (404, přihlášení / captcha místo detailu…)
      console.warn(`AllyZap – produkt nejde načíst (${page.error || "není detail produktu"}): ${productUrl}`);
      this.state.noPriceUrls.add(productUrl); // Doplňování chybějících cen by ho jinak stahovalo znovu každých pár sekund
      this.removeSpinnerFromItem(itemElement);
      this.updateLoadingNotification();
      return { skipped: true };
    }

    // Režim stránky (s DPH / bez DPH – volba v účtu Alzy) podle staženého detailu: zobrazení v řádcích
    if (page.saveProblem === "notifyProblemWithoutVat") this.setNetPrices(false);
    else if (!page.saveProblem && AlzaCore.getPriceEntries(page.prices || {}).length > 0) this.setNetPrices(true);
    // Ceny bez DPH: ceny s DPH z API – jinak nic neukládat (rozbilo by to historii i min/max)
    if (page.saveProblem === "notifyProblemWithoutVat") await this.applyGrossPrices(page);
    // Bez přihlášení nebo s cenami bez DPH nic neukládat – rozbilo by to historii i min/max
    page.saveProblem = await AlzaCore.resolveSaveProblem(page.saveProblem, page.vatSignMissing, page.prices, this.getAlzaDomain(), productUrl);
    if (page.saveProblem) {
      // Ceny s DPH k tomuto produktu nejdou zjistit – jen přeskočit, ostatní produkty se načtou
      // (doplňování chybějících cen by ho jinak stahovalo znovu každých pár sekund)
      if (page.saveProblem === "grossPriceFailed") {
        console.warn(`AllyZap – ceny s DPH nejdou zjistit, produkt se neuloží: ${productUrl}`);
        this.state.noPriceUrls.add(productUrl);
      } else this.blockSaving(page.saveProblem);
      this.removeSpinnerFromItem(itemElement);
      return { skipped: true };
    }

    const { prices, name } = page;
    // Dostupnost z řádku jen když v něm je pořád tentýž produkt (stahování trvá, React mezitím mohl řádek použít
    // pro jiný) – null = beze změny
    const availability = itemElement.querySelector(this.selectors.productLink)?.href === productUrl ? this.getAvailabilityCode(itemElement) : null;
    const recordHistory = (snapshot, oldPrices) =>
      this.recordPriceHistory(productUrl, snapshot, availability, oldPrices?.[productUrl], name).catch((error) =>
        console.error(`Error saving price history for ${productUrl}:`, error)
      );

    // Produkt se neprodává – uložit prázdný záznam a pokračovat bez chyby. Příznak noPrice nastaví lastUpdated,
    // takže se produkt 15 minut znovu nestahuje. Množstevní slevy a ceny jiných stavů se smažou (null) – v záznamu
    // s novým časem by jinak zůstaly staré (položka ještě v košíku by dál nabízela „Levněji rozbalený“)
    if (AlzaCore.getPriceEntries(prices || {}).length === 0) {
      this.removeSpinnerFromItem(itemElement);
      this.state.noPriceUrls.add(productUrl);
      const oldPrices = await this.savePricesToStorage({ [productUrl]: { noPrice: true, quantityTiers: null, conditions: null } }, listId);
      recordHistory({}, oldPrices);
      this.state.savedRecords.delete(productUrl);
      this.updateLoadingNotification();
      return { noPrice: true };
    }

    // Počet kusů, množstevní slevy a ceny jiných stavů se ukládají jako metaúdaje záznamu (bez historie) – stejně
    // jako při kontrole na pozadí (AlzaCore.getPageRecordInput)
    let savedRecord;
    try {
      const oldPrices = await this.savePricesToStorage({ [productUrl]: AlzaCore.getPageRecordInput(page) }, listId);
      recordHistory(prices, oldPrices);
      this.countLoadingChange(oldPrices?.[productUrl], prices); // Souhrn po načtení: zlevněno / zdraženo
      savedRecord = this.state.savedRecords.get(productUrl) || null;
      this.state.savedRecords.delete(productUrl);
    } catch (error) {
      this.removeSpinnerFromItem(itemElement);
      throw error;
    }

    this.state.noPriceUrls.delete(productUrl);
    // Zobrazit s právě uloženým záznamem – bez dalšího čtení storage
    await this.displayAllPrices(itemElement, AlzaCore.getPriceEntries(prices), savedRecord, productUrl);
    this.removeSpinnerFromItem(itemElement);
    this.updateLoadingNotification();
    return prices;
  },

  // Pool s pevným počtem souběžných úloh – další úloha startuje hned, jak se uvolní místo
  // (dříve se čekalo na dokončení celé trojice, tj. na nejpomalejší request)
  async runWithConcurrency(items, limit, worker) {
    let index = 0;
    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (index < items.length) {
        const current = items[index++];
        try {
          await worker(current);
        } catch (error) {
          console.error("Unexpected worker error:", error);
        }
      }
    });
    await Promise.all(runners);
  },

  // Jedno kolo stahování; vrací produkty, které selhaly (fetchOriginalPrice při úspěchu vždy resolvne
  // – i u přeskočeného nebo neprodávaného produktu)
  async fetchRound(products, listId, errorLabel) {
    const failedProducts = [];
    await this.runWithConcurrency(products, this.config.batchSize, (element) =>
      this.fetchOriginalPrice(element.productUrl, element.item, listId).catch((error) => {
        console.error(`${errorLabel} ${element.productUrl}:`, error);
        failedProducts.push(element);
      })
    );
    return failedProducts;
  },

  // Helper for retrying failed products
  async retryFailedProducts(failedProducts, listId) {
    if (failedProducts.length === 0) return [];

    await new Promise((resolve) => setTimeout(resolve, this.config.failedBatchRetryDelay));

    // Opakování neúspěšných produktů až třikrát s postupně se zvyšujícím zpožděním
    let remainingProducts = [...failedProducts];
    let retryAttempt = 1;
    const maxRetryAttempts = this.config.maxBatchRetryAttempts;

    while (remainingProducts.length > 0 && retryAttempt <= maxRetryAttempts) {
      remainingProducts = await this.fetchRound(remainingProducts, listId, `Retry ${retryAttempt} failed for`);
      retryAttempt++;

      // Pokud stále máme neúspěšné produkty a nejsme na posledním pokusu, počkáme před dalším pokusem
      if (remainingProducts.length > 0 && retryAttempt <= maxRetryAttempts) {
        // Exponenciální prodleva mezi pokusy celé dávky
        const nextDelay = this.config.failedBatchRetryDelay * 1.5 ** (retryAttempt - 1);
        await new Promise((resolve) => setTimeout(resolve, nextDelay));
      }
    }

    return remainingProducts;
  },

  // Produkty, které se nepodařilo načíst ani po opakování
  reportFailedProducts(failedProducts) {
    if (failedProducts.length > 0) {
      console.error(
        `Failed to load prices for ${failedProducts.length} products after all attempts:`,
        failedProducts.map((el) => el.productUrl)
      );

      // Odstranit spinnery ze zbývajících položek
      failedProducts.forEach(({ item }) => {
        this.removeSpinnerFromItem(item);
      });
    }
  },

  async batchFetchPrices(products, listId) {
    // Přeskočit položky, které se už načítají (např. kontrola chybějících cen nebo opakovaný reload)
    products = products.filter(({ item }) => !this.state.inFlightItems.has(item));
    if (products.length === 0) return;
    products.forEach(({ item }) => this.state.inFlightItems.add(item));

    let remainingProducts = [];
    try {
      // První kolo načítání
      const failedProducts = await this.fetchRound(products, listId, "Failed to fetch price for");

      // Druhé kolo - opakované načítání produktů, které selhaly
      remainingProducts = await this.retryFailedProducts(failedProducts, listId);
    } finally {
      products.forEach(({ item }) => this.state.inFlightItems.delete(item));
    }

    this.reportFailedProducts(remainingProducts);

    // Skrýt notifikaci po dokončení všech pokusů
    setTimeout(() => this.hideLoadingNotification(), 1000);
  },

  listingVatRecheckMs: 3000, // Druhý pokus poznat režim DPH z výpisu (loadVatMode) – boxy se dokreslují po načtení

  // Cena i s měnou domény ("1 299 Kč", "12,90 €") – stejné pravidlo jako služba na pozadí a popup. Uložené ceny jsou
  // s DPH; ukazuje-li Alza ceny bez DPH, i tahle bez DPH (rate = sazba produktu, viz getDisplayVatRate; false = cena
  // ze stránky, jak je – ta už je v režimu stránky)
  formatPrice(price, rate) {
    // bezpečnostní pojistka – pokud náhodou přijde nedefinovaná/nečíselná hodnota
    if (typeof price !== "number" || Number.isNaN(price)) return "";
    return AlzaCore.formatPrice(price, this.getAlzaDomain(), this.getDisplayVatRate(rate));
  },

  // === Ceny bez DPH v zobrazení ===
  // Volba „Zobrazovat ceny bez DPH“ v účtu Alzy: AllyZap ukládá ceny s DPH (historie se nemíchá), ukazuje je ale
  // jako Alza – bez DPH, sazbou produktu (záznam ceny vatRate). Sazba: výslovná (rate), řádek nebo dialog, který se
  // právě kreslí, produkt na detailu, nakonec základní sazba domény. null = ukázat, jak je (s DPH)
  getDisplayVatRate(rate) {
    if (!this.state.netPrices || rate === false) return null;
    if (typeof rate === "number") return rate;
    const context = this.state.vatRateContext ?? this.state.dialogVatRate ?? this.state.displayVatRate;
    return typeof context === "number" ? context : (AlzaCore.domains[this.getAlzaDomain()]?.vatRate ?? null);
  },

  // Uložená cena (s DPH) v režimu zobrazení – pro porovnání s cenou, kterou ukazuje stránka nebo náš prvek
  toDisplayPrice(price, rate) {
    return AlzaCore.toNetPrice(price, this.getDisplayVatRate(rate));
  },

  // Rozdíl dvou uložených cen (a − b) v režimu zobrazení – z ukázaných cen (AlzaCore.formatPriceDifference)
  formatPriceDifference(a, b, rate) {
    return AlzaCore.formatPriceDifference(a, b, this.getAlzaDomain(), this.getDisplayVatRate(rate));
  },

  // Cena zadaná uživatelem v režimu zobrazení (cílová cena) → s DPH k uložení
  fromDisplayPrice(value, rate) {
    return AlzaCore.toGrossPrice(value, this.getDisplayVatRate(rate), this.getAlzaDomain());
  },

  // Vykreslení řádku jednoho produktu jeho sazbou DPH (synchronní fn – formatPrice uvnitř ji použije)
  withVatRate(rate, fn) {
    const previous = this.state.vatRateContext;
    this.state.vatRateContext = Number.isInteger(rate) ? rate : null;
    try {
      return fn();
    } finally {
      this.state.vatRateContext = previous;
    }
  },

  // Cena ze stránky (košík) v režimu stránky → s DPH jako uložené ceny a historie (sazba produktu ze záznamu)
  pageToGrossPrice(value, record) {
    if (!this.state.netPrices || !(value > 0)) return value;
    return AlzaCore.toGrossPrice(value, AlzaCore.getRecordVatRate(record) ?? AlzaCore.domains[this.getAlzaDomain()]?.vatRate, this.getAlzaDomain());
  },

  // Režim zobrazení při startu: detail podle druhé ceny, výpis (kategorie, hledání) podle patiček boxů („s DPH 1 234,-“),
  // jinak podle posledního ověření DPH na doméně (nákupní seznam znak DPH nemá – zpřesní ho stažené detaily,
  // setNetPrices). Zjištěný režim se uloží – popup, nastavení a notifikace se jím řídí, přepnutí volby v účtu Alzy
  // se tak pozná na kterékoli stránce s cenami
  async loadVatMode(isProductPage) {
    const domainKey = this.getAlzaDomain();
    const withVat = isProductPage ? AlzaCore.getVatState(document) : AlzaCore.getListingVatState(document);
    if (withVat !== null) {
      this.state.netPrices = withVat === false;
      AlzaCore.recordVatCheck(domainKey, withVat).catch((error) => console.error("AllyZap – ověření DPH:", error));
      return;
    }
    // Výpis se ještě dokresluje – ještě jednou po chvíli (setNetPrices režim uloží a řádky případně překreslí)
    if (!isProductPage) setTimeout(() => this.setNetPrices(AlzaCore.getListingVatState(document)), this.listingVatRecheckMs);
    const key = AlzaCore.storageKeys.vatCheck;
    const { [key]: checks } = await chrome.storage.local.get(key);
    this.state.netPrices = checks?.[domainKey]?.withVat === false;
  },

  // Stažený detail v seznamu ukázal režim stránky (withVat) – změnil-li se, uložit a ceny v řádcích překreslit
  setNetPrices(withVat) {
    if (typeof withVat !== "boolean") return;
    AlzaCore.recordVatCheck(this.getAlzaDomain(), withVat).catch((error) => console.error("AllyZap – ověření DPH:", error));
    if (this.state.netPrices === !withVat) return;
    this.state.netPrices = !withVat;
    document.querySelectorAll(this.selectors.listItem).forEach((item) => {
      const url = item.querySelector(this.selectors.productLink)?.href;
      const record = url && this.state.priceRecords.get(this.getProductKey(url));
      if (record && !this.state.inFlightItems.has(item) && AlzaCore.getPriceEntries(record).length > 0) {
        this.displayAllPrices(item, null, record, url).catch((error) => console.error("Error displaying prices:", error));
      }
    });
  },

  // Čtení přímo; zápisy přes AlzaStore (jediný zapisovatel – služba na pozadí, souběžné záložky se nepřepíšou)
  getStorageData(keys) {
    return chrome.storage.local.get(keys);
  },

  // Uložení cen (AlzaCore.mergePriceRecord – min/max, šipka změny…). prices = { url: ceny + meta }.
  // Vrací { url: záznam před sloučením }; uložené záznamy jsou v state.savedRecords a v mezipaměti
  async savePricesToStorage(prices, listId) {
    const result = await AlzaStore.run({ type: "mergePrices", domain: this.getAlzaDomain(), records: prices, listId });
    const oldPrices = {};
    Object.entries(result).forEach(([url, { before, record }]) => {
      if (before) oldPrices[url] = before;
      this.state.savedRecords.set(url, record);
      this.state.priceRecords.set(this.getProductKey(url), record);
    });
    return oldPrices;
  },

  // Záznamy cen produktů { url: záznam } (bez záznamu chybí) – jedno čtení klíčů po produktech, do mezipaměti
  async getPriceRecords(urls) {
    const byKey = await AlzaStore.getPriceRecords(this.getAlzaDomain(), urls);
    Object.entries(byKey).forEach(([key, record]) => this.state.priceRecords.set(key, record));
    return Object.fromEntries(urls.map((url) => [url, byKey[this.getProductKey(url)]]).filter(([, record]) => record));
  },

  async getPriceRecord(url) {
    return (await this.getPriceRecords([url]))[url] || null;
  },

  // Mezipaměť záznamů cen podle změn ve storage (kontrola na pozadí, jiná záložka) – obnova přepsaných cen
  // pak nemusí číst storage při každé změně stránky
  watchPriceRecords() {
    const prefix = `${AlzaCore.storagePrefixes.price}${this.getAlzaDomain()}_`;
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      Object.entries(changes).forEach(([key, { newValue }]) => {
        if (!key.startsWith(prefix)) return;
        const productKey = key.slice(AlzaCore.storagePrefixes.price.length);
        if (newValue) this.state.priceRecords.set(productKey, newValue);
        else this.state.priceRecords.delete(productKey);
      });
    });
  },

  // Změna počtu kusů (a jiné překreslení Reactem) přepíše buňku s cenou součtem Alzy – naše ceny vrátit
  // z uloženého záznamu, bez nového stahování
  scheduleRestorePrices() {
    this.scheduleFrame("restorePrices", () => this.restoreOverwrittenPrices().catch((error) => console.error("Error restoring prices:", error)));
  },

  async restoreOverwrittenPrices() {
    // Změněný počet kusů u položek, jejichž ceny zůstaly: hned přepočítat součet (React mezitím vkládá vlastní
    // „cena / ks“ – ta je schovaná CSS, aby řádek neproblikl)
    document.querySelectorAll(this.selectors.listItem).forEach((item) => {
      const container = item.querySelector(this.selectors.priceContainer);
      const data = this.getItemData(item);
      if (!container || !data || !container.querySelector(".alza-price-tracker-price")) return;
      const quantity = String(parseInt(item.querySelector(this.selectors.quantityInput)?.value, 10) || 1);
      if (container.dataset.alzaPriceTrackerQuantity === quantity) return;
      this.withVatRate(data.vatRate, () => this.showQuantityTotal(item, container, data.priceMap, data.quantityTiers));
      this.scheduleAvailabilityText();
    });

    const items = [...document.querySelectorAll(this.selectors.listItem)].filter((item) => {
      const container = item.querySelector(this.selectors.priceContainer);
      return container && !this.state.inFlightItems.has(item) && container.textContent.trim() !== "" && !container.querySelector(".alza-price-tracker-price");
    });
    // Jen z mezipaměti (state.priceRecords) – čtení storage při každé změně stránky bylo drahé. Položka bez
    // záznamu se tu nikdy nezobrazí (nepřihlášen, neprodává se…), zkouší ji jen načtení seznamu
    for (const item of items) {
      // Mezitím je mohlo vykreslit čerstvé načtení – to má přednost před uloženým záznamem
      if (item.querySelector(`${this.selectors.priceContainer} .alza-price-tracker-price`)) continue;
      const url = item.querySelector(this.selectors.productLink)?.href;
      const record = url && this.state.priceRecords.get(this.getProductKey(url));
      // URL s sebou – React mohl řádek během čekání použít pro jiný produkt
      if (record && AlzaCore.getPriceEntries(record).length > 0) await this.displayAllPrices(item, null, record, url);
    }
  },

  // Helper for creating a price display element
  createPriceDisplayElement(priceObj, strikeOriginal) {
    const formattedPrice = this.formatPrice(priceObj.price);
    const priceElement = document.createElement("span");

    // Použití CSS tříd místo inline stylů
    priceElement.classList.add("alza-price-tracker-price");
    priceElement.dataset.priceType = priceObj.type; // Podle typu se označí podezřelá cena (markSuspiciousPrices)
    if (priceObj.code) priceElement.dataset.code = priceObj.code; // Slevový kód – karta při najetí myší (price-card.js)
    // Cashback: stránka akce – karta při najetí myší ukáže konec nákupu a lhůtu registrace (price-card.js)
    // Adresa a název akce v paměti rozšíření (state.cashbackLinks), ne v atributech – ty by skript stránky mohl přepsat
    const cashbackTerms = priceObj.type === "cashback" ? AlzaCore.resolveCashbackTerms(priceObj.terms, this.getAlzaDomain()) : null;
    if (cashbackTerms) this.state.cashbackLinks.set(priceElement, { url: cashbackTerms, title: priceObj.title || null });

    // Přeškrtnutá běžná cena (třída original) jen, když jde zaplatit míň (AlzaCore.isOriginalSuperseded)
    if (priceObj.type === "original" && strikeOriginal) {
      priceElement.classList.add(`alza-price-tracker-price-${priceObj.type}`);
    } else if (priceObj.type !== "original") {
      priceElement.classList.add(`alza-price-tracker-price-${priceObj.type}`);
    }

    // Ikona akce z Alzy; slevový kód ji jako obrázek nemá (Alza kreslí kupón vlastním SVG) – pak naše ikona kupónu
    let icon = priceObj.icon ? this.createIconElement(priceObj.icon) : null;
    if (!icon && priceObj.type === "discount") {
      icon = this.createEl("span", "alza-price-tracker-price-icon alza-price-tracker-price-icon--voucher");
      icon.setAttribute("aria-hidden", "true");
    }
    if (icon) priceElement.appendChild(icon);

    const textNode = document.createTextNode(` ${formattedPrice}`);
    priceElement.appendChild(textNode);

    return priceElement;
  },

  // Vykreslení cen položky; Min/Max v tooltipu nejvyšší ceny. expectedUrl = produkt, pro který se ceny
  // stahovaly – React mezitím mohl řádek použít pro jiný produkt (přepnutí seznamu)
  async displayAllPrices(itemElement, prices, knownProductData = null, expectedUrl = null) {
    const priceContainer = itemElement.querySelector(this.selectors.priceContainer);
    if (!priceContainer) return;

    const productId = itemElement.querySelector(this.selectors.productLink)?.href;
    if (expectedUrl && productId !== expectedUrl) return;

    priceContainer.innerHTML = "";

    try {
      if (!productId) return;

      // Pokud záznam už máme v paměti, nečíst znovu storage
      const productData = knownProductData || this.state.priceRecords.get(this.getProductKey(productId)) || (await this.getPriceRecord(productId));

      if (!productData) return;
      // Sazbou DPH produktu (ceny bez DPH – volba v účtu Alzy)
      this.withVatRate(AlzaCore.getRecordVatRate(productData), () => this.renderItemPrices(itemElement, priceContainer, prices, productData, productId));
    } catch (error) {
      console.error("Error displaying prices:", error);
    }
  },

  // Ceny řádku seznamu (displayAllPrices) – v režimu bez DPH už se sazbou produktu (withVatRate)
  renderItemPrices(itemElement, priceContainer, prices, productData, productId) {
    // Use the prices parameter if provided (for fresh fetches), otherwise use stored prices
    const formattedPrices = prices && prices.length > 0 ? prices : AlzaCore.getPriceEntries(productData);

    // Běžná cena přeškrtnutá jen, když jde zaplatit míň – u samotného cashbacku / výkupu dál platí
    const strikeOriginal = AlzaCore.isOriginalSuperseded(Object.fromEntries(formattedPrices.map(({ type, price }) => [type, price])));

    // Render all prices (ascending), remember the last (highest) element
    let lastSpanEl = null;
    formattedPrices.forEach((priceObj, index) => {
      const isLast = index === formattedPrices.length - 1;
      const priceElement = this.createPriceDisplayElement(priceObj, strikeOriginal);
      priceContainer.appendChild(priceElement);

      // keep discount deltas on each price
      this.addTooltip(priceElement, priceObj.price, formattedPrices);

      if (isLast) lastSpanEl = priceElement;
    });

    // Choose the HIGHEST price element for Min/Max: prefer "original", else the last rendered span
    const originalEl = priceContainer.querySelector(".alza-price-tracker-price-original");
    const highestEl = originalEl || lastSpanEl;

    // Attach Min/Max only to the highest price so we don't overwrite discount tooltips on lower prices
    const min = productData.minPrice;
    const max = productData.maxPrice;

    if (highestEl && min && typeof min.value === "number" && max && typeof max.value === "number") {
      highestEl.title = this.formatMinMaxText(min, max, " / ");
    }

    // Název typu ceny na první řádek tooltipu (Benefit, Slevový kód, Black Friday…) – až po zápisech výše,
    // které title přepisují; řádek s historií přidá pozdější attachHistoryTrigger na konec
    priceContainer.querySelectorAll(".alza-price-tracker-price").forEach((element, index) => {
      const key = `type_${formattedPrices[index]?.type}`;
      const label = this.translate(key);
      if (label && label !== key) this.appendTitle(element, label, { first: true });
    });

    // Cena za kus u každé ceny – Alza ji počítá jen z jedné z nich (bez AlzaPlus+ a slevových kódů)
    const packCount = this.getStoredPackCount(productData);
    if (packCount) {
      priceContainer.querySelectorAll(".alza-price-tracker-price").forEach((element, index) => {
        const unitText = this.translate("unitPriceTooltip", this.formatUnitPrice(this.toDisplayPrice(formattedPrices[index].price) / packCount), packCount);
        this.appendTitle(element, unitText);
      });
    }

    // Množstevní slevy v tooltipu nejnižší ceny – na detailu je Alza ukáže až po rozkliknutí
    const quantityTiers = AlzaCore.getQuantityTiers(productData);
    const lowestElement = priceContainer.querySelector(".alza-price-tracker-price");
    if (quantityTiers && lowestElement) {
      const tiersText = this.translate("quantityTiers", this.formatQuantityTiers(quantityTiers));
      this.appendTitle(lowestElement, tiersText);
    }

    // Stejný produkt v jiném stavu (rozbalený, zánovní) levněji
    // Proti nejnižší ceně, kterou zaplatíte (i s AlzaPlus+ a benefitem) – jinak by „levnější“ stav často nebyl levnější.
    // Bez cashbacku a výkupu: ty se vrací až po nákupu a rozbalený kus je může mít také
    const ownLowest = AlzaCore.getPlausiblePayNowPrice(Object.fromEntries(formattedPrices.map(({ type, price }) => [type, price])));
    const cheaperConditions = AlzaCore.getCheaperConditions(productData.conditions, ownLowest);
    if (cheaperConditions.length > 0 && lowestElement) {
      const conditionsText = this.getCheaperConditionsText(cheaperConditions);
      this.appendTitle(lowestElement, conditionsText);
    }

    // Klik na kteroukoli cenu otevře historii (stejně jako klik na dostupnost)
    const productInfo = this.getProductInfo(itemElement);
    priceContainer.querySelectorAll(".alza-price-tracker-price").forEach((element) =>
      this.attachHistoryTrigger(element, productInfo, productData)
    );

    const priceMap = Object.fromEntries(formattedPrices.map(({ type, price }) => [type, price]));
    const { oldLowestPrice: oldLowest, newLowestPrice: newLowest } = productData;
    this.state.itemData.set(itemElement, {
      url: productId,
      priceMap,
      change: typeof oldLowest === "number" && typeof newLowest === "number" ? newLowest - oldLowest : 0,
      packCount,
      quantityTiers,
      cheaperConditions,
      vatRate: AlzaCore.getRecordVatRate(productData), // Sazba DPH produktu – zobrazení bez DPH (withItemVatRate)
      discountCode: formattedPrices.find(({ type }) => type === "discount")?.code || null, // Vložení do košíku s kódem
    });
    this.updateWatchMarker(itemElement);
    this.updateTargetMarker(itemElement);
    this.scheduleListToolbar();
    this.updatePriceInsights(itemElement, productId, priceMap).catch((error) =>
      console.error(`Error evaluating price history for ${productId}:`, error)
    );

    this.evaluatePriceChange(itemElement, oldLowest || null, newLowest || null);
    this.showQuantityTotal(itemElement, priceContainer, priceMap, quantityTiers);

    this.scheduleAvailabilityText();
  },

  // Více kusů: ceny zůstávají za kus, vlevo od nich (v prázdném místě řádku, mimo tok – nic neposune) sloupec
  // „3 ks celkem / částka“ k zaplacení i s množstevní slevou. Nativní „cena / ks“ Alzy se schová (CSS)
  // Volá se i při změně počtu kusů (restoreOverwrittenPrices) – předchozí součet a jeho řádek v tooltipu nahradí
  showQuantityTotal(itemElement, priceContainer, priceMap, quantityTiers) {
    const quantity = parseInt(itemElement.querySelector(this.selectors.quantityInput)?.value, 10) || 1;
    priceContainer.dataset.alzaPriceTrackerQuantity = String(quantity);
    itemElement.classList.toggle("alza-price-tracker-multi", quantity > 1);
    priceContainer.querySelector(".alza-price-tracker-quantity-total")?.remove();
    priceContainer.querySelector(".alza-price-tracker-quantity-price")?.remove();
    priceContainer.querySelectorAll(".alza-price-tracker-price--quantity-struck").forEach((element) => element.classList.remove("alza-price-tracker-price--quantity-struck"));
    const lowestElement = priceContainer.querySelector(".alza-price-tracker-price");
    const previousText = lowestElement?.dataset.alzaPriceTrackerTotalText;
    if (previousText) {
      lowestElement.title = this.getTitle(lowestElement).split("\n").filter((line) => line !== previousText).join("\n");
      delete lowestElement.dataset.alzaPriceTrackerTotalText;
    }
    if (quantity <= 1) return;
    const lowest = AlzaCore.getLowestPrice(priceMap);
    const payNow = AlzaCore.getPayNowPrice(priceMap) ?? lowest;
    if (!(payNow > 0)) return;
    const unitPrice = AlzaCore.getQuantityUnitPrice(quantityTiers, payNow, quantity);
    const total = this.formatPrice(unitPrice * quantity);
    // Platí stupeň množstevní slevy: cena za kus při tomto počtu zeleně před ostatními (Alza v seznamu ukazuje
    // „od …“ a součet za plnou cenu); v tooltipu tabulka stupňů a úspora
    if (quantityTiers && unitPrice < payNow) {
      const unit = this.translate("pieceUnit");
      const quantityPrice = this.createEl("span", "alza-price-tracker-quantity-price", this.formatPrice(unitPrice));
      quantityPrice.title = this.translate("quantityTotalHint", quantity, this.formatPrice(unitPrice), total);
      Object.assign(quantityPrice.dataset, {
        tiers: JSON.stringify(quantityTiers),
        count: String(quantity),
        ...(Number.isInteger(this.state.vatRateContext) && { vatRate: String(this.state.vatRateContext) }), // Karta stupňů (price-card.js)
        saving: this.translate("quantityTierSaving", quantity, unit, this.formatPrice((payNow - unitPrice) * quantity)),
      });
      priceContainer.prepend(quantityPrice);
      // Dražší ceny přeškrtnout – při tomto počtu kusů neplatí
      priceContainer.querySelectorAll(".alza-price-tracker-price").forEach((element) => {
        if (AlzaCore.parsePositivePrice(element.textContent) > AlzaCore.roundShownPrice(this.toDisplayPrice(unitPrice), this.getAlzaDomain())) element.classList.add("alza-price-tracker-price--quantity-struck");
      });
    }
    // Skrytý, dokud fitQuantityTotals nezměří, že se vejde (jinak by krátce problikl)
    const element = this.createEl("span", "alza-price-tracker-quantity-total alza-price-tracker-quantity-total--hidden");
    element.append(
      this.createEl("span", "alza-price-tracker-quantity-total-label", this.translate("quantityTotal", quantity)),
      this.createEl("span", "alza-price-tracker-quantity-total-value", total)
    );
    element.title = this.translate("quantityTotalHint", quantity, this.formatPrice(unitPrice), total);
    // Do ukazatelů vlevo od cen (mimo tok – nic neposune), jako první: šipky ▼ ▲ a ikona změny zůstanou těsně
    // u ceny a sloupec se součtem se s nimi nepřekrývá
    this.getPriceIndicators(priceContainer).prepend(element);
    // Součet i v tooltipu nejnižší ceny – kdyby se sloupec do řádku nevešel
    if (lowestElement) {
      const totalText = this.translate("quantityTotalTooltip", quantity, total);
      this.appendTitle(lowestElement, totalText);
      lowestElement.dataset.alzaPriceTrackerTotalText = totalText;
    }
    if (!this.state.quantityTotalResize) {
      this.state.quantityTotalResize = true;
      window.addEventListener("resize", () => this.scheduleAvailabilityText());
    }
  },

  // Sloupec se součtem se musí vejít mezi dostupnost (nebo tlačítko +) a ceny; jinak se schová (zůstane v tooltipu
  // nejnižší ceny a v souhrnu nad seznamem). Měří se po vykreslení, při změně dostupnosti a velikosti okna
  fitQuantityTotals() {
    document.querySelectorAll(".alza-price-tracker-quantity-total").forEach((element) => {
      const itemElement = element.closest(this.selectors.listItem);
      if (!itemElement) return;
      const neighbours = [this.selectors.availability, '[data-testid="button-increase"]']
        .map((selector) => itemElement.querySelector(selector))
        .filter(Boolean)
        .map((neighbour) => neighbour.getBoundingClientRect().right);
      const limit = neighbours.length > 0 ? Math.max(...neighbours) : -Infinity;
      element.classList.toggle("alza-price-tracker-quantity-total--hidden", element.getBoundingClientRect().left < limit + 12);
    });
  },

  formatDateTime(ts) {
    return new Date(ts).toLocaleString(this.state.locale, {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  },

  formatMinMaxText(min, max, separator) {
    return (
      `Min: ${this.formatPrice(min.value)} (${this.formatDateTime(min.timestamp)})` +
      `${separator}Max: ${this.formatPrice(max.value)} (${this.formatDateTime(max.timestamp)})`
    );
  },

  // Ikona akce z Alzy (relativní adresa vůči stránce); jiná adresa (např. z importované zálohy) → null
  createIconElement(iconSrc) {
    let src;
    try {
      src = new URL(iconSrc, window.location.href).href;
    } catch {
      return null;
    }
    if (!AlzaCore.isAlzaAssetUrl(src)) return null;
    const icon = document.createElement("img");
    icon.src = src;
    icon.alt = this.translate("promoIcon");
    icon.classList.add("alza-price-tracker-price-icon");
    return icon;
  },

  evaluatePriceChange(itemElement, oldLowestPrice, newLowestPrice) {
    // Zvýraznění z předchozího vykreslení – šipka zmizela s obsahem kontejneru, pozadí řádku by zůstalo
    itemElement.classList.remove("alza-price-tracker-price-increased", "alza-price-tracker-price-decreased");

    // Pokud existuje newLowestPrice, znamená to že se cena změnila
    if (oldLowestPrice !== null && newLowestPrice !== null && oldLowestPrice !== newLowestPrice) {
      // Přidat vhodnou třídu podle změny ceny
      if (newLowestPrice > oldLowestPrice) {
        itemElement.classList.add("alza-price-tracker-price-increased");
        this.showPriceChangeIcon(itemElement, oldLowestPrice, newLowestPrice, false);
      } else if (newLowestPrice < oldLowestPrice) {
        itemElement.classList.add("alza-price-tracker-price-decreased");
        this.showPriceChangeIcon(itemElement, oldLowestPrice, newLowestPrice, true);
      }
      // NEMAZAT newLowestPrice zde - zůstane až do příštího fetch cyklu
    }
  },

  // Ikona změny ceny (šipka) s tooltipem původní ceny
  showPriceChangeIcon(itemElement, oldPrice, newPrice, isDecrease) {
    const productId = itemElement.querySelector(this.selectors.productLink)?.href;
    if (!productId) return;

    // Získat nebo vytvořit kontejner pro ikonu změny ceny
    let priceChangeContainer = itemElement.querySelector(".alza-price-tracker-price-change-icon");
    if (!priceChangeContainer) {
      const priceContainer = itemElement.querySelector(this.selectors.priceContainer);
      if (!priceContainer) return;

      priceChangeContainer = document.createElement("span");
      priceChangeContainer.className = "alza-price-tracker-price-change-icon";
      priceContainer.insertBefore(priceChangeContainer, priceContainer.firstChild);
    }

    // Vytvořit ikonu a tooltip s informací o změně
    const icon = document.createElement("span");
    icon.className = "alza-price-tracker-price-change-marker";
    // Vlastní SVG (dřív Font Awesome 4 ze stránky Alzy – bez něj by šipka zmizela); bez innerHTML kvůli kontrole AMO
    const arrow = this.createArrowIcon(isDecrease);
    arrow.classList.add(isDecrease ? "alza-price-tracker-price-change-icon-decreased" : "alza-price-tracker-price-change-icon-increased");
    icon.appendChild(arrow);

    icon.title = this.getPriceChangeText(oldPrice, newPrice);

    // Vymazat existující ikonu a přidat novou
    priceChangeContainer.innerHTML = "";
    priceChangeContainer.appendChild(icon);
  },

  // Šipka v kroužku (dolů = zlevnění) v barvě textu (currentColor)
  createArrowIcon(down) {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("width", "14");
    svg.setAttribute("height", "14");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", "alza-price-tracker-arrow");
    const circle = document.createElementNS(NS, "circle");
    Object.entries({ cx: 8, cy: 8, r: 8, fill: "currentColor" }).forEach(([name, value]) => circle.setAttribute(name, value));
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", down ? "M8 12.5 3.5 8h3V3.5h3V8h3z" : "M8 3.5 12.5 8h-3v4.5h-3V8h-3z");
    path.setAttribute("fill", "#fff");
    svg.append(circle, path);
    return svg;
  },

  // "Sníženo/Zvýšeno z: 62 484 Kč (-2 506 Kč / -4 %)"
  getPriceChangeText(oldPrice, newPrice) {
    const difference = newPrice < oldPrice ? this.formatPriceDifference(oldPrice, newPrice) : this.formatPriceDifference(newPrice, oldPrice);
    // Pod 1 % s desetinným místem jako v notifikacích ("-0,3 %" místo "-0 %")
    const percentChange = AlzaCore.formatPercent(Math.abs(((newPrice - oldPrice) / oldPrice) * 100), this.getAlzaDomain());
    return this.translate(newPrice < oldPrice ? "decreasedBy" : "increasedBy", this.formatPrice(oldPrice), difference, percentChange);
  },

  // Změny cen se dříve ukládaly i do `<storageKey>_changes`, ale nic je nečetlo
  // (šipky se počítají z oldLowestPrice/newLowestPrice). Starý klíč jen uklidíme – stejně jako
  // alzaProductInfo (názvy produktů krátce mimo historii, teď jsou v historii cen)
  async removeLegacyPriceChanges() {
    const legacyKeys = [`${AlzaCore.storagePrefixes.legacyPrices}${this.getAlzaDomain()}_changes`, "alzaProductInfo"];
    const data = await this.getStorageData(legacyKeys);
    const present = legacyKeys.filter((key) => data[key]);
    if (present.length > 0) await AlzaStore.run({ type: "remove", keys: present });
  },

  // Rozdíl proti další vyšší ceně: "-150 Kč (-5 %)"
  getDiscountText(nextPrice, currentPrice) {
    const discountAmount = nextPrice - currentPrice;
    const discountPercent = AlzaCore.formatPercent((discountAmount / nextPrice) * 100, this.getAlzaDomain());
    return `-${this.formatPriceDifference(nextPrice, currentPrice)} (-${discountPercent} %)`;
  },

  addTooltip(priceElement, currentPrice, allPrices) {
    if (!allPrices || allPrices.length < 2) return;

    // Rozdíl proti dvěma nejbližším VYŠŠÍM cenám – dvě stejné ceny (AlzaPlus+ = kód) by daly „-0 Kč (-0 %)“
    const higherPrices = [...new Set(allPrices.map((p) => p.price))].filter((price) => price > currentPrice).sort((a, b) => a - b);
    const tooltipText = higherPrices
      .slice(0, 2)
      .map((price) => this.getDiscountText(price, currentPrice))
      .join(" / ");

    if (tooltipText) {
      priceElement.title = tooltipText;
    }
  },

  // Opakovaná volání během jednoho snímku (změny DOM, každá zobrazená položka) sloučí do jednoho průchodu
  scheduleFrame(key, task) {
    if (this.state.scheduledFrames.has(key)) return;
    this.state.scheduledFrames.add(key);
    requestAnimationFrame(() => {
      this.state.scheduledFrames.delete(key);
      task();
    });
  },

  scheduleAvailabilityText() {
    this.scheduleFrame("availability", () => this.processAvailabilityText());
  },

  // Dlouhý text dostupnosti ("Na objednávku – u dodavatele…") zkrátit, celý v tooltipu. Text stránky se
  // porovnává v jazyce domény, zkrácený se ukáže v jazyce zobrazení (volba v nastavení)
  processAvailabilityText() {
    const pageText = (key) => AlzaCore.translate(this.state.language || "cz", key);
    const rules = [
      { matches: (text) => text.startsWith(pageText("onOrder")), label: this.translate("onOrder") },
      { matches: (text) => text.startsWith(pageText("expected")), label: this.translate("expected") },
      { matches: (text) => text === pageText("currentlyUnavailable"), label: this.translate("notAvailable") },
    ];

    document.querySelectorAll(this.selectors.availability).forEach((element) => {
      if (element.classList.contains("alza-price-tracker-dotted-underline")) return; // už zpracovaný
      const originalText = element.textContent.trim();
      const rule = rules.find(({ matches }) => matches(originalText));
      if (!rule) return;
      element.setAttribute("title", originalText);
      element.textContent = rule.label;
      element.classList.add("alza-price-tracker-dotted-underline");
    });

    // Klik na dostupnost otevře historii – i u produktů bez ceny (prodej skončil, nedostupné…)
    document.querySelectorAll(this.selectors.availability).forEach((element) => {
      if (element.classList.contains("alza-price-tracker-history-trigger")) return;
      const itemElement = element.closest(this.selectors.listItem);
      const product = itemElement && this.getProductInfo(itemElement);
      if (product) this.attachHistoryTrigger(element, product, null);
    });

    this.fitQuantityTotals();
  },

  setupMessageListener() {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (message.action === "getWatchState") {
        this.getWatchState().then(sendResponse, () => sendResponse(null));
        return true;
      } else if (message.action === "setWatch") {
        this.setListWatched(message.enabled).then(sendResponse, () => sendResponse(null));
        return true;
      }
    });
  },

  logExtensionInfo() {
    const manifest = chrome.runtime.getManifest();
    console.log(`${manifest.name} - Version: %c${manifest.version}`, "font-weight: 700");
  },
};
