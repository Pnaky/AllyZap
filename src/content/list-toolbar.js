// Content script (část AlzaPriceTracker): Lišta nad nákupním seznamem: souhrn, filtry, řazení.
// Načítá se po content.js a před content/start.js (manifest) – metody sdílí objekt AlzaPriceTracker
Object.assign(AlzaPriceTracker, {
  // === Lišta nad seznamem: souhrn, filtry, řazení ===
  // Položky ani jejich pořadí v DOM se nemění (React by je překreslil) – filtr řádky jen skrývá třídou
  // a řazení je CSS order. Lišta stojí před společným rodičem položek; když ji React odstraní,
  // observer v observePageChanges ji vrátí. Vykreslení musí být idempotentní (jinak by se observer zacyklil).

  listFilters: ["all", "dropped", "discounted", "good", "wait", "bulk", "condition", "inStock", "target", "suspicious"],
  conditionalPriceTypes: ["discount", "applus", "cashback", "scrappage"], // Cena jen za podmínky (kód, členství, vrácení po nákupu)
  listSorts: ["default", "cheapest", "unit", "expensive", "discount", "typical", "drop"],

  matchesListFilter(filter, item, data) {
    const lowest = data ? AlzaCore.getLowestPrice(data.priceMap) : null;
    switch (filter) {
      case "dropped":
        return data?.change < 0;
      case "discounted":
        return lowest !== null && lowest < Math.max(...Object.values(data.priceMap));
      case "inStock":
        return this.getAvailabilityCode(item) === "in";
      case "good":
        return data?.verdict?.level === "lowest" || data?.verdict?.level === "good";
      case "target":
        return this.isTargetReached(data);
      case "suspicious":
        return Boolean(data?.discountWarning || data?.strikethroughWarning);
      case "bulk":
        return Boolean(data?.quantityTiers);
      case "condition":
        return Boolean(data?.cheaperConditions?.length);
      case "wait":
        return Boolean(data?.saleCycle?.wait);
      default:
        return true;
    }
  },

  // Hodnota pro řazení vzestupně; null = na konec
  getListSortValue(sort, data) {
    const lowest = data ? AlzaCore.getLowestPrice(data.priceMap) : null;
    if (lowest === null) return null;
    const highest = Math.max(...Object.values(data.priceMap));
    switch (sort) {
      case "cheapest":
        return lowest;
      case "unit":
        return data.packCount ? lowest / data.packCount : null; // bez počtu kusů na konec
      case "expensive":
        return -lowest;
      case "discount":
        return -(highest - lowest) / highest;
      case "typical":
        return data.verdict ? (lowest - data.verdict.typical) / data.verdict.typical : null; // bez historie na konec
      case "drop":
        return data.change < 0 ? data.change : null;
      default:
        return 0;
    }
  },

  scheduleListToolbar() {
    this.scheduleFrame("toolbar", () => this.renderListToolbar());
  },

  // Společný rodič všech položek a jeho přímí potomci obsahující jednotlivé položky
  getListLayout() {
    const items = [...document.querySelectorAll(this.selectors.listItem)];
    if (items.length === 0) return null;

    let container = items[0].parentElement;
    while (container && !items.every((item) => container.contains(item))) container = container.parentElement;
    if (!container || container === document.body) return null;

    const rows = items.map((item) => {
      let row = item;
      while (row.parentElement !== container) row = row.parentElement;
      return row;
    });
    // Data vykreslených řádků jednou za vykreslení lišty – souhrn, počty filtrů, filtr i řazení je čtou opakovaně
    return { container, items, rows, datas: items.map((item) => this.getItemData(item)), sortable: new Set(rows).size === rows.length };
  },

  renderListToolbar() {
    const layout = this.getListLayout();
    if (!layout) {
      this.state.toolbarElement?.remove();
      return;
    }

    this.state.toolbarElement ??= this.createListToolbar();
    const toolbar = this.state.toolbarElement;
    if (toolbar.nextElementSibling !== layout.container) layout.container.before(toolbar);

    this.updateListSummary(toolbar, layout);
    this.applyListView(layout);
  },

  createListToolbar() {
    const toolbar = this.createEl("div", "alza-price-tracker-toolbar");
    const summary = this.createEl("div", "alza-price-tracker-toolbar-summary");
    const controls = this.createEl("div", "alza-price-tracker-toolbar-controls");
    const filters = this.createEl("div", "alza-price-tracker-toolbar-filters");

    this.listFilters.forEach((filter) => {
      const chip = this.createEl("button", "alza-price-tracker-toolbar-chip");
      chip.type = "button";
      chip.dataset.filter = filter;
      // Nápověda v kartě po najetí myší: název filtru jako nadpis, pod ním co filtruje (jen jednou – počet v textu
      // pilulky se mění, title by se při překreslení přepisoval i během zobrazené karty)
      const name = `${filter[0].toUpperCase()}${filter.slice(1)}`;
      chip.title = `${this.translate(`filter${name}`)}\n${this.translate(`filterHint${name}`)}`;
      chip.addEventListener("click", () => {
        this.state.listView.filter = filter;
        this.renderListToolbar();
      });
      filters.appendChild(chip);
    });

    const sortLabel = this.createEl("label", "alza-price-tracker-toolbar-sort", this.translate("sortLabel"));
    const select = this.createEl("select");
    this.listSorts.forEach((sort) => {
      const option = this.createEl("option", null, this.translate(`sort${sort[0].toUpperCase()}${sort.slice(1)}`));
      option.value = sort;
      select.appendChild(option);
    });
    select.addEventListener("change", () => {
      this.state.listView.sort = select.value;
      this.renderListToolbar();
    });
    sortLabel.appendChild(select);

    controls.append(filters, sortLabel);
    // Hlavička: souhrn vlevo, rozpočet seznamu vpravo (updateListBudget) – rozpočet nezabírá další řádek
    const head = this.createEl("div", "alza-price-tracker-toolbar-head");
    head.append(summary);
    const body = this.createEl("div", "alza-price-tracker-toolbar-body");
    body.append(head, controls);
    toolbar.append(AlzaCore.createToolbarLogo(document), body);
    return toolbar;
  },

  setTextIfChanged(element, text) {
    if (element.textContent !== text) element.textContent = text;
  },

  updateListSummary(toolbar, layout) {
    // Součty už v režimu zobrazení – každá položka svou sazbou DPH (shown), proto formát bez dalšího převodu
    const format = (price) => this.formatPrice(price, false);
    let total = 0; // K zaplacení: podle počtu kusů, i s množstevní slevou
    let afterRefund = 0; // Po vrácení cashbacku a výkupu
    let quantitySaving = 0;
    let listTotal = 0;
    let priced = 0;
    let dropped = 0;
    let raised = 0;

    layout.items.forEach((item, index) => {
      const data = layout.datas[index];
      const lowest = data ? AlzaCore.getLowestPrice(data.priceMap) : null;
      if (lowest === null) return;
      const quantity = parseInt(item.querySelector(this.selectors.quantityInput)?.value, 10) || 1;
      const payNow = AlzaCore.getPayNowPrice(data.priceMap) ?? lowest;
      const unitNow = AlzaCore.getQuantityUnitPrice(data.quantityTiers, payNow, quantity);
      const shown = (price) => this.toDisplayPrice(price, data.vatRate ?? undefined);
      priced++;
      total += shown(unitNow) * quantity;
      afterRefund += shown(unitNow - (payNow - lowest)) * quantity; // cashback / výkup na kus
      quantitySaving += shown(payNow - unitNow) * quantity;
      listTotal += shown(Math.max(...Object.values(data.priceMap))) * quantity;
      if (data.change < 0) dropped++;
      if (data.change > 0) raised++;
    });

    const totalText = this.translate("summaryTotal", format(total));
    const parts = [
      this.translate("summaryItems", layout.items.length),
      afterRefund < total ? `${totalText} (${this.translate("summaryAfterRefund", format(afterRefund))})` : totalText,
    ];
    if (listTotal > total) parts.push(this.translate("summarySaving", format(listTotal - total)));
    if (quantitySaving > 0) parts.push(this.translate("summaryQuantity", format(quantitySaving)));
    if (dropped || raised) parts.push(this.translate("summaryChanges", dropped, raised));
    const summary = toolbar.querySelector(".alza-price-tracker-toolbar-summary");
    this.setTextIfChanged(summary, priced > 0 ? parts.join(" · ") : this.translate("summaryItems", layout.items.length));
    const hint = this.translate("summaryTotalHint", format(listTotal));
    if (summary.title !== hint) summary.title = hint;

    // Jen filtrační čipy – tlačítko Rozpočet má stejný vzhled, ale filtr nemá (bez [data-filter] by tu překreslení
    // spadlo a rozpočet ani souhrn by se už neaktualizoval)
    toolbar.querySelectorAll(".alza-price-tracker-toolbar-chip[data-filter]").forEach((chip) => {
      const { filter } = chip.dataset;
      const label = this.translate(`filter${filter[0].toUpperCase()}${filter.slice(1)}`);
      const count = layout.items.filter((item, index) => this.matchesListFilter(filter, item, layout.datas[index])).length;
      this.setTextIfChanged(chip, filter === "all" ? label : `${label} (${count})`);
      // Prázdný filtr skrýt (kromě aktivního, ať jde vypnout)
      this.setTabClass(chip, "alza-price-tracker-hidden", filter !== "all" && count === 0 && this.state.listView.filter !== filter);
      this.setTabClass(chip, "alza-price-tracker-toolbar-chip--active", this.state.listView.filter === filter);
    });

    const select = toolbar.querySelector("select");
    if (select.value !== this.state.listView.sort) select.value = this.state.listView.sort;
    this.updateListBudget(toolbar, priced > 0 ? total : null, format);
  },

  // Klíč rozpočtu podle seznamu v aktuální adrese – mezi seznamy (Košík, Elektro…) Alza přepíná bez načtení stránky,
  // lišta zůstává a mění se jen listId, proto ho tlačítko zjišťuje až při kliknutí. null = stránka bez čísla seznamu
  getListBudgetKey() {
    const listId = new URLSearchParams(window.location.search).get("listId");
    return listId && /^\d{1,15}$/.test(listId) ? `${this.getAlzaDomain()}_${listId}` : null;
  },

  // AllyZap Extra – rozpočet nákupního seznamu (storageKeys.listBudgets, klíč „<doména>_<číslo seznamu>“): ukazatel
  // vedle souhrnu a tlačítko pro zadání. Jen se zapnutým Extra (state.extraOn – setupExtraLook) a jen u seznamu s číslem
  updateListBudget(toolbar, total, format) {
    const key = this.getListBudgetKey();
    let box = toolbar.querySelector(".alza-price-tracker-budget");
    if (!this.state.extraOn || !key) {
      box?.remove();
      return;
    }
    if (!box) {
      box = this.createEl("div", "alza-price-tracker-budget");
      const text = this.createEl("span", "alza-price-tracker-budget-text");
      const bar = this.createEl("span", "alza-price-tracker-budget-bar");
      bar.append(this.createEl("i"));
      const button = this.createEl("button", "alza-price-tracker-toolbar-chip", this.translate("budgetButton"));
      button.type = "button";
      button.title = this.translate("budgetHint");
      button.addEventListener("click", (event) => {
        if (!event.isTrusted) return;
        const key = this.getListBudgetKey();
        if (key) this.openBudgetDialog(key, format);
      });
      box.append(text, bar, button);
      toolbar.querySelector(".alza-price-tracker-toolbar-head")?.append(box);
    }
    this.state.listBudgetTotal = total; // Pro dialog rozpočtu („Seznam teď stojí …“)
    const budget = this.state.listBudgets?.[key]?.amount || 0;
    const text = box.querySelector(".alza-price-tracker-budget-text");
    const bar = box.querySelector(".alza-price-tracker-budget-bar");
    bar.hidden = !budget || total === null;
    if (!budget || total === null) {
      this.setTextIfChanged(text, "");
      box.classList.remove("alza-price-tracker-budget--over");
      return;
    }
    const over = total > budget;
    this.setTextIfChanged(text, this.translate(over ? "budgetOver" : "budgetLeft", format(budget), format(Math.abs(budget - total))));
    box.classList.toggle("alza-price-tracker-budget--over", over);
    bar.firstElementChild.style.width = `${Math.min(100, Math.round((total / budget) * 100))}%`;
  },

  // Dialog rozpočtu ve společném dialogu rozšíření (AlzaDialog, src/shared/dialog.js – místo systémového okna „Web
  // www.alza.cz říká“): částka s měnou, kolik seznam stojí teď, Uložit / Zrušit rozpočet. Enter uloží, Esc zavře.
  // Částku čte AlzaCore.parseBudgetAmount (i „15 000“ nebo „15 000 Kč“); prázdné pole rozpočet zruší
  openBudgetDialog(key, format) {
    document.querySelector(".alza-price-tracker-budget-dialog")?.remove();
    const current = this.state.listBudgets?.[key]?.amount || null;
    const form = this.createEl("form", "alza-price-tracker-history-target-form");
    const label = AlzaIcons.prepend(this.createEl("label", "alza-price-tracker-history-target-label", this.translate("budgetLabel")), "bag");
    const input = this.createEl("input", "alza-price-tracker-history-target-input");
    input.id = "alza-price-tracker-budget-input";
    input.type = "text";
    input.inputMode = "decimal";
    input.autocomplete = "off";
    label.htmlFor = input.id;
    // Částka s oddělovači tisíců jako na Alze („150 000“) – parseBudgetAmount je přečte
    if (current) input.value = current.toLocaleString(AlzaCore.domains[this.getAlzaDomain()]?.locale || "cs-CZ");
    const save = this.createEl("button", "alza-price-tracker-history-target-button", this.translate("budgetSave"));
    save.type = "submit";
    form.append(label, input, this.createEl("span", "alza-price-tracker-budget-currency", this.state.currencySymbol), save);
    const total = this.state.listBudgetTotal;
    const status = this.createEl("div", "alza-price-tracker-history-target-status", total !== null && total !== undefined ? this.translate("budgetNow", format(total)) : this.translate("budgetHint"));
    // Uložení / zrušení: dialog se zavře až po úspěšném zápisu. Při chybě zůstane otevřený s hláškou v řádku stavu;
    // rozšíření mezitím aktualizované (osiřelá stránka) → upozornění s obnovením stránky
    let busy = false;
    const store = async (amount, failedKey) => {
      if (busy) return;
      busy = true;
      try {
        await this.saveListBudget(key, amount);
      } catch (error) {
        console.error("AllyZap – rozpočet seznamu:", error);
        if (!AlzaCore.isContextAlive()) this.showUpdateNotice();
        status.textContent = this.translate(failedKey);
        status.classList.add("alza-price-tracker-history-target-status--error");
        return;
      } finally {
        busy = false;
      }
      close();
    };
    if (current) {
      const remove = AlzaDialog.button(this.translate("budgetRemove"), "secondary");
      AlzaCore.onTrustedClick(remove, () => store(null, "budgetRemoveFailed"));
      form.append(remove);
    }
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const amount = AlzaCore.parseBudgetAmount(input.value);
      // Prázdné pole rozpočet zruší, nečitelná částka nic nezmění
      if (amount === null && input.value.trim() !== "") {
        status.textContent = this.translate("budgetInvalid");
        status.classList.add("alza-price-tracker-history-target-status--error");
        input.focus();
        return;
      }
      store(amount, amount === null ? "budgetRemoveFailed" : "budgetSaveFailed");
    });
    // Fokus do pole s označenou částkou – nová částka ji rovnou přepíše
    const { section, close } = AlzaDialog.open({
      title: this.translate("budgetTitle"),
      className: "alza-price-tracker-budget-dialog",
      closeLabel: this.translate("close"),
      focus: () => {
        input.focus();
        input.select();
      },
    });
    section.append(form, status);
  },

  // Uloží (amount) nebo zruší (null) rozpočet seznamu – překreslení přijde ze změny úložiště (setupExtraLook). Chybu
  // zápisu vyhodí – dialog ji ukáže (openBudgetDialog)
  saveListBudget(key, amount) {
    const change = amount ? { set: { [key]: { amount, at: Date.now() } } } : { remove: [key] };
    return AlzaStore.run({ type: "patchMap", key: AlzaCore.storageKeys.listBudgets, ...change });
  },

  applyListView(layout) {
    const { filter, sort } = this.state.listView;
    const dataOf = (index) => layout.datas[index];

    layout.rows.forEach((row, index) => {
      // Řádky a kontejner patří Alze – atribut, ne naše třída (isOwnMutation by jinak bral změny uvnitř za naše)
      this.setFlag(row, "data-alza-price-tracker-hidden", !this.matchesListFilter(filter, layout.items[index], dataOf(index)));
    });

    const sorted = sort !== "default" && layout.sortable;
    this.setFlag(layout.container, "data-alza-price-tracker-sorted", sorted);
    const order = new Map();
    if (sorted) {
      layout.rows
        .map((row, index) => ({ row, index, value: this.getListSortValue(sort, dataOf(index)) }))
        .sort((a, b) => (a.value === null) - (b.value === null) || a.value - b.value || a.index - b.index)
        .forEach(({ row }, rank) => order.set(row, String(rank + 1)));

      // Ostatní potomci rodiče (patička se součtem a tlačítky…) zůstanou před / za položkami
      const rows = new Set(layout.rows);
      let beforeItems = true;
      [...layout.container.children].forEach((child) => {
        if (rows.has(child)) beforeItems = false;
        else order.set(child, beforeItems ? "0" : "100000");
      });
    }
    [...layout.container.children].forEach((child) => {
      const value = order.get(child) || "";
      if (child.style.order !== value) child.style.order = value;
    });
  },
});
