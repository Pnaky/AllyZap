// Content script: lišta nad výpisy kategorií a vyhledávání.
// 1) Cena za jednotku (volba categoryUnitPrice, jen výpisy, kde ji Alza ukazuje): Alza ji počítá z ceny pro
//    všechny (akce, Black Friday) – AlzaPlus+ ani slevový kód do ní nezahrne, ani když členovi AlzaPlus+ ukáže
//    jeho cenu jako hlavní. Před Alzinu cenu za jednotku doplní přepočet z nejnižší ceny v boxu produktu
//    a v liště řazení podle skutečné ceny.
// 2) Filtr slev (volba categoryDiscountFilter, všechny výpisy): „Sleva aspoň X %“, „S množstevní slevou“,
//    „Jen hlídané“ (atribut z listing-memory.js) a „Typ ceny“ (Moje sleva, Cenová bomba, AlzaPlus+… – jen podle
//    toho, co Alza na dlaždici ukazuje, AlzaCore.getListingPriceTypes; issue #7) –
//    sleva z nejnižší ceny k zaplacení proti obvyklé ceně z historie, jinak proti přeškrtnuté ceně
//    (AlzaCore.getListingDiscount). Nevyhovující produkty jen skryje, DOM Alzy zůstává. Se stejnou volbou
//    u Super ceny a Cenové bomby procento slevy v nadpisu boxu („Cenová bomba -10 %“ z „Ušetříte 7 300,-“).
// Řazení nejdřív načte výpis (Alzino "24 dalších…", po dávkách ~500); filtr sám jen výpis do autoLoadMaxItems
const AlzaUnitPrice = {
  selectors: {
    item: ".browsingitem", // box produktu ve výpisu
    unitPrice: ".unit-price__label", // "3,50 Kč/ks"
    parameterAnchor: ".price__price-box-wrapper", // obal cenového boxu – Alza do něj dává cenu za jednotku, my cenu za parametr
    name: "a.name",
    description: ".Description", // "… 360 ks v balení - 3,50 Kč/1 ks"
    // Cenový box – stejné selektory jako ukládání cen z výpisu (AlzaCore.extractPricesFromListingItem)
    ...AlzaCore.listingSelectors,
    container: "#boxes", // flex kontejner boxů – řadí se jen CSS order, DOM Alzy zůstává
    sorting: ".js-sorting", // záložky řazení Alzy – lišta pod ně
    moreButton: ".js-button-more", // "24 dalších…"
    pageLink: "a.pgn", // čísla stránek pod výpisem
    itemCount: "[id^='lblNumberItem']", // "132 položek"
  },
  availableClass: "canBuy", // Box produktu, který jde koupit (jinak "Hlídat" – nedostupné, na objednávku)
  maxLoadSteps: 20, // Nejvýš tolik kliknutí na "24 dalších…" najednou (zhruba 500 produktů)
  defaultPageSize: 24, // Produktů na jedno "24 dalších…", když počet v tlačítku chybí
  // Filtr slev načte celý výpis sám jen do tolika produktů (jedna dávka načítání). Větší výpis (desetitisíce
  // v kategorii) filtruje jen načtené – dál tlačítkem „Načíst dalších…“, nebo ho zúžit filtry Alzy
  autoLoadMaxItems: 500,
  loadStepTimeoutMs: 10000,
  loadStepDelayMs: 300, // Pauza mezi načtením stránek, ať se Alza nezahltí
  // Kupóny s cenou → text u přepočtu. Cashback cenu nemá ("až 650,-"), ostatní typy neznáme
  couponTypes: { applus: "withAlzaPlus", discountcode: "withCode", discountcoupon: "withCode", discountcouponpaywall: "withCode" },
  // Hlavní cena, ze které Alza cenu za jednotku nepočítá (cena pro člena, benefit, B2B)
  personalPriceHeader: /alza\s*plus|benefit|b2b/i,
  memberPriceHeader: /alza\s*plus/i,
  countUnits: ["ks", "db"], // Jednotky, jejichž počet jde přečíst z popisku ("360 ks v balení")
  // Bez počtu v textu se množství dopočítá poměrem cen – jen když zaokrouhlení ceny za jednotku na
  // setiny zkreslí výsledek nanejvýš o 0,5 % (u "0,04 Kč/útržek" by to bylo až 12 %)
  minRatioUnitPrice: 1,
  elementClass: "alza-price-tracker-unit-price",
  parameterClass: "alza-price-tracker-param-price", // Cena za parametr (Kč/TB…) tam, kde Alza cenu za jednotku neukazuje
  discountSteps: [0, 10, 20, 30, 40, 50], // Volby filtru „Sleva aspoň X %“ (0 = vše)
  filteredAttribute: "data-alza-price-tracker-discount-hidden", // Produkt skrytý filtrem slev (main.css)
  // Produkt nebo značka skrytá uživatelem (paměť prohlížení – listing-memory.js ho nastavuje a po změně volá
  // scheduleUpdate): do počtů filtru, do „Seřazeno N“ ani mezi kandidáty „Spočítat provoz“ se nepočítá
  memoryHiddenAttribute: "data-alza-price-tracker-memory-hidden",
  // Hlídaný produkt (samostatně, v hlídaném seznamu, po nákupu, s cílovou cenou) – nastavuje listing-memory.js stejně
  // jako skrytí; filtr „Jen hlídané“ ho čte
  watchedAttribute: "data-alza-price-tracker-watched",
  savePercentClass: "alza-price-tracker-save-percent", // „ -10 %“ v nadpisu boxu Super ceny a Cenové bomby
  // Části stavu (getStatusParts), které patří do nápovědy ikonky (i): null = celá část, text = klíč vysvětlení k ní
  statusHints: { filterNarrow: null, filterPartial: "filterPartialHint", filterPartialUnknown: "filterPartialUnknownHint" },

  translations: {
    cz: {
      withAlzaPlus: "s AlzaPlus+",
      withCode: "se slevovým kódem",
      unitPriceHint: "Alza počítá cenu za jednotku z ceny bez AlzaPlus+ a slevových kódů.\n{0} / {1} = {2}",
      parameterHint: "AllyZap: přepočet z nejnižší ceny, kterou zaplatíte (i s AlzaPlus+ a slevovým kódem).\n{0} / {1} = {2}",
      parameterConverted: "{0} ({1} při {2} V)",
      parameterFrom: "od {0}",
      parameterFromHint: "Cena „od …“ je cena za kus při množstevní slevě (při nákupu více kusů).",
      parameterSet: "Cena za celou sadu (powerbanka i příslušenství).",
      // Štítek ceny provozu podle počtu let: 1 rok / 2–4 roky / 5 a více let
      energyLabelOne: "provoz 1 rok: {1}",
      energyLabelFew: "provoz {0} roky: {1}",
      energyLabelMany: "provoz {0} let: {1}",
      energyHintYear: "AllyZap: odhad ceny elektřiny (počet let: {4}).\n{0} kWh/rok × {1}/kWh × {4} = {2}\nS pořizovací cenou celkem {3}. Cenu elektřiny a počet let změníte v nastavení rozšíření.",
      energyHintCycles: "AllyZap: odhad ceny elektřiny (počet let: {5}).\n{0} kWh/100 cyklů × {1}× týdně = {2} kWh/rok × {3}/kWh × {5} = {4}\nS pořizovací cenou celkem {6}. Cenu elektřiny, počet let a praní týdně změníte v nastavení rozšíření.",
      energyHintHours: "AllyZap: odhad ceny elektřiny (počet let: {5}).\n{0} kWh/1000 h × {1} h denně = {2} kWh/rok × {3}/kWh × {5} = {4}\nS pořizovací cenou celkem {6}. Cenu elektřiny, počet let a hodiny denně změníte v nastavení rozšíření.",
      sortTabEnergy: "S provozem",
      sortStartEnergy: "Seřadit podle ceny včetně provozu",
      sortStartHintEnergy: "Načte všechny produkty výpisu a seřadí je podle pořizovací ceny a elektřiny za zvolený počet let dohromady – od nejlevnějšího celkem.",
      sortTabActiveHintEnergy: "AllyZap: seřazeno podle ceny včetně provozu. Kliknutím znovu řazení zrušíte.",
      sortDoneEnergy: "Seřazeno {0} produktů podle ceny včetně provozu",
      sortNoEnergy: "bez údaje o spotřebě: {0}",
      sortStart: "Seřadit podle skutečné ceny za jednotku",
      sortStartHint: "Načte všechny produkty výpisu a seřadí je podle nejnižší ceny za jednotku – i s AlzaPlus+ a slevovými kódy. Alzino řazení „Nejlevnější za jednotku“ je nezapočítává.",
      sortCancel: "Zrušit řazení",
      sortLoading: "Načítám produkty {0} / {1}…",
      sortDone: "Seřazeno {0} produktů podle skutečné ceny za jednotku",
      sortPartial: "Seřazeno {0} z {1} produktů",
      sortLoadRest: "Načíst dalších {0}",
      sortLoadFailed: "Další produkty se nepodařilo načíst – seřazeno {0} z {1}",
      // Stránka neukazuje počet položek a výpis pokračuje – stav nesmí předstírat celý výpis
      sortLoadingUnknown: "Načítám produkty ({0})…",
      sortPartialUnknown: "Seřazeno prvních {0} produktů, výpis pokračuje",
      sortLoadFailedUnknown: "Další produkty se nepodařilo načíst – seřazeno prvních {0}",
      sortTab: "Za jednotku",
      sortTabActiveHint: "AllyZap: seřazeno podle skutečné ceny za jednotku (i s AlzaPlus+ a slevovými kódy). Kliknutím znovu řazení zrušíte.",
      discountLabel: "Sleva",
      discountAll: "vše",
      discountMin: "aspoň {0} %",
      discountHint: "Sleva z nejnižší ceny, kterou zaplatíte (i s AlzaPlus+ a slevovým kódem). U produktů s historií cen proti obvyklé ceně, u ostatních proti přeškrtnuté ceně Alzy. Výpis do 500 produktů načte celý, větší filtruje jen načtené – zužte ho filtry Alzy.",
      // Filtr „Typ ceny“ (AlzaCore.listingPriceTypes) – podle toho, co Alza na kartě produktu ukazuje
      priceTypes: "Typ ceny",
      priceTypesHint: "Jen produkty s vybraným typem ceny, jak ho Alza ukazuje na kartě. Více zaškrtnutých – stačí kterýkoli z nich.",
      priceType_benefit: "Moje sleva",
      priceTypeHint_benefit: "Sleva vaší cenové hladiny (Benefit, Gold, Silver, Bronze…) – Alza ji ukazuje jen vám. U ceny s AlzaPlus+ ji Alza na kartě neukazuje.",
      priceType_bomb: "Cenová bomba",
      priceTypeHint_bomb: "Produkty s cenou Cenová bomba",
      priceType_super: "Super cena",
      priceTypeHint_super: "Produkty se Super cenou",
      priceType_discount: "Zlevněno",
      priceTypeHint_discount: "Zlevněné produkty s přeškrtnutou cenou",
      priceType_blackfriday: "Black Friday",
      priceTypeHint_blackfriday: "Produkty s cenou Black Friday",
      priceType_alzaplus: "AlzaPlus+",
      priceTypeHint_alzaplus: "Produkty s cenou s AlzaPlus+ (v cenovém boxu nebo pod názvem)",
      priceType_code: "Slevový kód",
      priceTypeHint_code: "Produkty s nabídkou „Koupit s kódem…“",
      priceType_cashback: "Cashback",
      priceTypeHint_cashback: "Produkty s cashbackem",
      savePercent: "-{0} %",
      savePercentHint: "AllyZap: sleva spočítaná z „Ušetříte {0}“ proti ceně před slevou {1}.",
      bulkOnly: "S množstevní slevou",
      bulkOnlyHint: "Jen produkty s množstevní slevou Alzy „Kup víc, zaplať míň“ – při více kusech je kus levnější",
      watchedOnly: "Jen hlídané",
      watchedOnlyHint: "Jen produkty, které hlídáte – samostatně, v hlídaném seznamu, po nákupu nebo s cílovou cenou",
      filterStatus: "Vyhovuje {0} z {1}",
      // Stav filtru: výsledek v textu, vysvětlení (zbytek výpisu, zúžení filtry Alzy) v ikonce (i) – statusHints
      filterPartial: "Vyhovuje {0} z {1} načtených",
      filterPartialUnknown: "Vyhovuje {0} z {1} načtených",
      filterPartialHint: "Výpis má {2} produktů.",
      filterPartialUnknownHint: "Výpis pokračuje.",
      filterNarrow: "Pro výběr ze všech zužte výpis filtry Alzy (do 500 produktů).",
      energyFetchText: "Televize a monitory mají spotřebu jen na stránce produktu – bez ceny provozu: {0}",
      energyFetchButton: "Spočítat provoz ({0})",
      energyFetchLoading: "Načítám spotřebu {0} / {1}…",
      energyFetchDone: "Spotřeba načtena ({0})",
      energyFetchFailed: "Načítání přerušeno – Alza odmítla další dotazy (načteno {0})",
      energyFetchWait: "Zkuste to znovu za pár minut.",
      energyFetchErrors: "Načítání přerušeno – stránky produktů se nepodařilo načíst (načteno {0})",
    },
    sk: {
      withAlzaPlus: "s AlzaPlus+",
      withCode: "so zľavovým kódom",
      unitPriceHint: "Alza počíta cenu za jednotku z ceny bez AlzaPlus+ a zľavových kódov.\n{0} / {1} = {2}",
      parameterHint: "AllyZap: prepočet z najnižšej ceny, ktorú zaplatíte (aj s AlzaPlus+ a zľavovým kódom).\n{0} / {1} = {2}",
      parameterConverted: "{0} ({1} pri {2} V)",
      parameterFrom: "od {0}",
      parameterFromHint: "Cena „od …“ je cena za kus pri množstevnej zľave (pri nákupe viacerých kusov).",
      parameterSet: "Cena za celú sadu (powerbanka aj príslušenstvo).",
      energyLabelOne: "prevádzka 1 rok: {1}",
      energyLabelFew: "prevádzka {0} roky: {1}",
      energyLabelMany: "prevádzka {0} rokov: {1}",
      energyHintYear: "AllyZap: odhad ceny elektriny (počet rokov: {4}).\n{0} kWh/rok × {1}/kWh × {4} = {2}\nS obstarávacou cenou spolu {3}. Cenu elektriny a počet rokov zmeníte v nastaveniach rozšírenia.",
      energyHintCycles: "AllyZap: odhad ceny elektriny (počet rokov: {5}).\n{0} kWh/100 cyklov × {1}× týždenne = {2} kWh/rok × {3}/kWh × {5} = {4}\nS obstarávacou cenou spolu {6}. Cenu elektriny, počet rokov a praní týždenne zmeníte v nastaveniach rozšírenia.",
      energyHintHours: "AllyZap: odhad ceny elektriny (počet rokov: {5}).\n{0} kWh/1000 h × {1} h denne = {2} kWh/rok × {3}/kWh × {5} = {4}\nS obstarávacou cenou spolu {6}. Cenu elektriny, počet rokov a hodiny denne zmeníte v nastaveniach rozšírenia.",
      sortTabEnergy: "S prevádzkou",
      sortStartEnergy: "Zoradiť podľa ceny vrátane prevádzky",
      sortStartHintEnergy: "Načíta všetky produkty výpisu a zoradí ich podľa obstarávacej ceny a elektriny za zvolený počet rokov spolu – od najlacnejšieho celkovo.",
      sortTabActiveHintEnergy: "AllyZap: zoradené podľa ceny vrátane prevádzky. Kliknutím znova zoradenie zrušíte.",
      sortDoneEnergy: "Zoradených {0} produktov podľa ceny vrátane prevádzky",
      sortNoEnergy: "bez údaja o spotrebe: {0}",
      sortStart: "Zoradiť podľa skutočnej ceny za jednotku",
      sortStartHint: "Načíta všetky produkty výpisu a zoradí ich podľa najnižšej ceny za jednotku – aj s AlzaPlus+ a zľavovými kódmi. Zoradenie Alzy „Najlacnejšie za jednotku“ ich nezapočítava.",
      sortCancel: "Zrušiť zoradenie",
      sortLoading: "Načítavam produkty {0} / {1}…",
      sortDone: "Zoradených {0} produktov podľa skutočnej ceny za jednotku",
      sortPartial: "Zoradených {0} z {1} produktov",
      sortLoadRest: "Načítať ďalších {0}",
      sortLoadFailed: "Ďalšie produkty sa nepodarilo načítať – zoradených {0} z {1}",
      sortLoadingUnknown: "Načítavam produkty ({0})…",
      sortPartialUnknown: "Zoradených prvých {0} produktov, výpis pokračuje",
      sortLoadFailedUnknown: "Ďalšie produkty sa nepodarilo načítať – zoradených prvých {0}",
      sortTab: "Za jednotku",
      sortTabActiveHint: "AllyZap: zoradené podľa skutočnej ceny za jednotku (aj s AlzaPlus+ a zľavovými kódmi). Kliknutím znova zoradenie zrušíte.",
      discountLabel: "Zľava",
      discountAll: "všetko",
      discountMin: "aspoň {0} %",
      discountHint: "Zľava z najnižšej ceny, ktorú zaplatíte (aj s AlzaPlus+ a zľavovým kódom). Pri produktoch s históriou cien voči obvyklej cene, pri ostatných voči prečiarknutej cene Alzy. Výpis do 500 produktov načíta celý, väčší filtruje len načítané – zúžte ho filtrami Alzy.",
      priceTypes: "Typ ceny",
      priceTypesHint: "Len produkty s vybraným typom ceny, ako ho Alza ukazuje na karte. Viac zaškrtnutých – stačí ktorýkoľvek z nich.",
      priceType_benefit: "Moja zľava",
      priceTypeHint_benefit: "Zľava vašej cenovej hladiny (Benefit, Gold, Silver, Bronze…) – Alza ju ukazuje len vám. Pri cene s AlzaPlus+ ju Alza na karte neukazuje.",
      priceType_bomb: "Cenová bomba",
      priceTypeHint_bomb: "Produkty s cenou Cenová bomba",
      priceType_super: "Super cena",
      priceTypeHint_super: "Produkty so Super cenou",
      priceType_discount: "Zlacnené",
      priceTypeHint_discount: "Zlacnené produkty s prečiarknutou cenou",
      priceType_blackfriday: "Black Friday",
      priceTypeHint_blackfriday: "Produkty s cenou Black Friday",
      priceType_alzaplus: "AlzaPlus+",
      priceTypeHint_alzaplus: "Produkty s cenou s AlzaPlus+ (v cenovom boxe alebo pod názvom)",
      priceType_code: "Zľavový kód",
      priceTypeHint_code: "Produkty s ponukou „Kúpiť s kódom…“",
      priceType_cashback: "Cashback",
      priceTypeHint_cashback: "Produkty s cashbackom",
      savePercent: "-{0} %",
      savePercentHint: "AllyZap: zľava vypočítaná z „Ušetríte {0}“ voči cene pred zľavou {1}.",
      bulkOnly: "S množstevnou zľavou",
      bulkOnlyHint: "Len produkty s množstevnou zľavou Alzy „Kúp viac, zaplať menej“ – pri viacerých kusoch je kus lacnejší",
      watchedOnly: "Len sledované",
      watchedOnlyHint: "Len produkty, ktoré sledujete – samostatne, v sledovanom zozname, po nákupe alebo s cieľovou cenou",
      filterStatus: "Vyhovuje {0} z {1}",
      filterPartial: "Vyhovuje {0} z {1} načítaných",
      filterPartialUnknown: "Vyhovuje {0} z {1} načítaných",
      filterPartialHint: "Výpis má {2} produktov.",
      filterPartialUnknownHint: "Výpis pokračuje.",
      filterNarrow: "Na výber zo všetkých zúžte výpis filtrami Alzy (do 500 produktov).",
      energyFetchText: "Televízory a monitory majú spotrebu len na stránke produktu – bez ceny prevádzky: {0}",
      energyFetchButton: "Spočítať prevádzku ({0})",
      energyFetchLoading: "Načítavam spotrebu {0} / {1}…",
      energyFetchDone: "Spotreba načítaná ({0})",
      energyFetchFailed: "Načítanie prerušené – Alza odmietla ďalšie dotazy (načítané {0})",
      energyFetchWait: "Skúste to znova o pár minút.",
      energyFetchErrors: "Načítanie prerušené – stránky produktov sa nepodarilo načítať (načítané {0})",
    },
    hu: {
      withAlzaPlus: "AlzaPlus+-szal",
      withCode: "kuponkóddal",
      unitPriceHint: "Az Alza az egységárat az AlzaPlus+ és kuponkódok nélküli árból számolja.\n{0} / {1} = {2}",
      parameterHint: "AllyZap: a legalacsonyabb fizetendő árból számolva (AlzaPlus+-szal és kuponkóddal együtt).\n{0} / {1} = {2}",
      parameterConverted: "{0} ({1} {2} V-on)",
      parameterFrom: "{0}-tól",
      parameterFromHint: "A „-tól” ár mennyiségi kedvezménnyel érvényes darabár (több darab vásárlásakor).",
      parameterSet: "A teljes szett ára (powerbank és tartozékok).",
      energyLabelOne: "üzemeltetés 1 évre: {1}",
      energyLabelFew: "üzemeltetés {0} évre: {1}",
      energyLabelMany: "üzemeltetés {0} évre: {1}",
      energyHintYear: "AllyZap: az áram becsült költsége (évek száma: {4}).\n{0} kWh/év × {1}/kWh × {4} = {2}\nA vételárral együtt összesen {3}. Az áram árát és az évek számát a bővítmény beállításaiban módosíthatja.",
      energyHintCycles: "AllyZap: az áram becsült költsége (évek száma: {5}).\n{0} kWh/100 ciklus × heti {1}× = {2} kWh/év × {3}/kWh × {5} = {4}\nA vételárral együtt összesen {6}. Az áram árát, az évek és a heti mosások számát a bővítmény beállításaiban módosíthatja.",
      energyHintHours: "AllyZap: becsült áramköltség (évek száma: {5}).\n{0} kWh/1000 óra × napi {1} óra = {2} kWh/év × {3}/kWh × {5} = {4}\nA vételárral együtt {6}. Az áramárat, az évek számát és a napi órákat a bővítmény beállításaiban módosíthatja.",
      sortTabEnergy: "Üzemeltetéssel",
      sortStartEnergy: "Rendezés üzemeltetéssel együtt számolt ár szerint",
      sortStartHintEnergy: "Betölti a lista összes termékét, és a vételár plusz a választott évekre számolt áramköltség szerint rendezi – a legolcsóbb összköltségtől.",
      sortTabActiveHintEnergy: "AllyZap: üzemeltetéssel együtt számolt ár szerint rendezve. Újra kattintva a rendezés megszűnik.",
      sortDoneEnergy: "{0} termék rendezve üzemeltetéssel együtt számolt ár szerint",
      sortNoEnergy: "fogyasztási adat nélkül: {0}",
      sortStart: "Rendezés valós egységár szerint",
      sortStartHint: "Betölti a lista összes termékét, és a legalacsonyabb egységár szerint rendezi – AlzaPlus+-szal és kuponkódokkal együtt. Az Alza „Legolcsóbb egységár” rendezése ezeket nem veszi figyelembe.",
      sortCancel: "Rendezés törlése",
      sortLoading: "Termékek betöltése {0} / {1}…",
      sortDone: "{0} termék rendezve valós egységár szerint",
      sortPartial: "{0} / {1} termék rendezve",
      sortLoadRest: "További {0} betöltése",
      sortLoadFailed: "A további termékeket nem sikerült betölteni – {0} / {1} rendezve",
      sortLoadingUnknown: "Termékek betöltése ({0})…",
      sortPartialUnknown: "Az első {0} termék rendezve, a lista folytatódik",
      sortLoadFailedUnknown: "A további termékeket nem sikerült betölteni – az első {0} rendezve",
      sortTab: "Egységár",
      sortTabActiveHint: "AllyZap: valós egységár szerint rendezve (AlzaPlus+-szal és kuponkódokkal együtt). Újra kattintva a rendezés megszűnik.",
      discountLabel: "Kedvezmény",
      discountAll: "mind",
      discountMin: "legalább {0} %",
      discountHint: "Kedvezmény a legalacsonyabb fizetendő árból (AlzaPlus+-szal és kuponkóddal együtt). Árelőzménnyel rendelkező termékeknél a szokásos árhoz, a többinél az Alza áthúzott árához képest. 500 termékig a teljes listát betölti, nagyobbnál csak a betöltötteket szűri – szűkítse az Alza szűrőivel.",
      priceTypes: "Ár típusa",
      priceTypesHint: "Csak a kiválasztott ártípusú termékek, ahogy az Alza a termékkártyán mutatja. Több bejelölve – bármelyik elég.",
      priceType_benefit: "Saját kedvezmény",
      priceTypeHint_benefit: "Az Ön árszintjének kedvezménye (Benefit, Gold, Silver, Bronze…) – az Alza csak Önnek mutatja. AlzaPlus+ árnál a kártyán nem látszik.",
      priceType_bomb: "Árbomba",
      priceTypeHint_bomb: "Árbomba árú termékek",
      priceType_super: "Szuper ár",
      priceTypeHint_super: "Szuper árú termékek",
      priceType_discount: "Leárazva",
      priceTypeHint_discount: "Leárazott termékek áthúzott árral",
      priceType_blackfriday: "Black Friday",
      priceTypeHint_blackfriday: "Black Friday árú termékek",
      priceType_alzaplus: "AlzaPlus+",
      priceTypeHint_alzaplus: "AlzaPlus+ árral rendelkező termékek (az árdobozban vagy a név alatt)",
      priceType_code: "Kuponkód",
      priceTypeHint_code: "Kuponkóddal vásárolható termékek",
      priceType_cashback: "Cashback",
      priceTypeHint_cashback: "Cashbackkel rendelkező termékek",
      savePercent: "-{0}%",
      savePercentHint: "AllyZap: a megtakarításból ({0}) számolt kedvezmény a kedvezmény előtti árhoz ({1}) képest.",
      bulkOnly: "Mennyiségi kedvezménnyel",
      bulkOnlyHint: "Csak az Alza mennyiségi kedvezményével kínált termékek – több darabnál olcsóbb a darabár",
      watchedOnly: "Csak figyeltek",
      watchedOnlyHint: "Csak a figyelt termékek – külön, figyelt listában, vásárlás után vagy célárral",
      filterStatus: "{0} / {1} megfelel",
      filterPartial: "{0} / {1} betöltött megfelel",
      filterPartialUnknown: "{0} / {1} betöltött megfelel",
      filterPartialHint: "A lista {2} tételes.",
      filterPartialUnknownHint: "A lista folytatódik.",
      filterNarrow: "A teljes lista szűréséhez szűkítse az Alza szűrőivel (legfeljebb 500 termékre).",
      energyFetchText: "A tévék és monitorok fogyasztása csak a termékoldalon szerepel – üzemeltetési költség nélkül: {0}",
      energyFetchButton: "Üzemeltetés kiszámítása ({0})",
      energyFetchLoading: "Fogyasztás betöltése {0} / {1}…",
      energyFetchDone: "Fogyasztás betöltve ({0})",
      energyFetchFailed: "A betöltés megszakadt – az Alza elutasította a további kéréseket (betöltve {0})",
      energyFetchWait: "Próbálja újra néhány perc múlva.",
      energyFetchErrors: "A betöltés megszakadt – a termékoldalakat nem sikerült betölteni (betöltve {0})",
    },
    en: {
      withAlzaPlus: "with AlzaPlus+",
      withCode: "with a discount code",
      unitPriceHint: "Alza calculates the unit price from the price without AlzaPlus+ and discount codes.\n{0} / {1} = {2}",
      parameterHint: "AllyZap: calculated from the lowest price you pay (including AlzaPlus+ and discount codes).\n{0} / {1} = {2}",
      parameterConverted: "{0} ({1} at {2} V)",
      parameterFrom: "from {0}",
      parameterFromHint: "The “from” price is the per-item price with a quantity discount (when buying more items).",
      parameterSet: "Price of the whole set (power bank and accessories).",
      energyLabelOne: "running cost, 1 year: {1}",
      energyLabelFew: "running cost, {0} years: {1}",
      energyLabelMany: "running cost, {0} years: {1}",
      energyHintYear: "AllyZap: estimated electricity cost (number of years: {4}).\n{0} kWh/year × {1}/kWh × {4} = {2}\nWith the purchase price {3} in total. Change the electricity price and the number of years in the extension settings.",
      energyHintCycles: "AllyZap: estimated electricity cost (number of years: {5}).\n{0} kWh/100 cycles × {1}× a week = {2} kWh/year × {3}/kWh × {5} = {4}\nWith the purchase price {6} in total. Change the electricity price, the number of years and washes per week in the extension settings.",
      energyHintHours: "AllyZap: estimated electricity cost ({5} years).\n{0} kWh/1000 h × {1} h a day = {2} kWh/year × {3}/kWh × {5} = {4}\nTogether with the purchase price {6}. Change the electricity price, years and hours a day in the extension settings.",
      sortTabEnergy: "With running cost",
      sortStartEnergy: "Sort by price including running cost",
      sortStartHintEnergy: "Loads all products of the listing and sorts them by the purchase price plus electricity for the chosen number of years – cheapest in total first.",
      sortTabActiveHintEnergy: "AllyZap: sorted by price including running cost. Click again to cancel the sorting.",
      sortDoneEnergy: "{0} products sorted by price including running cost",
      sortNoEnergy: "without consumption data: {0}",
      sortStart: "Sort by real unit price",
      sortStartHint: "Loads all products of the listing and sorts them by the lowest unit price – including AlzaPlus+ and discount codes. Alza's own unit price sorting ignores them.",
      sortCancel: "Cancel sorting",
      sortLoading: "Loading products {0} / {1}…",
      sortDone: "{0} products sorted by real unit price",
      sortPartial: "{0} of {1} products sorted",
      sortLoadRest: "Load {0} more",
      sortLoadFailed: "Couldn't load more products – {0} of {1} sorted",
      sortLoadingUnknown: "Loading products ({0})…",
      sortPartialUnknown: "First {0} products sorted, the listing continues",
      sortLoadFailedUnknown: "Couldn't load more products – first {0} sorted",
      sortTab: "Unit price",
      sortTabActiveHint: "AllyZap: sorted by the real unit price (including AlzaPlus+ and discount codes). Click again to cancel the sorting.",
      discountLabel: "Discount",
      discountAll: "all",
      discountMin: "at least {0} %",
      discountHint: "Discount from the lowest price you pay (including AlzaPlus+ and discount codes). Products with price history are compared with the usual price, others with Alza's crossed-out price. Listings up to 500 products are loaded whole, larger ones filter only the loaded products – narrow them with Alza's filters.",
      priceTypes: "Price type",
      priceTypesHint: "Only products with the selected price type, as Alza shows it on the product card. Several ticked – any of them is enough.",
      priceType_benefit: "My discount",
      priceTypeHint_benefit: "The discount of your price level (Benefit, Gold, Silver, Bronze…) – Alza shows it only to you. With an AlzaPlus+ price Alza doesn't show it on the card.",
      priceType_bomb: "Price bomb",
      priceTypeHint_bomb: "Products with a Price bomb price",
      priceType_super: "Super price",
      priceTypeHint_super: "Products with a Super price",
      priceType_discount: "Discounted",
      priceTypeHint_discount: "Discounted products with a crossed-out price",
      priceType_blackfriday: "Black Friday",
      priceTypeHint_blackfriday: "Products with a Black Friday price",
      priceType_alzaplus: "AlzaPlus+",
      priceTypeHint_alzaplus: "Products with an AlzaPlus+ price (in the price box or below the name)",
      priceType_code: "Discount code",
      priceTypeHint_code: "Products offered “Buy with code…”",
      priceType_cashback: "Cashback",
      priceTypeHint_cashback: "Products with cashback",
      savePercent: "-{0}%",
      savePercentHint: "AllyZap: discount calculated from the saving ({0}) against the price before the discount, {1}.",
      bulkOnly: "Volume discount",
      bulkOnlyHint: "Only products with an Alza volume discount – more pieces, lower price per piece",
      watchedOnly: "Watched only",
      watchedOnlyHint: "Only products you watch – on their own, in a watched list, after purchase or with a target price",
      filterStatus: "{0} of {1} match",
      filterPartial: "{0} of {1} loaded match",
      filterPartialUnknown: "{0} of {1} loaded match",
      filterPartialHint: "The listing has {2} products.",
      filterPartialUnknownHint: "The listing continues.",
      filterNarrow: "To filter all of them, narrow the listing with Alza's filters (to 500 products).",
      energyFetchText: "TVs and monitors list their consumption only on the product page – without running cost: {0}",
      energyFetchButton: "Calculate running cost ({0})",
      energyFetchLoading: "Loading consumption {0} / {1}…",
      energyFetchDone: "Consumption loaded ({0})",
      energyFetchFailed: "Loading stopped – Alza refused more requests (loaded {0})",
      energyFetchWait: "Try again in a few minutes.",
      energyFetchErrors: "Loading stopped – the product pages couldn't be loaded (loaded {0})",
    },
  },

  state: {
    domainKey: null,
    lang: "cz", // Jazyk textů (AlzaCore.getDisplayLanguage – volba v nastavení, jinak jazyk domény)
    scheduled: false,
    rendered: new WeakMap(), // Box produktu → { signature, shown, sortKey } posledního přepočtu
    parameters: new WeakMap(), // Box produktu → { text, parameter, energy } – hlavní parametr / spotřeba z názvu a popisku (updateParameterItem)
    batteryUnit: null, // Jednotka kapacity většiny powerbanek a stanic ve výpisu ("1000 mAh" | "Wh"; AlzaCore.getBatteryUnit)
    // Cena provozu (volba energyCost): cena elektřiny za kWh v měně domény, počet let a cyklů týdně z nastavení
    energy: { enabled: false, price: 0, years: 10, cyclesPerWeek: 4 },
    energyCache: {}, // Spotřeba ze stránek produktů (storageKeys.energy) – televize a monitory
    overrides: {}, // Ručně zadaná kapacita / spotřeba (storageKeys.unitOverrides – AlzaUnitEditor)
    // Druh ceny za jednotku, který má aspoň polovina výpisu ("battery" | "storage" | "energy" | null) – dlaždice bez
    // údaje pak dostanou odkaz „+ doplnit …“; storageUnit = jednotka úložiště většiny výpisu ("TB" | "GB")
    listFamily: null,
    storageUnit: null,
    // „Spočítat provoz“: failed = false | "refused" (Alza odmítla – 403 / 429) | "errors" (stránky nejdou načíst);
    // anchor = první box výpisu, pro který běh proběhl (po výměně výpisu Alzou se stav zahodí); pausedUntil = čas,
    // do kterého je tlačítko po odmítnutí vypnuté
    energyFetch: { loading: false, done: 0, total: 0, failed: false, anchor: null, pausedUntil: 0, bar: null },
    energyCandidates: new WeakMap(), // Box produktu → { href, text, candidate, url } – výpočet z názvu a popisku jednou (getEnergyCandidates)
    load: { loading: false, failed: false, autoAnchor: null }, // Načítání celého výpisu (řazení i filtr)
    sort: { active: false, anchor: null }, // anchor = box z řazeného výpisu
    // Filtr: aspoň min % slevy, typy ceny (AlzaCore.listingPriceTypes – stačí kterýkoli; prázdné = bez omezení),
    // jen s množstevní slevou, jen hlídané
    filter: { min: 0, types: [], bulk: false, watched: false },
    filterCounts: null, // { shown, total } posledního průchodu filtru (stav v liště)
    typeCounts: {}, // Typ ceny → počet produktů výpisu (bez skrytých uživatelem) – zaškrtávátka „Typ ceny“ jen pro typy výpisu
    itemTypes: new WeakMap(), // Box produktu → { signature, types } – typy ceny se přepočítají jen při změně tříd boxu a kupónů
    histories: new Map(), // Klíč produktu → historie (getPriceChangeHistory) pro obvyklou cenu; null = načítá se / není
    discounts: new WeakMap(), // Box produktu → { signature, history, discount, quantity } posledního výpočtu (getItemDiscount)
    productKeys: new WeakMap(), // Box produktu → { href, key } – klíč produktu z odkazu (getItemProductKey)
    // Data jednoho průchodu update(): { prices: WeakMap box → { quantity, prices }, items: boxy výpisu }. Mimo průchod
    // null – DOM se mezi průchody mění, čte se vždy znovu
    pass: null,
    toolbar: null,
    unitEnabled: false, // Štítky a řazení zapnuté: cena za jednotku (categoryUnitPrice) nebo cena provozu (energyCost)
    unitPriceOn: false, // Jen volba categoryUnitPrice – cena za jednotku a za parametr; cena provozu má vlastní volbu
    discountEnabled: false,
    enabled: false, // Aspoň jedna z funkcí
    observer: null,
  },

  async init() {
    // Jen stránky s výpisem produktů (kategorie, vyhledávání); jinde nic nesledovat
    if (!document.querySelector(this.selectors.item)) return;
    // Lišta předchozí verze skriptu (Firefox ho po aktualizaci rozšíření vloží znovu) – mrtvá, pryč
    document
      .querySelectorAll(".alza-price-tracker-unit-toolbar, .alza-price-tracker-sort-tab, .alza-price-tracker-filter-block, .alza-price-tracker-energy-bar")
      .forEach((element) => element.remove());
    // S lištou musí pryč i to, co stará instance nechala na prvcích Alzy: řazení (CSS order na dlaždicích), produkty
    // skryté filtrem slev a zhasnutá záložka řazení Alzy – jinak zůstane výpis seřazený po našem a nejde to zrušit.
    // Úklid čte jen DOM, na stavu nové instance nezávisí
    this.removeControls();
    this.clearSortOrder();
    this.clearFilter();
    this.removeSavePercents();

    this.state.domainKey = AlzaCore.getDomainKey(window.location.hostname);
    // Změna v nastavení se projeví hned i v otevřené stránce
    const key = AlzaCore.storageKeys.settings;
    const domainLang = AlzaCore.domains[this.state.domainKey].lang;
    const apply = (settings) => {
      this.state.lang = AlzaCore.getDisplayLanguage(settings, domainLang);
      // Změna se projeví dalším průchodem (nastavení je v podpisu štítku)
      this.state.energy = AlzaCore.getEnergySettings(settings, this.state.domainKey);
      // Cena za jednotku vypnutá, cena provozu dál zapnutá: štítky ceny za jednotku pryč, zbytek se vykreslí znovu
      if (this.state.unitPriceOn && !settings.categoryUnitPrice) {
        document.querySelectorAll(`.${this.elementClass}, .${this.parameterClass}:not(.${this.parameterClass}--energy)`).forEach((element) => element.remove());
        this.state.rendered = new WeakMap();
      }
      this.state.unitPriceOn = Boolean(settings.categoryUnitPrice);
      this.setFeatures(settings.categoryUnitPrice || settings.energyCost, settings.categoryDiscountFilter);
    };
    const energyKey = AlzaCore.storageKeys.energy;
    const overridesKey = AlzaCore.storageKeys.unitOverrides;
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes[key]) apply({ ...AlzaCore.defaultSettings, ...changes[key].newValue });
      if (area === "local" && changes[energyKey]) {
        this.state.energyCache = changes[energyKey].newValue || {};
        this.scheduleUpdate();
      }
      // Ruční kapacita / spotřeba (dialog ve výpisu, na detailu nebo v jiné záložce) – štítky se přepočtou
      if (area === "local" && changes[overridesKey]) {
        this.state.overrides = changes[overridesKey].newValue || {};
        this.scheduleUpdate();
      }
      if (area === "local") this.applyHistoryChanges(changes);
    });
    const stored = await chrome.storage.local.get([energyKey, overridesKey]);
    this.state.energyCache = stored[energyKey] || {};
    this.state.overrides = stored[overridesKey] || {};
    apply(await AlzaCore.getSettings());
  },

  setFeatures(unitEnabled, discountEnabled) {
    const { state } = this;
    if (state.unitEnabled && !unitEnabled) {
      // Cena za jednotku vypnutá: pryč se štítky a naším řazením – výpis zůstane, jak ho Alza vykreslila
      Object.assign(state.sort, { active: false, anchor: null });
      this.clearSortOrder();
      document.querySelectorAll(`.${this.elementClass}, .${this.parameterClass}`).forEach((element) => element.remove());
      state.rendered = new WeakMap();
    }
    if (state.discountEnabled && !discountEnabled) {
      Object.assign(state.filter, { min: 0, types: [], bulk: false, watched: false });
      this.clearFilter();
      this.removeSavePercents();
    }
    state.unitEnabled = Boolean(unitEnabled);
    state.discountEnabled = Boolean(discountEnabled);
    // Úprava výšky bloku ceny Alzy (main.css, .price--with-unit-price) jen se zapnutou cenou za jednotku
    // (categoryUnitPrice): potřebuje ji náš štítek vedle Alziny ceny za jednotku. Cena provozu ji nepotřebuje –
    // její štítek (i cena za parametr) je v dlaždicích bez Alziny ceny za jednotku a výšku bloku si řeší vlastním
    // pravidlem #boxes .price:has(.alza-price-tracker-param-price)
    document.documentElement.toggleAttribute("data-alza-price-tracker-unit-price", state.unitEnabled && state.unitPriceOn);

    const enabled = state.unitEnabled || state.discountEnabled;
    if (enabled && !state.enabled) {
      // Další produkty ("24 dalších…"), filtry a řazení Alza dokreslí bez načtení stránky
      state.observer = AlzaCore.createObserver(() => this.scheduleUpdate(), { ignoreOwn: true });
      state.observer.observe(document.body, { childList: true, subtree: true });
    } else if (!enabled && state.enabled) {
      state.observer?.disconnect();
      state.observer = null;
      this.removeControls();
    }
    state.enabled = enabled;
    if (enabled) this.update();
  },

  // Změna jen v našich prvcích (přepočet, lišta) nebo jejich vložení další průchod nepotřebuje. Odebrání
  // našeho prvku Alzou ano – přepočet se musí vrátit
  translate(key, ...params) {
    return AlzaCore.translateFrom(this.translations, this.state.lang, key, params);
  },

  // Sloučí změny DOM do jednoho průchodu za snímek
  scheduleUpdate() {
    if (this.state.scheduled) return;
    this.state.scheduled = true;
    requestAnimationFrame(() => {
      this.state.scheduled = false;
      this.update();
    });
  },

  update() {
    if (!this.state.enabled) return; // Naplánovaný průchod po vypnutí v nastavení
    const { sort, load } = this.state;
    let autoLoad = false;
    // Průchod běží jednou za snímek při jakékoli změně DOM stránky a výpis může mít tisíce dlaždic: ceny dlaždice
    // a seznam boxů se v něm čtou z DOM jednou a sdílí je štítky, filtr slev, řazení i lišta (getItemPrices, getListItems)
    this.state.pass = { prices: new WeakMap(), items: null, batteryCounts: {}, familyCounts: {}, storageCounts: {} };
    try {
      if (this.state.unitEnabled) {
        document.querySelectorAll(this.selectors.item).forEach((item) => {
          try {
            this.updateItem(item);
          } catch (error) {
            console.error("AllyZap – cena za jednotku:", error);
          }
        });
        // Většina výpisu má jinou jednotku kapacity, než jakou průchod použil (první průchod, dočtené stránky) –
        // štítky powerbanek a stanic se překreslí dalším průchodem (jednotka je v podpisu)
        const batteryUnit = AlzaCore.getBatteryUnit(this.state.pass.batteryCounts, this.state.batteryUnit);
        // Druh ceny za jednotku většiny výpisu a jednotka úložiště – odkazy „+ doplnit …“ a přepočet ručních GB / TB
        // dalším průchodem (obojí je v podpisu dlaždice)
        const listFamily = AlzaCore.getListFamily(this.state.pass.familyCounts);
        const { TB: terabytes = 0, GB: gigabytes = 0 } = this.state.pass.storageCounts;
        const storageUnit = terabytes || gigabytes ? (terabytes >= gigabytes ? "TB" : "GB") : this.state.storageUnit;
        if (batteryUnit !== this.state.batteryUnit || listFamily !== this.state.listFamily || storageUnit !== this.state.storageUnit) {
          Object.assign(this.state, { batteryUnit, listFamily, storageUnit });
          this.scheduleUpdate();
        }
      }

      // Alza výpis nahradila (filtr, vlastní řazení) – naše řazení skončilo; order nesmí zůstat na
      // bannerech a dalším obsahu kontejneru, který výměnu přežil. Filtr slev platí dál i pro nový výpis
      if (sort.active && !load.loading && !sort.anchor?.isConnected) {
        sort.active = false;
        load.failed = false;
        this.clearSortOrder();
      }
      if (sort.active) this.applySort();
      if (this.state.discountEnabled) {
        this.getListItems().forEach((item) => {
          try {
            this.updateSavePercent(item);
          } catch (error) {
            console.error("AllyZap – sleva v nadpisu boxu:", error);
          }
        });
      }
      this.applyFilter();
      this.updateToolbar();
      this.updateEnergyFetchBar();
      // Alza výpis vyměnila (zúžení jejími filtry) a nový je malý – filtr slev ho načte celý. Jen z první stránky:
      // listování stránkami Alzy nesmí uživatele vracet na začátek
      autoLoad = this.isFilterActive() && !load.loading && this.getListItems()[0] !== load.autoAnchor && this.getFirstLoadedPage() <= 1;
    } finally {
      this.state.pass = null; // Načítání dalších stránek (autoLoadForFilter) už čte živý DOM
    }
    if (autoLoad) this.autoLoadForFilter().catch((error) => console.error("AllyZap – načtení výpisu pro filtr:", error));
  },

  // Ceny dlaždice: { quantity: množstevní sleva (cena „od …“ není cena jednoho kusu), prices: ceny boxu | null }.
  // V průchodu update() se z DOM čtou jednou pro štítky (cena za parametr, cena provozu) i filtr slev
  getItemPrices(item) {
    const cache = this.state.pass?.prices;
    let entry = cache?.get(item);
    if (!entry) {
      const quantity = AlzaCore.hasListingQuantityDiscount(item);
      entry = { quantity, prices: quantity ? null : AlzaCore.extractPricesFromListingItem(item) };
      cache?.set(item, entry);
    }
    return entry;
  },

  updateItem(item) {
    const unitElement = item.querySelector(this.selectors.unitPrice);
    if (!unitElement) {
      this.updateParameterItem(item);
      return;
    }
    if (!this.state.unitPriceOn) return; // Zapnutá je jen cena provozu

    const data = this.readItem(item, unitElement);
    const signature = JSON.stringify(data);
    const current = item.querySelector(`.${this.elementClass}`);
    const previous = this.state.rendered.get(item);
    // Beze změny cen a s přepočtem stále na místě (Alza ho mohla překreslením smazat)
    if (previous?.signature === signature && previous.shown === Boolean(current)) return;

    current?.remove();
    const result = this.computeUnitPrice(data);
    if (result) unitElement.before(this.createUnitPriceElement(result)); // Skutečná cena první, Alzina za ní
    // Řadí se podle přepočtu, jinak podle Alziny ceny za jednotku (ta je pak správně)
    const unitPrice = result?.unitPrice || AlzaCore.parseUnitPrice(data.unit);
    const sortKey = unitPrice ? { suffix: unitPrice.suffix, value: result ? result.value : unitPrice.value } : null;
    this.state.rendered.set(item, { signature, shown: Boolean(result), sortKey });
  },

  // Dlaždice bez Alziny ceny za jednotku: cena za hlavní parametr (Kč/TB, Kč/GB, Kč/1000 mAh, Kč/Wh –
  // AlzaCore.getListingParameter) z nejnižší ceny k zaplacení, i s AlzaPlus+ a slevovým kódem. Štítek pod cenovým
  // boxem ve vzhledu Alziny ceny za jednotku; řazení „Za jednotku“ ho bere stejně jako cenu za kus
  updateParameterItem(item) {
    const name = this.getText(item, this.selectors.name);
    const description = this.getText(item, this.selectors.description);
    const text = `${name}\n${description}`;
    // Parametr se z textu čte jednou – většina výpisů ho nemá a průchod běží při každé dávce změn DOM
    let known = this.state.parameters.get(item);
    if (known?.text !== text) {
      const parameter = AlzaCore.getListingParameter(name, description);
      known = { text, parameter, energy: parameter ? null : AlzaCore.getListingEnergy(description) };
      this.state.parameters.set(item, known);
    }
    // Ruční kapacita / spotřeba (AlzaUnitEditor) má přednost před údajem z popisku – parametr i spotřebu nahradí
    const key = this.getItemProductKey(item);
    const entry = key && Object.hasOwn(this.state.overrides, key) ? this.state.overrides[key] : null;
    const storageUnit = ["TB", "GB"].includes(known.parameter?.unit) ? known.parameter.unit : this.state.storageUnit;
    const override = entry ? AlzaCore.getUnitOverrideValue(entry, { storageUnit }) : null;
    const base = override ? override.parameter || null : known.parameter;
    // Powerbanky a nabíjecí stanice v jednotce většiny výpisu (Kč/1000 mAh nebo Kč/Wh), ať jdou seřadit spolu
    const pass = this.state.pass;
    if (base?.energyWh && pass?.batteryCounts) pass.batteryCounts[base.unit] = (pass.batteryCounts[base.unit] || 0) + 1;
    if (["TB", "GB"].includes(known.parameter?.unit) && pass?.storageCounts) pass.storageCounts[known.parameter.unit] = (pass.storageCounts[known.parameter.unit] || 0) + 1;
    const parameter = this.state.unitPriceOn ? AlzaCore.getBatteryParameter(base, this.state.batteryUnit) : null;
    // Cena provozu (lednice, pračky, sušičky) – spotřeba z popisku × cena elektřiny × roky z nastavení; televize
    // a monitory ze stránky produktu (mezipaměť – detail produktu nebo „Spočítat provoz“)
    const cached = !known.parameter && !known.energy ? AlzaCore.getCachedEnergy(this.state.energyCache, key) : null;
    const autoEnergy = known.energy || (cached?.kwh ? cached : null);
    const energy = this.state.energy.enabled ? (override ? override.energy || null : autoEnergy) : null;
    // Počty druhů pro odkaz „+ doplnit …“ (AlzaCore.getListFamily) – dlaždice bez údaje se počítají jako none
    const family = AlzaCore.getUnitFamily(parameter, energy);
    if (pass?.familyCounts) pass.familyCounts[family || "none"] = (pass.familyCounts[family || "none"] || 0) + 1;
    const current = item.querySelector(`.${this.parameterClass}`);
    // Bez údaje: ve výpisu, kde ho má aspoň polovina produktů, odkaz na ruční doplnění; jinak nic
    const addFamily = !parameter && !energy && key ? this.getAddFamily() : null;
    if (!parameter && !energy && !addFamily) {
      current?.remove();
      this.state.rendered.delete(item);
      return;
    }

    // Cena „od …“ u množstevní slevy není cena jednoho kusu – cena za parametr z ní je „od …“ (cena kusu při větším
    // odběru) a řadí se podle ní jako u Alzy; cena provozu z ní ne
    const { quantity, prices } = this.getItemPrices(item);
    const from = quantity && (parameter || addFamily) ? this.getPrice(item, this.selectors.primaryPrice) : null;
    const price = prices ? AlzaCore.getPayNowPrice(AlzaCore.toPriceMap(prices)) : from;
    const signature = JSON.stringify([text, price, Boolean(from), energy ? this.state.energy : null, this.state.lang, parameter?.unit, entry, addFamily, storageUnit]);
    const previous = this.state.rendered.get(item);
    if (previous?.signature === signature && previous.shown === Boolean(current)) return;

    current?.remove();
    const anchor = price ? item.querySelector(this.selectors.parameterAnchor) : null;
    // Dialog ruční úpravy: druh podle údaje dlaždice, jinak podle výpisu; výchozí hodnoty z ručního údaje nebo z Alzy
    const edit = (editFamily) => () =>
      AlzaUnitEditor.open({
        key,
        url: AlzaCore.getTileProductUrl(item.querySelector(this.selectors.name)?.getAttribute("href"), window.location.origin)?.url || null,
        name,
        domainKey: this.state.domainKey,
        lang: this.state.lang,
        family: editFamily,
        price: from ? null : price,
        entry,
        auto: editFamily === "energy" ? autoEnergy : known.parameter,
        storageUnit,
      });
    let sortKey = null;
    if (anchor && parameter) {
      const value = price / parameter.quantity;
      anchor.appendChild(this.createParameterElement(price, parameter, value, Boolean(from), family ? edit(family) : null));
      // Powerbanky a stanice jedna skupina řazení, i kdyby jednotka většiny ještě nebyla známá
      sortKey = { suffix: parameter.energyWh ? "battery" : parameter.unit, value: parameter.energyWh ? price / parameter.energyWh : value };
    } else if (anchor && energy) {
      const cost = AlzaCore.getEnergyCost(energy, this.state.energy);
      anchor.appendChild(this.createEnergyElement(price, energy, cost, edit("energy")));
      sortKey = { suffix: "energy", value: price + cost.cost }; // Řadí se podle ceny včetně provozu
    } else if (anchor) {
      anchor.appendChild(this.createAddElement(addFamily, edit(addFamily)));
    }
    this.state.rendered.set(item, { signature, shown: Boolean(anchor), sortKey });
  },

  // Druh údaje pro odkaz „+ doplnit …“ u dlaždice bez údaje: druh většiny výpisu, jen se zapnutou funkcí (cena
  // za jednotku u kapacit, cena provozu u spotřeby)
  getAddFamily() {
    const family = this.state.listFamily;
    if (family === "energy") return this.state.energy.enabled ? family : null;
    return family && this.state.unitPriceOn ? family : null;
  },

  // Štítek ceny za jednotku / provozu jako tlačítko: klik (i Enter / mezerník) otevře dialog ruční úpravy. Klik
  // nesmí doběhnout k Alze (dlaždice je místy celá odkazem)
  makeEditable(label, onEdit, manual, family) {
    if (!onEdit) return;
    label.classList.add(`${this.parameterClass}-label--edit`);
    label.setAttribute("role", "button");
    label.tabIndex = 0;
    const energy = family === "energy";
    label.title = `${label.title}\n${AlzaUnitEditor.text(this.state.lang, manual ? (energy ? "hintManualEnergy" : "hintManual") : energy ? "hintEditEnergy" : "hintEdit")}`;
    if (manual) label.appendChild(this.createEl("span", `${this.parameterClass}-manual`, AlzaUnitEditor.text(this.state.lang, "manual")));
    const open = (event) => {
      event.preventDefault();
      event.stopPropagation();
      onEdit();
    };
    AlzaCore.onTrustedClick(label, open);
    label.addEventListener("keydown", (event) => {
      if (event.isTrusted && (event.key === "Enter" || event.key === " ")) open(event);
    });
  },

  // „+ doplnit kapacitu“ / „+ doplnit spotřebu“ u dlaždice bez údaje ve výpisu, kde ho většina produktů má
  createAddElement(family, onEdit) {
    const element = this.createEl("div", `${this.parameterClass} ${this.parameterClass}--add`);
    const energy = family === "energy";
    const link = this.createEl("button", `${this.parameterClass}-add`, AlzaUnitEditor.text(this.state.lang, energy ? "addEnergy" : "addCapacity"));
    link.type = "button";
    link.title = AlzaUnitEditor.text(this.state.lang, energy ? "hintAddEnergy" : "hintAdd");
    AlzaCore.onTrustedClick(link, (event) => {
      event.preventDefault();
      event.stopPropagation();
      onEdit();
    });
    element.appendChild(link);
    return element;
  },

  createEl(tag, className, text = null) {
    const element = document.createElement(tag);
    element.className = className;
    if (text !== null) element.textContent = text;
    return element;
  },

  // „provoz 10 let: 8 400 Kč“ – výpočet a součet s pořizovací cenou v bublině
  createEnergyElement(price, energy, { yearlyKwh, cost }, onEdit = null) {
    const { domainKey } = this.state;
    const { locale, currency } = AlzaCore.domains[domainKey];
    const { price: kwhPrice, years, cyclesPerWeek } = this.state.energy;
    const number = (value, digits = 0) => value.toLocaleString(locale, { maximumFractionDigits: digits });
    const money = (value) => AlzaCore.formatPrice(value, domainKey);
    const perKwh = `${number(kwhPrice, 2)} ${currency}`;
    const element = document.createElement("div");
    element.className = `${this.parameterClass} ${this.parameterClass}--energy`;
    const label = document.createElement("span");
    label.className = `${this.parameterClass}-label`;
    const plural = years === 1 ? "One" : years <= 4 ? "Few" : "Many";
    label.textContent = this.translate(`energyLabel${plural}`, years, money(cost));
    label.title =
      energy.per === "year"
        ? this.translate("energyHintYear", number(energy.kwh, 1), perKwh, money(cost), money(price + cost), years)
        : energy.per === "hours"
          ? this.translate("energyHintHours", number(energy.kwh, 1), number(this.state.energy.hoursPerDay, 1), number(yearlyKwh), perKwh, money(cost), years, money(price + cost))
          : this.translate("energyHintCycles", number(energy.kwh, 1), cyclesPerWeek, number(yearlyKwh), perKwh, money(cost), years, money(price + cost));
    this.makeEditable(label, onEdit, Boolean(energy.manual), "energy");
    element.appendChild(label);
    return element;
  },

  // from: cena „od …“ u množstevní slevy – štítek „od …“ a vysvětlení v tooltipu; sada s powerbankou má poznámku.
  // onEdit = otevře dialog ruční kapacity (klik na štítek); ručně zadaná kapacita má u štítku značku „ručně“
  createParameterElement(price, parameter, value, from = false, onEdit = null) {
    const { domainKey } = this.state;
    const { locale } = AlzaCore.domains[domainKey];
    const text = AlzaCore.formatParameterPrice(value, parameter.unit, domainKey);
    const format = (value, unit) => `${value.toLocaleString(locale, { maximumFractionDigits: 2 })} ${unit}`;
    const original = format(parameter.amount, parameter.amountUnit);
    // Stanice ve výpisu powerbanek (a naopak): "80 000 mAh (288 Wh při 3,6 V)"; baterie nářadí "5 000 mAh (1,5 Ah při 12 V)"
    const voltage = parameter.voltage ?? AlzaCore.batteryVoltage;
    const amount = parameter.converted
      ? this.translate("parameterConverted", format(parameter.converted.amount, parameter.converted.unit), original, voltage.toLocaleString(locale))
      : original;
    const element = document.createElement("div");
    element.className = this.parameterClass;
    const label = document.createElement("span");
    label.className = `${this.parameterClass}-label`;
    label.textContent = from ? this.translate("parameterFrom", text) : text;
    const notes = [from && this.translate("parameterFromHint"), parameter.set && this.translate("parameterSet")].filter(Boolean);
    label.title = [this.translate("parameterHint", AlzaCore.formatPrice(price, domainKey), amount, text), ...notes].join("\n");
    this.makeEditable(label, onEdit, Boolean(parameter.manual), AlzaCore.getUnitFamily(parameter));
    element.appendChild(label);
    return element;
  },

  getText(root, selector) {
    return root.querySelector(selector)?.textContent.replace(/\s+/g, " ").trim() || "";
  },

  getPrice(root, selector) {
    const text = this.getText(root, selector);
    const price = text ? AlzaCore.parsePrice(text) : NaN;
    return price > 0 ? price : null;
  },

  readItem(item, unitElement) {
    return {
      unit: unitElement.textContent.replace(/\s+/g, " ").trim(),
      name: this.getText(item, this.selectors.name),
      description: this.getText(item, this.selectors.description),
      primary: this.getPrice(item, this.selectors.primaryPrice),
      compare: this.getPrice(item, this.selectors.comparePrice),
      // „Bez členství: 499,-“ u ceny s AlzaPlus+ – cena pro všechny, ze které Alza cenu za jednotku spočítala
      nonMember: this.getPrice(item, ".ads-pb__original-price:not(.ads-pb__original-price--strike)"),
      header: this.getText(item, this.selectors.priceHeader),
      coupons: [...item.querySelectorAll(this.selectors.coupon)].map((coupon) => ({
        type: [...coupon.classList].find((name) => name.startsWith("coupon-block--"))?.slice("coupon-block--".length) || null,
        price: this.getPrice(coupon, this.selectors.couponPrice),
      })),
    };
  },

  // { value, unitPrice, offer, quantity } – nejnižší cena za jednotku, je-li nižší než Alzina; jinak null
  computeUnitPrice(data) {
    const unitPrice = AlzaCore.parseUnitPrice(data.unit);
    if (!unitPrice || !data.primary) return null;

    const offers = [];
    if (this.memberPriceHeader.test(data.header)) offers.push({ price: data.primary, label: "withAlzaPlus" });
    data.coupons.forEach(({ type, price }) => {
      if (price && this.couponTypes[type]) offers.push({ price, label: this.couponTypes[type] });
    });
    if (offers.length === 0) return null;
    const offer = offers.reduce((best, next) => (next.price < best.price ? next : best));

    const quantity = this.getQuantity(data, unitPrice, offers);
    if (!quantity) return null;

    const value = offer.price / quantity;
    const factor = 10 ** unitPrice.decimals;
    if (Math.round(value * factor) >= Math.round(unitPrice.value * factor)) return null;
    return { value, unitPrice, offer, quantity };
  },

  // Množství v balení (počet kusů, kg…), ze kterého Alza cenu za jednotku spočítala; null = nejde zjistit
  getQuantity(data, unitPrice, offers) {
    const isPublicPrice = !this.personalPriceHeader.test(data.header);
    const isCountUnit = this.countUnits.includes(unitPrice.unit);

    if (isCountUnit) {
      // Hlavní cena pro všechny je přesně ta, ze které Alza počítala. U ceny pro člena (benefitu…) cenu pro
      // všechny nevidíme – leží někde mezi nejnižší a přeškrtnutou cenou
      const prices = [data.primary, data.compare, data.nonMember, ...offers.map(({ price }) => price)].filter(Boolean);
      const [min, max] = isPublicPrice ? [data.primary, data.primary] : [Math.min(...prices), Math.max(...prices)];
      const count = AlzaCore.getPackCount([data.description, data.name], unitPrice, min, max);
      if (count) return count;
    }

    // Poměrem cen jen z ceny pro všechny a s dost jemným zaokrouhlením ceny za jednotku
    if (!isPublicPrice || unitPrice.value < this.minRatioUnitPrice) return null;
    const ratio = data.primary / unitPrice.value;
    if (!isCountUnit) return ratio;
    const count = Math.round(ratio);
    const tolerance = (count * 0.5 * 10 ** -unitPrice.decimals + 1) / unitPrice.value;
    return count > 0 && Math.abs(ratio - count) <= tolerance ? count : null;
  },

  createUnitPriceElement({ value, unitPrice, offer, quantity }) {
    const { locale } = AlzaCore.domains[this.state.domainKey];
    const format = (number, digits) => number.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
    const unitText = `${format(value, unitPrice.decimals)} ${unitPrice.suffix}`;
    const quantityText = `${format(quantity, Number.isInteger(quantity) ? 0 : 2)} ${unitPrice.unit}`;

    // Štítek vedle Alziny ceny za jednotku v barvě slevy (AlzaPlus+ oranžově jako u Alzy); popis v tooltipu
    const element = document.createElement("span");
    element.className = `${this.elementClass} ${this.elementClass}--${offer.label}`;
    element.textContent = unitText;
    element.title = `${unitText} ${this.translate(offer.label)}\n${this.translate("unitPriceHint", AlzaCore.formatPrice(offer.price, this.state.domainKey), quantityText, unitText)}`;
    return element;
  },

  // === Řazení celého výpisu podle skutečné ceny za jednotku ===

  // Boxy výpisu; v průchodu update() jedno čtení z DOM pro všechny (vrácené pole neměnit)
  getListItems() {
    const { pass } = this.state;
    if (pass?.items) return pass.items;
    const container = document.querySelector(this.selectors.container);
    const items = container ? [...container.querySelectorAll(`:scope > ${this.selectors.item}`)] : [];
    if (pass) pass.items = items;
    return items;
  },

  // Počet produktů výpisu podle Alzy ("132 položek"); null = nevíme
  getTotalCount() {
    const count = parseInt(document.querySelector(this.selectors.itemCount)?.textContent.replace(/\D/g, ""), 10);
    return count > 0 ? count : null;
  },

  hasMoreItems() {
    return Boolean(document.querySelector(this.selectors.moreButton)?.offsetParent);
  },

  // Načte zbytek výpisu Alzinou cestou ("24 dalších…") – filtry i řazení zůstanou jejich.
  // true = načteno vše, false = Alza další produkty nedodala nebo došel limit kliknutí
  async loadAllItems() {
    if (!(await this.goToFirstPage())) return false;
    for (let step = 0; step < this.maxLoadSteps; step++) {
      if (!this.state.enabled) return false; // Vypnuto v nastavení během načítání
      const loaded = this.getListItems().length;
      const total = this.getTotalCount();
      if ((total && loaded >= total) || !this.hasMoreItems()) return true;

      document.querySelector(this.selectors.moreButton).click();
      if (!(await this.waitFor(() => this.getListItems().length > loaded))) return false;
      this.updateToolbar();
      await new Promise((resolve) => setTimeout(resolve, this.loadStepDelayMs));
    }
    // Dávka je načtená a výpis pokračuje – to není výpadek, další dávku přidá „Načíst dalších…“
    return this.hasMoreItems() ? "limit" : true;
  },

  // První načtená stránka výpisu: "#f&…&pg=6" (Alza načítá přes AJAX), jinak "…-p6.htm"; "pg=1-3" = 1
  getFirstLoadedPage() {
    const { hash, pathname } = window.location;
    const match = hash.match(/[#&]pg=(\d+)/) || pathname.match(/-p(\d+)\.htm$/i);
    return match ? parseInt(match[1], 10) : 1;
  },

  // "24 dalších…" přidává jen stránky za aktuální – z jiné než první stránky se nejdřív vrátit na první
  // (odkaz "1" pod výpisem, Alza ho načte bez přenačtení stránky)
  async goToFirstPage() {
    if (this.getFirstLoadedPage() <= 1) return true;
    const link = [...document.querySelectorAll(this.selectors.pageLink)].find((a) => a.textContent.trim() === "1");
    const first = this.getListItems()[0];
    if (!link || !first) return false;
    link.click();
    return this.waitFor(() => !first.isConnected && this.getListItems().length > 0);
  },

  waitFor(condition) {
    const start = Date.now();
    return new Promise((resolve) => {
      const check = () => {
        if (condition()) resolve(true);
        else if (Date.now() - start > this.loadStepTimeoutMs) resolve(false);
        else setTimeout(check, 100);
      };
      check();
    });
  },

  // Načte celý výpis pro řazení i filtr; false = už se načítá (nebo vypnuto)
  async loadAll() {
    const { load } = this.state;
    if (load.loading) return false;
    load.loading = true;
    load.failed = false;
    this.updateToolbar();
    try {
      load.failed = (await this.loadAllItems()) === false; // "limit" = načtená dávka velkého výpisu, ne chyba
    } catch (error) {
      console.error("AllyZap – načtení výpisu:", error);
      load.failed = true;
    }
    load.loading = false;
    return this.state.enabled;
  },

  async startSort() {
    if (!(await this.loadAll())) return;
    const { sort } = this.state;
    sort.active = true;
    sort.anchor = this.getListItems()[0] || null;
    this.update();
    this.state.toolbar?.scrollIntoView({ block: "start", behavior: "smooth" });
  },

  cancelSort() {
    Object.assign(this.state.sort, { active: false, anchor: null });
    this.state.load.failed = false;
    this.clearSortOrder();
    this.updateToolbar();
  },

  // "Načíst dalších N" – další dávka velkého výpisu, po výpadku načítání nebo po Alzině výměně výpisu
  async loadRest() {
    if (!(await this.loadAll())) return;
    // Návrat na první stránku výpis vymění – řazení se musí navázat na nový
    if (this.state.sort.active) this.state.sort.anchor = this.getListItems()[0] || null;
    this.update();
  },

  isFilterActive() {
    const { filter } = this.state;
    return this.state.discountEnabled && (filter.min > 0 || filter.types.length > 0 || filter.bulk || filter.watched);
  },

  // Změna filtru slev – zapnutí filtru načte celý výpis, ať vybírá ze všech produktů. Další změny už nenačítají
  async setFilter(change) {
    const wasActive = this.isFilterActive();
    Object.assign(this.state.filter, change);
    this.update();
    if (!wasActive && this.isFilterActive()) await this.autoLoadForFilter();
  },

  // Výpis, který filtr slev smí načíst celý sám: počet známe a vejde se do jedné dávky. Kategorie s desetitisíci
  // produktů se nenačítá – filtr projde načtené, dál tlačítkem „Načíst dalších…“ nebo zúžením filtry Alzy
  isSmallListing() {
    const total = this.getTotalCount();
    return Boolean(total) && total <= this.autoLoadMaxItems;
  },

  // Načte celý malý výpis pro filtr slev – po zapnutí filtru a po výměně výpisu Alzou (zúžení jejími filtry).
  // autoAnchor = první produkt výpisu, pro který už se to zkusilo (jeden pokus na výpis)
  async autoLoadForFilter() {
    const { load } = this.state;
    if (load.loading || !this.isFilterActive()) return;
    load.autoAnchor = this.getListItems()[0] || null;
    if (!this.isSmallListing() || !(this.hasMoreItems() || this.getFirstLoadedPage() > 1)) return;
    if (!(await this.loadAll())) return;
    load.autoAnchor = this.getListItems()[0] || null; // Návrat na první stránku výpis vyměnil
    if (this.state.sort.active) this.state.sort.anchor = load.autoAnchor;
    this.update();
  },

  // Kolik produktů přidá další dávka načítání: maxLoadSteps × počet z "24 dalších…", nejvýš zbytek výpisu
  getNextBatchSize() {
    const perStep = parseInt(document.querySelector(this.selectors.moreButton)?.textContent.replace(/\D/g, ""), 10) || this.defaultPageSize;
    const batch = this.maxLoadSteps * perStep;
    const total = this.getTotalCount();
    return total ? Math.max(0, Math.min(batch, total - this.getListItems().length)) : batch;
  },

  clearFilter() {
    document.querySelectorAll(`[${this.filteredAttribute}]`).forEach((item) => item.removeAttribute(this.filteredAttribute));
  },

  // Zaškrtávátko „Typ ceny“ přidá / ubere typ (pořadí podle AlzaCore.listingPriceTypes)
  setPriceType(type, on) {
    const selected = new Set(this.state.filter.types);
    if (on) selected.add(type);
    else selected.delete(type);
    return this.setFilter({ types: AlzaCore.listingPriceTypes.filter((name) => selected.has(name)) });
  },

  // Třídy prvku jako pole (className – iterovatelný classList nemusí být všude)
  getClassNames(element) {
    return String(element?.className || "").split(/\s+/).filter(Boolean);
  },

  // Typy ceny dlaždice podle tříd cenového boxu a kupónů pod názvem (AlzaCore.getListingPriceTypes). Průchod běží
  // při každé dávce změn DOM – typy se přepočítají jen při změně tříd
  getItemPriceTypes(item) {
    const classes = this.getClassNames(item.querySelector(this.selectors.box));
    const coupons = [...item.querySelectorAll(this.selectors.coupon)]
      .map((coupon) => this.getClassNames(coupon).find((name) => name.startsWith("coupon-block--"))?.slice("coupon-block--".length))
      .filter(Boolean);
    const signature = `${classes.join(" ")}|${coupons.join(" ")}`;
    const cached = this.state.itemTypes.get(item);
    if (cached?.signature === signature) return cached.types;
    const types = AlzaCore.getListingPriceTypes(classes, coupons);
    this.state.itemTypes.set(item, { signature, types });
    return types;
  },

  // „Cenová bomba -10 %“: Super cena a Cenová bomba ukazují jen „Ušetříte 7 300,-“ – procento z toho doplní do
  // nadpisu boxu, jako Alza píše „Benefit Sleva -1 %“. Box s AlzaPlus+ má pod cenou „Bez členství“, ne úsporu
  updateSavePercent(item) {
    const current = item.querySelector(`.${this.savePercentClass}`);
    const box = item.querySelector(".ads-pb--price-bomb, .ads-pb--super-price");
    const header = box && !box.classList.contains("ads-pb--alza-plus") ? box.querySelector(".ads-pb__header") : null;
    const savedElement = header
      ? [...box.querySelectorAll(".ads-pb__original-price")].find((element) => !element.classList.contains("ads-pb__original-price--strike"))
      : null;
    const saved = savedElement ? AlzaCore.parsePrice(savedElement.textContent) : NaN;
    const price = savedElement ? this.getPrice(box, ".ads-pb__price-value") : null;
    const percent = AlzaCore.getSavePercent(price, saved);
    if (percent === null) {
      current?.remove();
      return;
    }
    const { domainKey } = this.state;
    const text = ` ${this.translate("savePercent", percent)}`;
    const title = this.translate("savePercentHint", AlzaCore.formatPrice(saved, domainKey), AlzaCore.formatPrice(price + saved, domainKey));
    // Do textu nadpisu (<span>Cenová bomba</span>) – nadpis je flex, samostatná položka by ztratila mezeru před „-10 %“
    const target = [...header.children].find((child) => child.tagName === "SPAN" && child !== current) || header;
    if (current?.parentElement === target && current.textContent === text && current.title === title) return;
    current?.remove();
    const element = document.createElement("span");
    element.className = this.savePercentClass;
    element.textContent = text;
    element.title = title;
    target.appendChild(element);
  },

  removeSavePercents() {
    document.querySelectorAll(`.${this.savePercentClass}`).forEach((element) => element.remove());
  },

  // Klíč produktu (doména + číslo) z odkazu v boxu – stejně jako ukládání z procházení (browsing.js)
  getItemProductKey(item) {
    const href = item.querySelector(this.selectors.name)?.getAttribute("href");
    if (!href) return null;
    // Klíč se z odkazu počítá jednou (new URL, regulární výrazy) – filtr ho chce v každém průchodu pro každý box.
    // Znovu jen při změně odkazu (Alza box přepíše jiným produktem)
    const cached = this.state.productKeys.get(item);
    if (cached?.href === href) return cached.key;
    // Nečitelný odkaz nebo odkaz mimo Alzu → bez klíče (AlzaCore.getTileProductUrl – stejně jako browsing.js)
    const key = AlzaCore.getTileProductUrl(href, window.location.origin)?.key || null;
    this.state.productKeys.set(item, { href, key });
    return key;
  },

  // Historie zapsaná za běhu stránky (prohlížení výpisu, detail, kontrola na pozadí) – načtené produkty
  // dostanou novou obvyklou cenu hned, ne až po obnovení stránky
  applyHistoryChanges(changes) {
    const prefix = AlzaCore.storagePrefixes.history;
    const lang = this.state.domainKey ? AlzaCore.domains[this.state.domainKey]?.lang : null;
    let changed = false;
    for (const [storageKey, change] of Object.entries(changes)) {
      if (!storageKey.startsWith(prefix)) continue;
      const key = storageKey.slice(prefix.length);
      if (!this.state.histories.has(key) || !lang) continue;
      const raw = change.newValue;
      this.state.histories.set(key, raw ? AlzaCore.getPriceChangeHistory(AlzaCore.normalizeHistory(raw, lang)) : null);
      changed = true;
    }
    if (changed) this.scheduleUpdate();
  },

  // Historie produktů výpisu pro obvyklou cenu – jedním čtením, jen ty, které ještě nejsou načtené
  async loadHistories(keys) {
    const missing = keys.filter((key) => key && !this.state.histories.has(key));
    if (missing.length === 0) return;
    missing.forEach((key) => this.state.histories.set(key, null));
    const prefix = AlzaCore.storagePrefixes.history;
    let data;
    try {
      data = await chrome.storage.local.get(missing.map((key) => `${prefix}${key}`));
    } catch (error) {
      // Čtení selhalo – příští průchod to zkusí znovu (null by jinak znamenal „historie není“ natrvalo)
      missing.forEach((key) => this.state.histories.delete(key));
      throw error;
    }
    const lang = AlzaCore.domains[this.state.domainKey].lang;
    missing.forEach((key) => {
      const raw = data[`${prefix}${key}`];
      if (raw) this.state.histories.set(key, AlzaCore.getPriceChangeHistory(AlzaCore.normalizeHistory(raw, lang)));
    });
    this.scheduleUpdate();
  },

  // Sleva produktu pro filtr: { discount, quantity } – přepočítá se jen při změně cen v boxu nebo po dočtení
  // historie (průchod běží při každé dávce změn DOM, výpis může mít tisíce produktů). Dlaždice s množstevní
  // slevou („od 76,-“ = cena kusu v nejvyšším stupni) slevu nemá – jako browsing.js ji nezapisuje
  getItemDiscount(item, key) {
    const { quantity, prices } = this.getItemPrices(item);
    const signature = quantity ? "quantity" : JSON.stringify(prices);
    const history = this.state.histories.get(key) || null;
    const cached = this.state.discounts.get(item);
    if (cached?.signature === signature && cached.history === history) return cached;
    const discount = quantity ? null : AlzaCore.getListingDiscount(AlzaCore.toPriceMap(AlzaCore.getListingFilterPrices(item, prices)), history || []);
    const result = { signature, history, discount, quantity };
    this.state.discounts.set(item, result);
    return result;
  },

  // Skryje produkty, které filtru nevyhovují (jen atribut – DOM Alzy zůstává); { shown, total } | null
  applyFilter() {
    // Počty typů ceny i bez zapnutého filtru – zaškrtávátka „Typ ceny“ ukazují jen typy, které výpis má
    const items = this.state.discountEnabled ? this.getListItems() : [];
    const typeCounts = {};
    const itemTypes = items.map((item) => {
      const types = this.getItemPriceTypes(item);
      if (!item.hasAttribute(this.memoryHiddenAttribute)) types.forEach((type) => (typeCounts[type] = (typeCounts[type] || 0) + 1));
      return types;
    });
    this.state.typeCounts = typeCounts;
    if (!this.isFilterActive()) {
      this.clearFilter();
      this.state.filterCounts = null;
      return;
    }
    const { min, types, bulk, watched } = this.state.filter;
    const keys = items.map((item) => this.getItemProductKey(item));
    this.loadHistories(keys).catch((error) => console.error("AllyZap – historie pro filtr slev:", error));
    let shown = 0;
    let total = 0;
    items.forEach((item, index) => {
      const { discount, quantity } = this.getItemDiscount(item, keys[index]);
      // Slevu vyžaduje jen „Sleva aspoň X %“; z typů ceny stačí kterýkoli zaškrtnutý
      const discountOk = min === 0 || (Boolean(discount) && discount.percent >= min);
      const typeOk = types.length === 0 || itemTypes[index].some((type) => types.includes(type));
      const matches = discountOk && typeOk && (!bulk || quantity) && (!watched || item.hasAttribute(this.watchedAttribute));
      // Produkt skrytý uživatelem se do „Vyhovuje X z Y“ nepočítá – atribut filtru ale dostane taky, ať ho
      // „Zobrazit skryté“ neukáže, když filtru nevyhovuje
      if (!item.hasAttribute(this.memoryHiddenAttribute)) {
        total++;
        if (matches) shown++;
      }
      if (item.hasAttribute(this.filteredAttribute) === matches) item.toggleAttribute(this.filteredAttribute, !matches);
    });
    this.state.filterCounts = { shown, total };
  },

  clearSortOrder() {
    const container = document.querySelector(this.selectors.container);
    [...(container?.children || [])].forEach((child) => child.style.removeProperty("order"));
  },

  // Pořadí přes CSS order (kontejner je flex): produkty, které jde koupit, před nedostupnými; v nich
  // nejčastější jednotka (Kč/ks) první, další jednotky za ní, bez ceny za jednotku na konec; ostatní
  // obsah kontejneru (bannery…) za produkty
  applySort() {
    const container = document.querySelector(this.selectors.container);
    if (!container) return;
    const items = this.getListItems().map((item, index) => ({
      item,
      index,
      key: this.state.rendered.get(item)?.sortKey,
      unavailable: !item.classList.contains(this.availableClass),
    }));

    const counts = new Map();
    items.forEach(({ key }) => key && counts.set(key.suffix, (counts.get(key.suffix) || 0) + 1));
    const unitRank = new Map([...counts].sort((a, b) => b[1] - a[1]).map(([suffix], rank) => [suffix, rank]));
    const rankOf = (key) => (key ? unitRank.get(key.suffix) : Infinity);

    items.sort((a, b) =>
      a.unavailable - b.unavailable || rankOf(a.key) - rankOf(b.key) || (a.key?.value ?? 0) - (b.key?.value ?? 0) || a.index - b.index
    );
    const order = new Map(items.map(({ item }, position) => [item, String(position + 1)]));
    [...container.children].forEach((child) => {
      const value = order.get(child) || String(items.length + 1);
      if (child.style.order !== value) child.style.order = value;
    });
  },

  createToolbar() {
    const toolbar = document.createElement("div");
    toolbar.className = "alza-price-tracker-toolbar alza-price-tracker-unit-toolbar";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "alza-price-tracker-toolbar-chip alza-price-tracker-unit-toolbar-sort";
    button.addEventListener("click", () => (this.state.sort.active ? this.cancelSort() : this.startSort()));
    const status = document.createElement("span");
    status.className = "alza-price-tracker-unit-toolbar-status";
    const more = document.createElement("button");
    more.type = "button";
    more.className = "alza-price-tracker-toolbar-chip alza-price-tracker-unit-toolbar-more";
    more.addEventListener("click", () => this.loadRest());

    // Filtr slev: „Sleva [vše | aspoň X %]“, zaškrtávátka a „Typ ceny“
    const discount = document.createElement("span");
    discount.className = "alza-price-tracker-unit-toolbar-discount";
    const label = document.createElement("label");
    label.className = "alza-price-tracker-toolbar-sort";
    const labelText = document.createElement("span");
    const select = document.createElement("select");
    this.discountSteps.forEach((step) => {
      const option = document.createElement("option");
      option.value = String(step);
      select.appendChild(option);
    });
    select.addEventListener("change", () => this.setFilter({ min: Number(select.value) }));
    label.append(labelText, select);
    // „S množstevní slevou“, „Jen hlídané“ a typy ceny jako zaškrtávátka filtrů Alzy (čtvereček 18 px), ne tlačítka
    const createCheck = (className, onChange) => {
      const check = document.createElement("label");
      check.className = `alza-price-tracker-check ${className}`;
      const input = document.createElement("input");
      input.type = "checkbox";
      input.addEventListener("change", () => onChange(input.checked));
      check.append(input, document.createElement("span"));
      return check;
    };
    const flag = (key) => createCheck(`alza-price-tracker-unit-toolbar-${key}`, (checked) => this.setFilter({ [key]: checked }));
    // „Typ ceny“: nadpis a zaškrtávátko pro každý typ s počtem produktů výpisu (updateToolbar ukáže jen typy výpisu)
    const types = document.createElement("span");
    types.className = "alza-price-tracker-unit-toolbar-types";
    const typesName = document.createElement("span");
    typesName.className = "alza-price-tracker-unit-toolbar-types-name";
    types.appendChild(typesName);
    AlzaCore.listingPriceTypes.forEach((type) => {
      const check = createCheck(`alza-price-tracker-price-type alza-price-tracker-price-type-${type}`, (checked) => this.setPriceType(type, checked));
      const count = document.createElement("span");
      count.className = "alza-price-tracker-price-type-count";
      check.appendChild(count);
      types.appendChild(check);
    });
    discount.append(label, flag("bulk"), flag("watched"), types);

    toolbar.append(AlzaCore.createToolbarLogo(document), button, discount, status, more);
    // Odkazy na prvky – při umístění do Alzy (záložka řazení, levý panel) nejsou v liště
    this.state.ui = { button, discount, status, more };
    return toolbar;
  },

  // Pryč s naším ovládáním (lišta, záložka, blok v panelu) a zhasnutá záložka Alzy zpět
  removeControls() {
    this.state.toolbar?.remove();
    this.state.sortTab?.remove();
    this.state.filterBlock?.remove();
    // Pokud si Alza mezitím neaktivovala jinou záložku (po staré instanci skriptu mohl atribut zůstat déle)
    const otherActive = document.querySelector(".js-sort-item.sorting__item-link--active");
    document.querySelectorAll("[data-alza-price-tracker-active]").forEach((link) => {
      if (!otherActive) link.classList.add("sorting__item-link--active");
      link.removeAttribute("data-alza-price-tracker-active");
    });
  },

  // Ovládání na místech Alzy: řazení jako další záložka řazení, filtry slev, stav a „Načíst zbývající“ jako blok
  // „AllyZap“ na začátku levého panelu filtrů. Bez záložek nebo panelu (jiný typ výpisu) zůstane lišta.
  // true = umístěno do Alzy
  mountInAlza(sorting, unitAvailable) {
    const wrapper = sorting.querySelector(".sorting__wrapper");
    const panel = document.querySelector(".js-basic-filters");
    if (!wrapper || !panel) return false;
    const { button, discount, status, more } = this.state.ui;

    if (!this.state.sortTab) {
      this.state.sortTab = document.createElement("li");
      this.state.sortTab.className = "sorting__item alza-price-tracker-sort-tab";
    }
    const tab = this.state.sortTab;
    button.classList.add("sorting__item-link");
    if (button.parentElement !== tab) tab.appendChild(button);
    if (unitAvailable && tab.parentElement !== wrapper) wrapper.appendChild(tab);
    if (!unitAvailable) tab.remove();
    // Během našeho řazení je aktivní naše záložka, Alzina se jen zhasne; po zrušení se vrátí – pokud si mezitím
    // Alza neaktivovala jinou (klik na její záložku ukončí naše řazení)
    if (this.state.sort.active) {
      wrapper.querySelectorAll(".js-sort-item.sorting__item-link--active").forEach((link) => {
        link.classList.remove("sorting__item-link--active");
        link.setAttribute("data-alza-price-tracker-active", "");
      });
    } else {
      const otherActive = wrapper.querySelector(".js-sort-item.sorting__item-link--active");
      wrapper.querySelectorAll("[data-alza-price-tracker-active]").forEach((link) => {
        if (!otherActive) link.classList.add("sorting__item-link--active");
        link.removeAttribute("data-alza-price-tracker-active");
      });
    }
    button.classList.toggle("sorting__item-link--active", this.state.sort.active);

    if (!this.state.filterBlock) {
      const block = document.createElement("div");
      block.className = "basic-filter alza-price-tracker-filter-block";
      const name = document.createElement("div");
      name.className = "name alza-price-tracker-filter-block-name";
      name.append(AlzaCore.createToolbarLogo(document));
      block.append(name);
      this.state.filterBlock = block;
    }
    const block = this.state.filterBlock;
    [discount, status, more].forEach((element) => element.parentElement !== block && block.appendChild(element));
    // Blok nese i stav řazení a „Načíst dalších N“ – s vypnutým filtrem slev se skrývá jen prvek filtru (discount),
    // blok až když nemá co ukázat (isFilterBlockVisible)
    block.classList.toggle("alza-price-tracker-hidden", !this.isFilterBlockVisible());
    if (block.parentElement !== panel || panel.firstElementChild !== block) panel.prepend(block);
    this.state.toolbar?.remove();
    return true;
  },

  // Blok „AllyZap“ v levém panelu má co ukázat: filtr slev (volba zapnutá), nebo stav našeho řazení a načítání
  // („Načítám produkty…“, „Seřazeno 504 z 3000“, „Načíst dalších N“) – ten musí být vidět i s vypnutým filtrem slev
  isFilterBlockVisible() {
    const { discountEnabled, sort, load } = this.state;
    return Boolean(discountEnabled || sort.active || load.loading);
  },

  // Výpis je načtený celý: Alza další produkty nenabízí („24 dalších…“), nebo je načtený celý známý počet položek.
  // total = null: stránka počet neukazuje – pak rozhoduje jen pokračování výpisu (dřív se bral jako úplný vždy)
  isListingComplete(loaded, total, hasMore) {
    return !hasMore || (total !== null && loaded >= total);
  },

  // Stav v liště jako [[klíč textu, …parametry]]. Bez známého počtu položek (total = null) a s pokračováním výpisu
  // texty neříkají „Seřazeno N produktů“ / „Vyhovuje 2 z 24“, ale že jde jen o načtenou část.
  // hidden = kolik z načtených skryl uživatel (paměť prohlížení) – do „Seřazeno N“ se nepočítají (úplnost výpisu
  // se dál posuzuje podle všech načtených); noEnergy = kolik seřazených nemá údaj o spotřebě (řazení „S provozem“
  // je řadí na konec, bez upozornění by vypadaly jako nejdražší)
  getStatusParts({ loading, failed, active, filterActive, counts, loaded, total, hasMore, small, energyListing, hidden = 0, noEnergy = 0 }) {
    const known = total !== null;
    if (loading) return [known ? ["sortLoading", loaded, total] : ["sortLoadingUnknown", loaded]];
    const complete = this.isListingComplete(loaded, total, hasMore);
    const sorted = Math.max(0, loaded - hidden);
    const parts = [];
    if (active && failed) parts.push(known ? ["sortLoadFailed", sorted, total] : ["sortLoadFailedUnknown", sorted]);
    else if (active && complete) parts.push([energyListing ? "sortDoneEnergy" : "sortDone", sorted]);
    else if (active) parts.push(known ? ["sortPartial", sorted, total] : ["sortPartialUnknown", sorted]);
    if (active && energyListing && noEnergy > 0) parts.push(["sortNoEnergy", noEnergy]);
    if (filterActive && counts) {
      if (complete) parts.push(["filterStatus", counts.shown, counts.total]);
      else parts.push(known ? ["filterPartial", counts.shown, counts.total, total] : ["filterPartialUnknown", counts.shown, counts.total]);
      if (!complete && !small) parts.push(["filterNarrow"]);
    }
    return parts;
  },

  // Lišta pod záložkami řazení; Alza je může překreslit, pak se vloží znovu
  updateToolbar() {
    const sorting = document.querySelector(this.selectors.sorting);
    if (!sorting || !document.querySelector(this.selectors.container)) return;
    // Řazení podle ceny za jednotku jen ve výpisech, kde ji ukazuje Alza nebo my (cena za parametr); bez něj
    // a bez filtru slev lišta není
    const alzaUnit = this.state.unitPriceOn && Boolean(document.querySelector(`${this.selectors.item} ${this.selectors.unitPrice}`));
    const unitAvailable = this.state.unitEnabled && (alzaUnit || Boolean(document.querySelector(`${this.selectors.item} .${this.parameterClass}`)));
    if (!unitAvailable && !this.state.discountEnabled) {
      this.removeControls();
      return;
    }
    // Výpis jen s cenou provozu (lednice, pračky…): záložka a texty mluví o ceně včetně provozu, ne o ceně za jednotku
    const otherUnits = `${this.selectors.item} .${this.parameterClass}:not(.${this.parameterClass}--energy)`;
    const energyListing = unitAvailable && !alzaUnit && !document.querySelector(otherUnits);
    const sortText = (name) => (energyListing ? `${name}Energy` : name);
    if (!this.state.toolbar) this.state.toolbar = this.createToolbar();
    const toolbar = this.state.toolbar;
    // Přednostně na místa Alzy (záložka řazení, levý panel), jinak lišta pod záložkami
    const inAlza = this.mountInAlza(sorting, unitAvailable);
    if (!inAlza && toolbar.previousElementSibling !== sorting) sorting.after(toolbar);
    if (!inAlza && this.state.ui.button.parentElement !== toolbar) {
      // Zpět do lišty (výpis bez panelu filtrů) – tlačítko a filtry na původní místa
      const { button, discount, status, more } = this.state.ui;
      button.classList.remove("sorting__item-link", "sorting__item-link--active");
      toolbar.append(button, discount, status, more);
      this.state.sortTab?.remove();
      this.state.filterBlock?.remove();
    }
    // Záložka má vzhled záložek Alzy, v liště je to chip
    this.state.ui.button.classList.toggle("alza-price-tracker-toolbar-chip", !inAlza);

    const { loading, failed } = this.state.load;
    const { active } = this.state.sort;
    const filterActive = this.isFilterActive();
    const hasMore = this.hasMoreItems();
    const { button, discount, status, more } = this.state.ui;

    button.classList.toggle("alza-price-tracker-hidden", !unitAvailable);
    discount.classList.toggle("alza-price-tracker-hidden", !this.state.discountEnabled);

    const items = this.getListItems();
    // Stav řazení mluví jen o produktech, které uživatel neskryl
    const sorted = active ? items.filter((item) => !item.hasAttribute(this.memoryHiddenAttribute)) : items;
    const parts = this.getStatusParts({
      loading,
      failed,
      active,
      filterActive,
      counts: this.state.filterCounts,
      loaded: items.length,
      total: this.getTotalCount(),
      hasMore,
      small: this.isSmallListing(),
      energyListing,
      hidden: items.length - sorted.length,
      // Bez klíče řazení = bez ceny včetně provozu (spotřeba není v popisku ani v mezipaměti)
      noEnergy: active && energyListing ? sorted.filter((item) => !this.state.rendered.get(item)?.sortKey).length : 0,
    });

    // V záložkách Alzy název jako jejich záložky (opětovný klik řazení zruší), v liště tlačítko Seřadit / Zrušit
    // V záložce naše ikona (logo přes CSS) místo ikony řazení
    if (inAlza) button.querySelector(".alza-price-tracker-icon")?.remove();
    this.setText(button, this.translate(inAlza ? sortText("sortTab") : active ? "sortCancel" : sortText("sortStart")), inAlza ? null : "sort");
    if (inAlza && !button.querySelector(".alza-price-tracker-sort-tab-icon")) {
      const icon = document.createElement("span");
      icon.className = "alza-price-tracker-sort-tab-icon";
      icon.setAttribute("aria-hidden", "true");
      button.prepend(icon);
    }
    if (!inAlza) button.querySelector(".alza-price-tracker-sort-tab-icon")?.remove();
    button.title = inAlza ? this.translate(sortText(active ? "sortTabActiveHint" : "sortStartHint")) : active ? "" : this.translate(sortText("sortStartHint"));
    button.disabled = loading;
    button.classList.toggle("alza-price-tracker-toolbar-chip--active", active);

    const label = discount.querySelector("label");
    const [labelText, select] = label.children;
    this.setText(labelText, this.translate("discountLabel"));
    [...select.options].forEach((option) => {
      const step = Number(option.value);
      this.setText(option, step === 0 ? this.translate("discountAll") : this.translate("discountMin", step));
    });
    if (select.value !== String(this.state.filter.min)) select.value = String(this.state.filter.min);
    // Nápověda na popisku (má naši třídu) – kartu tooltipu (price-card.js) pak ukáže popisek i rozbalovací seznam
    label.title = this.translate("discountHint");
    select.disabled = loading;
    [["bulk", "bulkOnly"], ["watched", "watchedOnly"]].forEach(([key, text]) => {
      const check = discount.querySelector(`.alza-price-tracker-unit-toolbar-${key}`);
      const input = check.querySelector("input");
      this.setText(check.querySelector("span"), this.translate(text));
      check.title = this.translate(`${text}Hint`);
      input.disabled = loading;
      if (input.checked !== this.state.filter[key]) input.checked = this.state.filter[key];
    });
    this.updatePriceTypeChecks(discount, loading);

    this.updateStatus(status, parts);
    this.setText(more, this.translate("sortLoadRest", this.getNextBatchSize()));
    more.classList.toggle("alza-price-tracker-hidden", !(active || filterActive) || loading || !hasMore);
  },

  // Stav řazení a filtru: výsledek jako text („Vyhovuje 2 z 24 načtených“), vysvětlení (kolik má výpis, zúžení
  // filtry Alzy) v ikonce (i) s nápovědou – dlouhý text v úzkém panelu filtrů nešel číst. Počty s oddělovačem tisíců
  updateStatus(status, parts) {
    const { locale } = AlzaCore.domains[this.state.domainKey] || {};
    const format = (value) => (typeof value === "number" ? value.toLocaleString(locale) : value);
    const texts = [];
    const hints = [];
    parts.forEach(([key, ...params]) => {
      const values = params.map(format);
      if (this.statusHints[key] === null) hints.push(this.translate(key, ...values));
      else {
        texts.push(this.translate(key, ...values));
        if (this.statusHints[key]) hints.push(this.translate(this.statusHints[key], ...values));
      }
    });
    if (!status.firstElementChild) {
      const info = document.createElement("span");
      info.className = "alza-price-tracker-status-info";
      info.textContent = "i";
      info.tabIndex = 0;
      info.setAttribute("role", "img");
      status.append(document.createElement("span"), info);
    }
    const [label, info] = status.children;
    const hint = hints.join(" ");
    this.setText(label, texts.join(" · "));
    if (info.title !== hint) {
      info.title = hint;
      info.setAttribute("aria-label", hint);
    }
    info.classList.toggle("alza-price-tracker-hidden", !hint);
  },

  // Zaškrtávátka „Typ ceny“: jen typy, které výpis má (počet v závorce), a zaškrtnuté i bez produktů – ať jdou
  // odškrtnout. Bez jediného typu celá sekce skrytá
  updatePriceTypeChecks(discount, loading) {
    const section = discount.querySelector(".alza-price-tracker-unit-toolbar-types");
    const { types } = this.state.filter;
    let visible = 0;
    AlzaCore.listingPriceTypes.forEach((type) => {
      const check = section.querySelector(`.alza-price-tracker-price-type-${type}`);
      const count = this.state.typeCounts[type] || 0;
      const checked = types.includes(type);
      const shown = count > 0 || checked;
      check.classList.toggle("alza-price-tracker-hidden", !shown);
      if (!shown) return;
      visible++;
      const input = check.querySelector("input");
      this.setText(check.querySelector("span"), this.translate(`priceType_${type}`));
      this.setText(check.querySelector(".alza-price-tracker-price-type-count"), `(${count})`);
      check.title = this.translate(`priceTypeHint_${type}`);
      input.disabled = loading;
      if (input.checked !== checked) input.checked = checked;
    });
    const name = section.querySelector(".alza-price-tracker-unit-toolbar-types-name");
    this.setText(name, this.translate("priceTypes"));
    name.title = this.translate("priceTypesHint");
    section.classList.toggle("alza-price-tracker-hidden", visible === 0);
  },

  // Televize a monitory ve výpisu, u kterých spotřebu neznáme (dlaždice ji nemá, mezipaměť taky ne): [{ item, key, url }].
  // Bez produktů, které uživatel skryl. Rozbor názvu a popisku (regulární výrazy, new URL) se pro dlaždici dělá
  // jednou – znovu až když jí Alza změní odkaz nebo text; průchod běží při každé dávce změn DOM
  getEnergyCandidates() {
    const cache = this.state.energyCandidates;
    return this.getListItems()
      .map((item) => {
        if (item.hasAttribute(this.memoryHiddenAttribute)) return null;
        const link = item.querySelector(this.selectors.name);
        const href = link?.getAttribute("href");
        if (!href) return null;
        const text = `${link.textContent}\n${item.querySelector(this.selectors.description)?.textContent || ""}`;
        let known = cache.get(item);
        if (known?.href !== href || known.text !== text) {
          const name = this.getText(item, this.selectors.name);
          const description = this.getText(item, this.selectors.description);
          const isCandidate = AlzaCore.isEnergyCandidate(name, description) && !AlzaCore.getListingEnergy(description) && !AlzaCore.getListingParameter(name, description);
          // Adresa produktu bez parametrů; nečitelný odkaz nebo odkaz mimo Alzu kandidát není
          const url = isCandidate ? AlzaCore.getTileProductUrl(href, window.location.origin)?.url || null : null;
          known = { href, text, candidate: Boolean(url), url };
          cache.set(item, known);
        }
        if (!known.candidate) return null;
        const key = this.getItemProductKey(item);
        if (!key || AlzaCore.getCachedEnergy(this.state.energyCache, key)) return null;
        return { item, key, url: known.url };
      })
      .filter(Boolean);
  },

  energyFetchMax: 48, // Stránek produktů na jedno kliknutí
  energyFetchDelayMs: 400, // Rozestup před každým dalším požadavkem (i po chybě) – Alza nedostane dávku najednou
  energyFetchMaxErrors: 3, // Tolik nepovedených stránek za sebou (chyba serveru, sítě, není detail produktu) běh ukončí
  energyFetchPauseMs: 5 * 60 * 1000, // Po odmítnutí Alzou (403 / 429) je tlačítko tak dlouho vypnuté

  // Nad výpisem: „Televize a monitory mají spotřebu jen na stránce produktu“ + Spočítat provoz (s volbou energyCost)
  updateEnergyFetchBar() {
    const job = this.state.energyFetch;
    const container = document.querySelector(this.selectors.container);
    // Alza výpis vyměnila (filtr, jiná kategorie) – výsledek minulého běhu k novému výpisu nepatří
    if (!job.loading && job.anchor?.isConnected === false) Object.assign(job, { done: 0, total: 0, failed: false, anchor: null });
    const candidates = this.state.energy.enabled && container ? this.getEnergyCandidates() : [];
    const hasResult = this.state.energy.enabled && (job.done > 0 || Boolean(job.failed));
    // Bez výpisu (#boxes) není lištu kam dát; bez kandidátů a bez výsledku běhu není co říct
    if (!container || !(job.loading || candidates.length > 0 || hasResult)) {
      job.bar?.remove();
      job.bar = null;
      return;
    }
    if (!job.bar) {
      const bar = document.createElement("div");
      bar.className = "alza-price-tracker-listing-bar alza-price-tracker-energy-bar";
      const text = document.createElement("span");
      text.className = "alza-price-tracker-energy-bar-text";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "alza-price-tracker-memory-action";
      button.addEventListener("click", () => this.fetchEnergy().catch((error) => console.error("AllyZap – spotřeba televizí:", error)));
      bar.append(AlzaCore.createToolbarLogo(document), text, button);
      job.bar = bar;
    }
    const [, text, button] = job.bar.children;
    const paused = Date.now() < job.pausedUntil;
    const message = job.loading
      ? this.translate("energyFetchLoading", job.done, job.total)
      : job.failed === "refused" || paused // Pauza platí i pro další výpis (po výměně výpisu Alzou)
        ? [this.translate("energyFetchFailed", job.done), paused ? this.translate("energyFetchWait") : ""].filter(Boolean).join(". ")
        : job.failed
          ? this.translate("energyFetchErrors", job.done)
          : candidates.length > 0
            ? this.translate("energyFetchText", candidates.length)
            : this.translate("energyFetchDone", job.done);
    this.setText(text, message, "bolt");
    this.setText(button, this.translate("energyFetchButton", Math.min(candidates.length, this.energyFetchMax)));
    button.classList.toggle("alza-price-tracker-hidden", job.loading || paused || candidates.length === 0);
    const next = job.bar.nextElementSibling;
    if (job.bar.parentElement !== container.parentElement || !(next === container || next?.classList.contains("alza-price-tracker-listing-bar"))) container.before(job.bar);
  },

  // Stránky produktů (služba na pozadí, po jedné) → spotřeba do mezipaměti. Před každým požadavkem kromě prvního
  // rozestup; po odmítnutí Alzou (403 / 429) konec a tlačítko na pár minut vypnuté; po třech nepovedených stránkách
  // za sebou konec. „Bez údaje“ se ukládá jen u stránky, která je opravdu detail produktu – ověření nebo přihlášení
  // s HTTP 200 by jinak produkt na 60 dní vyřadilo.
  // Stránky produktů se neotevírají jedním „acquire“ na celý běh: služba na pozadí ho nabízí jen svému kódu
  // (acquireProductPages), zprávou fetchProductPage ho content script podržet neumí – v Chromu se tak offscreen
  // dokument otevře a zavře s každým požadavkem
  async fetchEnergy() {
    const job = this.state.energyFetch;
    if (job.loading || Date.now() < job.pausedUntil) return;
    const candidates = this.getEnergyCandidates().slice(0, this.energyFetchMax);
    if (candidates.length === 0) return;
    Object.assign(job, { loading: true, done: 0, total: candidates.length, failed: false, anchor: this.getListItems()[0] || null });
    this.updateEnergyFetchBar();
    const storageKey = AlzaCore.storageKeys.energy;
    let requests = 0;
    let errors = 0;
    try {
      for (const { key, url } of candidates) {
        // Vypnuto v nastavení nebo Alza výpis vyměnila – pro výpis, který už není vidět, se nestahuje
        if (!this.state.enabled || !this.state.energy.enabled || job.anchor?.isConnected === false) break;
        // Mezipaměť znovu z úložiště: spotřebu mohla mezitím uložit jiná záložka (stejný výpis, detail produktu)
        const { [storageKey]: stored } = await chrome.storage.local.get(storageKey);
        const cache = stored && typeof stored === "object" ? stored : {};
        if (AlzaCore.getCachedEnergy(cache, key)) {
          job.done++;
          this.updateEnergyFetchBar();
          continue;
        }
        if (requests++ > 0) await new Promise((resolve) => setTimeout(resolve, this.energyFetchDelayMs));
        const result = await chrome.runtime.sendMessage({ action: "fetchProductPage", url }).catch(() => null);
        if ([403, 429].includes(result?.status)) {
          job.failed = "refused";
          job.pausedUntil = Date.now() + this.energyFetchPauseMs;
          setTimeout(() => this.scheduleUpdate(), this.energyFetchPauseMs + 500); // Tlačítko zpět
          break;
        }
        if (!result?.ok || !result.isProduct) {
          if (++errors >= this.energyFetchMaxErrors) {
            job.failed = "errors";
            break;
          }
          continue;
        }
        errors = 0;
        const now = Date.now();
        const entry = result.energy ? { kwh: result.energy.kwh, per: result.energy.per, at: now } : { none: true, at: now };
        // Zápis po každé stránce (druhá záložka ho uvidí hned) a s ním pryč prošlé záznamy – mapa jinak jen roste
        const remove = AlzaCore.getExpiredEnergyKeys(cache, now).filter((expired) => expired !== key);
        await AlzaStore.run({ type: "patchMap", key: storageKey, set: { [key]: entry }, remove });
        job.done++;
        this.updateEnergyFetchBar();
      }
    } finally {
      job.loading = false;
      this.updateEnergyFetchBar();
    }
  },

  // Text prvku lišty jen při změně (lišta se překresluje často); icon = ikona před textem – vloží se jen když chybí
  setText(element, text, icon) {
    if (element.textContent !== text) element.textContent = text;
    if (icon && !element.querySelector(".alza-price-tracker-icon")) AlzaIcons.prepend(element, icon);
  },
};

AlzaUnitPrice.init().catch((error) => console.error("AllyZap – cena za jednotku:", error));
