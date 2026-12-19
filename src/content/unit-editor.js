// Ruční kapacita nebo spotřeba pro cenu za jednotku (issue #6): dialog ve společném okně rozšíření (AlzaDialog) –
// otevírá ho klik na štítek ceny za jednotku ve výpisu (category.js), odkaz „+ doplnit …“ u dlaždice bez štítku
// a odkaz „upravit“ na kartě detailu (product-panel.js). Údaj se uloží jen v prohlížeči (storageKeys.unitOverrides)
// a platí ve výpisech, v řazení i na detailu; přepočet AlzaCore.getUnitOverrideValue. Prvky přes createElement /
// textContent, žádné innerHTML
const AlzaUnitEditor = {
  dialogClass: "alza-price-tracker-unit-dialog",
  units: { battery: ["mAh", "Ah", "Wh"], storage: ["TB", "GB"], energy: ["kWh"] },

  translations: {
    cz: {
      titleCapacity: "Kapacita pro cenu za jednotku",
      titleEnergy: "Spotřeba pro cenu provozu",
      labelCapacity: "Kapacita",
      labelEnergy: "Spotřeba",
      at: "při",
      unitKwh: "kWh za rok",
      hintBattery: "Napětí vyplňte jen u baterií nad 5 V (např. 12 V). Kapacita se přepočte přes Wh na mAh při 3,6 V, aby šla srovnat s powerbankami.",
      hintStorage: "Disky se počítají za TB, ostatní úložiště (flash disky, karty, paměti) za GB.",
      hintEnergy: "Roční spotřeba z energetického štítku. Cenu elektřiny a počet let nastavíte v nastavení rozšíření.",
      result: "{0} → {1}",
      resultConverted: "{0} = {1} → {2}",
      resultEnergy: "{0} kWh za rok",
      resultNoPrice: "Cena produktu není známá – po uložení se přepočte, až ji stránka ukáže.",
      save: "Uložit",
      cancel: "Zrušit",
      reset: "Vrátit údaj z Alzy",
      note: "Uloží se jen v tomto prohlížeči a platí ve výpisech i na detailu produktu.",
      invalid: "Zadejte kladné číslo (u napětí nejvýš 1000 V).",
      saveFailed: "Uložení se nepodařilo. Zkuste obnovit stránku.",
      close: "Zavřít",
      addCapacity: "+ doplnit kapacitu",
      addEnergy: "+ doplnit spotřebu",
      edit: "upravit",
      manual: "ručně",
      hintEdit: "Kliknutím kapacitu upravíte.",
      hintEditEnergy: "Kliknutím spotřebu upravíte.",
      hintManual: "Kapacitu jste zadali ručně. Kliknutím ji upravíte.",
      hintManualEnergy: "Spotřebu jste zadali ručně. Kliknutím ji upravíte.",
      hintAdd: "AllyZap: kapacitu zadáte ručně a produkt se seřadí s ostatními.",
      hintAddEnergy: "AllyZap: spotřebu zadáte ručně a produkt dostane cenu provozu.",
    },
    sk: {
      titleCapacity: "Kapacita pre cenu za jednotku",
      titleEnergy: "Spotreba pre cenu prevádzky",
      labelCapacity: "Kapacita",
      labelEnergy: "Spotreba",
      at: "pri",
      unitKwh: "kWh za rok",
      hintBattery: "Napätie vyplňte len pri batériách nad 5 V (napr. 12 V). Kapacita sa prepočíta cez Wh na mAh pri 3,6 V, aby sa dala porovnať s powerbankami.",
      hintStorage: "Disky sa počítajú za TB, ostatné úložiská (flash disky, karty, pamäte) za GB.",
      hintEnergy: "Ročná spotreba z energetického štítku. Cenu elektriny a počet rokov nastavíte v nastaveniach rozšírenia.",
      result: "{0} → {1}",
      resultConverted: "{0} = {1} → {2}",
      resultEnergy: "{0} kWh za rok",
      resultNoPrice: "Cena produktu nie je známa – po uložení sa prepočíta, keď ju stránka ukáže.",
      save: "Uložiť",
      cancel: "Zrušiť",
      reset: "Vrátiť údaj z Alzy",
      note: "Uloží sa len v tomto prehliadači a platí vo výpisoch aj na detaile produktu.",
      invalid: "Zadajte kladné číslo (pri napätí najviac 1000 V).",
      saveFailed: "Uloženie sa nepodarilo. Skúste obnoviť stránku.",
      close: "Zavrieť",
      addCapacity: "+ doplniť kapacitu",
      addEnergy: "+ doplniť spotrebu",
      edit: "upraviť",
      manual: "ručne",
      hintEdit: "Kliknutím kapacitu upravíte.",
      hintEditEnergy: "Kliknutím spotrebu upravíte.",
      hintManual: "Kapacitu ste zadali ručne. Kliknutím ju upravíte.",
      hintManualEnergy: "Spotrebu ste zadali ručne. Kliknutím ju upravíte.",
      hintAdd: "AllyZap: kapacitu zadáte ručne a produkt sa zoradí s ostatnými.",
      hintAddEnergy: "AllyZap: spotrebu zadáte ručne a produkt dostane cenu prevádzky.",
    },
    hu: {
      titleCapacity: "Kapacitás az egységárhoz",
      titleEnergy: "Fogyasztás az üzemeltetési költséghez",
      labelCapacity: "Kapacitás",
      labelEnergy: "Fogyasztás",
      at: "",
      unitKwh: "kWh évente",
      hintBattery: "A feszültséget csak 5 V feletti akkumulátoroknál adja meg (pl. 12 V). A kapacitás Wh-n keresztül 3,6 V-os mAh-ra számolódik át, hogy összevethető legyen a powerbankokkal.",
      hintStorage: "A lemezek TB-ra, a többi tároló (pendrive, kártya, memória) GB-ra számolódik.",
      hintEnergy: "Éves fogyasztás az energiacímkéről. Az áramárat és az évek számát a bővítmény beállításaiban adhatja meg.",
      result: "{0} → {1}",
      resultConverted: "{0} = {1} → {2}",
      resultEnergy: "{0} kWh évente",
      resultNoPrice: "A termék ára nem ismert – mentés után átszámolódik, amint az oldal megmutatja.",
      save: "Mentés",
      cancel: "Mégse",
      reset: "Alza-adat visszaállítása",
      note: "Csak ebben a böngészőben mentődik, és a listákban és a termékoldalon is érvényes.",
      invalid: "Adjon meg pozitív számot (feszültségnél legfeljebb 1000 V).",
      saveFailed: "A mentés nem sikerült. Próbálja újratölteni az oldalt.",
      close: "Bezárás",
      addCapacity: "+ kapacitás megadása",
      addEnergy: "+ fogyasztás megadása",
      edit: "módosítás",
      manual: "kézi",
      hintEdit: "Kattintással módosíthatja a kapacitást.",
      hintEditEnergy: "Kattintással módosíthatja a fogyasztást.",
      hintManual: "A kapacitást kézzel adta meg. Kattintással módosíthatja.",
      hintManualEnergy: "A fogyasztást kézzel adta meg. Kattintással módosíthatja.",
      hintAdd: "AllyZap: adja meg kézzel a kapacitást, és a termék a többivel együtt rendeződik.",
      hintAddEnergy: "AllyZap: adja meg kézzel a fogyasztást, és a termék üzemeltetési költséget kap.",
    },
    en: {
      titleCapacity: "Capacity for the unit price",
      titleEnergy: "Consumption for the running cost",
      labelCapacity: "Capacity",
      labelEnergy: "Consumption",
      at: "at",
      unitKwh: "kWh per year",
      hintBattery: "Fill in the voltage only for batteries above 5 V (e.g. 12 V). The capacity is converted via Wh to mAh at 3.6 V so it can be compared with power banks.",
      hintStorage: "Disks are priced per TB, other storage (flash drives, cards, memory) per GB.",
      hintEnergy: "Yearly consumption from the energy label. Set the electricity price and number of years in the extension settings.",
      result: "{0} → {1}",
      resultConverted: "{0} = {1} → {2}",
      resultEnergy: "{0} kWh per year",
      resultNoPrice: "The product price is not known – it will be recalculated once the page shows it.",
      save: "Save",
      cancel: "Cancel",
      reset: "Restore Alza's value",
      note: "Saved only in this browser; applies in listings and on the product page.",
      invalid: "Enter a positive number (voltage at most 1000 V).",
      saveFailed: "Saving failed. Try reloading the page.",
      close: "Close",
      addCapacity: "+ add capacity",
      addEnergy: "+ add consumption",
      edit: "edit",
      manual: "manual",
      hintEdit: "Click to edit the capacity.",
      hintEditEnergy: "Click to edit the consumption.",
      hintManual: "You entered the capacity manually. Click to edit it.",
      hintManualEnergy: "You entered the consumption manually. Click to edit it.",
      hintAdd: "AllyZap: enter the capacity manually and the product is sorted with the others.",
      hintAddEnergy: "AllyZap: enter the consumption manually and the product gets a running cost.",
    },
  },

  text(lang, key, ...params) {
    return AlzaCore.translateFrom(this.translations, lang, key, params);
  },

  element(tag, className = "", text = null) {
    return AlzaDialog.element(tag, className, text);
  },

  // Číslo z pole: mezery jako oddělovač tisíců („4 000“), desetinná čárka („11,1“); prázdné / nečitelné = NaN
  readInput(value) {
    const text = String(value ?? "").replace(/[\s ]/g, "").replace(",", ".");
    return /^\d+(?:\.\d+)?$/.test(text) ? Number(text) : NaN;
  },

  // Výchozí hodnoty formuláře: uložený ruční údaj, jinak údaj z Alzy (parametr výpisu / spotřeba za rok)
  getInitial(family, entry, auto) {
    if (entry) return { amount: entry.amount, unit: entry.unit, voltage: entry.voltage ?? null };
    if (family === "energy") return { amount: auto?.per === "year" ? auto.kwh : null, unit: "kWh", voltage: null };
    if (!auto) return { amount: null, unit: this.units[family][0], voltage: null };
    const unit = this.units[family].includes(auto.amountUnit) ? auto.amountUnit : this.units[family][0];
    return { amount: auto.amount, unit, voltage: auto.voltage ?? null };
  },

  // Řádek výsledku: přepočet a cena za jednotku z ceny k zaplacení (price) – bez ceny jen přepočet
  describe(value, { price, domainKey, lang }) {
    const { locale } = AlzaCore.domains[domainKey];
    const number = (amount, digits = 2) => amount.toLocaleString(locale, { maximumFractionDigits: digits });
    if (value.energy) return this.text(lang, "resultEnergy", number(value.energy.kwh, 1));
    const parameter = value.parameter;
    const original = `${number(parameter.amount)} ${parameter.amountUnit}`;
    const priceText = price > 0 ? AlzaCore.formatParameterPrice(price / parameter.quantity, parameter.unit, domainKey) : "…";
    if (parameter.converted) {
      const energy = `${number(parameter.energyWh, 1)} Wh`;
      return this.text(lang, "resultConverted", energy, `${number(parameter.converted.amount, 0)} ${parameter.converted.unit}`, priceText);
    }
    return parameter.amountUnit === parameter.unit || parameter.unit === "1000 mAh"
      ? this.text(lang, "result", original, priceText)
      : this.text(lang, "resultConverted", original, `${number(parameter.quantity, 3)} ${parameter.unit}`, priceText);
  },

  // Dialog úpravy. options: { key ("<doména>_<id>"), url, name, domainKey, lang, family ("battery" | "storage" |
  // "energy"), price (cena k zaplacení, nebo null), entry (uložený ruční údaj), auto (parametr / spotřeba z Alzy),
  // storageUnit (jednotka úložiště výpisu nebo produktu) }. Po uložení / vrácení se dialog zavře – překreslí změna
  // úložiště (storage.onChanged ve výpisu i na kartě)
  open({ key, url, name, domainKey, lang, family, price = null, entry = null, auto = null, storageUnit = null }) {
    document.querySelector(`.${this.dialogClass}`)?.remove();
    const t = (textKey, ...params) => this.text(lang, textKey, ...params);
    const energy = family === "energy";
    const initial = this.getInitial(family, entry, auto);
    const { locale } = AlzaCore.domains[domainKey];

    const form = this.element("form", "alza-price-tracker-history-target-form alza-price-tracker-unit-form");
    const row = this.element("div", "alza-price-tracker-unit-row");
    const label = this.element("label", "alza-price-tracker-history-target-label", t(energy ? "labelEnergy" : "labelCapacity"));
    const amount = this.element("input", "alza-price-tracker-history-target-input alza-price-tracker-unit-amount");
    amount.id = "alza-price-tracker-unit-amount";
    label.htmlFor = amount.id;
    Object.assign(amount, { type: "text", inputMode: "decimal", autocomplete: "off" });
    if (initial.amount) amount.value = initial.amount.toLocaleString(locale, { maximumFractionDigits: 3 });
    row.append(label, amount);

    let unit = null;
    const voltageWrap = this.element("span", "alza-price-tracker-unit-voltage");
    const voltage = this.element("input", "alza-price-tracker-history-target-input alza-price-tracker-unit-volts");
    Object.assign(voltage, { type: "text", inputMode: "decimal", autocomplete: "off", placeholder: AlzaCore.batteryVoltage.toLocaleString(locale) });
    voltage.setAttribute("aria-label", "V");
    if (initial.voltage) voltage.value = initial.voltage.toLocaleString(locale);
    if (energy) {
      row.append(this.element("span", "alza-price-tracker-unit-suffix", t("unitKwh")));
    } else {
      unit = this.element("select", "alza-price-tracker-unit-select");
      this.units[family].forEach((name) => {
        const option = this.element("option", "", name);
        option.value = name;
        unit.append(option);
      });
      unit.value = initial.unit;
      unit.setAttribute("aria-label", t("labelCapacity"));
      row.append(unit);
      if (family === "battery") {
        voltageWrap.append(...(t("at") ? [this.element("span", "", t("at"))] : []), voltage, this.element("span", "", "V"));
        row.append(voltageWrap);
      }
    }

    const hint = this.element("p", "alza-price-tracker-unit-hint", t(energy ? "hintEnergy" : family === "storage" ? "hintStorage" : "hintBattery"));
    const result = this.element("div", "alza-price-tracker-unit-result");
    const status = this.element("div", "alza-price-tracker-history-target-status");
    const buttons = this.element("div", "alza-price-tracker-unit-buttons");
    const save = AlzaDialog.button(t("save"));
    save.type = "submit";
    const cancel = AlzaDialog.button(t("cancel"), "secondary");
    buttons.append(save, cancel);
    const note = this.element("p", "alza-price-tracker-unit-hint alza-price-tracker-unit-note", t("note"));

    // Údaj z formuláře (null = nečitelný); napětí jen u mAh / Ah
    const read = () => {
      const unitName = energy ? "kWh" : unit.value;
      const volts = family === "battery" && (unitName === "mAh" || unitName === "Ah") && voltage.value.trim() ? this.readInput(voltage.value) : null;
      if (Number.isNaN(volts) || volts > 1000) return null;
      return AlzaCore.normalizeUnitOverride({ amount: this.readInput(amount.value), unit: unitName, voltage: volts });
    };
    const refresh = () => {
      const unitName = energy ? "kWh" : unit.value;
      voltageWrap.hidden = !(unitName === "mAh" || unitName === "Ah");
      const clean = read();
      const value = clean ? AlzaCore.getUnitOverrideValue(clean, { storageUnit }) : null;
      result.textContent = value ? this.describe(value, { price, domainKey, lang }) : "";
      result.hidden = !value;
    };
    [amount, voltage].forEach((input) => input.addEventListener("input", refresh));
    unit?.addEventListener("change", refresh);
    refresh();
    if (!(price > 0) && !energy) status.textContent = t("resultNoPrice");

    const fail = (textKey) => {
      status.textContent = t(textKey);
      status.classList.add("alza-price-tracker-history-target-status--error");
    };
    let busy = false;
    let close = () => {};
    const store = async (change) => {
      if (busy) return;
      busy = true;
      try {
        await AlzaStore.run({ type: "patchMap", key: AlzaCore.storageKeys.unitOverrides, ...change });
      } catch (error) {
        console.error("AllyZap – ruční kapacita:", error);
        fail("saveFailed");
        return;
      } finally {
        busy = false;
      }
      close();
    };
    if (entry) {
      const reset = AlzaDialog.button(t("reset"), "secondary");
      reset.classList.add("alza-price-tracker-unit-reset");
      AlzaCore.onTrustedClick(reset, () => store({ remove: [key] }));
      buttons.append(reset);
    }
    AlzaCore.onTrustedClick(cancel, () => close());
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const clean = read();
      if (!clean || !AlzaCore.getUnitOverrideValue(clean, { storageUnit })) {
        fail("invalid");
        amount.focus();
        return;
      }
      store({ set: { [key]: { ...clean, url, domain: domainKey, name: name ? String(name).slice(0, 500) : null, at: Date.now() } } });
    });
    form.append(row, hint, result, status, buttons, note);

    const opened = AlzaDialog.open({
      title: t(energy ? "titleEnergy" : "titleCapacity"),
      className: this.dialogClass,
      closeLabel: t("close"),
      focus: () => {
        amount.focus();
        amount.select();
      },
    });
    close = opened.close;
    opened.section.append(form);
  },
};
