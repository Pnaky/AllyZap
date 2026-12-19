// Společný dialog rozšíření – jeden vzhled pro všechna okna (rozpočet seznamu, historie cen, faktury, odkaz na příběh
// roku, potvrzení smazání / importu) na stránkách Alzy (content script) i na stránkách rozšíření. Nahrazuje systémové
// confirm() („Web www.alza.cz říká“ / okno prohlížeče), které k rozšíření nepasuje a v každém prohlížeči vypadá jinak.
// Záhlaví „AllyZap · <název>“ s křížkem, obsah v rámečku (.alza-price-tracker-history-target), styly v css/dialog.css.
// Třídy alza-price-tracker-history… zůstávají – podle nich se dialog pozná na stránce Alzy (karta ceny a oznámení
// na něj nereagují). Prvky jen přes createElement / textContent, žádné innerHTML. Závisí jen na AlzaIcons (icons.js)

const AlzaDialog = {
  // Tlačítka v rámečku: hlavní (modré), vedlejší (obdélník s rámečkem) a nebezpečné (červené)
  buttonClass: "alza-price-tracker-history-target-button",
  confirming: false, // Otevřené potvrzení (confirm)

  element(tag, className = "", text = null) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== null && text !== undefined) node.textContent = text;
    return node;
  },

  button(text, variant = "") {
    const node = this.element("button", variant ? `${this.buttonClass} ${this.buttonClass}--${variant}` : this.buttonClass, text);
    node.type = "button";
    return node;
  },

  // Otevře prázdný dialog; obsah volající vloží do section (nebo body, když section: false – historie cen má obsah
  // bez rámečku). Zavře ho křížek, Esc (nativně) i klik na ztmavené okolí; po zavření zmizí z DOM a zavolá onClose.
  // focus = prvek, selektor nebo funkce, kam dát fokus po otevření; výchozí je první pole / tlačítko obsahu – ne křížek
  // (showModal by fokus dal na něj a kolem křížku by svítil rámeček). Fokus se nastaví až po vložení obsahu (mikroúloha)
  open({ title, className = "", closeLabel, onClose = null, focus = null, section: withSection = true } = {}) {
    const dialog = this.element("dialog", `alza-price-tracker-history alza-price-tracker-dialog ${className}`.trim());
    const body = this.element("div", "alza-price-tracker-history-body");
    const header = this.element("div", "alza-price-tracker-history-header");
    const heading = this.element("div", "alza-price-tracker-history-heading");
    // Logo před textem dává CSS (::before) – obrázek z rozšíření by na stránce Alzy potřeboval web_accessible_resources
    heading.append(this.element("div", "alza-price-tracker-history-eyebrow", `AllyZap · ${title}`));
    const closeButton = AlzaIcons.prepend(this.element("button", "alza-price-tracker-history-close"), "close");
    closeButton.type = "button";
    closeButton.title = closeLabel;
    closeButton.setAttribute("aria-label", closeLabel);
    const close = () => dialog.close();
    closeButton.addEventListener("click", close);
    header.append(heading, closeButton);
    const section = withSection ? this.element("div", "alza-price-tracker-history-target alza-price-tracker-dialog-section") : null;
    body.append(header, ...(section ? [section] : []));
    dialog.append(body);

    // Padding je až na vnitřním boxu – klik přímo na <dialog> je klik na okolí. Jen když na okolí začal i stisk:
    // tažení výběru textu z pole ven by jinak dialog zavřelo
    let pressedOutside = false;
    dialog.addEventListener("mousedown", (event) => (pressedOutside = event.target === dialog));
    dialog.addEventListener("click", (event) => {
      // Druhé kliknutí dvojkliku na tlačítko, které dialog otevřelo, dopadne na okolí – dialog nezavře
      if (event.target === dialog && pressedOutside && !(event.detail > 1)) close();
      pressedOutside = false;
    });
    dialog.addEventListener("close", () => {
      dialog.remove();
      onClose?.();
    });
    document.body.append(dialog);
    dialog.showModal();

    Promise.resolve().then(() => {
      if (!dialog.isConnected || focus === false) return;
      if (typeof focus === "function") return focus();
      const target =
        typeof focus === "string"
          ? dialog.querySelector(focus)
          : focus || [...(section || body).querySelectorAll("input:not([type=hidden]), select, textarea, button")].find((node) => node !== closeButton && !node.disabled);
      target?.focus();
    });
    return { dialog, body, header, heading, closeButton, section, close };
  },

  // Potvrzení místo confirm(): název v záhlaví, jméno položky tučně (produkt, seznam, poukaz), vysvětlení (odstavce
  // oddělené prázdným řádkem „\n\n“) a vpravo dole Zrušit + potvrzovací tlačítko (červené u smazání). Vrací
  // Promise<boolean>: true jen po kliknutí na potvrzení; křížek, Esc, klik mimo i Zrušit = false. Fokus na Zrušit –
  // Enter hned po otevření nic nesmaže. Další potvrzení, dokud je jedno otevřené (akce spuštěná znovu), hned vrátí false
  confirm({ title, name = null, text = "", confirmLabel, cancelLabel, closeLabel, danger = true }) {
    if (this.confirming) return Promise.resolve(false);
    this.confirming = true;
    return new Promise((resolve) => {
      let confirmed = false;
      const cancel = this.button(cancelLabel, "secondary");
      const onClose = () => {
        this.confirming = false;
        resolve(confirmed);
      };
      const { section, close } = this.open({ title, className: "alza-price-tracker-confirm-dialog", closeLabel, onClose, focus: () => cancel.focus() });
      if (name) section.append(this.element("p", "alza-price-tracker-dialog-name", name));
      String(text || "")
        .split(/\n\s*\n/)
        .map((part) => part.trim())
        .filter(Boolean)
        .forEach((part) => section.append(this.element("p", "alza-price-tracker-dialog-text", part)));
      const accept = this.button(confirmLabel, danger ? "danger" : "");
      cancel.addEventListener("click", close);
      // Na stránce Alzy jen skutečný klik uživatele – ne kliknutí vyvolané skriptem stránky
      accept.addEventListener("click", (event) => {
        if (event.isTrusted === false) return;
        confirmed = true;
        close();
      });
      const footer = this.element("div", "alza-price-tracker-dialog-footer");
      footer.append(cancel, accept);
      section.append(footer);
    });
  },
};

globalThis.AlzaDialog = AlzaDialog;
