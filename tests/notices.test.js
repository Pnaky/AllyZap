// Upozornění AllyZap dole vlevo (src/content/notices.js): souhrn po načtení cen seznamu, zlevněno / zdraženo v tomto kole,
// pozastavené ukládání s přihlášením a klik na prvek AllyZap v osiřelé stránce po aktualizaci rozšíření.
// Spuštění: node --test "tests/*.test.js"
const test = require("node:test");
const assert = require("node:assert/strict");
const { loadContent } = require("./load-content");

const plain = (value) => JSON.parse(JSON.stringify(value));

function setup() {
  const loaded = loadContent({ files: ["src/content/notices.js"] });
  const { tracker } = loaded;
  const shown = [];
  const hidden = [];
  tracker.showNotice = (spec) => shown.push(plain(spec));
  tracker.hideNotice = (id) => hidden.push(id);
  return { ...loaded, shown, hidden };
}

test("načítání cen: průběh, pak souhrn se zlevněnými a zdraženými produkty", () => {
  const { tracker, shown } = setup();
  tracker.showLoadingNotification(3, 0);
  assert.deepEqual([shown[0].title, shown[0].text, shown[0].progress], ["Aktualizace cen", "Načteno 0 z 3", 0]);
  // Nejnižší cena před uložením a po něm: 1 000 → 900 zlevnění, 500 → 550 zdražení, beze změny se nepočítá
  tracker.countLoadingChange({ original: 1000, oldLowestPrice: 1200, lastUpdated: 1 }, { original: 1000, special: 900 });
  tracker.countLoadingChange({ original: 500 }, { original: 550 });
  tracker.countLoadingChange({ original: 300 }, { original: 300 });
  tracker.countLoadingChange(null, { original: 300 }); // Nový produkt bez záznamu
  tracker.state.loading.itemsLoaded = 3;
  tracker.hideLoadingNotification();
  const done = shown.at(-1);
  assert.deepEqual([done.title, done.text, done.icon, done.tone], ["Ceny jsou aktuální", "Zkontrolováno 3 · zlevněno 1 · zdraženo 1", "check-circle", "ok"]);
  assert.equal(tracker.state.loading.isLoading, false);
  clearTimeout(tracker.state.loading.doneTimer);
});

test("načítání cen: nové kolo počítá změny od nuly, neúplné kolo ukáže počet načtených", () => {
  const { tracker, shown } = setup();
  tracker.showLoadingNotification(2, 0);
  tracker.countLoadingChange({ original: 100 }, { original: 90 });
  tracker.showLoadingNotification(4, 0); // Další seznam
  tracker.state.loading.itemsLoaded = 3;
  tracker.hideLoadingNotification();
  const done = shown.at(-1);
  assert.deepEqual([done.title, done.text, done.tone], ["Aktualizace cen dokončena", "Načteno 3 z 4", null]);
  clearTimeout(tracker.state.loading.doneTimer);
});

test("načítání cen: s pozastaveným ukládáním žádný souhrn – načítání jen zmizí", () => {
  const { tracker, shown, hidden } = setup();
  tracker.showLoadingNotification(2, 0);
  tracker.state.saveBlocked = "notifyProblemNotLogged";
  tracker.hideLoadingNotification();
  assert.equal(shown.length, 1);
  assert.deepEqual(hidden, ["loading"]);
  tracker.hideLoadingNotification(); // Druhé volání (konec dávky) nic neudělá
  assert.deepEqual(hidden, ["loading"]);
});

test("pozastavené ukládání: nepřihlášený má tlačítko na přihlášení Alzy, ceny bez DPH jen text", () => {
  const { tracker, shown, hidden, context } = setup();
  context.crypto = { randomUUID: () => "uuid-1" };
  tracker.blockSaving("notifyProblemNotLogged");
  tracker.blockSaving("notifyProblemWithoutVat"); // Už pozastaveno – druhé upozornění nevznikne
  assert.equal(shown.length, 1);
  assert.deepEqual(
    [shown[0].title, shown[0].text, shown[0].action.label, shown[0].action.href, shown[0].closable],
    ["Ukládání cen je pozastaveno", "Pro ukládání cen se přihlaste k účtu Alza.", "Přihlásit se", "https://www.alza.cz/external/login?inherit=false&state=uuid-1", true]
  );
  tracker.unblockSaving();
  assert.deepEqual(hidden, ["saveBlocked"]);
  tracker.blockSaving("notifyProblemWithoutVat");
  assert.deepEqual([shown[1].text, shown[1].action], ["Ceny se zobrazují bez DPH. Přepněte zobrazení na ceny s DPH.", null]);
});

test("texty upozornění ve všech 4 jazycích", () => {
  const { tracker } = setup();
  const keys = Object.keys(tracker.translations.cz).filter((key) => key.startsWith("notice"));
  assert.ok(keys.length >= 16, keys.join());
  for (const lang of ["sk", "hu", "en"]) assert.deepEqual(keys.filter((key) => !tracker.translations[lang][key]), [], lang);
});

test("osiřelá stránka: klik na prvek AllyZap se zastaví a ukáže upozornění, prvky Alzy a upozornění fungují dál", () => {
  const { tracker, chrome } = setup();
  let updateNotices = 0;
  tracker.showUpdateNotice = () => updateNotices++;
  // Náhrada closest: prvek s třídami, nejbližší předci podle selektorů
  const element = ({ own = false, testid = false, inNotice = false }) => ({
    closest: (selector) => {
      if (selector.includes("alza-price-tracker-notices")) return inNotice ? {} : null;
      if (!own && !testid) return null;
      return { hasAttribute: (name) => name === "data-testid" && testid };
    },
  });
  const click = (target, isTrusted = true) => {
    const event = { isTrusted, target, prevented: false, stopped: false };
    event.preventDefault = () => (event.prevented = true);
    event.stopPropagation = () => (event.stopped = true);
    tracker.onOrphanedClick(event);
    return [event.prevented, event.stopped];
  };

  chrome.runtime.id = "test"; // Rozšíření žije – nic nezachytávat
  assert.deepEqual(click(element({ own: true })), [false, false]);
  delete chrome.runtime.id; // Po aktualizaci
  assert.deepEqual(click(element({ own: true })), [true, true]);
  assert.deepEqual(click(element({ testid: true })), [false, false]); // Záložka seznamu, dostupnost – patří Alze
  assert.deepEqual(click(element({})), [false, false]); // Cokoli jiného na Alze
  assert.deepEqual(click(element({ own: true, inNotice: true })), [false, false]); // Tlačítko „Obnovit stránku“
  assert.deepEqual(click(element({ own: true }), false), [false, false]); // Událost vyvolaná skriptem stránky
  assert.equal(updateNotices, 1);
});
