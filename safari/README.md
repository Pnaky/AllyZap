# AllyZap pro Safari

Safari na macOS načítá rozšíření z aplikace, ne ze složky jako Chrome nebo Firefox. Složka `safari/` proto ze stejných souborů rozšíření (`src/`, `css/`, `img/`, `_locales/`) sestaví aplikaci **AllyZap.app** – obal, ve kterém je rozšíření, a zároveň odesílatele notifikací. Rozšíření umí v Safari totéž co v Chrome a Firefoxu.

## Instalace

Nejjednodušší je **[Mac App Store](https://apps.apple.com/cz/app/allyzap/id6835245929)**: aplikace je podepsaná, aktualizuje se sama a nic se nesestavuje. Po instalaci pokračujte oddílem [Zapnutí v Safari](#zapnutí-v-safari). Požadavky: macOS 13 nebo novější, Safari 18 nebo novější.

Zbytek návodu je pro ty, kdo si aplikaci chtějí sestavit sami ze zdrojáků – kvůli vývoji, vlastním úpravám nebo verzi, která v obchodě ještě není.

## Vlastní sestavení

Navíc potřebujete Command Line Tools (`xcode-select --install`). Xcode potřeba není.

```bash
safari/build.sh --install
```

Sestaví `safari/build/AllyZap.app`, nainstaluje ji do `~/Applications`, zaregistruje rozšíření v Safari a aplikaci spustí. Bez `--install` jen sestaví. Aktualizace: `git pull` a stejný příkaz znovu.

Do průvodce nastavením (`src/welcome/welcome.html`) vkládá `safari/tools/prepare.py` dva skripty pro Safari podle přesného textu. Když se změní, sestavení skončí srozumitelnou chybou místo nefunkčního rozšíření. Ostatní soubory rozšíření zůstávají beze změny.

Volby: `SIGN_IDENTITY` (podpis, viz níže), `BUNDLE_ID` (výchozí `cz.janpnakovic.allyzap`), `INSTALL_DIR` (výchozí `~/Applications`), `BUILD_DIR`, `NO_OPEN=1` (po instalaci nespouštět aplikaci), `safari/build.sh --help`.

Vlastní sestavení má ve výchozím stavu stejný identifikátor jako aplikace z Mac App Storu. Nemějte na jednom Macu obě zároveň – pro sestavení vedle ní nastavte vlastní `BUNDLE_ID`.

## Zapnutí v Safari

1. Spusťte aplikaci **AllyZap** a povolte jí notifikace.
2. Safari → Nastavení → Rozšíření → zaškrtněte **AllyZap**.
3. V průvodci nastavením klikněte nahoře na **Povolit přístup na Alzu** a zvolte **Vždy povolit** (případně Safari → Nastavení → Rozšíření → AllyZap → Upravit webové stránky).

Aplikace z Mac App Storu nic dalšího nepotřebuje. Vlastní sestavení bez vývojářského certifikátu je podepsané jen „ad hoc“ a Safari ho načte, až v Nastavení → Pokročilé zapnete **Zobrazit funkce pro webové vývojáře** a v Nastavení → Vývojář **Povolit nepodepsaná rozšíření**. Tuto volbu Safari po každém ukončení vypne – natrvalo to vyřeší podpis.

## Podpis vlastního sestavení certifikátem

Rozšíření podepsané certifikátem Apple Development Safari načte vždy. Stačí bezplatný Apple ID účet:

1. Xcode → Settings → Accounts → přidejte Apple ID → **Manage Certificates…** → **+** → **Apple Development**.
2. `security find-identity -v -p codesigning` má vypsat `1 valid identities found`. Když vypíše `0 valid identities found`, chybí v klíčence mezicertifikát Apple **WWDR G3**: otevřete <https://www.apple.com/certificateauthority/AppleWWDRCAG3.cer> a stažený soubor otevřete dvojklikem.
3. `safari/build.sh --install` – jediný platný certifikát Apple Development najde sám (jinak `SIGN_IDENTITY="Apple Development: …"`).

Safari bere podepsanou verzi jako jiné rozšíření než nepodepsanou (s vlastními daty) – před přechodem si v nastavení rozšíření udělejte **zálohu (JSON)**. Certifikát platí rok, aktualizace podepisujte certifikátem stejného týmu.

Vlastní sestavení je jen pro váš Mac: aby šlo nainstalovat jinde, muselo by projít notarizací nebo App Storem (placený Apple Developer Program). Pro ostatní je tu verze z Mac App Storu.

## Co je v Safari jinak

| | Chrome / Firefox | Safari |
|---|---|---|
| Služba na pozadí | service worker + offscreen dokument (Chrome), stránka na pozadí (Firefox) | nestálá stránka na pozadí jako ve Firefoxu (má `DOMParser`), vlastní manifest z `manifest.json` (`prepare.py`) |
| Uspání pozadí | Firefox po 30 s bez volání API | WebKit po 30 s bez události – volání API odpočet neprodlouží. Během kontroly cen se proto každých 10 s pošle `runtime.sendMessage`, která stránku na pozadí „probudí“ a odpočet obnoví (`WebExtensionContext::wakeUpBackgroundContentIfNecessary`) |
| Notifikace | `chrome.notifications` | Safari je rozšířením nedává – `notifications.js` je nahradí mostem do aplikace (`runtime.sendNativeMessage` → `SafariWebExtensionHandler`), i s náhledem produktu. Kliknutí obslouží aplikace a otevře produkt v Safari (jen https www.alza.cz/sk/hu). Když API notifikací v Safari bude, použije se jeho vlastní |
| Přístup na web | při instalaci | uživatel ho musí schválit – průvodce má výzvu s tlačítkem (`permissions.request`) |
| Ikona na liště | připíná se | Safari ji po zapnutí dá na lištu sám – texty průvodce pro Safari |
| Cookies přihlášení | ano | ano – WebKit stránkám rozšíření uvolňuje blokování cookies třetích stran (`_shouldRelaxThirdPartyCookieBlocking`) |

Oprávnění `nativeMessaging` je jen v manifestu pro Safari – Chrome by ho při aktualizaci ohlásil jako nové oprávnění.

## Struktura

| Cesta | Co v ní je |
|---|---|
| `src/safari/` | kód rozšíření jen pro Safari: `product-pages.js` (stránka na pozadí + udržení), `notifications.js` (notifikace přes aplikaci), `welcome-safari.js` (texty průvodce, výzva k přístupu na Alzu) |
| `tools/prepare.py` | soubory rozšíření pro Safari: manifest a vložení skriptů do průvodce |
| `tools/make-xcode.py` | Xcode projekt aplikace pro vydání do Mac App Storu, ze stejných zdrojáků jako `build.sh` |
| `tools/info_plist.py` | Info.plist aplikace a rozšíření (kategorie, jazyky, minimální macOS, copyright) – jeden zdroj pro `build.sh` i `make-xcode.py` |
| `tools/common.sh` | společné funkce `build.sh` a `release.sh`: verze z manifestu, kontrola syntaxe JavaScriptu (`jsc`) |
| `macos/` | aplikace (okno s postupem a stavem, kliknutí na notifikaci), nativní část rozšíření (`SafariWebExtensionHandler.swift`), ikona |
| `tests/` | testy ve WebKitu a nativní části |
| `build.sh` | vlastní sestavení, podpis a instalace (bez Xcode) |
| `release.sh` | vydání do Mac App Storu: archiv, podpis a balíček `.pkg` pro App Store Connect, volitelně nahrání |

## Vydání do Mac App Storu

```bash
TEAM_ID=<ID týmu> safari/release.sh
```

Sestaví Xcode projekt (`tools/make-xcode.py`), archiv a podepsaný balíček `safari/build-release/export/AllyZap.pkg` pro App Store Connect; `--upload` ho navíc nahraje, `--test` sestaví zkušebně z vývojové verze. Potřebuje Xcode přihlášené k účtu v Apple Developer Programu a `TEAM_ID` – ID vašeho týmu (pro vlastní vydání i vlastní `BUNDLE_ID`). K používání ani k vývoji rozšíření to potřeba není.

## Testy

```bash
safari/tests/run.sh
```

Spustí stránku na pozadí a průvodce ve WKWebView (WebKit – stejný engine jako Safari) s napodobeným API Safari bez `chrome.notifications`: načtení bez chyby, notifikace přes aplikaci (náhled, cíl kliknutí, opakování bez náhledu, aplikace neodpovídá), udržení pozadí během kontroly, stav povolení notifikací, výzvu k přístupu na Alzu a texty pro Safari. Nativní testy hlídají, které adresy smí kliknutí na notifikaci otevřít, a rozbor náhledu produktu.

## Odinstalace

V Safari → Nastavení → Rozšíření vypněte AllyZap (data si předtím můžete zálohovat v nastavení rozšíření) a smažte aplikaci AllyZap – z Mac App Storu je ve složce `/Applications`, vlastní sestavení v `~/Applications`. Soubory aplikace zůstanou v `~/Library/Containers/cz.janpnakovic.allyzap*`.
