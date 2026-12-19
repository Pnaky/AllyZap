// Issue #6 (3. kolo): ruční kapacita / spotřeba pro cenu za jednotku (storageKeys.unitOverrides) – převod údaje
// z dialogu (AlzaCore.normalizeUnitOverride, getUnitOverrideValue), druh výpisu pro odkaz „+ doplnit …“
// (getListFamily), akumulátor-powerbanka přes napětí z popisku, cena za jednotku z detailu produktu
// (getDocumentParameter) a import zálohy (OptionsData.sanitizeUnitOverrides)
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadCore } = require("./load-core");

const { AlzaCore } = loadCore();
const plain = (value) => JSON.parse(JSON.stringify(value));

test("normalizeUnitOverride: známá jednotka, kladné číslo v mezích, napětí jen u mAh / Ah nad napětím článku", () => {
  assert.deepEqual(plain(AlzaCore.normalizeUnitOverride({ amount: 4000, unit: "mAh", voltage: 11.1 })), { amount: 4000, unit: "mAh", voltage: 11.1 });
  assert.deepEqual(plain(AlzaCore.normalizeUnitOverride({ amount: "2", unit: "TB", voltage: 12 })), { amount: 2, unit: "TB" }, "napětí u TB ne");
  assert.deepEqual(plain(AlzaCore.normalizeUnitOverride({ amount: 10000, unit: "mAh", voltage: 3.7 })), { amount: 10000, unit: "mAh" }, "napětí článku nic nemění");
  for (const bad of [{ amount: 0, unit: "mAh" }, { amount: -5, unit: "Wh" }, { amount: 5, unit: "kg" }, { amount: "abc", unit: "GB" }, { amount: 1e9, unit: "mAh" }, null, { amount: 5, unit: "__proto__" }]) {
    assert.equal(AlzaCore.normalizeUnitOverride(bad), null, JSON.stringify(bad));
  }
});

test("getUnitOverrideValue: baterie přes Wh při 3,6 V, úložiště v jednotce výpisu, spotřeba za rok", () => {
  const value = (entry, options) => plain(AlzaCore.getUnitOverrideValue(entry, options));
  // 4 000 mAh při 11,1 V = 44,4 Wh = 12 333 mAh při 3,6 V
  assert.deepEqual(value({ amount: 4000, unit: "mAh", voltage: 11.1 }).parameter, {
    quantity: 12.333,
    unit: "1000 mAh",
    amount: 4000,
    amountUnit: "mAh",
    energyWh: 44.4,
    voltage: 11.1,
    converted: { amount: 12333, unit: "mAh" },
    manual: true,
  });
  assert.equal(value({ amount: 10, unit: "Ah" }).parameter.quantity, 10, "10 Ah bez napětí = 10 000 mAh");
  assert.deepEqual(value({ amount: 288, unit: "Wh" }).parameter, { quantity: 288, unit: "Wh", amount: 288, amountUnit: "Wh", energyWh: 288, manual: true });
  // Zadané GB u disku (výpis v TB) → TB, ať se řadí s ostatními; flash disk zůstane v GB
  assert.deepEqual(value({ amount: 500, unit: "GB" }, { storageUnit: "TB" }).parameter, { quantity: 0.5, unit: "TB", amount: 500, amountUnit: "GB", manual: true });
  assert.equal(value({ amount: 2, unit: "TB" }, { storageUnit: "GB" }).parameter.quantity, 2000);
  assert.equal(value({ amount: 64, unit: "GB" }).parameter.unit, "GB");
  assert.deepEqual(value({ amount: 120, unit: "kWh" }), { energy: { kwh: 120, per: "year", manual: true } });
  assert.equal(AlzaCore.getUnitOverrideValue({ amount: 99999, unit: "kWh" }), null, "spotřeba mimo meze roční spotřeby");
  // Druh pro dialog a odkaz „+ doplnit …“
  assert.equal(AlzaCore.getUnitFamily(value({ amount: 4000, unit: "mAh" }).parameter), "battery");
  assert.equal(AlzaCore.getUnitFamily(value({ amount: 2, unit: "TB" }).parameter), "storage");
  assert.equal(AlzaCore.getUnitFamily(null, { kwh: 120, per: "year" }), "energy");
  assert.equal(AlzaCore.getUnitFamily({ quantity: 4.4, unit: "1000 mAh", amount: 4400, amountUnit: "mAh" }), null, "mAh bez Wh (baterie do notebooku) ne");
});

