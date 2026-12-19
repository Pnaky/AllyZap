// Content script (část AlzaPriceTracker): Upozornění rozšíření na stránce Alzy – jednotný bílý box se štítkem AllyZap
// dole vlevo (načítání cen v seznamu, pozastavené ukládání, aktualizace rozšíření). Víc upozornění se skládá nad sebe;
// zavřené se zavře plynule a ostatní sjedou dolů. Načítá se po content.js a před content/start.js (manifest)
Object.assign(AlzaPriceTracker, {
  noticeDoneMs: 3000, // „Ceny jsou aktuální“ po načtení seznamu
  noticeLeaveMs: 350, // Délka zavření (css/main.css .alza-price-tracker-notice-slot)
  updateCheckMs: 10000, // Jak často otevřená záložka zjišťuje, jestli se rozšíření mezitím neaktualizovalo

  getNoticeStack() {
    let stack = document.querySelector(".alza-price-tracker-notices");
    if (!stack) {
      stack = this.createEl("div", "alza-price-tracker-notices");
      document.body.appendChild(stack);
    }
    return stack;
  },

  // spec = { id, title, text, icon (název z AlzaIcons) nebo spinner, tone ("ok" / "warning"), progress (0–1),
  // action ({ label, icon, href } nebo { label, icon, onClick }), closable }. Upozornění se stejným id se přepíše
  // na místě (průběh načítání), nové přibude nahoru
  showNotice(spec) {
    const stack = this.getNoticeStack();
    let slot = stack.querySelector(`[data-notice-id="${spec.id}"]:not(.alza-price-tracker-notice-slot--leaving)`);
    if (!slot) {
      slot = this.createEl("div", "alza-price-tracker-notice-slot alza-price-tracker-notice-slot--entering");
      slot.dataset.noticeId = spec.id;
      stack.prepend(slot);
      requestAnimationFrame(() => requestAnimationFrame(() => slot.classList.remove("alza-price-tracker-notice-slot--entering")));
    }
    slot.replaceChildren(this.createNotice(spec));
    return slot;
  },

  createNotice({ id, title, text, icon, spinner = false, tone = null, progress = null, action = null, closable = false }) {
    const notice = this.createEl("div", "alza-price-tracker-notice");
    notice.setAttribute("role", tone === "warning" ? "alert" : "status");
    notice.appendChild(AlzaCore.createToolbarLogo(document));

    if (closable) {
      const close = AlzaIcons.prepend(this.createEl("button", "alza-price-tracker-notice-close"), "close");
      close.type = "button";
      close.title = this.translate("close");
      close.setAttribute("aria-label", this.translate("close"));
      close.addEventListener("click", () => this.hideNotice(id));
      notice.appendChild(close);
    }

    const iconBox = this.createEl("span", `alza-price-tracker-notice-icon${tone ? ` alza-price-tracker-notice-icon--${tone}` : ""}`);
    if (spinner) iconBox.appendChild(this.createEl("span", "alza-price-tracker-notice-spinner"));
    else if (icon) iconBox.appendChild(AlzaIcons.create(document, icon, { solo: true }));
    const body = this.createEl("div", "alza-price-tracker-notice-text");
    body.append(this.createEl("strong", "alza-price-tracker-notice-title", title), this.createEl("span", "alza-price-tracker-notice-message", text));
    body.title = text; // Jeden řádek se zkrátí výpustkou – celý text v bublině
    notice.append(iconBox, body);

    if (action) {
      const button = AlzaIcons.prepend(this.createEl(action.href ? "a" : "button", "alza-price-tracker-notice-action", action.label), action.icon);
      if (action.href) button.href = action.href;
      else {
        button.type = "button";
        button.addEventListener("click", action.onClick);
      }
      notice.appendChild(button);
    }

    if (progress !== null) {
      const bar = this.createEl("span", "alza-price-tracker-notice-progress");
      const fill = this.createEl("i");
      fill.style.width = `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%`;
      bar.appendChild(fill);
      notice.appendChild(bar);
    }
    return notice;
  },

  // Zavření: nejdřív zprůhlední, pak se jeho místo zavře – upozornění nad ním sjedou dolů do rohu
  hideNotice(id) {
    const slot = document.querySelector(`.alza-price-tracker-notices [data-notice-id="${id}"]:not(.alza-price-tracker-notice-slot--leaving)`);
    if (!slot) return;
    slot.style.height = `${slot.offsetHeight}px`;
    slot.classList.add("alza-price-tracker-notice-slot--leaving");
    requestAnimationFrame(() => (slot.style.height = "0px"));
    setTimeout(() => slot.remove(), this.noticeLeaveMs);
  },

  // === Načítání cen v seznamu ===

  // Průběh načítání (vytvoří se jednou, pak se přepisuje). loaded = 0 začíná nové kolo – počty změn od nuly
  showLoadingNotification(total, loaded) {
    const loading = this.state.loading;
    clearTimeout(loading.doneTimer);
    if (loaded === 0) Object.assign(loading, { cheaper: 0, pricier: 0 });
    Object.assign(loading, { isLoading: true, itemsToLoad: total, itemsLoaded: loaded });
    this.showNotice({
      id: "loading",
      spinner: true,
      title: this.translate("noticeLoadingTitle"),
      text: this.translate("noticeLoadingText", loaded, total),
      progress: total > 0 ? loaded / total : 0,
    });
  },

  // Konec načítání: souhrn na pár sekund („Ceny jsou aktuální · Zkontrolováno 12 · zlevněno 2“). Pozastavené ukládání
  // má vlastní upozornění – načítání pak jen zmizí
  hideLoadingNotification() {
    const loading = this.state.loading;
    if (!loading.isLoading) return;
    loading.isLoading = false;
    if (this.state.saveBlocked || loading.itemsLoaded === 0) {
      this.hideNotice("loading");
      return;
    }
    const complete = loading.itemsLoaded >= loading.itemsToLoad;
    const parts = [this.translate("noticeDoneText", loading.itemsLoaded)];
    if (loading.cheaper > 0) parts.push(this.translate("noticeDoneCheaper", loading.cheaper));
    if (loading.pricier > 0) parts.push(this.translate("noticeDonePricier", loading.pricier));
    this.showNotice({
      id: "loading",
      icon: complete ? "check-circle" : "info",
      tone: complete ? "ok" : null,
      title: this.translate(complete ? "noticeDoneTitle" : "noticePartialTitle"),
      text: complete ? parts.join(" · ") : this.translate("noticeLoadingText", loading.itemsLoaded, loading.itemsToLoad),
    });
    loading.doneTimer = setTimeout(() => this.hideNotice("loading"), this.noticeDoneMs);
  },

  // Zlevnění / zdražení v tomto kole načítání – nejnižší cena před uložením a po něm (šipka v řádku zůstává i z dřívějška)
  countLoadingChange(before, prices) {
    const loading = this.state.loading;
    if (!loading.isLoading || !before) return;
    const oldLowest = AlzaCore.getLowestPrice(AlzaCore.toPriceMap(before));
    const newLowest = AlzaCore.getLowestPrice(AlzaCore.toPriceMap(prices));
    if (oldLowest === null || newLowest === null || oldLowest === newLowest) return;
    if (newLowest < oldLowest) loading.cheaper++;
    else loading.pricier++;
  },

  // === Pozastavené ukládání (nepřihlášen, ceny bez DPH…) – do dalšího načtení seznamu ===

  blockSaving(reasonKey) {
    if (this.state.saveBlocked) return;
    this.state.saveBlocked = reasonKey;
    console.warn("Ukládání cen pozastaveno:", reasonKey);
    const textKey = `noticePaused_${reasonKey}`;
    const text = this.translations.cz[textKey] ? this.translate(textKey) : this.translate(reasonKey);
    // Přihlášení stejně jako „Přihlásit se“ v záhlaví Alzy (a v okně rozšíření – popup.js)
    const login =
      reasonKey === "notifyProblemNotLogged"
        ? { label: this.translate("noticeLogin"), icon: "login", href: `${window.location.origin}/external/login?inherit=false&state=${crypto.randomUUID()}` }
        : null;
    this.showNotice({ id: "saveBlocked", icon: "warning", tone: "warning", title: this.translate("noticePausedTitle"), text, action: login, closable: true });
  },

  unblockSaving() {
    this.state.saveBlocked = null;
    this.hideNotice("saveBlocked");
  },

  // Alza ukazuje ceny bez DPH (volba v účtu) – AllyZap také, ukládá ale s DPH; jednou za načtení stránky
  showGrossPricesNotice() {
    if (this.state.grossNoticeShown) return;
    this.state.grossNoticeShown = true;
    this.showNotice({ id: "grossPrices", icon: "info", title: this.translate("noticeGrossTitle"), text: this.translate("noticeGrossText"), closable: true });
  },

  // === Aktualizace rozšíření ===
  // Po aktualizaci (nebo vypnutí) rozšíření zůstane v otevřené stránce starý content script bez spojení s rozšířením:
  // tlačítka by nic neuložila a historie by se nenačetla. Každá otevřená záložka Alzy si to pozná sama (návrat na
  // záložku, pravidelná kontrola, klik na prvek AllyZap) a ukáže upozornění s obnovením stránky – zůstane do obnovení

  setupUpdateNotice() {
    if (this.state.updateCheckTimer) return;
    const check = () => {
      if (!AlzaCore.isContextAlive()) this.showUpdateNotice();
    };
    document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && check());
    window.addEventListener("focus", check);
    this.state.updateCheckTimer = setInterval(check, this.updateCheckMs);
    // Ve fázi zachycení – dřív než posluchače našich prvků, které by v osiřelé stránce nic neudělaly
    document.addEventListener("click", (event) => this.onOrphanedClick(event), true);
  },

  // Klik na náš prvek v osiřelé stránce: nic nespouštět, jen ukázat upozornění. Prvky Alzy, kterým jen přidáváme
  // třídu (záložka seznamu, dostupnost – mají data-testid, viz AlzaCore.isOwnMutation), dál fungují jako na Alze.
  // Upozornění samo a otevřený dialog historie (zavření) fungují i bez spojení s rozšířením
  onOrphanedClick(event) {
    if (!event.isTrusted || AlzaCore.isContextAlive()) return;
    const target = event.target;
    if (!target?.closest || target.closest(".alza-price-tracker-notices, .alza-price-tracker-history")) return;
    const own = target.closest('[class*="alza-price-tracker"], [data-testid]');
    if (!own || own.hasAttribute("data-testid")) return;
    event.preventDefault();
    event.stopPropagation();
    this.showUpdateNotice();
  },

  showUpdateNotice() {
    clearInterval(this.state.updateCheckTimer);
    if (document.querySelector('.alza-price-tracker-notices [data-notice-id="updated"]')) return;
    this.showNotice({
      id: "updated",
      icon: "refresh",
      title: this.translate("noticeUpdatedTitle"),
      text: this.translate("noticeUpdatedText"),
      action: { label: this.translate("noticeReload"), icon: "refresh", onClick: () => window.location.reload() },
    });
  },
});
