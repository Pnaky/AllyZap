// Content script: spuštění AlzaPriceTracker – až po načtení všech jeho částí (content.js, content/*.js)
// Návštěva odkazem jiného partnera Alzy (?IDP=) – AllyZap pak svůj partnerský kód na téže Alze nějakou dobu nepřidá
AlzaExtra.recordPartnerVisit();

// Inicializace
AlzaPriceTracker.init();
window.AlzaPriceTracker = AlzaPriceTracker; // Pro debugging v konzoli (kontext rozšíření, ne stránky)
