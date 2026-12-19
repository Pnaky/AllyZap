// Faktury za rok (AllyZap Extra) – Nastavení → AllyZap Extra → Faktury za rok. Objednávky zvoleného roku z Mých nákupů
// (storageKeys.ownedOrders, jen přihlášený účet), ke každé odkaz na fakturu a částky s DPH a bez DPH (služba na pozadí
// – zpráva orderDocuments, s přihlášením uživatele na Alze). PDF stáhne stránka nastavení až po udělení volitelného
// oprávnění k pdf.alza.* (manifest optional_host_permissions – žádost při kliknutí) a uloží je do ZIPu i s přehledem
// CSV. Bez oprávnění jen přehled CSV s odkazy. Nic se neodesílá – ZIP vzniká v prohlížeči (ZIP bez komprese, zipStore).
// Načítá se za options.js (t, download, toCsv, showActionError, ui, formatDate)

// === ZIP (bez komprese) ===
const ZIP_CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function zipCrc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = ZIP_CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// files = [{ name, data: Uint8Array, date: Date }] → Blob (application/zip); názvy v UTF-8 (příznak 0x0800)
function zipStore(files) {
  const encoder = new TextEncoder();
  const chunks = [];
  const central = [];
  let offset = 0;
  const dosTime = (date) => (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const dosDate = (date) => ((Math.max(1980, date.getFullYear()) - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  files.forEach(({ name, data, date = new Date() }) => {
    const nameBytes = encoder.encode(name);
    const crc = zipCrc32(data);
    const header = new DataView(new ArrayBuffer(30));
    header.setUint32(0, 0x04034b50, true);
    header.setUint16(4, 20, true);
    header.setUint16(6, 0x0800, true);
    header.setUint16(8, 0, true);
    header.setUint16(10, dosTime(date), true);
    header.setUint16(12, dosDate(date), true);
    header.setUint32(14, crc, true);
    header.setUint32(18, data.length, true);
    header.setUint32(22, data.length, true);
    header.setUint16(26, nameBytes.length, true);
    header.setUint16(28, 0, true);
    chunks.push(header.buffer, nameBytes, data);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(8, 0x0800, true);
    entry.setUint16(10, 0, true);
    entry.setUint16(12, dosTime(date), true);
    entry.setUint16(14, dosDate(date), true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, data.length, true);
    entry.setUint32(24, data.length, true);
    entry.setUint16(28, nameBytes.length, true);
    entry.setUint32(42, offset, true);
    central.push(entry.buffer, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  });
  const centralSize = central.reduce((sum, part) => sum + part.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...chunks, ...central, end.buffer], { type: "application/zip" });
}

// === Dialog ===

const INVOICE_HOSTS = ["https://pdf.alza.cz/*", "https://pdf.alza.sk/*", "https://pdf.alza.hu/*"];

function invoiceElement(tag, className = "", text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null) node.textContent = text;
  return node;
}

// Objednávky roku na hlavní Alze: [{ id, time, total, names, biz }] (nejstarší první)
async function getInvoiceOrders(domain, year) {
  const { owned: ownedKey, ownedOrders: ordersKey } = AlzaCore.storageKeys;
  const data = await chrome.storage.local.get([ownedKey, ordersKey]);
  const orders = data[ordersKey]?.[domain] || {};
  const names = {};
  const business = {};
  Object.values(data[ownedKey] || {}).forEach((product) => {
    if (product?.domain !== domain || !Array.isArray(product.buys)) return;
    product.buys.forEach((buy) => {
      (names[buy.o] ||= []).push(product.name || "");
      if (buy.biz) business[buy.o] = true;
    });
  });
  const { from, to } = AlzaYear.yearRange(year);
  return Object.entries(orders)
    .filter(([, value]) => Array.isArray(value) && value[0] >= from && value[0] < to)
    .map(([id, [time, total]]) => ({ id, time, total: Number(total) || 0, names: (names[id] || []).filter(Boolean), biz: Boolean(business[id]) }))
    .sort((a, b) => a.time - b.time);
}

async function openInvoicesDialog() {
  const settings = await AlzaCore.getSettings();
  const domain = AlzaCore.getPrimaryDomain(settings);
  // Společný dialog rozšíření (AlzaDialog, src/shared/dialog.js) – stejné záhlaví s křížkem jako rozpočet a potvrzení;
  // volby, souhrn a průběh v rámečku. Obsah se načítá až po otevření – fokus dostane výběr roku, až existuje
  const { dialog, section } = AlzaDialog.open({ title: t("invoicesTitle"), className: "invoices-dialog", closeLabel: t("dialogClose"), focus: false });
  section.append(invoiceElement("p", "note", t("invoicesLead")));

  if (!settings.ownedItems) {
    section.append(invoiceElement("p", "note", t("invoicesNoOwned")));
    return;
  }
  const { [AlzaCore.storageKeys.ownedOrders]: ownedOrders } = await chrome.storage.local.get(AlzaCore.storageKeys.ownedOrders);
  const years = AlzaYear.getYears(ownedOrders, domain);
  if (years.length === 0) {
    section.append(invoiceElement("p", "note", t("invoicesEmpty")));
    return;
  }
  const yearSelect = invoiceElement("select");
  yearSelect.append(...years.map((value) => new Option(String(value), String(value))));
  const csv = Object.assign(invoiceElement("input"), { type: "checkbox", checked: true });
  const months = Object.assign(invoiceElement("input"), { type: "checkbox", checked: true });
  const business = Object.assign(invoiceElement("input"), { type: "checkbox", checked: false });
  // Zaškrtávátko před textem, výběr (rok) za textem
  const label = (input, key) => {
    const node = invoiceElement("label", "invoices-option");
    if (input.tagName === "SELECT") node.append(t(key), input);
    else node.append(input, t(key));
    return node;
  };
  const summary = invoiceElement("p", "invoices-summary");
  const status = invoiceElement("p", "note");
  const progress = invoiceElement("progress");
  progress.hidden = true;
  const start = AlzaDialog.button(t("invoicesStart"));
  const controls = invoiceElement("div", "invoices-controls");
  controls.append(label(yearSelect, "invoicesYear"), label(csv, "invoicesCsv"), label(months, "invoicesMonths"), label(business, "invoicesBusiness"));
  const footer = invoiceElement("div", "invoices-foot");
  footer.append(progress, start);
  section.append(controls, summary, status, footer);
  yearSelect.focus();

  let orders = [];
  const refresh = async () => {
    orders = (await getInvoiceOrders(domain, Number(yearSelect.value))).filter((order) => !business.checked || order.biz);
    summary.textContent = t("invoicesSummary", orders.length, AlzaCore.formatPrice(orders.reduce((sum, order) => sum + order.total, 0), domain));
    start.disabled = orders.length === 0;
  };
  yearSelect.addEventListener("change", () => refresh().catch(showActionError));
  business.addEventListener("change", () => refresh().catch(showActionError));
  await refresh();

  start.addEventListener("click", async () => {
    start.disabled = true;
    try {
      await downloadInvoices();
    } catch (error) {
      // Chyba uprostřed (zpráva, ZIP, stažení) – tlačítko a průběh zpět, hlášení jako u ostatních akcí stránky
      progress.hidden = true;
      status.textContent = "";
      if (dialog.isConnected) showActionError(error);
    } finally {
      start.disabled = orders.length === 0;
    }
  });

  // Stahování skončí i zavřením dialogu (×, Esc) – pak se nic dalšího nestahuje ani neuloží
  async function downloadInvoices() {
    // Oprávnění k pdf.alza.* až teď (žádost potřebuje kliknutí uživatele); odmítnutí = jen přehled CSV s odkazy
    const granted = await chrome.permissions.request({ origins: INVOICE_HOSTS }).catch(() => false);
    if (!granted) status.textContent = t("invoicesPermission");
    progress.hidden = false;
    progress.max = orders.length;
    const year = Number(yearSelect.value);
    const files = [];
    const rows = [];
    let missing = 0;
    for (const [index, order] of orders.entries()) {
      if (!dialog.isConnected) return;
      progress.value = index;
      status.textContent = t("invoicesProgress", index + 1, orders.length);
      const reply = await chrome.runtime.sendMessage({ action: "orderDocuments", domain, order: order.id }).catch((error) => ({ error: String(error?.message || error) }));
      const date = new Date(order.time);
      const withVat = reply?.withVat > 0 ? reply.withVat : order.total;
      const withoutVat = reply?.withoutVat > 0 ? reply.withoutVat : null;
      rows.push([formatDate(order.time), order.id, order.names.join(" | "), withVat, withoutVat ?? "", withoutVat !== null ? Math.round((withVat - withoutVat) * 100) / 100 : "", reply?.invoice || ""]);
      if (!reply?.invoice) {
        missing++;
        continue;
      }
      if (!granted) continue;
      try {
        const response = await fetch(reply.invoice, { credentials: "include" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = new Uint8Array(await response.arrayBuffer());
        const folder = months.checked ? `${String(date.getMonth() + 1).padStart(2, "0")}/` : "";
        files.push({ name: `${folder}${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}-${order.id}.pdf`, data, date });
      } catch (error) {
        missing++;
        console.error("Fakturu se nepodařilo stáhnout:", order.id, error);
      }
      await new Promise((resolve) => setTimeout(resolve, 250)); // Rozestup dotazů na Alzu
    }
    if (!dialog.isConnected) return;
    progress.value = orders.length;
    // Stejný formát jako export historie (OptionsData.toCsv – BOM, středník, desetinná čárka, ochrana před vzorci)
    const table = toCsv([t("invoicesCsvHeader").split(";"), ...rows]);
    if (granted && files.length) {
      if (csv.checked) files.push({ name: `prehled-${year}.csv`, data: new TextEncoder().encode(table), date: new Date() });
      download(`faktury-${year}.zip`, zipStore(files), "application/zip");
    } else download(`faktury-${year}.csv`, table, "text/csv;charset=utf-8");
    status.textContent = t("invoicesDone", files.filter((file) => file.name.endsWith(".pdf")).length, missing);
  }
}
