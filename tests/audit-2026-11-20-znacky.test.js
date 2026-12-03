// Audit 2026-11-20 č. 2 a 17 (jádro): značka dlaždice a skryté značky (AlzaCore.findBrandMatch, getBrandFromName,
// getHiddenBrand, isHiddenListing). Pravidla:
//   1. Značka zařízení, pro které produkt je, není výrobce: značka hned za spojkou („pro Apple“, „(pro Apple“), nebo
//      za „pro / pre / na / for / für“ a nejvýš dvěma obecnými slovy malými písmeny („na mobil Samsung“).
//   2. Skrytí nezávisí na filtru „Značka“ stránky: uložené značky se v názvu hledají přímo. Skrývá značka, kterou
//      filtr určil jako značku produktu, nebo uložená značka na místě výrobce (začátek názvu, za obecným označením
//      zboží, za označením se spojkou), před kterou není jiná značka filtru.
//   3. Klíče uložené starším způsobem („new“, „the“) platí jen na začátku názvu.
// Navazuje na tests/audit-2026-11-16-znacky.test.js (ten platí dál beze změny).
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadCore } = require("./load-core");

const { AlzaCore } = loadCore();
const plain = (value) => JSON.parse(JSON.stringify(value));
const brand = (name, producers) => AlzaCore.getBrandFromName(name, producers)?.key ?? null;
const stored = (...names) => Object.fromEntries(names.map((name) => [AlzaCore.getBrandKey(name), { name, at: 1 }]));
const hidden = (brands, name, producers) => AlzaCore.isHiddenListing({}, brands, "alza_cz_1", name, producers);

const GLASS = ["AlzaGuard", "Mobile Origin", "Spigen", "PanzerGlass", "Tempered Glass Protector", "3MK", "Apple", "Samsung"];
const OUTDOOR = ["The North Face", "Salomon", "Husky"];

test("č. 2 (c): značka zařízení se pozná i dál než jedno slovo za spojkou a přes závorky", () => {
  assert.equal(brand("Kryt na mobil Samsung Galaxy S24 Spigen Liquid Air", GLASS), "spigen");
  assert.equal(brand("Ochranné sklo (pro Apple iPhone 15) Spigen", GLASS), "spigen");
  assert.equal(brand("Pouzdro pro notebooky Apple MacBook Spigen", GLASS), "spigen");
  assert.equal(brand("Kryt na mobilní telefony Samsung Galaxy S24 3MK Clear", GLASS), "3mk", "dvě obecná slova");
  assert.equal(brand("Ochranné sklo [pro: Apple iPhone 15] PanzerGlass", GLASS), "panzerglass", "interpunkce kolem spojky");
  assert.equal(brand("Case for mobile Apple iPhone 15 Spigen", GLASS), "spigen");
  assert.equal(brand("Puzdro pre mobil Samsung Galaxy A55 Spigen", GLASS), "spigen", "slovensky");
  assert.equal(brand("Hülle Für Samsung Galaxy S24 Spigen", GLASS), "spigen", "für i s velkým písmenem");
  // Jen značka zařízení a žádný výrobce: raději žádná značka než „Skrýt značku Samsung“ u cizího krytu
  assert.equal(brand("Kryt na mobil Samsung Galaxy S24", GLASS), null);
  assert.equal(brand("Ochranné sklo (pro Apple iPhone 15)", GLASS), null);
});

