// Stránka nastavení – záložka „Skryté ve výpisech“: značky (storageKeys.hiddenBrands) a produkty (storageKeys.hidden),
// které uživatel skryl ve výpisech kategorií a ve vyhledávání (src/listing-memory.js). Bez přehledu šel skrytý produkt
// vrátit jen přes „Zobrazit skryté“ ve výpisu, kde zrovna je – tady je vidět všechno skryté a jde to vrátit.
// Načítá se za options.js a používá jeho pomocné funkce (t, cell, productLink, smallButton, createSortableTable,
// sortItems, setTabCount, nameFromUrl, showActionError, formatDate)

const HIDDEN_PRODUCTS_KEY = AlzaCore.storageKeys.hidden;
const HIDDEN_BRANDS_KEY = AlzaCore.storageKeys.hiddenBrands;
// Nejnověji skryté nahoře
const hiddenBrandsView = { sort: "at", desc: true };
const hiddenProductsView = { sort: "at", desc: true };

const HIDDEN_BRAND_COLUMNS = [
  { label: "colBrand", key: "name", text: true, value: (row) => row.name.toLowerCase() },
  { label: "colHiddenAt", key: "at", value: (row) => row.at || null },
  { label: "" },
];

const HIDDEN_PRODUCT_COLUMNS = [
  { label: "colProduct", key: "name", text: true, value: (row) => row.name.toLowerCase() },
  { label: "colHiddenDomain", key: "domain", text: true, value: (row) => row.site },
  { label: "colHiddenAt", key: "at", value: (row) => row.at || null },
  { label: "" },
];

// Záznamy uložené mapy jako [klíč, objekt]. Výpis skrývá už samotný klíč (AlzaCore.isHiddenListing i getHiddenBrand se
// ptají přes Object.hasOwn) – záznam s poškozenou hodnotou (není objekt) se proto ukáže jako prázdný, ať je vidět,
// započítaný a jde vrátit. Pole místo mapy nic neskrývá (a AlzaStore ho bere jako prázdnou mapu)
const hiddenEntries = (map) =>
  Object.entries(map && typeof map === "object" && !Array.isArray(map) ? map : {}).map(([key, item]) => [key, item && typeof item === "object" ? item : {}]);
const hiddenText = (value) => (typeof value === "string" && value.trim() ? value.trim() : null);

// Tlačítko „Znovu ukazovat“: smaže záznam (zápis přes službu na pozadí); tabulku překreslí změna úložiště.
// Bublina i přístupný název nesou i to, čeho se tlačítko týká – v tabulce jich je tolik, kolik řádků. Přístupný název
// začíná viditelným textem tlačítka (hlasové ovládání ho hledá podle toho, co je vidět), bublina je delší věta
function hiddenShowButton(storageKey, key, name) {
  const button = smallButton(t("hiddenShow"), t("hiddenShowTitle", name), () =>
    AlzaStore.run({ type: "patchMap", key: storageKey, remove: [key] }).catch(showActionError)
  );
  button.setAttribute("aria-label", t("hiddenShowLabel", name));
  return AlzaIcons.prepend(button, "visibility");
}

// Tlačítka Znovu ukazovat vykreslených tabulek: id kontejneru → [{ key, button }] v pořadí řádků. Kliknutí záznam
// smaže a tabulka se postaví znovu – bez toho by fokus klávesnice spadl na začátek stránky
const hiddenButtons = {};

// Tlačítko Znovu ukazovat, na kterém je fokus: { id (kontejner tabulky), index (řádek), key (záznam) } nebo null
function getFocusedHiddenButton() {
  for (const [id, buttons] of Object.entries(hiddenButtons)) {
    const index = buttons.findIndex(({ button }) => button === document.activeElement);
    if (index >= 0) return { id, index, key: buttons[index].key };
  }
  return null;
}

