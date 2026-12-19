// Content script (část AlzaPriceTracker): Historie cen: čtení a zápis historie, dialog historie s dlaždicemi a legendou.
// Načítá se po content.js a před content/start.js (manifest) – metody sdílí objekt AlzaPriceTracker
Object.assign(AlzaPriceTracker, {
  // === Historie cen ===
  // Každý produkt má vlastní klíč, takže hlavní záznam cen nebobtná. Řádky seznamu a košíku čtou historii (hodnocení
  // cen) jedním čtením za průchod a drží ji v mezipaměti (getDisplayHistories); dialog a karta detailu čtou čerstvou
  // (getDisplayHistory). Ukládá se jen změna cen/dostupnosti (záznam { t, s, p, a }):
  //   t = kdy byl stav poprvé zjištěn, s = poslední kontrola se stejným stavem,
  //   p = { typ: cena }, a = kód dostupnosti (in/order/expected/out, jinak text, null = neznámá)

  getHistoryKey(productUrl) {
    return AlzaCore.getHistoryKey(this.getAlzaDomain(), productUrl);
  },

  async getPriceHistory(productUrl) {
    const key = this.getHistoryKey(productUrl);
    const data = await this.getStorageData(key);
    return AlzaCore.normalizeHistory(data[key], this.state.language);
  },

  // Pro zobrazení – bez záznamů, které se liší jen názvem produktu (nezapisovat zpět)
  async getDisplayHistory(productUrl) {
    return AlzaCore.getPriceChangeHistory(await this.getPriceHistory(productUrl));
  },

  // Historie pro zobrazení u víc produktů (řádky seznamu, košík): Map(adresa → záznamy). Co je v mezipaměti, se nečte;
  // ostatní jedním čtením storage pro všechny produkty – i když je chtějí řádky jednotlivě během téhož průchodu
  // (queueHistoryRead). Vrácená pole jsou sdílená, nemění se
  async getDisplayHistories(urls) {
    this.watchHistoryCache();
    const cache = this.state.historyCache;
    const result = new Map();
    const missing = [];
    urls.forEach((url) => {
      const key = this.getProductKey(url);
      if (cache.has(key)) result.set(url, cache.get(key));
      else missing.push(url);
    });
    if (missing.length > 0) {
      const loaded = await this.queueHistoryRead(missing);
      missing.forEach((url) => result.set(url, loaded.get(this.getProductKey(url)) || []));
    }
    return result;
  },

  // Čtení historie odložené na konec synchronního průchodu (mikroúloha): žádosti všech řádků vykreslených najednou
  // se sloučí do jednoho chrome.storage.local.get. Vrací Map(klíč produktu → záznamy)
  queueHistoryRead(urls) {
    let batch = this.state.historyBatch;
    if (!batch) {
      batch = { urls: new Set() };
      batch.promise = Promise.resolve().then(() => {
        if (this.state.historyBatch === batch) this.state.historyBatch = null;
        return this.readHistories([...batch.urls]);
      });
      this.state.historyBatch = batch;
    }
    urls.forEach((url) => batch.urls.add(url));
    return batch.promise;
  },

  async readHistories(urls) {
    const { historyReading: reading, historyDirty: dirty } = this.state;
    const keys = new Map(urls.map((url) => [this.getProductKey(url), this.getHistoryKey(url)]));
    keys.forEach((storageKey, key) => reading.set(key, (reading.get(key) || 0) + 1));
    let data;
    try {
      data = await this.getStorageData([...keys.values()]);
    } finally {
      keys.forEach((storageKey, key) => {
        const left = reading.get(key) - 1;
        if (left > 0) reading.set(key, left);
        else reading.delete(key);
      });
    }
    const result = new Map();
    keys.forEach((storageKey, key) => {
      const entries = AlzaCore.getPriceChangeHistory(AlzaCore.normalizeHistory(data[storageKey], this.state.language));
      result.set(key, entries);
      // Historie se během čtení změnila – přečtené může být staré, do mezipaměti nejde (příště se přečte znovu)
      if (!dirty.has(key)) this.state.historyCache.set(key, entries);
      if (!reading.has(key)) dirty.delete(key);
    });
    return result;
  },

  // Mezipaměť historie podle změn ve storage (zápis z tohoto seznamu, kontrola na pozadí, jiná záložka) – jako
  // state.priceRecords. Posluchač jednou za stránku
  watchHistoryCache() {
    if (this.state.historyCache) return;
    Object.assign(this.state, { historyCache: new Map(), historyReading: new Map(), historyDirty: new Set() });
    const prefix = AlzaCore.storagePrefixes.history;
    const domainPrefix = `${prefix}${this.getAlzaDomain()}_`;
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      Object.keys(changes).forEach((storageKey) => {
        if (!storageKey.startsWith(domainPrefix)) return;
        const key = storageKey.slice(prefix.length);
        this.state.historyCache.delete(key);
        if (this.state.historyReading.has(key)) this.state.historyDirty.add(key);
      });
    });
  },

  getAvailabilityCode(itemElement) {
    const element = itemElement.querySelector(this.selectors.availability);
    if (!element) return null;

    // processAvailabilityText zkracuje text, původní znění je pak v title (na 1. řádku, za ním je nápověda historie)
    const raw = (
      element.classList.contains("alza-price-tracker-dotted-underline")
        ? element.getAttribute("title")?.split("\n")[0]
        : element.textContent
    )?.trim();
    return this.classifyAvailability(raw || null);
  },

  // Text dostupnosti → kód (in/order/expected/out/ended); neznámý text se uloží zkrácený
  classifyAvailability(raw) {
    return AlzaCore.classifyAvailability(raw, this.state.language);
  },

  getAvailabilityLabel(code) {
    return AlzaCore.getAvailabilityLabel(code, this.state.uiLanguage || this.state.language);
  },

  getAvailabilityColor(code) {
    const colors = this.config.historyAvailabilityColors;
    return colors[code] || colors.other;
  },

  // name = nadpis stránky produktu – v historii se uloží jen při změně
  recordPriceHistory(productUrl, prices, availability, previousRecord, name = null) {
    return AlzaStore.run({
      type: "appendHistory",
      domain: this.getAlzaDomain(),
      lang: this.state.language,
      url: productUrl,
      prices,
      availability,
      previousRecord,
      name,
    });
  },

  // Typy cen vzestupně podle poslední známé ceny – stejné pořadí jako ceny v seznamu
  getHistoryTypes(entries) {
    const lastValues = {};
    entries.forEach((entry) => Object.assign(lastValues, entry.p));
    return Object.keys(lastValues).sort((a, b) => lastValues[a] - lastValues[b]);
  },

  getHistoryColor(type) {
    return this.config.historyTypes[type] || "#757575";
  },

  createEl(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  },

  createSvgEl(tag, attrs = {}) {
    const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
    Object.entries(attrs).forEach(([name, value]) => element.setAttribute(name, value));
    return element;
  },

  getProductInfo(itemElement) {
    const link = itemElement.querySelector(this.selectors.productLink);
    if (!link?.href) return null;
    const imageEl = itemElement.querySelector(this.selectors.image);
    const img = imageEl?.tagName === "IMG" ? imageEl : imageEl?.querySelector("img");
    return {
      url: link.href,
      name: link.textContent.trim(),
      image: img?.currentSrc || img?.src || null,
    };
  },

  // product = { url, name, image }; productData = uložený záznam (null → načte se až při kliknutí)
  attachHistoryTrigger(element, product, productData) {
    // Třídu může React přepsat (className dostupnosti) – podle ní by se listener přidal podruhé
    if (this.state.historyTriggers.has(element)) return;
    this.state.historyTriggers.add(element);
    element.classList.add("alza-price-tracker-history-trigger");
    const hint = this.translate("historyHint");
    this.appendTitle(element, hint);
    // Dialog ukazuje uloženou historii – jen skutečný klik uživatele (AlzaCore.onTrustedClick)
    AlzaCore.onTrustedClick(element, (event) => {
      // Po aktualizaci rozšíření (osiřelá stránka) klik nepohltit – dialog by stejně nic nenačetl
      if (!AlzaCore.isContextAlive()) return;
      event.preventDefault();
      event.stopPropagation();
      // React mohl prvek mezitím použít pro jiný produkt (přepnutí seznamu) – produkt zjistit až při kliknutí
      const item = element.closest(this.selectors.listItem);
      const current = item && this.getProductInfo(item);
      const same = !current || current.url === product.url;
      this.openHistoryDialog(same ? product : current, same ? productData : null);
    });
  },

  // Data vykreslené položky seznamu (ceny, změna) – jen pokud v řádku je pořád tentýž produkt. React řádky
  // znovu používá pro jiné produkty a WeakMap podle prvku by vrátila data předchozího
  getItemData(itemElement) {
    const data = itemElement && this.state.itemData.get(itemElement);
    return data && data.url === itemElement.querySelector(this.selectors.productLink)?.href ? data : null;
  },

  // Volá se z posluchačů kliknutí – chyba vykreslení se zapíše do logu, ne jako nezachycená výjimka.
  // Po aktualizaci rozšíření (osiřelá stránka) dialog neotevřít: historie by nešla načíst a dialog by z karty detailu
  // ukázal jen staré údaje karty s „Zatím žádná historie“ – místo něj upozornění s obnovením stránky (content/notices.js)
  openHistoryDialog(product, productData, options = {}) {
    if (!AlzaCore.isContextAlive()) {
      this.showUpdateNotice();
      return Promise.resolve();
    }
    return this.renderHistoryDialog(product, productData, options).catch((error) => console.error("Error opening price history:", error));
  },

  async renderHistoryDialog(product, productData, { focusTarget = false } = {}) {
    let entries = [];
    try {
      entries = await this.getDisplayHistory(product.url);
      productData ??= await this.getPriceRecord(product.url);
    } catch (error) {
      console.error("Error loading price history:", error);
    }

    document.querySelector(".alza-price-tracker-history")?.remove();
    // Ceny bez DPH: dialog sazbou DPH tohoto produktu (na detailu jinak sazba ze stránky)
    this.state.dialogVatRate = AlzaCore.getRecordVatRate(productData);

    // Společný dialog rozšíření (AlzaDialog, src/shared/dialog.js – záhlaví „AllyZap · Historie cen“ s křížkem), širší
    // a bez rámečku kolem obsahu (statistiky, graf, tabulka). Fokus na název produktu (cílová cena z karty: do pole cíle)
    // – ne na křížek
    const productLink = this.createEl("a", "alza-price-tracker-history-product", product.name);
    productLink.href = product.url;
    productLink.target = "_blank";
    productLink.rel = "noopener";
    const { dialog, body, header, heading, closeButton } = AlzaDialog.open({
      title: this.translate("historyTitle"),
      className: "alza-price-tracker-history-dialog",
      closeLabel: this.translate("close"),
      section: false,
      // Bez cílové ceny fokus na celý dialog (tabindex -1, bez rámečku) – odkaz na produkt v nadpisu by po otevření
      // dostal rámeček jako z klávesnice; Tab pak jde na první prvek
      focus: focusTarget
        ? ".alza-price-tracker-history-target-input"
        : () => {
            dialog.tabIndex = -1;
            dialog.focus({ preventScroll: true });
          },
      onClose: () => (this.state.dialogVatRate = null),
    });

    // Záhlaví: obrázek + název produktu (odkaz) pod štítkem „AllyZap · Historie cen“
    if (product.image) {
      const image = this.createEl("img", "alza-price-tracker-history-image");
      image.src = product.image;
      image.alt = "";
      header.prepend(image);
    }
    heading.append(productLink);
    // Poslední kontrola jako drobný údaj vedle křížku (dřív samostatná dlaždice – přetékala do druhého řádku)
    if (entries.length > 0) {
      const lastCheck = this.formatDateTime(entries[entries.length - 1].s);
      header.insertBefore(this.createEl("div", "alza-price-tracker-history-checked", `${this.translate("lastCheck")}: ${lastCheck}`), closeButton);
    }

    body.append(
      this.createHistoryStats(entries, productData),
      ...this.createPriceNotices(entries, productData),
      this.createTargetSection(product, entries, productData)
    );

    if (entries.some((entry) => Object.keys(entry.p).length > 0)) {
      body.append(
        this.createHistoryLegend(entries),
        this.createHistoryChart(entries, productData, this.state.targets[this.getProductKey(product.url)]),
        this.createHistoryTable(entries)
      );
    } else {
      body.append(this.createEl("p", "alza-price-tracker-history-empty", this.getNoPriceNote(entries) || this.translate("historyEmpty")));
    }
  },

  // Historie bez jediné ceny (typicky "Prodej skončil" nebo dlouhodobě nedostupné): místo "zatím žádná
  // historie" říct, od kdy trvá poslední stav dostupnosti. null = žádné záznamy nebo neznámá dostupnost
  getNoPriceNote(entries) {
    const last = entries[entries.length - 1];
    if (!last || last.a === null || last.a === undefined) return null;
    let since = last.t;
    for (let i = entries.length - 1; i >= 0 && entries[i].a === last.a; i--) since = entries[i].t;
    return this.translate("historyNoPrices", this.formatDate(since), this.getAvailabilityLabel(last.a));
  },

  // Prodejní maximum = nejvyšší z nejnižších cen. Uložené maxLowestPrice se sleduje až od jeho zavedení,
  // proto ho doplníme i z historie (vč. prvního záznamu převzatého z dřívějších cen).
  getSellingMax(entries, productData) {
    return this.getHistoricExtreme(entries, productData?.maxLowestPrice, "sellingMax");
  },

  // Historické minimum / ceníkové maximum: uložené v záznamu seznamu, doplněné z historie (produkty mimo
  // seznamy záznam nemají a kontroly z detailu produktu nebo na pozadí se do něj nepromítají)
  // kind: min = nejnižší prodejní cena, max = nejvyšší cena vůbec (ceníková), sellingMax = nejvyšší prodejní cena.
  // Minimum a prodejní maximum jen z cen k zaplacení – cashback a výkup platí jen za podmínek. Uložená hodnota
  // z doby, kterou historie pokrývá, se nebere (starší záznamy ji mohly spočítat i s cashbackem) – historie je přesnější
  getHistoricExtreme(entries, stored, kind) {
    const isBetter = (value, best) => (kind === "min" ? value < best : value > best);
    const covered = kind !== "max" && entries.length > 0 && stored?.timestamp >= entries[0].t;
    let best = typeof stored?.value === "number" && !covered ? stored : null;
    entries.forEach((entry) => {
      const values = Object.values(entry.p);
      if (values.length === 0) return;
      const value = kind === "max" ? Math.max(...values) : AlzaCore.getPlausiblePayNowPrice(entry.p);
      if (value === null) return;
      if (!best || isBetter(value, best.value)) best = { value, timestamp: entry.t };
    });
    return best;
  },

  // Další řádek tooltipu (first = na začátek)
  appendTitle(element, text, { first = false } = {}) {
    if (!text) return;
    const current = this.getTitle(element);
    element.title = current ? (first ? `${text}\n${current}` : `${current}\n${text}`) : text;
  },

  // Text tooltipu i po dobu zobrazení karty (price-card.js title schová do data atributu)
  getTitle(element) {
    return element.title || element.dataset.alzaPriceTrackerTitle || "";
  },

  // Dlaždice s popiskem, hodnotou a podtitulkem (dialog historie: prefix "history", panel produktu: "product").
  // color = barva hodnoty, subColor = barva podtitulku (jen když podtitulek je)
  appendStat(container, prefix, label, value, sub, color = null, subColor = null) {
    const stat = this.createEl("div", `alza-price-tracker-${prefix}-stat`);
    const valueEl = this.createEl("div", `alza-price-tracker-${prefix}-stat-value`, value);
    if (color) valueEl.style.color = color;
    stat.append(this.createEl("div", `alza-price-tracker-${prefix}-stat-label`, label), valueEl);
    if (sub) {
      const subEl = this.createEl("div", `alza-price-tracker-${prefix}-stat-sub`, sub);
      if (subColor) subEl.style.color = subColor;
      stat.appendChild(subEl);
    }
    container.appendChild(stat);
    return stat;
  },

  // Dlaždice: minimum, prodejní a ceníkové maximum, nejnižší za 30 dní, obvyklá cena, začátek sledování
  // (poslední kontrola je v záhlaví vedle křížku)
  createHistoryStats(entries, productData) {
    const stats = this.createEl("div", "alza-price-tracker-history-stats");
    const addStat = (label, value, sub, color, subColor) => this.appendStat(stats, "history", label, value, sub, color, subColor);

    const colors = this.config.historyMilestoneColors;
    [
      { label: "statMin", data: this.getHistoricExtreme(entries, productData?.minPrice, "min"), color: colors.min },
      { label: "statSellingMax", data: this.getSellingMax(entries, productData), color: colors.max, hint: "statSellingMaxHint" },
      { label: "statListMax", data: this.getHistoricExtreme(entries, productData?.maxPrice, "max") },
    ].forEach(({ label, data, color, hint }) => {
      if (typeof data?.value !== "number") return;
      const stat = addStat(
        this.translate(label),
        this.formatPrice(data.value),
        this.formatDateTime(data.timestamp),
        color
      );
      if (hint) stat.title = this.translate(hint);
    });

    // Nejnižší cena za 30 dní – oranžově, když je aktuální sleva podezřelá
    const priceMap = this.getCurrentPriceMap(entries, productData);
    const lowest30 = AlzaCore.getLowestInWindow(entries);
    if (lowest30) {
      const warning = AlzaCore.getDiscountWarning(entries, priceMap);
      // Datum a čas jako u ostatních dlaždic, „údaj za X dní“ (historie kratší než 30 dní) na dalším řádku
      const sub = [this.formatDateTime(lowest30.at), !lowest30.complete && this.translate("discountPartial", this.formatDays(Math.max(1, lowest30.days)))]
        .filter(Boolean)
        .join("\n");
      const stat = addStat(
        this.translate("statLowest30"),
        this.formatPrice(lowest30.value),
        sub,
        warning ? this.config.historyMilestoneColors.target : null
      );
      if (warning) stat.title = this.getDiscountWarningText(warning).hint;
    }

    // Obvyklá cena – v podtitulku hodnocení aktuální ceny (bez nesmyslně nízké ceny)
    const current = AlzaCore.getPlausiblePayNowPrice(priceMap);
    const verdict = AlzaCore.getPriceVerdict(entries, current);
    if (verdict) {
      const { label, hint, color } = this.getVerdictText(verdict, current);
      const stat = addStat(this.translate("statTypical"), this.formatPrice(verdict.typical), label, null, color);
      stat.title = hint;
    }

    // Jen datum, ať se všechny dlaždice vejdou do jednoho řádku (čas je v podtitulku / title). Změny = jen skutečné
    // změny ceny nebo dostupnosti – stejná cena viděná po díře ve sledování je nový záznam, ale ne změna
    if (entries.length > 0) {
      const since = addStat(
        this.translate("trackedSince"),
        this.formatDate(entries[0].t),
        this.translate("changesCount", AlzaCore.countHistoryChanges(entries))
      );
      since.title = this.formatDateTime(entries[0].t);
    }

    return stats;
  },

  createHistoryLegend(entries) {
    const legend = this.createEl("div", "alza-price-tracker-history-legend");

    this.getHistoryTypes(entries).forEach((type) => {
      const item = this.createEl("span", "alza-price-tracker-history-legend-item");
      const swatch = this.createEl("span", "alza-price-tracker-history-swatch");
      swatch.style.background = this.getHistoryColor(type);
      item.append(swatch, this.translate(`type_${type}`));
      legend.appendChild(item);
    });

    [...new Set(entries.map((entry) => entry.a).filter((code) => code !== null))].forEach((code) => {
      const item = this.createEl("span", "alza-price-tracker-history-legend-item");
      const swatch = this.createEl("span", "alza-price-tracker-history-swatch alza-price-tracker-history-swatch-band");
      swatch.style.background = this.getAvailabilityColor(code);
      item.append(swatch, this.getAvailabilityLabel(code));
      legend.appendChild(item);
    });

    return legend;
  },
});