test("č. 2 (c): výrobce se neztrácí – model s velkým písmenem, jiné spojky, značka na začátku", () => {
  // Slovo s velkým písmenem nebo číslicí (model, jiná značka) hledání spojky ukončí
  assert.equal(brand("Kryt pro Apple iPhone 15 Spigen Ultra Hybrid", GLASS), "spigen");
  assert.equal(brand("Spigen Liquid Air Samsung Galaxy S24", GLASS), "spigen");
  assert.equal(brand("PanzerGlass Samsung Galaxy S24 Ultra", GLASS), "panzerglass");
  assert.equal(brand("Tvrzené sklo AlzaGuard 2.5D pro Apple iPhone 16", GLASS), "alzaguard");
  // „Pro“, „SE“, „S“ uvnitř názvu jsou označení modelu, ne spojka (dřív „… 15 Pro Spigen“ výrobce nenašlo)
  assert.equal(brand("Kryt iPhone 15 Pro Spigen Ultra Hybrid", GLASS), "spigen");
  assert.equal(brand("Kryt iPhone SE Spigen Thin Fit", GLASS), "spigen");
  assert.equal(brand("Kryt Galaxy S Spigen", GLASS), "spigen");
  assert.equal(brand("Case For Apple iPhone 15 PanzerGlass HardCase", GLASS), "panzerglass", "anglické For i s velkým písmenem");
  assert.equal(brand("KRYT NA SAMSUNG GALAXY S24 SPIGEN", GLASS), "spigen", "název celý velkými písmeny");
  assert.equal(brand("Pro Apple iPhone 15 kryt Spigen", GLASS), "spigen", "spojka na začátku názvu");
  // Dál než jedno slovo se hledají jen „pro / pre / na / for / für“ – „s“, „a“, „do“ by braly i výrobce
  assert.equal(brand("Nabíječka do auta Baseus 65W", ["Baseus", "Samsung"]), "baseus");
  assert.equal(brand("Sada s nabíječkou Baseus 65W", ["Baseus"]), "baseus");
  assert.equal(brand("Klávesnice a myš Logitech MK295", ["Logitech"]), "logitech");
  // Tři obecná slova už ne; model bez značky zařízení mezi spojkou a výrobcem obecné slovo není
  assert.equal(brand("Kryt na chytrý mobilní telefon Samsung Galaxy", ["Samsung"]), "samsung");
  assert.equal(brand("Kryt pro iPhone 15 Spigen", GLASS), "spigen");
  assert.equal(brand("Sklo na Galaxy Spigen", GLASS), "spigen");
  // Značka přilepená k předchozímu slovu: spojka platí i tak, jiné slovo značku nevyřadí
  assert.equal(brand("Kryt pro-Apple iPhone 15 Spigen", GLASS), "spigen");
  assert.equal(brand("Nabíječka Samsung/Apple 20W", ["Apple"]), "apple");
  // Známá cena pravidla: výrobce za „na“ a obecným slovem se nepozná (žádná značka, nic se neskryje navíc)
  assert.equal(brand("Držák na kolo Thule ProRide", ["Thule"]), null);
});

test("č. 2 (a): značka skrytá na stránce s filtrem skrývá i na stránce bez něj (a před jeho dokreslením)", () => {
  const brands = stored("Mobile Origin", "AlzaGuard");
  const names = ["Mobile Origin Screen Guard iPhone 15", "Tvrzené sklo AlzaGuard 2.5D pro Samsung Galaxy S24", "AlzaGuard 2.5D Case Friendly Glass pro iPhone 13 / 13 Pro", 'Sklo na mobil Apple iPhone 15 AlzaGuard 3D'];
  names.forEach((name) => {
    assert.equal(hidden(brands, name, GLASS), "brand", `s filtrem: ${name}`);
    assert.equal(hidden(brands, name), "brand", `bez filtru: ${name}`);
    assert.equal(hidden(brands, name, []), "brand", `prázdný filtr: ${name}`);
    assert.equal(hidden(brands, name, ["Spigen"]), "brand", `filtr bez této značky: ${name}`);
  });
  assert.deepEqual(plain(AlzaCore.getHiddenBrand(brands, "Mobile Origin Screen Guard iPhone 15")), { key: "mobile origin", name: "Mobile Origin" });
  assert.deepEqual(plain(AlzaCore.getHiddenBrand(brands, "Tvrzené sklo AlzaGuard 2.5D")), { key: "alzaguard", name: "AlzaGuard" });
  // Televize: značka za úhlopříčkou
  assert.equal(hidden(stored("Hisense"), '65" Hisense 65U7SE'), "brand");
  assert.equal(hidden(stored("Hisense"), '65" Hisense 65U7SE', ["Samsung", "HISENSE"]), "brand");
});