// Fokus po překreslení: tlačítko téhož záznamu (překreslila jiná změna), jinak tlačítko na stejném řádku (po smazání
// záznam pod ním, u posledního řádku ten nad ním), a když tabulka zmizela, položka Skryté ve výpisech v panelu
function restoreHiddenFocus(focused) {
  const buttons = hiddenButtons[focused.id];
  const next = buttons.find(({ key }) => key === focused.key) || buttons[Math.min(focused.index, buttons.length - 1)];
  (next ? next.button : document.getElementById("tab-hidden-button")).focus();
}

// fillRow vyplní řádek a vrátí jeho tlačítko Znovu ukazovat
function renderHiddenTable(containerId, columns, view, rows, fillRow) {
  const table = createSortableTable(columns, view, () => renderHidden().catch(showActionError));
  const body = table.createTBody();
  hiddenButtons[containerId] = sortItems(rows, columns, view).map((item) => ({ key: item.key, button: fillRow(body.insertRow(), item) }));
  document.getElementById(containerId).replaceChildren(table);
}

async function renderHidden() {
  const { [HIDDEN_PRODUCTS_KEY]: hidden, [HIDDEN_BRANDS_KEY]: hiddenBrands } = await chrome.storage.local.get([HIDDEN_PRODUCTS_KEY, HIDDEN_BRANDS_KEY]);
  const brands = hiddenEntries(hiddenBrands).map(([key, item]) => ({ key, name: hiddenText(item.name) || key, at: Number(item.at) || 0 }));
  // Produkt skrývá už sám klíč (AlzaCore.isHiddenListing) – ukáže se i záznam bez názvu nebo adresy, ať jde vrátit
  const products = hiddenEntries(hidden).map(([key, item]) => {
    const url = hiddenText(item.url);
    const origin = AlzaCore.domains[item.domain]?.origin;
    return { key, url, name: hiddenText(item.name) || (url ? nameFromUrl(url) : key), site: origin ? origin.replace("https://www.", "") : "–", at: Number(item.at) || 0 };
  });
  // Zjistit dřív, než se skupina bez záznamů schová – skrytý prvek o fokus přichází
  const focused = getFocusedHiddenButton();

  setTabCount("countHidden", brands.length + products.length);
  document.getElementById("hiddenEmpty").hidden = brands.length + products.length > 0;
  document.getElementById("hiddenBrands").hidden = brands.length === 0;
  document.getElementById("hiddenProducts").hidden = products.length === 0;
  document.getElementById("hiddenBrandsTitle").textContent = t("hiddenBrandsTitle", brands.length);
  document.getElementById("hiddenProductsTitle").textContent = t("hiddenProductsTitle", products.length);

  // První buňka (název) se v úzkém sloupci ořízne s „…“ – celý název je v bublině
  renderHiddenTable("hiddenBrandsTable", HIDDEN_BRAND_COLUMNS, hiddenBrandsView, brands, (row, brand) => {
    cell(row, brand.name).title = brand.name;
    cell(row, brand.at ? formatDate(brand.at) : "–");
    const button = hiddenShowButton(HIDDEN_BRANDS_KEY, brand.key, brand.name);
    cell(row, button);
    return button;
  });
  renderHiddenTable("hiddenProductsTable", HIDDEN_PRODUCT_COLUMNS, hiddenProductsView, products, (row, product) => {
    cell(row, product.url ? productLink(product.url, product.name) : product.name).title = product.name;
    cell(row, product.site);
    cell(row, product.at ? formatDate(product.at) : "–");
    const button = hiddenShowButton(HIDDEN_PRODUCTS_KEY, product.key, product.name);
    cell(row, button);
    return button;
  });
  if (focused) restoreHiddenFocus(focused);
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && (changes[HIDDEN_PRODUCTS_KEY] || changes[HIDDEN_BRANDS_KEY])) renderHidden().catch(showActionError);
});

renderHidden().catch((error) => console.error("Skryté produkty a značky se nepodařilo načíst:", error));
