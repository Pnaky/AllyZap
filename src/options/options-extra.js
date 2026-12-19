// Nastavení → AllyZap Extra (src/shared/extra.js): stav Extra, vzorky motivů, náhled ikony, deník nákupů (statistika,
// export do CSV, smazání), otevření přehledu roku a faktur za rok. Volby samotné načítá a ukládá options.js
// (loadSettings / saveSettings) – tady jen to, co k nim patří navíc. Načítá se za options.js (t, form, download, today,
// toCsv, showActionError, ui)

const JOURNAL_KEY = AlzaCore.storageKeys.journal;
// Druh záznamu deníku → text (export)
const JOURNAL_KIND_TEXTS = { open: "journal_open", cart: "journal_cart", drop: "journal_drop", target: "journal_target", purchase: "journal_purchase", click: "journal_click" };

// Stav Extra a popisek přepínače (v Safari má Extra každý – přepínač jen podporuje AllyZap partnerskými odkazy)
function renderExtraStatus() {
  const on = AlzaExtra.isOn({ extraEnabled: form.extraEnabled.checked });
  const status = document.getElementById("extraStatus");
  status.classList.toggle("off", !on);
  // Před vydáním Extra (AlzaExtra.comingSoon): upoutávka „brzy“ místo přepínače
  const soon = AlzaExtra.comingSoon;
  document.getElementById("extraEnabledRow").hidden = soon;
  document.getElementById("extraStatusBadge").textContent = t(soon ? "extraSoonBadge" : "extraBadge");
  document.getElementById("extraStatusText").textContent = soon ? t("extraStatusSoon") : AlzaExtra.forAll ? t("extraStatusForAll") : t(on ? "extraStatusOn" : "extraStatusOff");
  document.getElementById("extraEnabledLabel").textContent = t(AlzaExtra.forAll ? "extraEnabledForAll" : "extraEnabled");
  const icon = AlzaExtra.icons.includes(form.extraIcon.value) ? form.extraIcon.value : "default";
  document.getElementById("iconPreview").src = `../..${AlzaExtra.getIconPaths(icon)[32]}`;
  document.querySelectorAll("#themeSwatches button").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.theme === form.extraTheme.value)));
  renderSideExtra(on);
  renderUiThemeNote(on);
}

// Pod Vzhledem rozšíření (Obecné): tmavou i Alzu – bez Extra pozvánka do Extra, s Extra a vypnutou Tmavou Alzou
// odkaz na ni; s Tmavou Alzou nic
function renderUiThemeNote(on) {
  const note = document.getElementById("uiThemeExtraNote");
  note.hidden = on && form.darkAlza.value !== "off";
  if (note.hidden) return;
  const soon = AlzaExtra.comingSoon;
  document.getElementById("uiThemeExtraText").textContent = t(on ? "uiThemeDarkAlzaHint" : soon ? "uiThemeExtraSoon" : "uiThemeExtraHint");
  document.getElementById("uiThemeExtraLink").textContent = t(on ? "uiThemeDarkAlzaLink" : soon ? "uiThemeExtraSoonLink" : "uiThemeExtraLink");
}

// Skupina Extra v levém menu: bez Extra ztlumené se štítkem a nápovědou (klik vede na záložku AllyZap Extra)
// Bez Extra u deníku vysvětlení, proč běží (přehled roku má po zapnutí hned data) – ne nabídka
function renderSideExtra(on) {
  document.getElementById("journalLockedNote").hidden = on;
  // Zamyká se jen to, co je Extra (srovnání cen, faktury) – přehled roku je pro všechny
  const soon = AlzaExtra.comingSoon;
  document.querySelectorAll("#sidePrices, #sideInvoices").forEach((button) => {
    button.classList.toggle("locked", !on);
    button.title = on ? "" : t(soon ? "sideSoon" : "sideLocked");
  });
  document.querySelectorAll("#sideExtra .side-lock").forEach((badge) => {
    badge.hidden = on;
    badge.textContent = t(soon ? "extraSoonBadge" : "extraBadge");
  });
}

// Služba z levého menu – se zapnutým Extra hned, jinak záložka AllyZap Extra (tam se zapíná, před vydáním upoutávka)
function openExtraService(open) {
  if (AlzaExtra.isOn({ extraEnabled: form.extraEnabled.checked })) open();
  else openSettingsView("extra");
}
const openYearPage = () => chrome.tabs.create({ url: chrome.runtime.getURL("src/extra/year.html") });
const openPricesPage = () => chrome.tabs.create({ url: chrome.runtime.getURL("src/extra/prices.html") });
const openInvoices = () => openInvoicesDialog().catch(showActionError);
document.getElementById("sideYear").addEventListener("click", openYearPage); // Přehled roku je pro všechny
document.getElementById("sidePrices").addEventListener("click", () => openExtraService(openPricesPage));
document.getElementById("sideInvoices").addEventListener("click", () => openExtraService(openInvoices));

