// Content script (část AlzaPriceTracker): Hlídání seznamu na pozadí: synchronizace hlídaného seznamu, zvonečky v záložkách.
// Načítá se po content.js a před content/start.js (manifest) – metody sdílí objekt AlzaPriceTracker
Object.assign(AlzaPriceTracker, {
  // === Hlídání seznamu na pozadí (src/background.js) ===
  // Složení seznamu zná jen stránka, proto se hlídaný seznam aktualizuje při každém otevření.
  // Hlídá se celý seznam (ne jednotlivé položky), takže přesun položky mezi seznamy nic nerozbije.

  getWatchKey(listId) {
    return `${this.getAlzaDomain()}|${listId}`;
  },

  // Položky otevřeného seznamu pro hlídaný seznam: { adresa: { name, image } } – ověřená adresa Alzy, zkrácený název
  // a obrázek jen z CDN Alzy (AlzaCore.sanitizeProductRef; obrázek řádku může být zástupný data: nebo cizí)
  getWatchedListProducts() {
    const products = {};
    document.querySelectorAll(this.selectors.listItem).forEach((item) => {
      const product = this.getProductInfo(item);
      const ref = product && AlzaCore.sanitizeProductRef(product, window.location.href);
      if (ref?.url) products[ref.url] = { name: ref.name, image: ref.image };
    });
    return products;
  },

  getSelectedListName() {
    return document.querySelector(`${this.selectors.selectedListTab} ${this.selectors.listTabName}`)?.textContent.trim() || null;
  },

  // Počet položek ze záložky otevřeného seznamu "(11)"; null = záložka / počet nenalezen
  getSelectedListCount() {
    const text = document.querySelector(`${this.selectors.selectedListTab} ${this.selectors.listTabCount}`)?.textContent || "";
    const match = text.match(/\d+/);
    return match ? Number(match[0]) : null;
  },

  buildWatchedList(listId, existing) {
    return {
      domain: this.getAlzaDomain(),
      listId,
      // Název ze záložky (při přejmenování se při dalším otevření aktualizuje)
      name: AlzaCore.clipProductName(this.getSelectedListName() || existing?.name || document.title.split("|")[0]) || listId,
      url: window.location.href,
      since: existing?.since || Date.now(),
      syncedAt: Date.now(),
      products: this.getWatchedListProducts(),
    };
  },

  // Prázdná stránka patří hlídanému seznamu: uživatel je přihlášený a vybraná záložka se jmenuje jako uložený seznam.
  // Adresa s listId hlídaného seznamu totiž může ukazovat cizí prázdnou záložku „(0)“ – jiný účet, odhlášení,
  // smazaný seznam, pomalé přepnutí záložek. Pak se nic nepřepisuje (obsah seznamu doplní kontrola na pozadí z API)
  isOwnEmptyList(existing) {
    if (AlzaCore.getLoginState(document) !== true) return false;
    // Uložené jméno je ze záložky, nebo z API seznamu (kontrola na pozadí) – mezery a velikost písmen nerozhodují
    const normalize = (name) => String(name || "").replace(/\s+/g, " ").trim().toLocaleLowerCase();
    const tabName = normalize(this.getSelectedListName());
    return tabName !== "" && tabName === normalize(existing?.name);
  },

  // allowEmpty: seznam je opravdu prázdný (záložka ukazuje „(0)“ i po ustálení stránky – reloadPrices) – hlídaný
  // seznam se vyprázdní, ale jen přihlášenému a když záložka patří tomuto seznamu (isOwnEmptyList); jinak prázdný
  // DOM nic nepřepíše
  async syncWatchedList(listId, { allowEmpty = false } = {}) {
    const storageKey = AlzaCore.storageKeys.watchLists;
    const key = this.getWatchKey(listId);
    const existing = (await this.getStorageData(storageKey))[storageKey]?.[key];
    if (!existing) return;

    const list = this.buildWatchedList(listId, existing);
    // Prázdný seznam v DOM spíš znamená nedokončené vykreslení než smazání všech položek – kromě potvrzené nuly
    if (Object.keys(list.products).length === 0 && !(allowEmpty && this.getSelectedListCount() === 0)) return;
    if (Object.keys(list.products).length === 0 && !this.isOwnEmptyList(existing)) return;
    // Pojistka proti položkám jiného seznamu (přepínání záložek): počet položek na stránce musí sedět
    // s počtem u vybrané záložky, jinak raději nic nepřepsat – synchronizuje se při dalším otevření
    const tabCount = this.getSelectedListCount();
    if (tabCount !== null && tabCount !== document.querySelectorAll(this.selectors.listItem).length) return;
    // update = jen pokud se mezitím nepřestal hlídat (popup, jiná záložka)
    await AlzaStore.run({ type: "patchMap", key: storageKey, update: { [key]: list }, keep: ["since"] });
  },

  // Změny produktů otevřeného seznamu jsou viděny – služba na pozadí je odečte z čísla na ikoně
  markListSeen(items) {
    const keys = [...items]
      .map((item) => item.querySelector(this.selectors.productLink)?.href)
      .filter(Boolean)
      .map((url) => this.getProductKey(url));
    if (keys.length === 0) return;
    // Po aktualizaci rozšíření je kontext stránky neplatný (vyhodí hned) – číslo na ikoně pak nevadí
    try {
      Promise.resolve(chrome.runtime.sendMessage({ action: "watchSeen", keys })).catch(() => {});
    } catch {
      // ignorovat
    }
  },

  async getWatchState() {
    const listId = this.state.listId;
    if (!listId) return { listId: null, watched: false };
    const storageKey = AlzaCore.storageKeys.watchLists;
    const list = ((await this.getStorageData(storageKey))[storageKey] || {})[this.getWatchKey(listId)];
    return this.describeWatchState(listId, list);
  },

  // Seznam z importované zálohy nemusí mít products
  describeWatchState(listId, list) {
    return { listId, watched: Boolean(list), name: list?.name, count: Object.keys(list?.products || {}).length };
  },

  async setListWatched(enabled) {
    const listId = this.state.listId;
    if (!listId) return this.getWatchState();

    const storageKey = AlzaCore.storageKeys.watchLists;
    const key = this.getWatchKey(listId);
    const existing = (await this.getStorageData(storageKey))[storageKey]?.[key];
    const lists = await AlzaStore.run({
      type: "patchMap",
      key: storageKey,
      ...(enabled ? { set: { [key]: this.buildWatchedList(listId, existing) }, keep: ["since"] } : { remove: [key] }),
    });
    return this.describeWatchState(listId, lists[key]);
  },

  // Zvoneček v záložkách seznamů. Záložky nemají listId (to je jen v URL otevřeného seznamu),
  // proto se přepíná jen u otevřeného seznamu a ostatní hlídané seznamy se označí podle názvu.
  // Do záložek se nevkládá žádný prvek – React by při hydrataci narazil na cizí uzel a překreslil
  // celý seznam i s cenami. Zvoneček je ::after přes CSS třídu a klik se pozná podle pozice.
  setupWatchBells() {
    const storageKey = AlzaCore.storageKeys.watchLists;
    this.getStorageData(storageKey)
      .then((data) => {
        this.state.watchLists = data[storageKey] || {};
        this.state.watchVersion = (this.state.watchVersion || 0) + 1;
        this.scheduleWatchBells();
        this.updateWatchMarkers();
      })
      .catch((error) => console.error("Error loading watched lists:", error));

    // Změny z popupu nebo z jiné záložky prohlížeče
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes[storageKey]) return;
      this.state.watchLists = changes[storageKey].newValue || {};
      this.state.watchVersion = (this.state.watchVersion || 0) + 1;
      this.scheduleWatchBells();
      this.updateWatchMarkers(); // Zvonečky u položek – hlídání otevřeného nebo jiného seznamu se změnilo
    });

    // React záložky překresluje (přepnutí seznamu, menu "…") a přepisuje jim třídy – označení doplnit znovu.
    // Stejně tak řádky: zvoneček položky, kterou React vykreslil znovu a ceny se k ní nekreslí (neprodává se)
    const onChange = () => {
      this.scheduleWatchBells();
      this.scheduleFrame("watchMarkers", () => this.addMissingWatchMarkers());
    };
    AlzaCore.createObserver(onChange, { ignoreOwn: true }).observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-testid", "class"],
    });

    // Klik na zvoneček zachytit dřív, než ho dostane React (ten by přepnul seznam)
    ["pointerdown", "mousedown", "click"].forEach((type) =>
      window.addEventListener(type, (event) => this.onWatchBellEvent(event), true)
    );
  },

  scheduleWatchBells() {
    this.scheduleFrame("watchBells", () => this.renderWatchBells());
  },

  // Musí být idempotentní – vlastní změny tříd znovu spouští observer
  renderWatchBells() {
    const domain = this.getAlzaDomain();
    const lists = Object.values(this.state.watchLists).filter((list) => list.domain === domain);
    const watchedNames = new Set(lists.map((list) => list.name));
    const currentWatched = Boolean(this.state.listId && this.state.watchLists[this.getWatchKey(this.state.listId)]);

    document.querySelectorAll(this.selectors.listTab).forEach((tab) => {
      const name = tab.querySelector(this.selectors.listTabName)?.textContent.trim();
      const isCurrent = Boolean(this.state.listId) && tab.matches(this.selectors.selectedListTab);

      // Linka pod záložkou = hlídaný seznam, zvoneček jen u otevřeného seznamu
      this.setTabClass(tab, "alza-price-tracker-watched-tab", isCurrent ? currentWatched : watchedNames.has(name));
      this.setTabClass(tab, "alza-price-tracker-watch-tab", isCurrent);
    });
  },

  // classList.toggle zapíše atribut i beze změny – to by znovu spustilo observer
  setTabClass(tab, className, enabled) {
    if (tab.classList.contains(className) !== enabled) tab.classList.toggle(className, enabled);
  },

  // Příznak na prvku Alzy (data-alza-price-tracker-…) – jen při změně, ať se observer zbytečně nespouští
  setFlag(element, name, enabled) {
    if (element.hasAttribute(name) !== enabled) element.toggleAttribute(name, enabled);
  },

  isOnWatchBell(tab, x, y) {
    const { right, size, tolerance } = this.config.watchBell;
    const rect = tab.getBoundingClientRect();
    const bellRight = rect.right - right;
    const middle = rect.top + rect.height / 2;
    return x >= bellRight - size - tolerance && x <= bellRight + tolerance && Math.abs(y - middle) <= size / 2 + tolerance;
  },

  async onWatchBellEvent(event) {
    if (!event.isTrusted) return; // jen skutečný klik uživatele, ne událost vyvolaná skriptem stránky
    const tab = event.target?.closest?.(".alza-price-tracker-watch-tab");
    if (!tab || !this.isOnWatchBell(tab, event.clientX, event.clientY)) return;
    // Rozšíření bylo aktualizováno – klik nepohltit, zvoneček by stejně nic neuložil
    if (!AlzaCore.isContextAlive()) return;

    event.stopPropagation();
    if (event.type !== "click") return;
    event.preventDefault();

    const watched = Boolean(this.state.watchLists[this.getWatchKey(this.state.listId)]);
    try {
      await this.setListWatched(!watched); // označení překreslí storage.onChanged
    } catch (error) {
      console.error("Error toggling watched list:", error);
    }
  },

  // === Zvoneček u položky seznamu ===
  // Ukazuje, že produkt hlídáte i jinak než otevřeným seznamem: samostatně (karta produktu), v jiném hlídaném
  // seznamu, po nákupu. Hlídání otevřeného seznamu ukazuje záložka – kvůli němu u položek zvoneček není (měly by ho
  // všechny). Nehlídaná položka má po najetí myší šedý obrys – klik ji začne hlídat samostatně, jako tlačítko na kartě.
  // Samostatné hlídání klik vypne, i když produkt hlídá ještě jiný seznam (ten hlídá dál – říká to bublina). Produkt
  // hlídaný jen přes jiný seznam klik nevypne (stejně jako karta produktu), jen ho ukáže (AlzaCore.getWatchAction)

  setupItemWatch() {
    const { watchProducts, purchases, settings } = AlzaCore.storageKeys;
    const apply = (values) => {
      if (watchProducts in values) this.state.watchProducts = values[watchProducts] || {};
      if (purchases in values) this.state.purchases = values[purchases] || {};
      if (settings in values) this.state.watchPurchases = { ...AlzaCore.defaultSettings, ...values[settings] }.watchPurchases !== false;
      this.state.watchVersion = (this.state.watchVersion || 0) + 1;
    };
    chrome.storage.local
      .get([watchProducts, purchases, settings])
      .then((data) => {
        apply({ [watchProducts]: data[watchProducts], [purchases]: data[purchases], [settings]: data[settings] });
        this.state.itemWatchReady = true;
        this.updateWatchMarkers();
      })
      .catch((error) => console.error("Error loading watched products:", error));

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !this.state.itemWatchReady) return;
      const changed = [watchProducts, purchases, settings].filter((key) => changes[key]);
      if (changed.length === 0) return;
      apply(Object.fromEntries(changed.map((key) => [key, changes[key].newValue])));
      this.updateWatchMarkers();
    });
  },

  // Index hlídaných seznamů podle čísla produktu – jen po změně seznamů (setupWatchBells), ne u každé položky
  getWatchListIndex() {
    if (this.state.watchIndexSource !== this.state.watchLists) {
      this.state.watchIndexSource = this.state.watchLists;
      this.state.watchIndex = AlzaCore.getWatchedListIndex(this.state.watchLists, this.getAlzaDomain());
    }
    return this.state.watchIndex;
  },

  updateWatchMarkers() {
    document.querySelectorAll(this.selectors.listItem).forEach((item) => this.updateWatchMarker(item));
  },

  // Řádky, které zvoneček nemají: React řádek vykreslil znovu a ceny se k němu nekreslí (neprodávaný produkt) –
  // zvoneček by mu jinak doplnila až další změna hlídání. Řádky se zvonečkem nechává být (volá se po každé změně
  // stránky – i po změně třídy body při rolování). Řádek, který podle stejného stavu hlídání zvoneček mít nemá
  // (nehlídaný produkt v hlídaném seznamu), se znovu nepočítá (state.watchMarkerRows)
  addMissingWatchMarkers() {
    if (!this.state.itemWatchReady) return;
    document.querySelectorAll(this.selectors.listItem).forEach((item) => {
      if (item.querySelector(".alza-price-tracker-watch-marker")) return;
      const known = this.state.watchMarkerRows?.get(item);
      if (known && !known.marker && known.signature === this.getWatchMarkerSignature(item)) return;
      this.updateWatchMarker(item);
    });
  },

  // Produkt v řádku a stav hlídání, podle kterého se zvoneček kreslil (watchVersion se zvýší po každé změně hlídání)
  getWatchMarkerSignature(itemElement) {
    const url = itemElement.querySelector(this.selectors.productLink)?.href || "";
    return `${url}|${this.state.listId}|${this.state.watchVersion || 0}`;
  },

  // Hlídání produktu v řádku podle dnešního stavu: { url, reasons, listWatched, action, hint } (AlzaCore.getWatchReasons,
  // getWatchAction) nebo null (řádek bez odkazu na produkt). Produkt se bere z odkazu řádku, ne z dat vykreslené
  // ceny – řádek bez ceny (produkt se neprodává) by jinak zvoneček neměl a samostatné hlídání by u něj nešlo vypnout
  getItemWatch(itemElement) {
    const url = itemElement.querySelector(this.selectors.productLink)?.href;
    if (!url) return null;
    const listKey = this.state.listId ? this.getWatchKey(this.state.listId) : null;
    const listWatched = Boolean(listKey && this.state.watchLists[listKey]);
    const reasons = AlzaCore.getWatchReasons(url, this.getAlzaDomain(), {
      watchProducts: this.state.watchProducts,
      listIndex: this.getWatchListIndex(),
      purchases: this.state.purchases,
      watchPurchases: this.state.watchPurchases,
      skipListKey: listKey,
    });
    return { url, reasons, listWatched, ...AlzaCore.getWatchAction(reasons, { inList: listWatched }) };
  },

  updateWatchMarker(itemElement) {
    const priceContainer = itemElement.querySelector(this.selectors.priceContainer);
    const watch = priceContainer && this.getItemWatch(itemElement);
    if (!watch) return;
    const previous = priceContainer.querySelector(".alza-price-tracker-watch-marker");
    // Zvoneček se staví znovu – fokus klávesnice patří novému (jinak by po přepnutí spadl na stránku).
    // watchMarkerFocus = zvoneček, na který uživatel klikl s fokusem (vypnuté tlačítko si ho držet nemusí)
    const refocus = Boolean(previous) && (document.activeElement === previous || this.state.watchMarkerFocus === previous);
    previous?.remove();
    if (!this.state.itemWatchReady) return;

    const { reasons, listWatched, action, hint } = watch;
    // Hlídaný otevřený seznam už produkt hlídá – nabízet „Hlídat“ by bylo matoucí
    const marked = reasons.watched || !listWatched;
    (this.state.watchMarkerRows ??= new WeakMap()).set(itemElement, { signature: this.getWatchMarkerSignature(itemElement), marker: marked });
    if (!marked) return;

    // Hlídání jen přes jiný seznam se vypíná u seznamu – klik by tu nic nezměnil (action null)
    const marker = this.createEl(action ? "button" : "span", `alza-price-tracker-watch-marker alza-price-tracker-watch-marker--${reasons.watched ? "on" : "off"}`);
    AlzaIcons.prepend(marker, reasons.watched ? "bell" : "bell-outline", { tone: true });
    const lines = reasons.watched
      ? [this.translate("watchMarkerTitle"), ...AlzaCore.formatWatchReasons(reasons, (...args) => this.translate(...args), this.state.uiLanguage || this.state.language || "cz")]
      : null;
    marker.title = lines ? [...lines, this.translate(hint)].join("\n") : `${this.translate("productWatch")}\n${this.translate("productWatchHint")}`;
    if (action) {
      marker.type = "button";
      marker.setAttribute("aria-label", `${this.translate(action === "stop" ? "productUnwatch" : "productWatch")}: ${this.getProductInfo(itemElement)?.name || ""}`);
      marker.addEventListener("click", (event) => this.onWatchMarkerClick(event, itemElement, marker));
    } else {
      // Značka bez tlačítka potřebuje přístupný název sama: title nestačí – karta při najetí myší ho z prvku
      // odebírá (price-card.js). „Hlídáte – v seznamu Elektro“
      marker.setAttribute("role", "img");
      marker.setAttribute("aria-label", lines.join(" – "));
    }

    // Zvoneček vlevo od terče (za součtem více kusů) – šipka hodnocení zůstává těsně u ceny
    const indicators = this.getPriceIndicators(priceContainer);
    const total = indicators.querySelector(":scope > .alza-price-tracker-quantity-total");
    if (total) total.after(marker);
    else indicators.prepend(marker);
    if (refocus) {
      this.state.watchMarkerFocus = null;
      // Po vypnutí samostatného hlídání může zůstat jen značka (hlídá jiný seznam) – fokus dostane i ona
      if (!action) marker.tabIndex = -1;
      marker.focus();
    }
    // Zvoneček posouvá sloupec se součtem více kusů – po vykreslení znovu změřit, jestli se vejde
    this.scheduleFrame("fitQuantityTotals", () => this.fitQuantityTotals());
  },

  // Klik na zvoneček řádku. Co udělá, se určí až teď z dnešního stavu, ne z doby vykreslení – React mohl řádek
  // mezitím použít pro jiný produkt a hlídání se mohlo změnit jinde (popup, jiná záložka)
  onWatchMarkerClick(event, itemElement, marker) {
    if (!event.isTrusted) return; // Jen skutečný klik uživatele, ne událost vyvolaná skriptem stránky
    // Po aktualizaci rozšíření (osiřelá stránka) klik nepohltit – nic by se neuložilo
    if (!AlzaCore.isContextAlive()) return;
    event.preventDefault();
    event.stopPropagation(); // Klik nesmí otevřít produkt ani historii
    if (marker.disabled) return;
    const action = this.getItemWatch(itemElement)?.action;
    this.hidePriceCard?.();
    if (!action) {
      this.updateWatchMarker(itemElement); // Produkt teď hlídá jen jiný seznam – ukázat to místo tlačítka
      return;
    }
    this.state.watchMarkerFocus = document.activeElement === marker ? marker : null;
    marker.disabled = true;
    this.setListItemWatched(itemElement, action === "start")
      .catch((error) => console.error("Error toggling product watch:", error))
      .finally(() => {
        // Zvoneček překreslí storage.onChanged. Když se úložiště nezměnilo (mazaný záznam už neexistoval) nebo zápis
        // selhal, zůstal by tenhle vypnutý – překreslit ho podle dnešního stavu
        if (marker.isConnected) this.updateWatchMarker(itemElement);
        if (this.state.watchMarkerFocus === marker) this.state.watchMarkerFocus = null; // Řádek mezitím zmizel
      });
  },

  // Samostatné hlídání produktu z řádku seznamu – stejný záznam jako tlačítko na kartě produktu (setProductWatched).
  // Produkt zjistit až při kliknutí – React mohl řádek mezitím použít pro jiný. Zvoneček překreslí storage.onChanged
  async setListItemWatched(itemElement, enabled) {
    const product = this.getProductInfo(itemElement);
    if (!product) return;
    const key = this.getProductKey(product.url);
    // Záznam jako z karty produktu a z výpisu (AlzaCore.createWatchEntry – ověřená adresa, název, obrázek)
    const entry = enabled ? AlzaCore.createWatchEntry(product, this.getAlzaDomain(), window.location.href) : null;
    if (enabled && !entry) return;
    await AlzaStore.run({
      type: "patchMap",
      key: AlzaCore.storageKeys.watchProducts,
      ...(enabled ? { set: { [key]: entry }, keep: ["since"] } : { remove: [key] }),
    });
  },
});