test("č. 2 (b): značka uložená bez filtru („the north“) skrývá dál i tam, kde filtr zná celou značku", () => {
  const guess = AlzaCore.getBrandFromName("The North Face Borealis");
  assert.equal(guess.key, "the north", "tak se značka uloží na stránce bez filtru");
  const brands = { [guess.key]: { name: guess.name, at: 1 } };
  assert.equal(hidden(brands, "The North Face Borealis"), "brand");
  assert.equal(hidden(brands, "The North Face Borealis", OUTDOOR), "brand", "dřív na stránce s filtrem přestala platit");
  assert.deepEqual(plain(AlzaCore.getHiddenBrand(brands, "The North Face Borealis", OUTDOOR)), { key: "the north", name: "The North" }, "vrací se klíč, pod kterým je uložená");
  assert.equal(hidden(brands, "Salomon Speedcross 6", OUTDOOR), null);
  assert.equal(hidden(brands, "The Northman Blu-ray", OUTDOOR), null, "jen celá slova");
  // A naopak: značka uložená s filtrem platí i bez něj
  assert.equal(hidden(stored("The North Face"), "The North Face Borealis"), "brand");
  assert.equal(hidden(stored("The North Face"), "The Ordinary Niacinamide"), null);
});

test("č. 2: skrytá značka zařízení neskryje cizí příslušenství – s filtrem ani bez něj", () => {
  const cases = [
    [stored("Apple"), "Spigen Glas.tR pro Apple iPhone 15"],
    [stored("Apple"), "Ochranné sklo (pro Apple iPhone 15) Spigen"],
    [stored("Apple"), "Pouzdro pro notebooky Apple MacBook Spigen"],
    [stored("Samsung"), "Kryt na mobil Samsung Galaxy S24 Spigen Liquid Air"],
    [stored("Samsung"), "Spigen Liquid Air Samsung Galaxy S24"], // Značka zařízení za výrobcem i bez spojky
    [stored("Samsung"), "PanzerGlass Samsung Galaxy S24 Ultra"], // Jedno slovo před značkou nestačí
    [stored("Samsung"), "Spigen Glas.tR Samsung Galaxy S24"],
    [stored("Apple"), "Kabel USB-C/Lightning pro Apple AlzaPower"],
    [stored("Apple"), "Applecare kryt"], // Jen celé slovo
    [stored("LG"), "Belgie LGX průvodce"],
  ];
  cases.forEach(([brands, name]) => {
    assert.equal(hidden(brands, name), null, `bez filtru: ${name}`);
    assert.equal(hidden(brands, name, GLASS), null, `s filtrem: ${name}`);
  });
  // Značka přilepená k jinému slovu není na místě výrobce (bez filtru; s filtrem rozhoduje, co filtr zná)
  assert.equal(hidden(stored("Apple"), "Nabíječka Baseus/Apple 20W"), null);
  assert.equal(hidden(stored("Apple"), "Nabíječka Baseus/Apple 20W", ["Baseus", "Apple"]), null);
  // Vlastní produkty skryté značky se skrývají dál
  assert.equal(hidden(stored("Apple"), "Apple iPhone 15 128GB"), "brand");
  assert.equal(hidden(stored("Samsung"), "Samsung Silikonový zadní kryt pro Samsung Galaxy S24", GLASS), "brand");
  assert.equal(hidden(stored("Samsung"), "Nabíječka do auta Samsung 45W"), "brand", "za obecným označením zboží");
  assert.equal(hidden(stored("Spigen"), "Kryt na mobil Samsung Galaxy S24 Spigen Liquid Air"), "brand", "výrobce za zařízením – i bez filtru");
  assert.equal(hidden(stored("Spigen"), "Ochranné sklo (pro Apple iPhone 15) Spigen"), "brand");
});