// Barevné vzorky vedle výběru motivu – klik vybere motiv a uloží ho stejně jako změna ve výběru
function renderThemeSwatches() {
  const box = document.getElementById("themeSwatches");
  box.replaceChildren(
    ...Object.entries(AlzaExtra.themes).map(([name, theme]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.theme = name;
      button.style.background = theme.accent;
      button.title = t(`theme_${name}`);
      button.setAttribute("aria-label", t(`theme_${name}`));
      button.addEventListener("click", () => {
        if (form.extraTheme.disabled) return;
        form.extraTheme.value = name;
        form.extraTheme.dispatchEvent(new Event("change", { bubbles: true }));
      });
      return button;
    })
  );
}

// Deník nákupů: počet záznamů a od kdy
async function renderJournalStats() {
  const { [JOURNAL_KEY]: journal } = await chrome.storage.local.get(JOURNAL_KEY);
  const rows = journalRows(journal);
  const element = document.getElementById("journalStats");
  element.textContent = rows.length ? t("journalStats", rows.length.toLocaleString(ui.locale), formatDate(Math.min(...rows.map((row) => row.time)))) : t("journalEmpty");
  document.getElementById("journalExport").disabled = rows.length === 0;
  document.getElementById("journalDelete").disabled = rows.length === 0;
}

// Záznamy deníku jako řádky (čas, druh, produkt, účet, ceny) – pro statistiku a export
function journalRows(journal) {
  if (!journal || typeof journal !== "object") return [];
  const rows = [];
  Object.entries(journal.opened || {}).forEach(([key, time]) => {
    const [account, product] = key.split("|");
    rows.push({ time, kind: "open", product, account });
  });
  (journal.carts || []).forEach(([time, account, domain, ids]) => rows.push({ time, kind: "cart", product: (ids || []).map((id) => `${domain}_${id}`).join(" "), account }));
  (journal.notes || []).forEach(([time, account, kind, product, from, to]) => rows.push({ time, kind, product, account, from, to }));
  (journal.clicks || []).forEach(([time, product]) => rows.push({ time, kind: "click", product, account: "" }));
  return rows.filter((row) => Number.isFinite(row.time)).sort((a, b) => a.time - b.time);
}

async function exportJournal() {
  const { [JOURNAL_KEY]: journal } = await chrome.storage.local.get(JOURNAL_KEY);
  const rows = journalRows(journal).map((row) => [
    new Date(row.time).toLocaleString(ui.locale),
    t(JOURNAL_KIND_TEXTS[row.kind] || "journal_click"),
    row.product,
    row.account,
    row.from ?? "",
    row.to ?? "",
  ]);
  // Stejný formát jako export historie (OptionsData.toCsv – BOM, středník, ochrana před vzorci), datum v názvu místní
  download(`allyzap-denik-${today()}.csv`, toCsv([t("journalCsvHeader").split(";"), ...rows]), "text/csv;charset=utf-8");
}

async function deleteJournal() {
  if (!(await confirmDialog({ title: t("journalDeleteTitle"), text: t("journalDeleteConfirm") }))) return;
  await AlzaStore.run({ type: "remove", keys: [JOURNAL_KEY] });
  await renderJournalStats();
  showSaved(form.journal, t("journalDeleted"));
}

document.getElementById("journalExport").addEventListener("click", () => exportJournal().catch(showActionError));
document.getElementById("journalDelete").addEventListener("click", () => deleteJournal().catch(showActionError));
document.getElementById("openPrices").addEventListener("click", openPricesPage);
document.getElementById("openYear").addEventListener("click", openYearPage);
document.getElementById("openInvoices").addEventListener("click", openInvoices);

form.addEventListener("change", (event) => {
  if (["extraEnabled", "extraTheme", "extraIcon", "darkAlza"].includes(event.target.name)) renderExtraStatus();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes[JOURNAL_KEY]) renderJournalStats().catch((error) => console.error(error));
  if (changes[AlzaCore.storageKeys.settings]) {
    renderThemeSwatches();
    renderExtraStatus();
  }
});

AlzaIcons.decorate(document.getElementById("settings-extra"));
AlzaIcons.decorate(document.getElementById("settings-extra-button"));
// Texty závisí na jazyce – po načtení nastavení (loadSettings) a při změně jazyka je obnoví posluchač změn nastavení
AlzaCore.getSettings()
  .then(() => {
    renderThemeSwatches();
    renderExtraStatus();
    return renderJournalStats();
  })
  .catch((error) => console.error(error));
