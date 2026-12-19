// Vzhled stránek rozšíření (nastavení uiTheme: system | light | dark – zdarma pro všechny). Načítá se v <head> každé
// stránky rozšíření hned za src/dark-alza.js: tmavý vzhled dělá stejný engine jako Tmavá Alza (AllyZapDark –
// přebarví podle vypočtených barev, fotky a barvy značky nechá; podstrom data-azd-keep vynechá), html[data-az-ui]
// = dark | light pro styly stránek (page.css, popup). Volba se pamatuje v localStorage rozšíření, aby stránka ztmavla
// hned při načítání (bez bliknutí bíle); skutečná hodnota z nastavení ji potom potvrdí a změny se projeví hned.
// Stejné pravidlo pro Tmavou Alzu „podle vzhledu rozšíření“: AlzaExtra.uiDark.
(() => {
  const KEY = "allyzapUiTheme";
  const SETTINGS = "alzaSettings"; // AlzaCore.storageKeys.settings – core.js se načítá až na konci stránky
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  let theme = "system";
  try {
    theme = window.localStorage.getItem(KEY) || "system";
  } catch {
    // Bez úložiště stránky rozhodne až nastavení
  }
  const apply = () => {
    const dark = theme === "dark" || (theme !== "light" && media.matches);
    document.documentElement.dataset.azUi = dark ? "dark" : "light";
    globalThis.AllyZapDark?.set(dark);
  };
  const update = (value) => {
    theme = value === "light" || value === "dark" ? value : "system";
    try {
      window.localStorage.setItem(KEY, theme);
    } catch {
      // Jen další stránka chvíli blikne
    }
    apply();
  };
  apply();
  media.addEventListener("change", apply);
  chrome.storage?.local
    .get(SETTINGS)
    .then((data) => update(data?.[SETTINGS]?.uiTheme))
    .catch(() => {});
  chrome.storage?.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[SETTINGS]) update(changes[SETTINGS].newValue?.uiTheme);
  });
})();