test("č. 2: klíč uložený starším způsobem (první slovo) platí jen na začátku názvu", () => {
  const legacy = { new: { name: "New", at: 1 }, the: { name: "The", at: 1 }, "dr.": { name: "Dr.", at: 1 } };
  ["New Balance 574", "New Era 9Forty", "The North Face Borealis", "Dr. Max Vitamin C", '27" New Vision Monitor'].forEach((name) => {
    assert.equal(hidden(legacy, name), "brand", name);
    assert.equal(hidden(legacy, name, ["New Balance", "New Era", "The North Face"]), "brand", `s filtrem: ${name}`);
  });
  // Přímé hledání celých slov nesmí starému klíči přidat nic navíc
  ["MAYBELLINE NEW YORK Lash Sensational", "Zaklínač: The Witcher 3", "Pán prstenů The Lord", "Kniha pro The Team", "Newton Running", "Zubní pasta dr. Müller"].forEach((name) => {
    assert.equal(hidden(legacy, name), null, name);
  });
  assert.equal(hidden(legacy, "MAYBELLINE NEW YORK Lash Sensational", ["MAYBELLINE NEW YORK", "New Era"]), null);
  assert.deepEqual(plain(AlzaCore.getHiddenBrand(legacy, "New Balance 574", ["New Balance"])), { key: "new", name: "New" });
});

test("č. 2: „Skrýt značku X“ dlaždici opravdu skryje (značka dlaždice × skrytá značka na téže stránce)", () => {
  const names = [
    "Kryt na mobil Samsung Galaxy S24 Spigen Liquid Air", "Ochranné sklo (pro Apple iPhone 15) Spigen", "Pouzdro pro notebooky Apple MacBook Spigen",
    "Kryt iPhone 15 Pro Spigen Ultra Hybrid", "Tvrzené sklo AlzaGuard 2.5D", "Mobile Origin Screen Guard iPhone 15", "Apple iPhone 15 Silicone Case",
    "Samsung/Apple nabíječka", "Tempered Glass Protector 3D pro Samsung Galaxy S24", "Spigen Liquid Air Samsung Galaxy S24", '65" Samsung QE65S90H', "Kabel bez značky",
  ];
  [GLASS, [], null].forEach((producers) => {
    names.forEach((name) => {
      const found = AlzaCore.getBrandFromName(name, producers);
      if (!found) return;
      assert.equal(hidden({ [found.key]: { name: found.name, at: 1 } }, name, producers), "brand", `${name} → ${found.name} (${producers ? producers.length : "bez"} značek filtru)`);
    });
  });
  assert.equal(brand("Kabel bez značky", GLASS), null);
});

