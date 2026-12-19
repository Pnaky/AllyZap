// Content script: paměť prohlížení ve výpisech kategorií a vyhledávání (dlaždice .browsingitem):
//  - „prohlédnuto 3. 11.“ u produktu, jehož detail jste otevřeli (storageKeys.browsed → openedAt, ukládá browsing.js),
//  - vaše poznámka k produktu (storageKeys.notes – píše se na kartě na detailu),
//  - skrytí produktu nebo celé značky (storageKeys.hidden / hiddenBrands): tlačítko na dlaždici, nad výpisem
//    „Skryto N · Zobrazit“; zobrazené skryté dlaždice jsou průhledné a jdou vrátit. Skrývá se jen ve výpisu (#boxes).
// Štítek je nad názvem produktu (ne přes roh dlaždice – tam je Alzino „Sponzorováno“). Do Alziny dlaždice se vkládá jen náš štítek (třída alza-price-tracker-…) a atribut data-alza-price-tracker-…;
// skrývá se přes CSS, DOM Alzy zůstává. Nákupní seznam (Order1.htm) a detail produktu nechává být
const AlzaListingMemory = {
  selectors: {
    item: ".browsingitem",
    name: "a.name",
    // Fotka produktu: obrázek v odkazu na produkt (<a class="pc"><img alt="Název - Druh zboží" src="…">), jinak
    // první obrázek dlaždice jako browsing.js. Dlaždice má i jiné obrázky z image.alza.* (ikona AlzaPlus+)
    photo: "a.pc img",
    image: '[data-slot="carousel-item-image"], img',
    container: "#boxes",
    // Hodnoty filtru „Značka“ ve výpisu Alzy: <div id="producer-1299" class="parameterValue producer" title="Samsung">
    producer: "#producers .parameterValue.producer[title]",
  },
  hiddenAttribute: "data-alza-price-tracker-memory-hidden", // Skrytá dlaždice (main.css; čte ho i category.js)
  watchedAttribute: "data-alza-price-tracker-watched", // Hlídaný produkt – filtr „Jen hlídané“ (category.js)
  showAttribute: "data-alza-price-tracker-memory-show", // Na <html>: skryté dlaždice ukázat průhledně
  badgeClass: "alza-price-tracker-memory",
  barClass: "alza-price-tracker-memory-bar",
  listPagePattern: /\/Order1\.htm/i,
  refocusMs: 1000, // Jak dlouho po uložení ještě čekat na překreslení štítku, kterému patří fokus klávesnice

  // loaded / loading = data paměti (load); version = číslo stavu dat – po změně se popis dlaždic počítá znovu (describe);
  // items = dlaždice → { href, text, product, version, view, brands } (readItem, describe, getTileBrands)
  state: {
    domainKey: null,
    lang: "cz",
    browsed: {},
    notes: {},
    hidden: {},
    brands: {},
    // Hlídání (load → applyWatch): samostatně hlídané produkty, hlídané seznamy podle čísla produktu, nákupy ve lhůtě
    // pro vrácení (jen s volbou watchPurchases), cílové ceny
    watchProducts: {},
    listIndex: new Map(),
    purchases: {},
    targets: {},
    watchPurchases: true,
    producers: [], // Značky z filtru výpisu připravené k hledání (readProducers) – podle nich se určuje značka dlaždice
    producersSignature: "",
    refocus: null, // Tlačítko štítku, na které uživatel klikl s fokusem klávesnice (createAction, paintBadge)
    showHidden: false,
    scanTimeout: null,
    loaded: false,
    loading: false,
    listening: false, // Posluchač změn úložiště už je (load – po nepovedeném čtení se zkouší znovu)
    version: 0,
    items: new WeakMap(),
  },

  async init() {
    this.cleanUp();
    this.state.domainKey = AlzaCore.getDomainKey(window.location.hostname);
    if (!this.state.domainKey || this.listPagePattern.test(window.location.pathname)) return;
    this.scan();
    // Další produkty, filtry a řazení Alza dokreslí bez načtení stránky
    AlzaCore.createObserver(() => this.scheduleScan(), { ignoreOwn: true }).observe(document.body, { childList: true, subtree: true });
  },

  // Pozůstatky staré instance skriptu (Firefox ho po aktualizaci rozšíření vloží do otevřené stránky znovu): štítky
  // a lišta mají tlačítka staré instance (už nic neudělají) a podpis, podle kterého by je nová nepřekreslila. Skrytí
  // dlaždic si nová instance nastaví znovu podle úložiště, „Zobrazit skryté“ začíná vypnuté
  cleanUp() {
    document.querySelectorAll(`.${this.badgeClass}, .${this.barClass}`).forEach((element) => element.remove());
    document.querySelectorAll(`[${this.hiddenAttribute}]`).forEach((item) => item.removeAttribute(this.hiddenAttribute));
    document.querySelectorAll(`[${this.watchedAttribute}]`).forEach((item) => item.removeAttribute(this.watchedAttribute));
    document.documentElement.removeAttribute(this.showAttribute);
  },

  // Data paměti (nastavení a čtyři klíče úložiště) až s první dlaždicí – většina stránek Alzy žádný výpis nemá.
  // Nepovedené čtení (osiřelá stránka, chyba úložiště) zkusí další průchod znovu; posluchač změn jen jednou
  async load() {
    if (this.state.loading || this.state.loaded) return;
    this.state.loading = true;
    try {
      await this.loadData();
    } finally {
      this.state.loading = false;
    }
  },

  async loadData() {
    const { browsed, notes, hidden, hiddenBrands, watchProducts, watchLists, purchases, targets, settings } = AlzaCore.storageKeys;
    const keys = [browsed, notes, hidden, hiddenBrands, watchProducts, watchLists, purchases, targets, settings];
    const map = (value) => (value && typeof value === "object" ? value : {});
    // Hlídání produktu (štítek „Hlídáte“, tlačítko Hlídat): samostatně, v hlídaném seznamu, po nákupu, cílová cena
    const applyWatch = (values) => {
      if (watchProducts in values) this.state.watchProducts = map(values[watchProducts]);
      if (watchLists in values) this.state.listIndex = AlzaCore.getWatchedListIndex(map(values[watchLists]), this.state.domainKey);
      if (purchases in values) this.state.purchases = map(values[purchases]);
      if (targets in values) this.state.targets = map(values[targets]);
      if (settings in values) this.state.watchPurchases = { ...AlzaCore.defaultSettings, ...map(values[settings]) }.watchPurchases !== false;
    };
    if (!this.state.listening) {
      this.state.listening = true;
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "local" || !keys.some((key) => changes[key])) return;
        if (changes[browsed]) this.state.browsed = map(changes[browsed].newValue);
        if (changes[notes]) this.state.notes = map(changes[notes].newValue);
        if (changes[hidden]) this.state.hidden = map(changes[hidden].newValue);
        if (changes[hiddenBrands]) this.state.brands = map(changes[hiddenBrands].newValue);
        applyWatch(Object.fromEntries(Object.keys(changes).map((key) => [key, changes[key].newValue])));
        this.state.version++;
        this.scan();
      });
    }
    // Jazyk textů: volba v nastavení, jinak jazyk domény (AlzaPriceTracker ho na výpisech nenastavuje)
    this.state.lang = AlzaCore.getDisplayLanguage(await AlzaCore.getSettings(), AlzaCore.domains[this.state.domainKey].lang);
    const data = await chrome.storage.local.get(keys);
    Object.assign(this.state, { browsed: map(data[browsed]), notes: map(data[notes]), hidden: map(data[hidden]), brands: map(data[hiddenBrands]) });
    applyWatch(Object.fromEntries(keys.map((key) => [key, data[key]])));
    this.state.version++;
    this.state.loaded = true;
    this.scan();
  },

  translate(key, ...params) {
    return AlzaCore.translateFrom(AlzaPriceTrackerTexts, this.state.lang, key, params);
  },

  scheduleScan() {
    if (this.state.scanTimeout) return;
    this.state.scanTimeout = setTimeout(() => {
      this.state.scanTimeout = null;
      this.scan();
    }, 300);
  },

  // Produkt dlaždice: záznam { href, text, product: { key, url, name }, … } nebo null (reklama, dlaždice bez odkazu).
  // Odkaz se rozebírá jednou (new URL, regulární výrazy) – znovu až když Alza dlaždici přepíše jiným produktem;
  // průchod běží při každé dávce změn DOM a výpis může mít tisíce dlaždic
  readItem(item) {
    const link = item.querySelector(this.selectors.name);
    const href = link?.getAttribute("href");
    if (!href) return null;
    const text = link.textContent;
    let known = this.state.items.get(item);
    if (known?.href !== href || known.text !== text) {
      known = { href, text, product: this.readProduct(href, this.readName(item, text)), version: -1, view: null, brands: null };
      this.state.items.set(item, known);
    }
    return known.product ? known : null;
  },

  // name = název produktu (readName). Nečitelný odkaz, odkaz mimo Alzu nebo bez čísla produktu → null
  // (AlzaCore.getTileProductUrl – stejně jako browsing.js a category.js)
  readProduct(href, name) {
    const tile = AlzaCore.getTileProductUrl(href, window.location.origin);
    return tile ? { key: tile.key, url: tile.url, name } : null;
  },

  // Název produktu bez reklamního dovětku Alzy: odkaz dlaždice ho nese i s ním („65" HAIER H65M92FUX + 1 500 KČ zpět
  // za recenzi po registraci“), popisek fotky ne („65" HAIER H65M92FUX - Televize“). Platí popisek (celý, nebo bez
  // „ - druh zboží“ na konci), když se mu text odkazu rovná nebo za ním pokračuje jen dovětkem „ + …“ – jinak text
  // odkazu (jiný vzhled dlaždice, fotka bez popisku, popisek kratší o variantu produktu). Text stránky je
  // nedůvěryhodný – délku omezuje AlzaCore.clipProductName
  readName(item, text) {
    const linkName = AlzaCore.clipProductName(text);
    const alt = (item.querySelector(this.selectors.photo)?.getAttribute("alt") || "").replace(/\s+/g, " ").trim();
    const cut = alt.lastIndexOf(" - ");
    const name = [alt, cut > 0 ? alt.slice(0, cut).trim() : ""].find((candidate) => candidate && (linkName === candidate || linkName.startsWith(`${candidate} +`)));
    return name || linkName;
  },

  // Fotka produktu do záznamu hlídání: adresa i zapsaná bez protokolu nebo relativně, jen z CDN Alzy
  // (AlzaCore.sanitizeProductRef)
  readImage(item) {
    const src = (item.querySelector(this.selectors.photo) || item.querySelector(this.selectors.image))?.getAttribute("src");
    return AlzaCore.sanitizeProductRef({ image: src }, window.location.href).image;
  },

  // Značky, které výpis Alzy nabízí ve filtru „Značka“ – dlaždice sama údaj o výrobci nemá. Filtr se mění s výpisem
  // (jiná kategorie, dokreslení) – po změně se popis dlaždic počítá znovu. Bez filtru (jiný vzhled stránky) zůstane
  // seznam prázdný a značka se odhadne ze začátku názvu. Klíče značek se připraví jednou (AlzaCore.prepareBrands),
  // ne znovu u každé dlaždice
  readProducers() {
    const producers = [...document.querySelectorAll(this.selectors.producer)].map((element) => (element.getAttribute("title") || "").trim()).filter(Boolean);
    const signature = producers.join("\n");
    if (signature === this.state.producersSignature) return;
    Object.assign(this.state, { producers: AlzaCore.prepareBrands(producers), producersSignature: signature });
    this.state.version++;
  },

  // Značka dlaždice (pro „Skrýt značku X“) a uložená skrytá značka, která ji skrývá. Počítá se jednou pro název
  // dlaždice (záznam z readItem), značky filtru a skryté značky – ostatní změny dat (hlídání, poznámky, prohlédnuto)
  // ji znovu nepočítají; výpis může mít tisíce dlaždic a stovky značek
  getTileBrands(known) {
    const { producers, brands } = this.state;
    const cached = known.brands;
    if (cached?.producers === producers && cached.stored === brands) return cached;
    const { name } = known.product;
    known.brands = {
      producers,
      stored: brands,
      brand: cached?.producers === producers ? cached.brand : AlzaCore.getBrandFromName(name, producers),
      hidden: AlzaCore.getHiddenBrand(brands, name, producers),
    };
    return known.brands;
  },

  // Co se o dlaždici ukáže: { listed, opened, note, hidden, brand, hiddenBrand, signature }. Počítá se jen po změně dat
  // paměti (state.version), produktu v dlaždici (readItem) nebo jejího umístění
  describe(item, known) {
    // Skrývá se jen ve výpisu (#boxes): jen nad ním je lišta „Skryto N · Zobrazit skryté“, kterou jde skrytí vrátit
    const listed = Boolean(item.closest(this.selectors.container));
    if (known.view && known.version === this.state.version && known.view.listed === listed) return known.view;
    const { product } = known;
    const opened = this.state.browsed[product.key]?.openedAt || null;
    const note = this.state.notes[product.key]?.text || null;
    const brands = listed ? this.getTileBrands(known) : null;
    // Stejné pravidlo jako AlzaCore.isHiddenListing (skrytý produkt má přednost před skrytou značkou), ale se značkou
    // z mezipaměti dlaždice (getTileBrands): isHiddenListing by getHiddenBrand počítal u každé dlaždice po každé změně
    // dat znovu a skrytou značku (hiddenBrand – „Zobrazit značku X“) stejně nevrací
    const hidden = !listed ? null : Object.hasOwn(this.state.hidden, product.key) ? "product" : brands.hidden ? "brand" : null;
    // Značka pro „Skrýt značku X“; u skryté značky ta uložená (může být uložená starším klíčem – getHiddenBrand)
    const brand = listed && !hidden ? brands.brand : null;
    const hiddenBrand = hidden === "brand" ? brands.hidden : null;
    const watch = this.describeWatch(product);
    const target = this.describeTarget(product);
    // Klíč produktu v podpisu: dlaždice přepsaná jiným produktem musí dostat nová tlačítka (jinak by „Skrýt“ skrylo původní)
    const signature = JSON.stringify([product.key, opened, note, hidden, brand?.key, hiddenBrand?.key, listed, this.state.lang, watch, target]);
    known.version = this.state.version;
    known.view = { listed, opened, note, hidden, brand, hiddenBrand, watch, target, signature };
    return known.view;
  },

  // Hlídání produktu: { watched, action, hint, label, name, title }. action = co udělá klik na zvoneček (stejně jako
  // u položky seznamu – AlzaCore.getWatchAction): "stop" vypne samostatné hlídání (hlídání přes seznam zůstane),
  // "start" ho zapne (nehlídaný produkt, hlídání jen po nákupu), null = hlídá ho jen seznam (vypíná se u seznamu).
  // hint = klíč textu, který to říká v bublině; name = přístupný název štítku bez tlačítka („Hlídáte – v seznamu Elektro“)
  describeWatch(product) {
    const reasons = AlzaCore.getWatchReasons(product.url, this.state.domainKey, {
      productKey: product.key, // Spočítaný jednou v readProduct – popis dlaždic se přepočítává po každé změně dat
      watchProducts: this.state.watchProducts,
      listIndex: this.state.listIndex,
      purchases: this.state.purchases,
      watchPurchases: this.state.watchPurchases,
    });
    const { action, hint } = AlzaCore.getWatchAction(reasons);
    if (!reasons.watched) return { watched: false, action };
    const translate = (...args) => this.translate(...args);
    // Jen přes jeden seznam: na štítku jeho název (víc říká než „Hlídáte“), jinak „Hlídáte“ a důvody v bublině
    const label = !reasons.own && !reasons.purchaseUntil && reasons.lists.length === 1 ? reasons.lists[0] : this.translate("watchMarkerTitle");
    const lines = [this.translate("watchMarkerTitle"), ...AlzaCore.formatWatchReasons(reasons, translate, this.state.lang)];
    return { watched: true, action, hint, label, name: lines.join(" – "), title: lines.join("\n") };
  },

  // Cílová cena: { text, title, reached } – dosažení podle poslední kontroly na pozadí (below), cena dlaždice se nečte
  describeTarget(product) {
    const target = this.state.targets[product.key];
    if (!target || typeof target.price !== "number") return null;
    const value = AlzaCore.formatTargetValue(target.price, target, this.state.domainKey, this.state.lang);
    return { text: this.translate("memoryTarget", value), title: `${this.translate("targetLabel")}: ${value}`, reached: Boolean(target.below) };
  },

  // Samostatné hlídání z výpisu – stejný záznam jako tlačítko na kartě produktu. Štítek překreslí storage.onChanged
  async setWatched(item, product, enabled) {
    const key = AlzaCore.storageKeys.watchProducts;
    if (!enabled) return AlzaStore.run({ type: "patchMap", key, remove: [product.key] });
    // Stejný záznam jako z karty produktu a ze zvonečku v seznamu (AlzaCore.createWatchEntry)
    const entry = AlzaCore.createWatchEntry({ url: product.url, name: product.name, image: this.readImage(item) }, this.state.domainKey, window.location.href);
    if (!entry) return;
    await AlzaStore.run({ type: "patchMap", key, set: { [product.key]: entry }, keep: ["since"] });
    // Cena dlaždice do historie jako výchozí bod první kontroly na pozadí (karta produktu to dělá přes
    // recordProductPageVisit) – bez ní by se zlevnění mezi kliknutím a první kontrolou neohlásilo. Zapisuje
    // browsing.js se svými pojistkami (přihlášení, DPH, cena „od …“); bez něj hlídání platí i tak
    if (typeof AlzaBrowsing !== "undefined") await AlzaBrowsing.recordWatched(item);
  },

  scan() {
    const items = document.querySelectorAll(this.selectors.item);
    if (!this.state.loaded) {
      if (items.length > 0) this.load().catch((error) => console.error("AllyZap – paměť prohlížení:", error));
      return;
    }
    this.readProducers();
    let hiddenCount = 0;
    let changed = false;
    items.forEach((item) => {
      const known = this.readItem(item);
      const view = known ? this.describe(item, known) : null;
      const hidden = view?.hidden || null;
      if (hidden) hiddenCount++;
      if (hidden && item.getAttribute(this.hiddenAttribute) !== hidden) {
        item.setAttribute(this.hiddenAttribute, hidden);
        changed = true;
      } else if (!hidden && item.hasAttribute(this.hiddenAttribute)) {
        item.removeAttribute(this.hiddenAttribute);
        changed = true;
      }
      // Hlídaný produkt (i jen s cílovou cenou) pro filtr „Jen hlídané“ (category.js)
      const watched = Boolean(view && (view.watch.watched || view.target));
      if (item.hasAttribute(this.watchedAttribute) !== watched) {
        item.toggleAttribute(this.watchedAttribute, watched);
        changed = true;
      }
      if (view) this.paintBadge(item, known.product, view);
      else item.querySelector(`.${this.badgeClass}`)?.remove(); // Dlaždice přepsaná reklamou
    });
    this.paintBar(hiddenCount);
    // Počty filtru slev, „Seřazeno N“ a kandidáti „Spočítat provoz“ (category.js) skryté produkty vynechávají –
    // změnu atributu samy nezachytí (sledují jen přidané a odebrané prvky)
    if (changed && typeof AlzaUnitPrice !== "undefined") AlzaUnitPrice.scheduleUpdate();
  },

  // Štítek nad názvem produktu: prohlédnuto / poznámka / skrýt (nebo vrátit). Beze změny se nepřekresluje
  paintBadge(item, product, view) {
    const { listed, opened, note, hidden, brand, hiddenBrand, watch, target, signature } = view;
    let badge = item.querySelector(`.${this.badgeClass}`);
    // Mimo výpis jsou jen hlídání, cílová cena, „prohlédnuto“ a poznámka – bez nich není co ukázat
    if (!listed && !opened && !note && !watch.watched && !target) {
      badge?.remove();
      return;
    }
    if (badge?.dataset.signature === signature) return;
    // Uživatel klikl s fokusem klávesnice na tlačítko tohoto štítku: po překreslení patří fokus novému tlačítku
    // téhož druhu (Hlídat → Nehlídat) – jinak by spadl na stránku
    const refocus = badge && this.state.refocus && badge.contains(this.state.refocus) ? this.state.refocus.dataset.control : null;
    badge?.remove();
    badge = AlzaPriceTracker.createEl("div", this.badgeClass);
    badge.dataset.signature = signature;
    if (watch.watched) {
      // Štítek je zároveň tlačítko – jeden zvoneček jako u položky seznamu: samostatné hlídání klik vypne (hlídání
      // přes seznam zůstává), hlídání jen po nákupu klikem přibude samostatné. Hlídání jen přes seznam se tu
      // vypnout nedá – štítek ukazuje důvody. Mimo výpis se nezapíná (není tam ani obrysové „Hlídat“)
      const action = watch.action === "stop" || (watch.action === "start" && listed) ? watch.action : null;
      // Ve výpisu jen plný zvoneček na místě obrysového „Hlídat“ (text v bublině): se „Skrýt“ a „Skrýt značku …“
      // se text do řádku dlaždice nevešel a tlačítka odskočila na další řádek
      const compact = listed;
      const text = compact ? "" : watch.label;
      const chip = action
        ? this.createAction(text, () => this.setWatched(item, product, action === "start"), this.translate(action === "start" ? "memoryWatchLabel" : "memoryUnwatchLabel", product.name), "watch")
        : AlzaPriceTracker.createEl("span", "", text);
      if (compact && !action) {
        // Celé znění („Hlídáte – v seznamu Elektro“) – samotný název seznamu neříká, co ikona znamená
        chip.setAttribute("role", "img");
        chip.setAttribute("aria-label", watch.name);
      }
      chip.className = `${this.badgeClass}-watch${action ? ` ${this.badgeClass}-watch--button` : ""}${compact ? ` ${this.badgeClass}-watch--icon` : ""}`;
      chip.title = action ? `${watch.title}\n${this.translate(watch.hint)}` : watch.title;
      badge.appendChild(AlzaIcons.prepend(chip, "bell", { tone: true }));
    }
    if (target) {
      const chip = AlzaPriceTracker.createEl("span", `${this.badgeClass}-target${target.reached ? ` ${this.badgeClass}-target--reached` : ""}`, target.text);
      chip.title = target.title;
      badge.appendChild(AlzaIcons.prepend(chip, "target", { tone: true }));
    }
    if (opened) {
      // Jen ikona oka a datum (štítků je nad názvem víc a do řádku dlaždice se nevešly), celé znění v bublině
      const date = AlzaCore.formatTextDate(opened, this.state.lang);
      const seen = AlzaPriceTracker.createEl("span", `${this.badgeClass}-seen`, date);
      seen.title = this.translate("memorySeen", date);
      badge.appendChild(AlzaIcons.prepend(seen, "visibility", { tone: true }));
    }
    if (note) {
      const noteChip = AlzaPriceTracker.createEl("span", `${this.badgeClass}-note`, note);
      noteChip.title = note;
      badge.appendChild(AlzaIcons.prepend(noteChip, "flag", { tone: true }));
    }
    if (listed) {
      const menu = AlzaPriceTracker.createEl("span", `${this.badgeClass}-actions`);
      if (hidden === "brand" && hiddenBrand) {
        menu.appendChild(
          this.createAction(
            this.translate("memoryShowBrand", hiddenBrand.name),
            () => AlzaStore.run({ type: "patchMap", key: AlzaCore.storageKeys.hiddenBrands, remove: [hiddenBrand.key] }),
            null,
            "brand"
          )
        );
      } else if (hidden) {
        menu.appendChild(
          this.createAction(
            this.translate("memoryShowProduct"),
            () => AlzaStore.run({ type: "patchMap", key: AlzaCore.storageKeys.hidden, remove: [product.key] }),
            this.translate("memoryShowProductLabel", product.name),
            "hide"
          )
        );
      } else {
        // Hlídat samostatně – jako tlačítko na kartě produktu, bez otevírání detailu. Jen ikona zvonečku (text
        // v bublině a přístupném názvu): se „Skrýt značku …“ by se tři textová tlačítka do řádku dlaždice nevešla.
        // První – na místě štítku „Hlídáte“, který ho po zapnutí nahradí (klikem na štítek se hlídání vypne).
        // Jen u nehlídaného produktu – hlídaný má jediný zvoneček ve štítku
        if (!watch.watched && watch.action === "start") {
          const action = this.createAction("", () => this.setWatched(item, product, true), this.translate("memoryWatchLabel", product.name), "watch");
          action.classList.add(`${this.badgeClass}-action--icon`);
          action.title = `${this.translate("productWatch")}\n${this.translate("productWatchHint")}`;
          menu.appendChild(AlzaIcons.prepend(action, "bell-outline", { tone: true }));
        }
        // Přístupný název nese i název produktu – tlačítek „Skrýt“ je ve výpisu tolik, kolik dlaždic
        menu.appendChild(
          this.createAction(
            this.translate("memoryHideProduct"),
            () => AlzaStore.run({ type: "patchMap", key: AlzaCore.storageKeys.hidden, set: { [product.key]: { url: product.url, domain: this.state.domainKey, name: product.name, at: Date.now() } } }),
            this.translate("memoryHideProductLabel", product.name),
            "hide"
          )
        );
        if (brand) {
          menu.appendChild(
            this.createAction(
              this.translate("memoryHideBrand", brand.name),
              () => AlzaStore.run({ type: "patchMap", key: AlzaCore.storageKeys.hiddenBrands, set: { [brand.key]: { name: brand.name, at: Date.now() } } }),
              null,
              "brand"
            )
          );
        }
      }
      badge.appendChild(menu);
    }
    // Nad název produktu (v toku dlaždice) – roh dlaždice patří Alze (štítek „Sponzorováno“, energetická třída)
    const link = item.querySelector(this.selectors.name);
    if (link) link.before(badge);
    else item.appendChild(badge);
    if (refocus) {
      this.state.refocus = null;
      [...badge.querySelectorAll("button")].find((button) => button.dataset.control === refocus)?.focus();
    }
  },

  // label = přístupný název (aria-label), když samotný text tlačítka neříká, čeho se týká; control = druh tlačítka
  // (watch / hide / brand) – podle něj dostane fokus tlačítko, které ho po překreslení štítku nahradí (paintBadge)
  createAction(text, onClick, label = null, control = null) {
    const button = AlzaPriceTracker.createEl("button", `${this.badgeClass}-action`, text);
    button.type = "button";
    if (label) button.setAttribute("aria-label", label);
    if (control) button.dataset.control = control;
    button.addEventListener("click", (event) => {
      if (!event.isTrusted) return; // Jen skutečný klik uživatele, ne událost vyvolaná skriptem stránky
      event.preventDefault();
      event.stopPropagation(); // Klik nesmí otevřít produkt
      // Fokus zapamatovat před vypnutím tlačítka – jen fokus z klávesnice; po kliku myší by tlačítka dlaždice
      // zůstala kvůli fokusu vidět i po odjetí myši
      this.state.refocus = control && document.activeElement === button && button.matches(":focus-visible") ? button : null;
      button.disabled = true;
      onClick()
        .catch((error) => console.error("AllyZap – skrytí ve výpisu:", error))
        .finally(() => {
          // Štítek překreslí storage.onChanged; když se úložiště nezměnilo (nebo zápis selhal), zůstává tohle
          // tlačítko – nesmí zůstat vypnuté. Zapamatovaný fokus platí jen pro překreslení po tomto kliknutí
          // (změna úložiště může přijít až chvíli po odpovědi služby na pozadí)
          button.disabled = false;
          if (this.state.refocus !== button) return;
          setTimeout(() => {
            if (this.state.refocus === button) this.state.refocus = null;
          }, this.refocusMs);
        });
    });
    return button;
  },

  // Nad výpisem: „Skryto N · Zobrazit / Schovat“ – jen když je ve výpisu něco skrytého
  paintBar(count) {
    let bar = document.querySelector(`.${this.barClass}`);
    const container = document.querySelector(this.selectors.container);
    if (count === 0 || !container) {
      bar?.remove();
      if (count === 0) {
        // Nic skrytého: přepínač „Zobrazit skryté“ se vrací do výchozího stavu – jinak by další skrytý produkt
        // zmizel a lišta nabízela „Skrýt je znovu“
        this.state.showHidden = false;
        document.documentElement.removeAttribute(this.showAttribute);
      }
      return;
    }
    const signature = `${count}|${this.state.showHidden}`;
    const next = bar?.nextElementSibling;
    if (bar?.dataset.signature === signature && (next === container || next?.classList.contains("alza-price-tracker-listing-bar"))) return;
    bar?.remove();
    bar = AlzaPriceTracker.createEl("div", `${this.barClass} alza-price-tracker-listing-bar`);
    bar.dataset.signature = signature;
    bar.appendChild(AlzaCore.createToolbarLogo(document));
    bar.appendChild(AlzaIcons.prepend(AlzaPriceTracker.createEl("span", `${this.barClass}-text`, this.translate("memoryHiddenCount", count)), "visibility", { tone: true }));
    const toggle = AlzaPriceTracker.createEl("button", `${this.badgeClass}-action`, this.translate(this.state.showHidden ? "memoryHideAgain" : "memoryShowHidden"));
    toggle.type = "button";
    toggle.addEventListener("click", () => {
      this.state.showHidden = !this.state.showHidden;
      if (this.state.showHidden) document.documentElement.setAttribute(this.showAttribute, "");
      else document.documentElement.removeAttribute(this.showAttribute);
      this.scan();
    });
    bar.appendChild(toggle);
    container.before(bar);
  },
};

AlzaListingMemory.init().catch((error) => console.error("AllyZap – paměť prohlížení:", error));
