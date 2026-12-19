// Content script (část AlzaPriceTracker): Detail produktu: panel pod cenou (historie, shrnutí, hlídání na pozadí).
// Načítá se po content.js a před content/start.js (manifest) – metody sdílí objekt AlzaPriceTracker
Object.assign(AlzaPriceTracker, {
  // === Detail produktu ===
  // Panel pod cenou: historie cen (dialog i s cílovou cenou), shrnutí a hlídání na pozadí. Cenový box je
  // klasické HTML (ne React) – panel se vkládá mezi box s cenou a řádek "Hlídat cenu / Přidat do seznamu".
  // Návštěva detailu se zapíše do historie, když se produkt už sleduje, nebo je zapnuté ukládání cen
  // z procházení (pak se produkt přidá i do přehledu procházených – browsing.js).

  getProductPageInfo() {
    const id = AlzaCore.getProductId(window.location.pathname + window.location.search);
    const canonical = document.querySelector('link[rel="canonical"]')?.href;
    const useCanonical = canonical && AlzaCore.isAlzaUrl(canonical) && AlzaCore.getProductId(canonical) === id;
    // Název a obrázek ze stránky jdou do úložiště (hlídání, poznámka, cílová cena, procházení) – zkrácený název a jen
    // obrázek z CDN Alzy (AlzaCore.sanitizeProductRef)
    const { name, image } = AlzaCore.sanitizeProductRef({ name: AlzaCore.getProductName(document) || document.title, image: AlzaCore.getProductImage(document) }, window.location.href);
    return {
      url: useCanonical ? canonical : `${window.location.origin}${window.location.pathname}${AlzaCore.getProductId(window.location.pathname) ? "" : `?dq=${id}`}`,
      name,
      image,
    };
  },

  async setupProductPage() {
    const product = this.getProductPageInfo();
    this.state.product = product;

    // Záznam ceny (uložené min/max) – klíčem je číslo produktu, adresa ze seznamu může být jiná
    this.state.productData = await this.getPriceRecord(product.url);
    // Sazba DPH produktu pro zobrazení bez DPH (stránka, jinak záznam)
    this.state.displayVatRate = AlzaCore.getDocumentVatRate(document, this.getAlzaDomain()) ?? AlzaCore.getRecordVatRate(this.state.productData);

    await this.loadGrossPrices().catch((error) => console.error("AllyZap – ceny s DPH pro detail:", error));
    await this.recordProductPageVisit(false).catch((error) => console.error("Error recording product page:", error));
    await this.renderProductPanel().catch((error) => console.error("Error rendering product panel:", error));
    this.setupVariantUnitPrices();
    this.setupQuantityTiers();
    this.setupCashbackTerms();

    const keys = [AlzaCore.storageKeys.watchProducts, AlzaCore.storageKeys.watchLists, AlzaCore.storageKeys.targets];
    // Moje nákupy: záznam o koupi tohoto produktu – po načtení objednávek nebo přepnutí volby znovu.
    // Poznámka k produktu se ukládá z karty (i z jiné záložky) – karta se překreslí
    // Ruční kapacita / spotřeba (dialog na kartě, ve výpisu nebo v jiné záložce) – karta se překreslí
    const ownedKeys = [AlzaCore.storageKeys.owned, AlzaCore.storageKeys.settings, AlzaCore.storageKeys.notes, AlzaCore.storageKeys.unitOverrides];
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      // Klíč historie podle produktu, který je na stránce teď (syncProductPage ho po změně adresy vymění)
      const historyKey = this.getHistoryKey(this.state.product.url);
      if (ownedKeys.some((key) => changes[key])) {
        this.loadOwnedProduct()
          .then(() => this.scheduleProductPanel())
          .catch((error) => console.error("Error loading owned product:", error));
      } else if (changes[historyKey] || keys.some((key) => changes[key])) this.scheduleProductPanel();
    });
    await this.loadOwnedProduct().catch((error) => console.error("Error loading owned product:", error));
    if (this.state.ownedProduct) this.scheduleProductPanel();
    this.setupWarranty().catch((error) => console.error("Error saving warranty:", error));
  },

  // Moje nákupy: záruka z detailu produktu (AlzaCore.getDocumentWarranty) k záznamu ceny a ke koupeným kusům –
  // konec záruky se pak nepočítá z pevných 24 měsíců. Firemnímu účtu ji Alza dokreslí až po načtení stránky
  // („Pro firemní nákupy: Záruka 24 měsíců“), proto pár pokusů
  async setupWarranty() {
    if (!(await AlzaCore.getSettings()).ownedItems) return;
    // Produkt, pro který se záruka čte – po změně adresy bez načtení stránky (syncProductPage) už stránka může patřit
    // jinému zboží a záruka by se zapsala k nesprávnému
    const { url } = this.state.product;
    const id = AlzaCore.getProductId(url);
    for (const delay of [0, 2000, 4000, 8000]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      if (!AlzaCore.isContextAlive()) return;
      if (this.state.product.url !== url || AlzaCore.getProductId(window.location.pathname + window.location.search) !== id) return;
      const warranty = AlzaCore.getDocumentWarranty(document);
      if (!warranty) continue;
      await AlzaStore.run({ type: "setWarranty", domain: this.getAlzaDomain(), url, warranty });
      return;
    }
  },

  // Nákupy tohoto produktu z přehledu Moje nákupy (jen se zapnutou volbou ownedItems); null = nekoupeno / vypnuto.
  // Spolu s nimi poznámka k produktu (storageKeys.notes) a ručně zadaná kapacita / spotřeba (storageKeys.unitOverrides)
  async loadOwnedProduct() {
    const notesKey = AlzaCore.storageKeys.notes;
    const overridesKey = AlzaCore.storageKeys.unitOverrides;
    const { [notesKey]: notes, [overridesKey]: overrides } = await chrome.storage.local.get([notesKey, overridesKey]);
    const noteKey = AlzaCore.getProductKey(this.getAlzaDomain(), this.state.product.url);
    this.state.productNote = notes && typeof notes === "object" && Object.hasOwn(notes, noteKey) ? notes[noteKey] : null;
    this.state.unitOverride = overrides && typeof overrides === "object" && Object.hasOwn(overrides, noteKey) ? overrides[noteKey] : null;
    const key = AlzaCore.storageKeys.owned;
    const settings = await AlzaCore.getSettings();
    const owned = settings.ownedItems ? (await chrome.storage.local.get(key))[key] : null;
    const productKey = this.getProductKey(this.state.product.url);
    const product = owned && typeof owned === "object" && Object.hasOwn(owned, productKey) ? owned[productKey] : null;
    this.state.ownedProduct = product && Array.isArray(product.buys) ? product : null;
  },

  // „Provoz 10 let: 8 400 Kč · s pořizovací cenou 16 790 Kč“ (volba energyCost) – výpočet v bublině; null = stránka
  // spotřebu neuvádí nebo je volba vypnutá. price = cena k zaplacení (null = produkt se neprodává)
  // Dlaždice „Za 1000 mAh“ / „Za TB“ / „Za GB“ / „Za Wh“ (stejný rozbor popisku jako ve výpisech, nebo ručně zadaná
  // kapacita) s odkazem „upravit“ na dialog ruční kapacity (AlzaUnitEditor). price = cena k zaplacení; null = produkt
  // kapacitu v popisku nemá a ručně zadaná není
  appendParameterStat(stats, price, product) {
    const auto = AlzaCore.getDocumentParameter(document);
    const entry = this.state.unitOverride;
    const storageUnit = ["TB", "GB"].includes(auto?.unit) ? auto.unit : null;
    const override = entry ? AlzaCore.getUnitOverrideValue(entry, { storageUnit }) : null;
    if (override?.energy) return null; // Ručně zadaná spotřeba patří k ceně provozu (createEnergyNote)
    const parameter = override?.parameter || auto;
    const family = AlzaCore.getUnitFamily(parameter);
    if (!parameter || !(price > 0)) return null;
    const domainKey = this.getAlzaDomain();
    const { locale } = AlzaCore.domains[domainKey];
    const display = this.toDisplayPrice(price);
    const value = display / parameter.quantity;
    const text = AlzaCore.formatParameterPrice(value, parameter.unit, domainKey);
    const format = (amount, unit) => `${amount.toLocaleString(locale, { maximumFractionDigits: 2 })} ${unit}`;
    const original = format(parameter.amount, parameter.amountUnit);
    const amount = parameter.converted ? format(parameter.converted.amount, parameter.converted.unit) : original;
    const stat = this.appendStat(stats, "product", this.translate("statParameter", parameter.unit), text.slice(0, text.lastIndexOf("/")), amount);
    const detail = parameter.converted ? this.translate("statParameterConverted", amount, original, (parameter.voltage ?? AlzaCore.batteryVoltage).toLocaleString(locale)) : original;
    const lang = this.state.uiLanguage || this.state.language || "cz";
    stat.title = [
      this.translate("statParameterHint", this.formatPrice(price), detail, text),
      parameter.set && this.translate("statParameterSet"),
      parameter.manual && AlzaUnitEditor.text(lang, "hintManual"),
    ]
      .filter(Boolean)
      .join("\n");
    if (family) {
      const sub = stat.querySelector(".alza-price-tracker-product-stat-sub");
      if (parameter.manual) sub.append(" · ", AlzaUnitEditor.text(lang, "manual"));
      sub.append(" · ", this.createUnitEditLink(family, { price, entry, auto, storageUnit, product }));
    }
    return stat;
  },

  // Odkaz „upravit“ – dialog ruční kapacity / spotřeby (AlzaUnitEditor); karta se po uložení překreslí ze změny úložiště
  createUnitEditLink(family, { price, entry, auto, storageUnit = null, product }) {
    const lang = this.state.uiLanguage || this.state.language || "cz";
    const link = this.createEl("button", "alza-price-tracker-product-unit-edit", AlzaUnitEditor.text(lang, "edit"));
    link.type = "button";
    AlzaCore.onTrustedClick(link, (event) => {
      event.stopPropagation();
      AlzaUnitEditor.open({
        key: AlzaCore.getProductKey(this.getAlzaDomain(), product.url),
        url: product.url,
        name: AlzaCore.clipProductName(product.name) || null,
        domainKey: this.getAlzaDomain(),
        lang,
        family,
        price,
        entry,
        auto,
        storageUnit,
      });
    });
    return link;
  },

  async createEnergyNote(price) {
    // Ručně zadaná spotřeba (AlzaUnitEditor) má přednost před údajem ze stránky
    const auto = AlzaCore.getDocumentEnergy(document);
    const entry = this.state.unitOverride;
    const override = entry ? AlzaCore.getUnitOverrideValue(entry) : null;
    const energy = override?.energy || auto;
    if (!energy) return null;
    const domainKey = this.getAlzaDomain();
    if (auto) this.rememberEnergy(auto).catch((error) => console.error("AllyZap – spotřeba do mezipaměti:", error));
    const settings = AlzaCore.getEnergySettings(await AlzaCore.getSettings(), domainKey);
    if (!settings.enabled) return null;
    const { yearlyKwh, yearly, cost } = AlzaCore.getEnergyCost(energy, settings);
    const { locale, currency } = AlzaCore.domains[domainKey];
    const number = (value, digits = 0) => value.toLocaleString(locale, { maximumFractionDigits: digits });
    const plural = settings.years === 1 ? "One" : settings.years <= 4 ? "Few" : "Many";
    // Cena elektřiny je zadaná, jak je (s DPH) – převádí se jen cena produktu
    const parts = [this.translate(`productEnergy${plural}`, settings.years, this.formatPrice(cost, false))];
    if (price > 0) parts.push(this.translate("productEnergyTotal", this.formatPrice(this.toDisplayPrice(price) + cost, false)));
    const usage = {
      year: () => this.translate("productEnergyUseYear", number(energy.kwh, 1)),
      cycles: () => this.translate("productEnergyUseCycles", number(energy.kwh, 1), settings.cyclesPerWeek, number(yearlyKwh)),
      hours: () => this.translate("productEnergyUseHours", number(energy.kwh, 1), number(settings.hoursPerDay, 1), number(yearlyKwh)),
    }[energy.per]();
    const lang = this.state.uiLanguage || this.state.language || "cz";
    if (energy.manual) parts.push(AlzaUnitEditor.text(lang, "manual"));
    // Odkaz „upravit“ vpravo – ruční spotřeba za rok (AlzaUnitEditor)
    const link = this.createUnitEditLink("energy", { price, entry, auto, product: this.state.product });
    link.classList.add("alza-price-tracker-product-fact-link");
    const note = this.createProductFact("bolt", parts.join(" · "), { link });
    note.title = [
      `${usage} × ${number(settings.price, 2)} ${currency}/kWh × ${settings.years} = ${this.formatPrice(cost, false)}`,
      this.translate("productEnergyHint", this.formatPrice(yearly, false)),
      energy.manual && AlzaUnitEditor.text(lang, "hintManualEnergy"),
    ]
      .filter(Boolean)
      .join("\n");
    return note;
  },

  // Spotřeba televize / monitoru do mezipaměti pro výpisy (storageKeys.energy) – jen když chybí nebo se změnila. Jednou
  // za produkt (state.energyRemembered = jeho adresa) – po změně adresy bez načtení stránky (syncProductPage) i pro nový
  async rememberEnergy(energy) {
    const { url } = this.state.product;
    if (energy.per !== "hours" || this.state.energyRemembered === url) return;
    this.state.energyRemembered = url;
    const key = AlzaCore.getProductKey(this.getAlzaDomain(), url);
    const cacheKey = AlzaCore.storageKeys.energy;
    const { [cacheKey]: cache } = await chrome.storage.local.get(cacheKey);
    const cached = AlzaCore.getCachedEnergy(cache, key);
    if (cached && cached.kwh === energy.kwh && cached.per === energy.per) return;
    await AlzaStore.run({ type: "patchMap", key: cacheKey, set: { [key]: { kwh: energy.kwh, per: energy.per, at: Date.now() } } });
  },

  // Řádek seznamu informací pod upozorněním: ikona, text a odkaz vpravo. tone = barva textu (wait, reached, user),
  // iconTone = ikona v barvě textu
  createProductFact(icon, text, { tone = null, link = null, iconTone = false } = {}) {
    const className = ["alza-price-tracker-product-note", "alza-price-tracker-product-fact", tone && `alza-price-tracker-product-note--${tone}`];
    const fact = this.createEl("div", className.filter(Boolean).join(" "));
    fact.appendChild(this.createEl("span", "alza-price-tracker-product-fact-text", text));
    if (link) fact.appendChild(link);
    return AlzaIcons.prepend(fact, icon, { tone: iconTone });
  },

  // Odkaz vpravo v řádku informací („Objednávka ›“, „Zobrazit ›“) – <a> s adresou nebo <button>
  createProductFactLink(tag, label) {
    const link = this.createEl(tag, "alza-price-tracker-product-fact-link", label);
    if (tag === "button") link.type = "button";
    link.appendChild(AlzaIcons.create(document, "chevron", { tone: true }));
    return link;
  },

  // Výstrahy v jednom boxu: nadpis (podezřelá sleva, jen podezřelé ceny → podezřelá cena) a odrážky.
  // alerts = [{ text, hint?, price? }] – price = podezřelá cena (možná chyba čtení), ne sleva
  createProductAlert(alerts) {
    const box = this.createEl("div", "alza-price-tracker-product-alert");
    box.setAttribute("role", "note");
    const body = this.createEl("div", "alza-price-tracker-product-alert-body");
    const discount = alerts.some((alert) => !alert.price);
    body.appendChild(this.createEl("div", "alza-price-tracker-product-alert-title", this.translate(discount ? "filterSuspicious" : "productAlertPrice")));
    const list = this.createEl("ul", "alza-price-tracker-product-alert-list");
    alerts.forEach(({ text, hint }) => {
      const item = this.createEl("li", "alza-price-tracker-product-alert-item", text);
      if (hint) item.title = hint;
      list.appendChild(item);
    });
    body.appendChild(list);
    box.append(AlzaIcons.create(document, "warning", { tone: true }), body);
    return box;
  },

  // Tlačítko jen s ikonou: ikona a popisek v bublině i pro čtečky (Kopírovat nabídku ho po kliknutí dočasně změní)
  setProductIconButton(button, icon, label) {
    button.title = label;
    button.setAttribute("aria-label", label);
    return AlzaIcons.prepend(button, icon);
  },

  // Tlačítko stavu (nový / rozbalený / zánovní) v přepínači na stránce – „Zobrazit“ u levnějšího stavu ho stiskne
  findConditionButton(condition) {
    const pattern = AlzaCore.conditionPatterns[condition];
    if (!pattern) return null;
    const buttons = [...document.querySelectorAll('[data-testid="component-detailVariants"] button')];
    return buttons.find((button) => pattern.test(button.querySelector("div[aria-label]")?.firstChild?.textContent.trim() || "")) || null;
  },

  // „Koupili jste 12. 3. 2025 za 5 990 Kč · celkem 3× · záruka asi do 12. 3. 2027 · Objednávka“ – poslední nevrácený
  // nákup; null = produkt koupený není
  createOwnedNote() {
    const buys = (this.state.ownedProduct?.buys || []).filter((buy) => Number.isFinite(buy?.t) && !buy.ret);
    const last = buys.at(-1);
    if (!last) return null;
    const lang = this.state.uiLanguage || this.state.language || "cz";
    const date = (time) => AlzaCore.formatTextDate(time, lang, true);
    const parts = [last.p > 0 ? this.translate("productOwnedPrice", date(last.t), this.formatPrice(last.p)) : this.translate("productOwned", date(last.t))];
    if (buys.length > 1) parts.push(this.translate("productOwnedTimes", buys.length));
    const warranty = AlzaCore.getWarrantyState(last);
    if (warranty.state === "active" || warranty.state === "ending") parts.push(this.translate("productOwnedWarranty", date(warranty.until)));
    if (warranty.state === "extended") parts.push(this.translate("productOwnedClaimable"));
    // Opakovaný nákup: rytmus a odhad dalšího (Dochází vám?). Odhad dávno v minulosti se neukazuje – stejné pravidlo
    // jako seznam v Mých nákupech (getRestockDays); u jinak velkého nákupu než obvykle i počet kusů
    const rhythm = AlzaCore.getRestockRhythm(this.state.ownedProduct);
    if (rhythm && AlzaCore.getRestockDays(rhythm) !== null) {
      const key = AlzaCore.isRestockUnusual(rhythm) ? "productOwnedRhythmPieces" : "productOwnedRhythm";
      parts.push(this.translate(key, AlzaCore.formatDays(lang, rhythm.interval), date(rhythm.next), rhythm.pieces));
    }
    const orderUrl = AlzaCore.getOrderUrl(this.getAlzaDomain(), last.o);
    let link = null;
    if (orderUrl) {
      link = this.createProductFactLink("a", this.translate("productOwnedOrder"));
      Object.assign(link, { href: orderUrl, target: "_blank", rel: "noopener" });
    }
    return this.createProductFact("bag", parts.join(" · "), { link });
  },

  // Cashback: pod Alzin řádek „Cena s CashBack“ (do jeho rámečku) termíny akce – konec nákupu a lhůta registrace
  // u výrobce. Název řádku už na stránku akce odkazuje, odkaz se neopakuje
  // Řádek patří produktu (data-url) – po změně adresy bez načtení stránky (syncProductPage) se termíny předchozího
  // produktu odeberou a načtou znovu
  setupCashbackTerms() {
    const productUrl = this.state.product?.url || "";
    document.querySelectorAll(".alza-price-tracker-cashback-detail").forEach((line) => {
      if (line.dataset.url === productUrl) return;
      line.closest("[data-alza-price-tracker-cashback]")?.removeAttribute("data-alza-price-tracker-cashback");
      line.remove();
    });
    const row = document.querySelector('.promo-action-prices__row[data-type="cashback"]');
    if (!row || row.querySelector(".alza-price-tracker-cashback-detail")) return;
    const promo = AlzaCore.getCashbackPromo(row);
    const url = AlzaCore.resolveCashbackTerms(promo.terms, this.getAlzaDomain());
    if (!url) return;
    this.requestCashbackTerms(url, promo.title).then((terms) => {
      const lines = this.getCashbackTermsLines(terms);
      if (lines.length === 0 || !row.isConnected || row.querySelector(".alza-price-tracker-cashback-detail")) return;
      if ((this.state.product?.url || "") !== productUrl) return; // Mezitím jiný produkt
      const line = this.createEl("div", "alza-price-tracker-cashback-detail");
      line.dataset.url = productUrl;
      lines.forEach(({ text, warn }, index) => {
        if (index > 0) line.append(" · ");
        line.appendChild(this.createEl("span", warn ? "alza-price-tracker-cashback-terms-line--warn" : null, text));
      });
      // Zarovnat pod název akce (za ikonou)
      const name = row.querySelector(".promo-action-prices__name");
      if (name) line.style.paddingLeft = `${Math.max(0, name.getBoundingClientRect().left - row.getBoundingClientRect().left - parseFloat(getComputedStyle(row).paddingLeft || 0))}px`;
      row.setAttribute("data-alza-price-tracker-cashback", "");
      row.appendChild(line);
    });
  },

  // Množstevní slevy: Alza tabulku stupňů ukáže až se zbožím v košíku – bublina nad tlačítkem košíku. Bez zboží
  // v košíku stejná bublina od nás, 1:1 (místo, rozměry, texty z Alziny skryté tabulky .quantityRepeater), ať se nic
  // neposune; banner „Kup víc, zaplať míň“ zůstává pod ní. Když Alza ukáže svou, naše zmizí. Bublina patří produktu
  // (state.quantityTiers.url): po změně adresy bez načtení stránky (syncProductPage) se stará i s observerem zruší
  // a nová postaví podle stránky
  setupQuantityTiers() {
    this.teardownQuantityTiers();
    const selectors = this.quantityTiersSelectors;
    const readRows = () =>
      [...document.querySelectorAll(selectors.alzaRows)]
        .map((row) => ({
          label: row.querySelector(".colLabel")?.textContent.replace(/\s+/g, " ").trim(),
          value: row.querySelector(".colValue")?.textContent.replace(/\s+/g, " ").trim(),
          current: row.classList.contains("sel"),
        }))
        .filter(({ label, value }) => label && value);
    if (readRows().length < 2 || !document.querySelector(selectors.anchor)) return;

    const tiers = { url: this.state.product?.url || null, bubble: null, signature: null, observer: null, frame: 0, schedule: null };
    this.state.quantityTiers = tiers;
    const build = (rows, saving) => {
      const box = this.createEl("div", "alza-price-tracker-tiers-bubble");
      box.setAttribute("role", "tooltip");
      rows.forEach(({ label, value, current }) => {
        const row = this.createEl("div", `alza-price-tracker-tiers-bubble-row${current ? " alza-price-tracker-tiers-bubble-row--current" : ""}`);
        row.append(this.createEl("span", null, label), this.createEl("span", null, value));
        box.appendChild(row);
      });
      if (saving) {
        const row = this.createEl("div", "alza-price-tracker-tiers-bubble-row alza-price-tracker-tiers-bubble-row--saving");
        row.append(this.createEl("span", null, this.translate("quantityTierTotalSaving")), this.createEl("span", null, saving));
        box.appendChild(row);
      }
      box.appendChild(this.createEl("span", "alza-price-tracker-tiers-bubble-arrow"));
      return box;
    };
    const removeBubble = () => {
      tiers.bubble?.remove();
      tiers.bubble = null;
      tiers.signature = null;
    };
    const sync = () => {
      const anchor = document.querySelector(selectors.anchor);
      const alzaShows = [...document.querySelectorAll(selectors.alzaPopup)].some((popup) => popup.getBoundingClientRect().width > 0);
      const banner = document.querySelector(selectors.banner);
      // Stupně ze stránky při každé změně – Alza je může přepsat (jiný produkt, varianta)
      const rows = readRows();
      if (!anchor || alzaShows || rows.length < 2) {
        removeBubble();
        banner?.removeAttribute(this.quantityTiersAttribute);
        return;
      }
      // Text banneru pod bublinou jako u Alzy schovaný (místo zůstane – nic se neposune), ikona „Kup víc“ zůstává
      if (banner && !banner.hasAttribute(this.quantityTiersAttribute)) banner.setAttribute(this.quantityTiersAttribute, "");
      // V bloku ceny (posouvá se s ním, i když se stránka nad ním dočte), nad tlačítkem košíku, stejně široká
      const scope = document.querySelector(selectors.scope);
      if (!scope) return;
      if (getComputedStyle(scope).position === "static" && !scope.hasAttribute(this.quantityTiersScopeAttribute)) scope.setAttribute(this.quantityTiersScopeAttribute, "");
      const saving = document.querySelector(selectors.alzaSaving)?.textContent.replace(/\s+/g, " ").trim() || null;
      const signature = JSON.stringify([rows, saving]);
      if (tiers.signature !== signature) {
        removeBubble();
        tiers.bubble = build(rows, saving);
        tiers.signature = signature;
      }
      const { bubble } = tiers;
      if (bubble.parentElement !== scope) scope.appendChild(bubble);
      const rect = anchor.getBoundingClientRect();
      const base = scope.getBoundingClientRect();
      const left = `${Math.round(rect.left - base.left) + this.quantityTiersOffsetX}px`;
      const width = `${Math.round(rect.width)}px`;
      const top = `${Math.round(rect.top - base.top - this.quantityTiersGap - bubble.offsetHeight)}px`;
      if (bubble.style.left !== left) bubble.style.left = left;
      if (bubble.style.width !== width) bubble.style.width = width;
      if (bubble.style.top !== top) bubble.style.top = top;
    };
    tiers.remove = removeBubble;
    sync();
    tiers.schedule = () => {
      if (tiers.frame) return;
      tiers.frame = requestAnimationFrame(() => {
        tiers.frame = 0;
        sync();
      });
    };
    // Bublina Alzy se objeví v React části (tlačítka košíku); poloha se mění se šířkou okna
    tiers.observer = new MutationObserver(tiers.schedule);
    tiers.observer.observe(document.querySelector(selectors.scope) || document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["style", "class"],
    });
    window.addEventListener("resize", tiers.schedule, { passive: true });
  },

  // Zruší bublinu množstevních slev předchozího produktu: observer, posluchač okna, naplánovaný snímek a bublinu
  teardownQuantityTiers() {
    const tiers = this.state.quantityTiers;
    if (!tiers) return;
    this.state.quantityTiers = null;
    tiers.observer?.disconnect();
    if (tiers.schedule) window.removeEventListener("resize", tiers.schedule);
    if (tiers.frame) cancelAnimationFrame(tiers.frame);
    tiers.remove?.();
    document.querySelector(this.quantityTiersSelectors.banner)?.removeAttribute(this.quantityTiersAttribute);
  },

  quantityTiersSelectors: {
    scope: ".price-detail", // Cena, banner i tlačítka košíku
    anchor: ".price-detail__buy-actions .buy-button-placeholder", // Tlačítko košíku – bublina nad ním
    alzaRows: ".quantityRepeater .row[data-cntfrom]", // Alzina skrytá tabulka: „1 balení | 89,-/balení“
    alzaSaving: ".quantityRepeater .discountAmount",
    banner: ".quantityDiscountPromoCont", // „Kup víc, zaplať míň – Množstevní slevy – Sleva už od 2 balení“
    alzaPopup: ".price-detail__buy-actions .MuiTooltip-popper", // Alzina bublina se zbožím v košíku
  },
  quantityTiersAttribute: "data-alza-price-tracker-tiers", // Banner pod naší bublinou (main.css)
  quantityTiersScopeAttribute: "data-alza-price-tracker-tiers-scope", // Blok ceny jako základ polohy bubliny (main.css)
  quantityTiersGap: 14, // Mezera pro šipku mezi bublinou a tlačítkem (jako u Alzy)
  quantityTiersOffsetX: 1, // Alzina bublina je o 1 px vpravo od tlačítka

  scheduleProductPanel() {
    clearTimeout(this.state.productPanelTimeout);
    this.state.productPanelTimeout = setTimeout(
      () => this.renderProductPanel().catch((error) => console.error("Error rendering product panel:", error)),
      50
    );
  },

  // Rozepsaná poznámka: překreslení by kartu vyměnilo a pole by přišlo o fokus (i o kurzor a rozepsané slovo).
  // Dokud je fokus v editoru, překreslení se odloží (state.productPanelPending) a doběhne, až ho editor ztratí
  isNoteEditorFocused() {
    const active = document.activeElement;
    return Boolean(active && typeof active.closest === "function" && active.closest(".alza-price-tracker-note-editor"));
  },

  flushProductPanel() {
    if (!this.state.productPanelPending) return;
    this.state.productPanelPending = false;
    this.scheduleProductPanel();
  },

  // Alza může detail vyměnit bez načtení stránky (jiná adresa, týž dokument) – stav karty by dál patřil původnímu
  // produktu. Při vykreslení se proto porovná číslo produktu v adrese a při rozdílu se stav založí znovu (produkt,
  // záznam ceny, nákupy a poznámka; otevřená poznámka / recenze začnou zavřené – getProductExtras). Jen čtení: ceny
  // se tu do historie nezapisují, stránka může ještě chvíli ukazovat původní produkt
  async syncProductPage() {
    const id = AlzaCore.getProductId(window.location.pathname + window.location.search);
    if (!id || !this.state.product || String(id) === String(AlzaCore.getProductId(this.state.product.url))) return false;
    const product = this.getProductPageInfo();
    this.state.product = product;
    this.state.productData = await this.getPriceRecord(product.url);
    this.state.productSaveProblem = null;
    this.state.grossPrices = null; // Ceny s DPH patřily původnímu produktu
    this.state.displayVatRate = AlzaCore.getRecordVatRate(this.state.productData);
    await this.loadOwnedProduct();
    // Bublina množstevních slev a termíny cashbacku patřily původnímu produktu – znovu podle stránky (spotřebu do
    // mezipaměti zapíše rememberEnergy pro nový produkt sám)
    this.setupQuantityTiers();
    this.setupCashbackTerms();
    return true;
  },

  // Hlídá se produkt? watched = interní seznam "Hlídané produkty", lists = názvy hlídaných seznamů s produktem
  async getProductWatchInfo() {
    const { watchProducts, watchLists } = AlzaCore.storageKeys;
    const data = await this.getStorageData([watchProducts, watchLists]);
    const { url } = this.state.product;
    const id = AlzaCore.getProductId(url);
    const domain = this.getAlzaDomain();
    return {
      watched: Boolean(data[watchProducts]?.[this.getProductKey(url)]),
      lists: Object.values(data[watchLists] || {})
        .filter((list) => list.domain === domain && Object.keys(list.products || {}).some((productUrl) => AlzaCore.getProductId(productUrl) === id))
        .map((list) => list.name),
    };
  },

  // Ceny detailu pro kartu, cílovou cenu a nabídku – vždy s DPH jako historie. Stránka bez DPH (volba v účtu Alzy):
  // ceny s DPH z API (loadGrossPrices); dokud nejsou, žádné – karta by jinak míchala ceny bez DPH s historií s DPH
  getProductPagePrices() {
    const gross = this.state.grossPrices;
    if (gross && gross.url === this.state.product?.url) return gross.prices;
    if (AlzaCore.getVatState(document) === false) return {};
    return this.readProductPagePrices();
  },

  // Ceny jiných stavů detailu (Rozbalený, Zánovní…) – s DPH jako getProductPagePrices: stránka bez DPH je má
  // z převodu (loadGrossPrices); dokud nejsou, žádné
  getProductPageConditions() {
    const gross = this.state.grossPrices;
    if (gross && gross.url === this.state.product?.url) return gross.conditions ?? null;
    if (AlzaCore.getVatState(document) === false) return null;
    return AlzaCore.getDocumentConditions(document, window.location.href);
  },

  // Ceny tak, jak je stránka ukazuje (v režimu bez DPH bez DPH)
  readProductPagePrices() {
    return AlzaCore.extractPricesFromDocument(document);
  },

  // Detail v režimu bez DPH: ceny s DPH (i ceny jiných stavů a množstevní slevy) z anonymního API Alzy – jen kde to
  // umíme (AlzaCore.grossPriceApi). Ukládá je do state.grossPrices pro produkt, kterému patří
  async loadGrossPrices() {
    const { url } = this.state.product;
    this.state.grossPrices = null;
    const domainKey = this.getAlzaDomain();
    const prices = this.readProductPagePrices();
    if (!AlzaCore.grossPriceApi[domainKey] || AlzaCore.getSaveProblem(document, prices) !== "notifyProblemWithoutVat") return;
    const source = {
      apiUrl: AlzaCore.getGrossPriceApiUrl(document, domainKey, url),
      pair: AlzaCore.getVatPair(document),
      prices,
      conditions: AlzaCore.getDocumentConditions(document, window.location.href),
      quantityTiers: AlzaCore.getDocumentQuantityTiers(document),
    };
    const gross = await AlzaCore.fetchGrossPrices(source, domainKey);
    if (!gross || this.state.product?.url !== url) return;
    this.state.grossPrices = { url, ...gross };
    this.showGrossPricesNotice();
  },

  // force = právě zapnuté hlídání (první záznam historie)
  async recordProductPageVisit(force) {
    const { url } = this.state.product;
    if (!force) {
      const [entries, watch] = await Promise.all([this.getPriceHistory(url), this.getProductWatchInfo()]);
      const tracked = entries.length > 0 || watch.watched || watch.lists.length > 0 || this.state.targets[this.getProductKey(url)];
      if (!tracked && !this.state.saveBrowsing) return;
    }
    if (this.state.saveBrowsing && typeof AlzaBrowsing !== "undefined") AlzaBrowsing.rememberProduct(this.state.product);

    // Problém se posuzuje podle cen stránky; ceny bez DPH s cenami s DPH z API (loadGrossPrices) se uložit smí
    const pagePrices = this.readProductPagePrices();
    const gross = this.state.grossPrices?.url === url ? this.state.grossPrices : null;
    const prices = gross ? gross.prices : pagePrices;
    // Nepřihlášen / ceny bez DPH – nic neukládat; důvod ukáže karta místo „Zatím bez historie“
    let problem = await AlzaCore.resolveSaveProblem(AlzaCore.getSaveProblem(document, pagePrices), AlzaCore.isVatSignMissing(document), pagePrices, this.getAlzaDomain(), url);
    if (problem === "notifyProblemWithoutVat" && gross) problem = null;
    else if (problem === "notifyProblemWithoutVat" && AlzaCore.grossPriceApi[this.getAlzaDomain()]) problem = "grossPriceFailed";
    if (problem !== this.state.productSaveProblem) {
      this.state.productSaveProblem = problem;
      this.scheduleProductPanel?.();
    }
    if (problem) return;
    // Ceny jiných stavů a množstevní slevy do záznamu ceny – košík a seznam je berou odtud, ne ze stránky. Jen dokud
    // stránka patří tomuto produktu (po změně adresy bez načtení už může ukazovat jiný)
    if (AlzaCore.getProductId(window.location.pathname + window.location.search) === AlzaCore.getProductId(url)) {
      await AlzaStore.run({
        type: "setPageMeta",
        domain: this.getAlzaDomain(),
        url,
        conditions: gross ? gross.conditions : AlzaCore.getDocumentConditions(document, window.location.href),
        quantityTiers: gross ? gross.quantityTiers : AlzaCore.getDocumentQuantityTiers(document),
        vatRate: AlzaCore.getDocumentVatRate(document, this.getAlzaDomain()),
      }).catch((error) => console.error("AllyZap – metaúdaje záznamu ceny:", error));
    }
    const availability = this.classifyAvailability(AlzaCore.extractAvailabilityFromDocument(document));
    if (AlzaCore.getPriceEntries(prices).length === 0 && availability === null) return;

    // Bez názvu – nadpis živé stránky se může lišit od staženého HTML (seznam, služba na pozadí)
    // a název by se v historii střídal; název dodá seznam a kontrola na pozadí
    await this.recordPriceHistory(url, prices, availability, this.state.productData);
  },

  // Důvod, proč se ceny neukládají – text kontroly na pozadí bez dovětku „kontrola přerušena“ (na detailu nic neběží).
  // Text je ve slovníku jádra (AlzaCore.texts), jazyk rozhraní jako ostatní texty karty
  getSaveProblemNote(key) {
    return AlzaCore.translate(this.state.uiLanguage || this.state.language || "cz", key).replace(/,\s*(kontrola přerušena|kontrola prerušená|ellenőrzés megszakítva|check stopped)$/, "");
  },

  async setProductWatched(enabled) {
    const key = this.getProductKey(this.state.product.url);
    // Stejný záznam jako zvoneček v seznamu a ve výpisu (AlzaCore.createWatchEntry)
    const entry = enabled ? AlzaCore.createWatchEntry(this.state.product, this.getAlzaDomain(), window.location.href) : null;
    if (enabled && !entry) return;
    await AlzaStore.run({
      type: "patchMap",
      key: AlzaCore.storageKeys.watchProducts,
      ...(enabled ? { set: { [key]: entry }, keep: ["since"] } : { remove: [key] }),
    });
    if (enabled) await this.recordProductPageVisit(true);
  },

  // Karta v levém sloupci pod fotkami (je tam volné místo a je víc vidět než pod cenou):
  // záhlaví s hlídáním, dlaždice, malý graf nejnižší ceny, upozornění a tlačítka do dialogu historie
  async renderProductPanel() {
    if (this.isNoteEditorFocused()) {
      this.state.productPanelPending = true;
      return;
    }
    await this.syncProductPage();
    const product = this.state.product;
    const productData = this.state.productData;
    const [entries, watch] = await Promise.all([this.getDisplayHistory(product.url), this.getProductWatchInfo()]);
    const format = (price) => this.formatPrice(price);
    const openDialog = (focusTarget) => this.openHistoryDialog(product, productData, { focusTarget });

    // Aktuální ceny ze stránky – čerstvější než poslední záznam historie
    const priceMap = AlzaCore.toPriceMap(this.getProductPagePrices());
    const lowestNow = AlzaCore.getLowestPrice(priceMap);
    // Cena k zaplacení – cashback a výkup platí jen za podmínek (ukážou se v tooltipu „Aktuálně“)
    const payNow = AlzaCore.getPayNowPrice(priceMap) ?? lowestNow;
    // Hodnocení ceny bez nesmyslně nízké ceny; ta se ukáže jako aktuální, ale s výstrahou
    const plausibleNow = AlzaCore.getPlausiblePayNowPrice(priceMap); // Bez cashbacku a výkupu – platí jen za podmínek
    const suspicious = AlzaCore.getSuspiciousPrices(entries, priceMap);
    const hasHistory = entries.some((entry) => Object.keys(entry.p).length > 0);
    const target = this.state.targets[this.getProductKey(product.url)];

    const card = this.createEl("div", "alza-price-tracker-product");

    const head = this.createEl("div", "alza-price-tracker-product-head");
    // Štítek na hraně karty stejný jako u lišt („AllyZap“), co karta ukazuje říká bublina
    const title = this.createEl("span", "alza-price-tracker-product-title", "AllyZap");
    title.title = this.translate("productHistory");
    head.appendChild(title);
    const watchButton = this.createEl("button", "alza-price-tracker-product-button alza-price-tracker-product-watch");
    watchButton.type = "button";
    if (watch.lists.length > 0) {
      watchButton.textContent = this.translate("productWatchedInList", watch.lists.join(", "));
      AlzaIcons.prepend(watchButton, "bell");
      watchButton.disabled = true;
    } else {
      watchButton.textContent = this.translate(watch.watched ? "productUnwatch" : "productWatch");
      AlzaIcons.prepend(watchButton, watch.watched ? "bell-off" : "bell");
      watchButton.title = this.translate("productWatchHint");
      // Hlídání se zapisuje jen na skutečný klik uživatele (AlzaCore.onTrustedClick)
      AlzaCore.onTrustedClick(watchButton, () => {
        watchButton.disabled = true;
        // Při chybě tlačítko znovu povolit (panel se jinak překreslí po změně ve storage)
        this.setProductWatched(!watch.watched).catch((error) => {
          console.error("Error toggling product watch:", error);
          watchButton.disabled = false;
        });
      });
    }
    head.append(this.createComparatorLinks(product.name), watchButton);
    card.appendChild(head);

    const stats = this.createEl("div", "alza-price-tracker-product-stats");
    const addStat = (label, value, sub, color, subColor) => this.appendStat(stats, "product", label, value, sub, color, subColor);
    const verdict = hasHistory ? AlzaCore.getPriceVerdict(entries, plausibleNow) : null;
    if (lowestNow !== null) {
      // Pod aktuální cenou hodnocení vůči obvyklé ceně (zeleně / červeně); podezřelá cena oranžově s ikonou výstrahy
      // Hodnocení se týká věrohodné ceny – pod nesmyslně nízkou by mátlo (zůstává v dlaždici Obvyklá cena)
      const lowestSuspicious = suspicious.find(({ price }) => price === payNow);
      const verdictText = verdict && lowestSuspicious?.reason !== "gap" && this.getVerdictText(verdict, plausibleNow);
      const stat = addStat(
        this.translate("productCurrent"),
        format(payNow),
        verdictText?.label,
        lowestSuspicious ? this.config.historyMilestoneColors.target : null,
        verdictText?.color
      );
      if (lowestSuspicious) AlzaIcons.prepend(stat.querySelector(".alza-price-tracker-product-stat-value"), "warning", { tone: true });
      if (verdictText) stat.title = verdictText.hint;
      if (lowestSuspicious) stat.title = [this.getSuspiciousText(lowestSuspicious), stat.title].filter(Boolean).join("\n");
      if (lowestNow < payNow) this.appendTitle(stat, this.translate(`priceWith_${AlzaCore.getLaterRefundType(priceMap)}`, format(lowestNow)));
    }

    // Skutečná cena za kus i bez historie – Alza ji na stránce počítá jen z ceny pro všechny
    const packCount = this.getProductPackCount(product, productData);
    let packStat = null;
    if (packCount && lowestNow !== null) {
      const unit = (price) => `${this.formatUnitPrice(this.toDisplayPrice(price) / packCount)}/${this.translate("pieceUnit")}`;
      packStat = addStat(this.translate("statUnit"), unit(payNow), this.translate("statUnitSub", packCount));
      const perType = AlzaCore.getPriceEntries(priceMap).map(({ type, price }) => `${this.translate(`type_${type}`)}: ${unit(price)}`);
      packStat.title = [this.translate("statUnitHint"), ...(perType.length > 1 ? ["", ...perType] : [])].join("\n");
    }
    // Cena za jednotku jako ve výpisech (Kč/1000 mAh, Kč/TB, Kč/GB, Kč/Wh) – z popisku pod názvem nebo ručně zadaná
    const parameterStat = !packCount && lowestNow !== null ? this.appendParameterStat(stats, payNow, product) : null;
    // Cena za kus / za jednotku vždy poslední dlaždice – vývoj ceny (Aktuálně, Obvyklá, Nejnižší za 30 dní, Historické
    // minimum) zůstane pohromadě a cenu za jednotku uživatel najde na stejném místě s historií i bez ní
    const moveUnitStatsLast = () => [packStat, parameterStat].forEach((stat) => stat && stats.appendChild(stat));

    // Výstrahy (podezřelá sleva, vymyšlená přeškrtnutá cena, podezřelá cena) v jednom boxu, doplňující informace
    // (loni, rytmus akcí, jiný stav, cena provozu, nákup, cíl, poznámka) jako tichý seznam s ikonou a odkazem vpravo
    const alerts = [];
    const facts = [];
    if (hasHistory) {
      const warning = AlzaCore.getDiscountWarning(entries, priceMap);
      const strikethrough = AlzaCore.getStrikethroughWarning(entries, priceMap);
      const lowest30 = AlzaCore.getLowestInWindow(entries);
      const min = this.getHistoricExtreme(entries, productData?.minPrice, "min");
      if (verdict) addStat(this.translate("statTypical"), format(verdict.typical)).title = this.getVerdictText(verdict, plausibleNow).hint;
      if (lowest30) addStat(this.translate("statLowest30"), format(lowest30.value), this.formatDate(lowest30.at), warning ? this.config.historyMilestoneColors.target : null);
      if (min) addStat(this.translate("statMin"), format(min.value), this.formatDate(min.timestamp), this.config.historyMilestoneColors.min);
      moveUnitStatsLast();
      card.appendChild(stats);

      const chart = this.createProductSparkline(entries, min, target);
      chart.title = this.translate("historyHint");
      AlzaCore.onTrustedClick(chart, () => openDialog(false));
      card.appendChild(chart);

      if (warning) {
        const partial = warning.complete ? "" : ` · ${this.translate("discountPartial", this.formatDays(Math.max(1, warning.days)))}`;
        alerts.push({ text: `${this.translate("productAlertDiscount", format(warning.value), this.formatDate(warning.at))}${partial}`, hint: this.getDiscountWarningText(warning).hint });
      }
      if (strikethrough) alerts.push({ text: this.getStrikethroughText(strikethrough) });
      // Loni v nadcházejícím měsíci (Black Friday, AlzaDny…) – jen s historií starší než rok. Bylo-li loni levněji
      // jen proto, že produkt od té doby trvale zdražil (lower bez cheaper), není co říct: akce to nebyla
      // a „nebyl levnější než teď“ by nebyla pravda
      const lastYear = AlzaCore.getLastYearOutlook(entries, plausibleNow);
      if (lastYear && (lastYear.cheaper || !lastYear.lower)) {
        const lang = this.state.uiLanguage || this.state.language || "cz";
        const date = AlzaCore.formatTextDate(lastYear.at, lang, true);
        const text = lastYear.cheaper ? this.translate("productLastYearDrop", this.formatPrice(lastYear.lowest), date) : this.translate("productLastYearNone", this.formatPrice(lastYear.lowest));
        facts.push(this.createProductFact("event", text, { tone: lastYear.cheaper ? "wait" : null }));
      }
      const saleCycle = AlzaCore.getSaleCycle(entries, plausibleNow);
      if (saleCycle && verdict) {
        const { summary, advice } = this.getSaleCycleText(saleCycle, verdict.days);
        facts.push(this.createProductFact("hourglass", advice ? `${summary}. ${advice}` : summary, { tone: saleCycle.wait ? "wait" : null }));
      }
    } else {
      // Bez historie jen aktuální cena a cena za kus – samotná aktuální cena by jen opakovala stránku
      if ((packCount || parameterStat) && lowestNow !== null) card.appendChild(stats);
      const text = this.getNoPriceNote(entries) || (this.state.productSaveProblem ? this.getSaveProblemNote(this.state.productSaveProblem) : this.translate("productNoHistory"));
      facts.push(this.createProductFact("info", text));
    }

    // Podezřelá cena i bez historie (pod polovinou další ceny se pozná z jediného načtení)
    suspicious.forEach((item) => alerts.push({ text: this.getSuspiciousText(item), price: true }));
    if (alerts.length > 0) card.appendChild(this.createProductAlert(alerts));

    // Stejný produkt levněji rozbalený / zánovní (přepínač stavu na stránce) – „Zobrazit“ přepne stav na stránce
    const cheaperConditions = AlzaCore.getCheaperConditions(this.getProductPageConditions(), plausibleNow);
    if (cheaperConditions.length > 0) {
      const text = cheaperConditions
        .map(({ condition, price, diff }) => this.translate("cheaperConditionItem", this.translate(`condition${condition[0].toUpperCase()}${condition.slice(1)}`), this.formatPrice(price), this.formatPriceDifference(price + diff, price)))
        .join(" · ");
      const variant = this.findConditionButton(cheaperConditions[0].condition);
      const link = variant ? this.createProductFactLink("button", this.translate("productShowCondition")) : null;
      link?.addEventListener("click", () => variant.click());
      facts.push(this.createProductFact("inventory", text, { link }));
    }

    // Cena provozu (lednice, pračky, sušičky, televize, monitory): spotřeba ze stránky × cena elektřiny z nastavení
    const energyNote = await this.createEnergyNote(AlzaCore.getPayNowPrice(priceMap));
    if (energyNote) facts.push(energyNote);

    // Moje nákupy: tento produkt už máte – kdy a za kolik, záruka, odkaz na objednávku
    const ownedNote = this.createOwnedNote();
    if (ownedNote) facts.push(ownedNote);

    if (target) {
      const status = this.getTargetStatus(target, lowestNow, priceMap);
      const reached = lowestNow !== null && lowestNow <= target.price;
      facts.push(this.createProductFact("target", this.translate("productTarget", this.formatTargetValue(target.price, target), status), { tone: reached ? "reached" : null, iconTone: reached }));
    }
    if (this.state.productNote) facts.push(this.createProductFact("flag", this.state.productNote.text, { tone: "user", iconTone: true }));
    if (facts.length > 0) {
      const list = this.createEl("div", "alza-price-tracker-product-facts");
      list.append(...facts);
      card.appendChild(list);
    }

    // Celá historie a Cílová cena jako tlačítka, Poznámka / Recenze naruby / Kopírovat nabídku jen jako ikony vpravo (popisek v bublině)
    const foot = this.createEl("div", "alza-price-tracker-product-foot");
    const historyButton = this.createEl("button", "alza-price-tracker-product-button", this.translate("productShowHistory"));
    AlzaIcons.prepend(historyButton, "chart");
    historyButton.type = "button";
    // Dialog ukazuje uloženou historii a cílovou cenu – jen na skutečný klik uživatele
    AlzaCore.onTrustedClick(historyButton, () => openDialog(false));
    const targetButton = this.createEl("button", "alza-price-tracker-product-button", this.translate("targetLabel"));
    AlzaIcons.prepend(targetButton, "target");
    targetButton.type = "button";
    AlzaCore.onTrustedClick(targetButton, () => openDialog(true));
    const iconButton = (icon, label) => {
      const button = this.createEl("button", "alza-price-tracker-product-button alza-price-tracker-product-button--icon");
      button.type = "button";
      this.setProductIconButton(button, icon, label);
      return button;
    };
    // Kopírovat nabídku – text pro chat / sociální sítě (název, ceny, kód, obvyklá cena, odkaz)
    const offerButton = iconButton("copy", this.translate("offerCopy"));
    offerButton.addEventListener("click", async () => {
      const verdictNow = hasHistory ? AlzaCore.getPriceVerdict(entries, plausibleNow) : null;
      const lowest30Now = hasHistory ? AlzaCore.getLowestInWindow(entries) : null;
      const copied = await this.copyText(this.buildOfferText(product, this.getProductPagePrices(), verdictNow, lowest30Now));
      this.setProductIconButton(offerButton, copied ? "check-circle" : "error", this.translate(copied ? "offerCopied" : "codeCopyFailed"));
      setTimeout(() => this.setProductIconButton(offerButton, "copy", this.translate("offerCopy")), 1800);
    });
    // Poznámka k produktu (zobrazí se tady i na dlaždici ve výpisech – listing-memory.js) a Recenze naruby (načte se až
    // po kliknutí). Tlačítka otevírají i zavírají (aria-expanded); co je otevřené, zůstane i po překreslení karty
    // (změna ve storage) – stav, rozepsaný text a načtené recenze drží state.productExtras
    const extras = this.getProductExtras(product);
    const noteButton = iconButton("edit", this.translate(this.state.productNote ? "noteEdit" : "noteAdd"));
    const reviewsButton = iconButton("reviews", this.translate("reviewsOpen"));
    // extras.repaint se na novou kartu přepne až těsně před její výměnou (níž) – odložené překreslení kartu zahodí
    const repaint = (focusNote = false) => this.paintProductExtras(card, foot, product, extras, { noteButton, reviewsButton, focusNote });
    noteButton.addEventListener("click", () => {
      extras.note = !extras.note;
      if (!extras.note) extras.draft = extras.noteProblem = null;
      extras.repaint(extras.note);
      if (!extras.note) this.flushProductPanel();
    });
    reviewsButton.addEventListener("click", () => {
      extras.reviews = !extras.reviews;
      if (extras.reviews && !extras.analysis && !extras.loading) this.startReviews(product, extras);
      extras.repaint();
    });
    const tools = this.createEl("div", "alza-price-tracker-product-tools");
    tools.append(noteButton, reviewsButton, offerButton);
    foot.append(historyButton, targetButton, tools);
    card.appendChild(foot);

    // Karta se stavěla asynchronně – mezitím mohl fokus přijít do poznámky; výměna karty počká (viz isNoteEditorFocused)
    if (this.isNoteEditorFocused()) {
      this.state.productPanelPending = true;
      return;
    }
    extras.repaint = repaint;
    repaint();

    const existing = document.querySelector(".alza-price-tracker-product");
    if (existing) {
      existing.replaceWith(card);
      return;
    }
    // Levý sloupec je klasické HTML: galerie, promo doručení a dárky – karta na konec pod ně (do galerie
    // ani do React komponent se nevkládá); jiné rozvržení → pod cenu, jinak plovoucí
    const leftColumn = document.querySelector("#detailItem > .left-cnt");
    const priceDetail = document.querySelector(".price-detail");
    if (leftColumn) {
      leftColumn.appendChild(card);
    } else if (priceDetail) {
      priceDetail.after(card);
    } else {
      card.classList.add("alza-price-tracker-product--floating");
      document.body.appendChild(card);
    }
  },

  // Otevřená poznámka / recenze patří produktu – na jiném produktu (změna adresy bez načtení stránky, syncProductPage)
  // začíná vše zavřené. example = slovo výtky s rozbaleným příkladem, error = { kind, status } (getReviewsErrorText)
  getProductExtras(product) {
    if (this.state.productExtras?.url !== product.url) {
      this.state.productExtras = { url: product.url, note: false, reviews: false, draft: null, noteProblem: null, analysis: null, loading: false, error: null, example: null, repaint: null };
    }
    return this.state.productExtras;
  },

  // Editor poznámky a panel recenzí nad tlačítky karty podle stavu; tlačítka hlásí, co je otevřené
  paintProductExtras(card, foot, product, extras, { noteButton, reviewsButton, focusNote }) {
    noteButton.setAttribute("aria-expanded", String(extras.note));
    reviewsButton.setAttribute("aria-expanded", String(extras.reviews));
    const editor = card.querySelector(".alza-price-tracker-note-editor");
    if (!extras.note) editor?.remove();
    else if (!editor) card.insertBefore(this.createNoteEditor(product, extras, focusNote), foot);
    let panel = card.querySelector(".alza-price-tracker-reviews");
    if (!extras.reviews) {
      panel?.remove();
      return;
    }
    // Panel v kartě zůstává a mění se jen jeho obsah – první řádek je živá oblast, čtečka tak ohlásí načítání i výsledek
    if (!panel) {
      panel = this.createReviewsPanel();
      card.insertBefore(panel, card.querySelector(".alza-price-tracker-note-editor") || foot);
    }
    this.fillReviewsPanel(panel, extras);
  },

  // Načte recenze na pozadí; výsledek (i chybu) ukáže karta, která je zrovna na stránce. Po chybě další otevření zkusí
  // znovu – po HTTP 403 / 429 až za chvíli (state.reviewsBlockedUntil), další pokus hned by Alza odmítla také
  startReviews(product, extras) {
    extras.error = null;
    if (Date.now() < (this.state.reviewsBlockedUntil || 0)) {
      extras.error = { kind: "blocked", status: null };
      return;
    }
    extras.loading = true;
    this.loadReviews(product)
      .then((analysis) => (extras.analysis = analysis))
      .catch((error) => {
        // Chyba bez druhu je chyba kódu, ne sítě – do konzole; uživatel dostane přeloženou obecnou hlášku
        if (!error?.kind) console.error("AllyZap – recenze:", error);
        extras.error = { kind: error?.kind || "network", status: error?.status || null };
      })
      .finally(() => {
        extras.loading = false;
        extras.repaint?.();
      });
  },

  // Chyba načtení recenzí s druhem pro přeloženou hlášku: timeout | blocked (HTTP 403 / 429) | http | format | network
  createReviewsError(kind, status = null) {
    return Object.assign(new Error(`reviews: ${kind}${status ? ` ${status}` : ""}`), { kind, status });
  },

  getReviewsErrorText(error) {
    const key = { timeout: "reviewsErrorTimeout", blocked: "reviewsErrorBlocked", http: "reviewsErrorHttp", format: "reviewsErrorFormat" }[error?.kind] || "reviewsErrorNetwork";
    return this.translate(key, error?.status ? `HTTP ${error.status}` : "");
  },

  // Jedna stránka recenzí: { reviews, more }, jinak chyba s druhem (createReviewsError). Ve Firefoxu přes content.fetch
  // (požadavek jako ze stránky – API povoluje jen původ Alzy), v Chromu se content script ptá s původem stránky sám.
  // Časový limit hlídá odpočet (funguje v obou prohlížečích); požadavek sám se ruší jen u obyčejného fetch – signál
  // vytvořený v content scriptu nemusí content.fetch stránky přijmout
  async fetchReviewsPage(url) {
    const viaPage = typeof globalThis.content?.fetch === "function";
    const pageFetch = AlzaCore.getPageFetch();
    const controller = viaPage || typeof AbortController === "undefined" ? null : new AbortController();
    let timer = null;
    const timeout = new Promise((resolve, reject) => {
      timer = setTimeout(() => {
        controller?.abort();
        reject(this.createReviewsError("timeout"));
      }, AlzaCore.reviewTimeoutMs);
    });
    const load = async () => {
      let response;
      try {
        response = await pageFetch(url, { credentials: "include", headers: { Accept: "application/json" }, ...(controller && { signal: controller.signal }) });
      } catch {
        throw this.createReviewsError("network");
      }
      if (response.status === 403 || response.status === 429) throw this.createReviewsError("blocked", response.status);
      if (!response.ok) throw this.createReviewsError("http", response.status);
      // Odpověď, která není JSON (stránka ověření, HTML chyby), nebo JSON bez pole value = nečekaný tvar
      const data = await response.json().catch(() => null);
      const page = AlzaCore.parseReviewsPage(data);
      if (!page) throw this.createReviewsError("format");
      return page;
    };
    try {
      return await Promise.race([load(), timeout]);
    } finally {
      clearTimeout(timer);
    }
  },

  // Recenze produktu z API Alzy – nejvýš reviewMaxPages stránek v pořadí, v jakém je Alza vrací. Chyba na další
  // stránce nezahodí, co už je načtené (rozbor se udělá z toho); chyba hned na první se ohlásí
  async loadReviews(product) {
    const address = new URL(product.url);
    const id = AlzaCore.getProductId(address.pathname + address.search);
    const domain = this.getAlzaDomain();
    if (!AlzaCore.getReviewsApiUrl(domain, id)) throw this.createReviewsError("format");
    const reviews = [];
    for (let page = 0; page < AlzaCore.reviewMaxPages; page++) {
      let result;
      try {
        result = await this.fetchReviewsPage(AlzaCore.getReviewsApiUrl(domain, id, page * AlzaCore.reviewPageSize));
      } catch (error) {
        if (error?.kind === "blocked") this.state.reviewsBlockedUntil = Date.now() + AlzaCore.reviewRetryAfterMs;
        if (reviews.length === 0) throw error;
        break;
      }
      reviews.push(...result.reviews);
      if (!result.more) break;
    }
    const analysis = AlzaCore.analyzeReviews(reviews);
    // Recenze přišly, ale žádná nemá hodnocení 1–5 ★ – položky mají jiný tvar; to není „produkt nemá recenze“
    if (reviews.length > 0 && analysis.count === 0) throw this.createReviewsError("format");
    return analysis;
  },

  // Skrytí prvku karty: atribut hidden (čtečky) i display v prvku samém – styl stránky by samotné [hidden] mohl přebít
  setHidden(element, hidden) {
    element.hidden = hidden;
    element.style.display = hidden ? "none" : "";
  },

  // Prázdný panel recenzí: první řádek je stav (načítání, chyba, bez recenzí, „Z N načtených recenzí“) jako živá oblast
  createReviewsPanel() {
    const panel = this.createEl("div", "alza-price-tracker-reviews");
    const status = this.createEl("div");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    panel.appendChild(status);
    return panel;
  },

  fillReviewsPanel(panel, extras) {
    const { analysis } = extras;
    const status = panel.firstElementChild;
    while (status.nextSibling) status.nextSibling.remove();
    const setStatus = (text, className = "") => {
      // Stejný text se nepřepisuje – čtečka by ho při každém překreslení četla znovu
      if (status.className !== className) status.className = className;
      if (status.textContent !== text) status.textContent = text;
    };
    if (!analysis) {
      setStatus(extras.error ? this.translate("reviewsFailed", this.getReviewsErrorText(extras.error)) : this.translate("reviewsLoading"));
      return;
    }
    if (analysis.count === 0) {
      setStatus(this.translate("reviewsNone"));
      return;
    }
    const lang = this.state.uiLanguage || this.state.language || "cz";
    const number = (value) => String(value).replace(".", lang === "en" ? "." : ",");
    setStatus(this.translate("reviewsTitle", analysis.count, analysis.verified), "alza-price-tracker-reviews-title");
    // Vývoj hodnocení: poslední 3 měsíce proti dřívějšku (jen s dost recenzemi v obou obdobích)
    const { recent, older } = analysis;
    if (recent.count >= 5 && older.count >= 5) {
      const drop = older.average - recent.average;
      const trend = this.createEl("div", "alza-price-tracker-reviews-trend", this.translate("reviewsTrend", number(recent.average), recent.count, number(older.average), older.count));
      if (drop >= 0.3) trend.classList.add("alza-price-tracker-reviews-trend--worse");
      panel.appendChild(trend);
    }
    if (analysis.complaints.length > 0) {
      panel.appendChild(this.createEl("div", "alza-price-tracker-reviews-label", this.translate("reviewsComplaints")));
      const list = this.createEl("div", "alza-price-tracker-reviews-complaints");
      // Příklad věty k výtce: v bublině (myš) a po kliknutí / Enter / mezerníku na slově i jako řádek pod výtkami –
      // slovo jde vybrat klávesnicí (tabindex) a čtečka ho hlásí jako tlačítko s příkladem
      const exampleLine = this.createEl("div", "alza-price-tracker-reviews-text");
      exampleLine.setAttribute("aria-live", "polite");
      const chips = analysis.complaints.map(({ word, count, example }) => {
        const chip = this.createEl("span", "alza-price-tracker-reviews-chip", `${word} ×${count}`);
        chip.title = example;
        chip.tabIndex = 0;
        chip.setAttribute("role", "button");
        const toggle = () => {
          extras.example = extras.example === word ? null : word;
          showExample();
        };
        chip.addEventListener("click", toggle);
        chip.addEventListener("keydown", (event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          toggle();
        });
        list.appendChild(chip);
        return { chip, word, example };
      });
      const showExample = () => {
        const open = chips.find(({ word }) => word === extras.example) || null;
        chips.forEach((item) => item.chip.setAttribute("aria-expanded", String(item === open)));
        this.setHidden(exampleLine, !open);
        exampleLine.textContent = open ? `${open.word}: ${open.example}` : "";
      };
      showExample();
      panel.append(list, exampleLine);
    } else panel.appendChild(this.createEl("div", "alza-price-tracker-reviews-label", this.translate("reviewsNoComplaints")));
    if (analysis.worst.length > 0) {
      panel.appendChild(this.createEl("div", "alza-price-tracker-reviews-label", this.translate("reviewsWorst")));
      analysis.worst.forEach(({ rating, date, text }) => {
        const stars = Math.min(5, Math.max(0, Math.round(rating)));
        const item = this.createEl("div", "alza-price-tracker-reviews-item");
        item.append(
          this.createEl("span", "alza-price-tracker-reviews-stars", `${"★".repeat(stars)}${"☆".repeat(5 - stars)}`),
          this.createEl("span", "alza-price-tracker-reviews-date", date ? AlzaCore.formatTextDate(date, lang, true) : ""),
          this.createEl("div", "alza-price-tracker-reviews-text", text)
        );
        panel.appendChild(item);
      });
    }
  },

  // Úprava poznámky: textové pole, Uložit a Smazat, Esc zavře bez uložení. Prázdný text = smazat. Editor se zavře až
  // po úspěšném zápisu – při chybě zůstane otevřený s textem a hláškou. Rozepsaný text zůstane v extras.draft i po
  // překreslení karty; dokud je v editoru fokus, karta se nepřekresluje (isNoteEditorFocused)
  createNoteEditor(product, extras, focus) {
    const box = this.createEl("div", "alza-price-tracker-note-editor");
    const field = this.createEl("textarea", "alza-price-tracker-note-field");
    field.maxLength = AlzaCore.noteMaxLength;
    field.rows = 3;
    field.placeholder = this.translate("notePlaceholder");
    field.setAttribute("aria-label", this.translate("noteFieldLabel"));
    field.value = extras.draft ?? (this.state.productNote?.text || "");
    field.addEventListener("input", () => (extras.draft = field.value));
    const key = AlzaCore.getProductKey(this.getAlzaDomain(), product.url);
    const notesKey = AlzaCore.storageKeys.notes;
    const close = () => {
      extras.note = false;
      extras.draft = null;
      extras.noteProblem = null;
      extras.repaint?.();
      this.flushProductPanel();
    };
    const save = this.createEl("button", "alza-price-tracker-product-button", this.translate("noteSave"));
    const remove = this.createEl("button", "alza-price-tracker-product-button", this.translate("noteDelete"));
    save.type = remove.type = "button";
    // Hláška o nepovedeném zápisu (extras.noteProblem = klíč textu) – přežije i překreslení karty
    const problem = this.createEl("div", "alza-price-tracker-product-note");
    problem.setAttribute("role", "alert");
    const showProblem = () => {
      problem.textContent = extras.noteProblem ? this.translate(extras.noteProblem) : "";
      this.setHidden(problem, !extras.noteProblem);
    };
    showProblem();
    // Zápis jen přes AlzaStore. Tlačítka se během něj nevypínají (vypnuté tlačítko by přišlo o fokus a karta by se
    // překreslila pod rukama) – druhý klik jen nic neudělá
    let busy = false;
    const store = async (op, failedKey) => {
      if (busy) return;
      busy = true;
      extras.draft = field.value;
      extras.noteProblem = null;
      showProblem();
      box.setAttribute("aria-busy", "true");
      try {
        await AlzaStore.run(op);
      } catch (error) {
        console.error("AllyZap – poznámka:", error);
        extras.noteProblem = failedKey;
        showProblem();
        return;
      } finally {
        busy = false;
        box.removeAttribute("aria-busy");
      }
      close();
    };
    // Zápis jen na skutečný klik uživatele (AlzaCore.onTrustedClick) – ne na klik vyvolaný skriptem stránky
    AlzaCore.onTrustedClick(save, () => {
      const text = field.value.trim().slice(0, AlzaCore.noteMaxLength);
      store(
        text
          ? { type: "patchMap", key: notesKey, set: { [key]: { text, url: product.url, domain: this.getAlzaDomain(), name: AlzaCore.clipProductName(product.name) || null, at: Date.now() } } }
          : { type: "patchMap", key: notesKey, remove: [key] },
        text ? "noteSaveFailed" : "noteDeleteFailed"
      );
    });
    AlzaCore.onTrustedClick(remove, () => store({ type: "patchMap", key: notesKey, remove: [key] }, "noteDeleteFailed"));
    field.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      close();
    });
    // Fokus opustil editor (klik jinam, Tab ven) – odložené překreslení karty může doběhnout
    box.addEventListener("focusout", (event) => {
      if (!event.relatedTarget || !box.contains(event.relatedTarget)) setTimeout(() => this.flushProductPanel(), 0);
    });
    const actions = this.createEl("div", "alza-price-tracker-note-actions");
    actions.append(save, remove);
    box.append(field, actions, problem);
    if (focus) setTimeout(() => field.focus(), 0);
    return box;
  },

  // Ikony srovnávačů v záhlaví karty – vyhledání produktu podle názvu v nové záložce
  createComparatorLinks(productName) {
    const wrap = this.createEl("span", "alza-price-tracker-product-compare");
    AlzaCore.getComparatorLinks(this.getAlzaDomain(), productName).forEach(({ id, name, url, icon }) => {
      const link = this.createEl("a", `alza-price-tracker-product-compare-link alza-price-tracker-product-compare-link--${id}`);
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.title = this.translate("compareOn", name);
      // Favicona živě ze srovnávače (do rozšíření se nebalí – práva k logům); když se nenačte, zůstane název
      const label = this.createEl("span", "alza-price-tracker-product-compare-label", name);
      // Výsledek načtení si panel pamatuje – při překreslení (změna ve storage) by ikona jinak problikla textem
      const loaded = (this.state.comparatorIcons ||= {});
      link.appendChild(label);
      if (loaded[icon] !== false) {
        const img = document.createElement("img");
        img.className = "alza-price-tracker-product-compare-icon";
        img.alt = "";
        img.referrerPolicy = "no-referrer";
        const showIcon = () => link.classList.add("alza-price-tracker-product-compare-link--icon");
        if (loaded[icon]) showIcon();
        img.addEventListener("load", () => ((loaded[icon] = true), showIcon()), { once: true });
        img.addEventListener("error", () => ((loaded[icon] = false), img.remove(), link.classList.remove("alza-price-tracker-product-compare-link--icon")), { once: true });
        img.src = icon;
        link.prepend(img);
      }
      wrap.appendChild(link);
    });
    return wrap;
  },

  // Text nabídky ke sdílení: název, cena bez podmínek, ceny s kódem / AlzaPlus+ / cashbackem, obvyklá cena
  // a nejnižší za 30 dní (z historie), odkaz na produkt. Ceny bez DPH (volba v účtu Alzy) s poznámkou – příjemce by
  // je jinak bral jako ceny s DPH
  buildOfferText(product, prices, verdict, lowest30) {
    const entries = AlzaCore.getPriceEntries(prices || {});
    const conditional = this.conditionalPriceTypes; // list-toolbar.js
    const regular = entries.filter(({ type }) => !conditional.includes(type));
    const lines = [product.name];
    if (this.getDisplayVatRate() !== null) lines.push(this.translate("offerNetNote"));
    if (regular.length > 0) lines.push(this.translate("offerPrice", this.formatPrice(regular[0].price)));
    entries
      .filter(({ type }) => conditional.includes(type))
      .forEach(({ type, price, code }) => {
        lines.push(code ? this.translate("offerWithCode", code, this.formatPrice(price)) : `${this.translate(`type_${type}`)}: ${this.formatPrice(price)}`);
      });
    if (verdict) lines.push(this.translate("offerTypical", this.formatPrice(verdict.typical)));
    if (lowest30) lines.push(this.translate("offerLowest30", this.formatPrice(lowest30.value)));
    lines.push(product.url);
    return lines.join("\n");
  },

  // Malý schodový graf nejnižší ceny k zaplacení (bez cashbacku a výkupu) s minimem a cílem – jen orientační, detail je v dialogu.
  // Cena platí jen po dobu, kdy byla sledovaná (AlzaCore.getEntryEnd): díra ve sledování čáru i výplň přeruší, stejně
  // jako ve velkém grafu – jinak by cena viděná jednou před půl rokem vypadala jako půl roku platná
  createProductSparkline(entries, min, target) {
    const W = 560;
    const H = 110;
    const m = { l: 4, r: 4, t: 18, b: 18 };
    const points = entries
      .map((entry, index) => ({ t: entry.t, end: AlzaCore.getEntryEnd(entries, index), v: AlzaCore.getPlausiblePayNowPrice(entry.p) }))
      .filter((point) => point.v !== null);
    // Žádný záznam s cenou (poškozená data) – prázdný graf, ne pád celého panelu
    if (points.length === 0) return document.createElement("div");

    let t0 = points[0].t;
    let t1 = points[points.length - 1].end;
    if (t1 - t0 < 60 * 60 * 1000) {
      t0 -= 12 * 60 * 60 * 1000;
      t1 += 12 * 60 * 60 * 1000;
    }
    // Minimum může být starší než historie (uložené ze seznamu) – i tak musí být v rozsahu grafu
    const values = [...points.map((point) => point.v), ...(target ? [target.price] : []), ...(min ? [min.value] : [])];
    const vMin = Math.min(...values);
    const vMax = Math.max(...values);
    const pad = (vMax - vMin) * 0.1 || vMax * 0.05 || 1;
    const x = (t) => m.l + ((t - t0) / (t1 - t0)) * (W - m.l - m.r);
    const y = (v) => m.t + ((vMax + pad - v) / (vMax - vMin + 2 * pad)) * (H - m.t - m.b);

    const svg = this.createSvgEl("svg", { viewBox: `0 0 ${W} ${H}`, role: "img" });
    // Souvislé úseky: další bod začíná později, než končí známá cena předchozího (díra ve sledování, záznam bez ceny)
    const runs = [];
    points.forEach((point, index) => {
      if (index === 0 || point.t > points[index - 1].end) runs.push([]);
      runs[runs.length - 1].push(point);
    });
    const runLine = (run) => run.map((point, index) => `${index === 0 ? "M" : "L"}${x(point.t)},${y(point.v)}H${x(point.end)}`).join("");
    const first = points[0];
    const last = points[points.length - 1];
    runs.forEach((run) =>
      svg.appendChild(this.createSvgEl("path", { d: `${runLine(run)}V${H - m.b}H${x(run[0].t)}Z`, class: "alza-price-tracker-product-spark-area" }))
    );
    svg.appendChild(this.createSvgEl("path", { d: runs.map(runLine).join(""), class: "alza-price-tracker-product-spark-line" }));

    const addLevel = (value, color, label, anchorEnd) => {
      svg.appendChild(this.createSvgEl("line", { x1: m.l, x2: W - m.r, y1: y(value), y2: y(value), stroke: color, class: "alza-price-tracker-history-milestone" }));
      const text = this.createSvgEl("text", { x: anchorEnd ? W - m.r : m.l, y: y(value) - 4, "text-anchor": anchorEnd ? "end" : "start", class: "alza-price-tracker-history-milestone-label" });
      text.style.fill = color;
      text.textContent = label;
      svg.appendChild(text);
    };
    if (min) addLevel(min.value, this.config.historyMilestoneColors.min, `Min ${this.formatPrice(min.value)}`, false);
    if (target) addLevel(target.price, this.config.historyMilestoneColors.target, `${this.translate("milestoneTarget")} ${this.formatPrice(target.price)}`, true);

    [first.t, last.end].forEach((t, index) => {
      const label = this.createSvgEl("text", { x: index === 0 ? m.l : W - m.r, y: H - 4, "text-anchor": index === 0 ? "start" : "end" });
      label.textContent = this.formatDate(t);
      svg.appendChild(label);
    });

    const wrap = this.createEl("div", "alza-price-tracker-product-spark");
    wrap.appendChild(svg);
    return wrap;
  },
});