test("č. 17: značky filtru se připraví jednou (prepareBrands), hledání v názvech klíče znovu nepočítá", () => {
  const prepared = AlzaCore.prepareBrands([...GLASS, "A", "123", "  LG  Electronics "]);
  assert.deepEqual(plain(prepared.map(({ key }) => key)), ["alzaguard", "mobile origin", "spigen", "panzerglass", "tempered glass protector", "3mk", "apple", "samsung", "lg electronics"]);
  assert.equal(prepared.at(-1).name, "LG Electronics", "název, jak ho píše Alza, s jednou mezerou");
  assert.equal(AlzaCore.prepareBrands(prepared), prepared, "připravený seznam se nepřipravuje znovu");
  assert.deepEqual(plain(AlzaCore.prepareBrands(null)), []);

  let calls = 0;
  const getBrandKey = AlzaCore.getBrandKey;
  AlzaCore.getBrandKey = function (...args) {
    calls++;
    return getBrandKey.apply(this, args);
  };
  try {
    const brands = stored("AlzaGuard", "Apple");
    assert.equal(hidden(brands, "x"), null); // Seznam uložených značek se připraví při prvním použití
    calls = 0;
    for (let index = 0; index < 100; index++) {
      assert.equal(AlzaCore.getBrandFromName(`Tvrzené sklo AlzaGuard ${index}`, prepared).key, "alzaguard");
      assert.equal(hidden(brands, `Spigen Glas.tR ${index} pro Apple iPhone`, prepared), null);
    }
    assert.equal(calls, 0, "dřív klíč každé značky filtru u každého názvu znovu (dvakrát)");
  } finally {
    AlzaCore.getBrandKey = getBrandKey;
  }
  // Stejný výsledek s připraveným seznamem i s názvy
  ["Kryt na mobil Samsung Galaxy S24 Spigen Liquid Air", "Apple iPhone 15", "Kabel bez značky"].forEach((name) =>
    assert.deepEqual(plain(AlzaCore.getBrandFromName(name, prepared)), plain(AlzaCore.getBrandFromName(name, GLASS)), name)
  );
});

test("č. 17: seznam uložených skrytých značek se počítá jednou pro objekt z úložiště, po změně znovu", () => {
  const brands = stored("AlzaGuard");
  const first = AlzaCore.getStoredBrandEntries(brands);
  assert.equal(AlzaCore.getStoredBrandEntries(brands), first);
  assert.deepEqual(plain(first), [{ key: "alzaguard", id: "alzaguard", name: "AlzaGuard", startOnly: false }]);
  brands.new = { name: "New", at: 1 }; // Úprava na místě (z úložiště jinak přichází nový objekt)
  assert.deepEqual(plain(AlzaCore.getStoredBrandEntries(brands).map(({ id, startOnly }) => [id, startOnly])), [["alzaguard", false], ["new", true]]);
  assert.equal(hidden(brands, "New Balance 574"), "brand");
  // Poškozený záznam (hodnota není objekt) skrývá dál pod svým klíčem
  assert.deepEqual(plain(AlzaCore.getHiddenBrand({ lego: null }, "LEGO Technic 42100")), { key: "lego", name: "lego" });
});

test("č. 12 a 16: co udělá klik na zvoneček (getWatchAction) a délka uloženého názvu (clipProductName)", () => {
  const action = (reasons, options) => plain(AlzaCore.getWatchAction({ own: null, lists: [], purchaseUntil: null, watched: false, ...reasons }, options));
  assert.deepEqual(action({}), { action: "start", hint: null }, "nehlídaný: zapnout");
  assert.deepEqual(action({ purchaseUntil: 5, watched: true }), { action: "start", hint: "watchMarkerStart" }, "jen po nákupu: přidat samostatné");
  assert.deepEqual(action({ own: { since: 1 }, watched: true }), { action: "stop", hint: "watchMarkerStop" });
  assert.deepEqual(action({ own: { since: 1 }, lists: ["Elektro"], watched: true }), { action: "stop", hint: "watchMarkerStopOwn" }, "samostatně i v seznamu: vypnout samostatné");
  assert.deepEqual(action({ own: { since: 1 }, watched: true }, { inList: true }), { action: "stop", hint: "watchMarkerStopOwn" }, "hlídá ho i otevřený seznam");
  assert.deepEqual(action({ lists: ["Elektro"], watched: true }), { action: null, hint: "watchMarkerListOnly" }, "jen seznam: vypíná se u něj");

  assert.equal(AlzaCore.clipProductName("  Samsung \n Galaxy\tS26  "), "Samsung Galaxy S26");
  assert.equal(AlzaCore.clipProductName("x".repeat(5000)).length, AlzaCore.productNameMaxLength);
  assert.equal(AlzaCore.productNameMaxLength, 300);
  assert.equal(AlzaCore.clipProductName(null), "");
});