test("getListFamily: druh, který má aspoň polovina dlaždic výpisu", () => {
  assert.equal(AlzaCore.getListFamily({ battery: 534, none: 1 }), "battery");
  assert.equal(AlzaCore.getListFamily({ storage: 5, battery: 2, none: 5 }), "storage");
  assert.equal(AlzaCore.getListFamily({ energy: 2, none: 10 }), null, "televize před „Spočítat provoz“");
  assert.equal(AlzaCore.getListFamily({ none: 3 }), null);
  assert.equal(AlzaCore.getListFamily({}), null);
  assert.equal(AlzaCore.getListFamily(null), null);
});

test("akumulátor, který je i powerbankou: kapacita přes nejvyšší napětí v popisku, akumulátor nářadí ne", () => {
  const pump = AlzaCore.getListingParameter(
    "Paddleboardguru PBG X 4000",
    "Akumulátor - přenosná baterie a powerbanka k elektrickým pumpám na paddleboard, kapacita 4 000 mAh, výstup v podobě autozásuvky 12 V, vstup 5 V / 2 A max. 9 V / 2 A, výstup max. 12 V / 15 A"
  );
  assert.deepEqual(plain(pump), { quantity: 13.333, unit: "1000 mAh", amount: 4000, amountUnit: "mAh", energyWh: 48, voltage: 12, converted: { amount: 13333, unit: "mAh" } });
  assert.equal(AlzaCore.getListingParameter("Makita BL1850B", "Akumulátor - 18 V, 5 Ah, Li-Ion"), null);
});

test("getDocumentParameter: cena za jednotku na detailu z názvu a popisku pod ním", () => {
  const doc = (name, description) => ({
    querySelector: (selector) => (selector === ".nameextc" ? (description === null ? null : { textContent: description }) : selector.includes("h1") ? { textContent: name } : null),
    querySelectorAll: () => [],
  });
  const original = AlzaCore.getProductName;
  AlzaCore.getProductName = (document) => document.querySelector("h1")?.textContent || null;
  try {
    assert.equal(AlzaCore.getDocumentParameter(doc("Xtorm Jumpstarter 2000A", "Powerbanka 12000 mAh - celkový výkon 15 W")).quantity, 12);
    assert.equal(AlzaCore.getDocumentParameter(doc("Samsung 990 PRO 4TB", "SSD disk 4000 GB - M.2 (PCIe 4.0 4x NVMe)")).unit, "TB");
    assert.equal(AlzaCore.getDocumentParameter(doc("iPhone 17", null)), null);
  } finally {
    AlzaCore.getProductName = original;
  }
});

test("import zálohy: ruční kapacity jen pro produkty Alzy s platným údajem", () => {
  const { context } = loadCore({ files: ["src/options/options-backup.js"] });
  const clean = plain(
    context.OptionsData.sanitizeUnitOverrides({
      a: { amount: 4000, unit: "mAh", voltage: 11.1, url: "https://www.alza.cz/paddleboardguru-d13212462.htm", domain: "alza_cz", name: "Pumpa", at: 1000, extra: "x" },
      b: { amount: -1, unit: "mAh", url: "https://www.alza.cz/x-d1.htm", domain: "alza_cz" },
      c: { amount: 5, unit: "TB", url: "https://example.com/x-d2.htm", domain: "alza_cz" },
      d: { amount: 5, unit: "TB", url: "https://www.alza.sk/x-d3.htm", domain: "alza_cz" },
    })
  );
  assert.deepEqual(Object.keys(clean), ["alza_cz_13212462"]);
  assert.deepEqual(clean.alza_cz_13212462, { amount: 4000, unit: "mAh", voltage: 11.1, url: "https://www.alza.cz/paddleboardguru-d13212462.htm", domain: "alza_cz", name: "Pumpa", at: 1000 });
});
