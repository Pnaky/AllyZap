# Changelog – Chrome Web Store

## Nevydáno

## 2026.12.21

- Zboží, které není skladem: přeškrtnutá cena jiného produktu ze záložky Alternativy se už nebere jako původní cena produktu (nesprávné změny „Původní cena: 2 799 Kč → 1 949 Kč“ a varování o přeškrtnuté ceně); dřívější chybné záznamy se z historie a přehledu změn samy smažou
- Průvodce: úvod uvádí správný počet kroků (pět – i krok Extra)

## 2026.12.20

- Peněženka poukazů: z vloženého e-mailu se pozná hodnota kódu i vedle jiné slevy v textu (doporučení AlzaPlus+: „kód v hodnotě 100 Kč“ vedle „členství se slevou 20 %“)
- AllyZap Extra se připravuje – v průvodci, nastavení (záložka AllyZap Extra, skupina Přehledy v levém menu) a přehledu roku zatím jako upoutávka „brzy“: tmavá Alza, barevné motivy a ikona na liště, měsíční souhrn, faktury za rok, rozpočet seznamu, srovnání cen a kdy koupit
- Karta detailu: cena za kus a cena za jednotku jako poslední dlaždice (vývoj ceny pohromadě)
- Cena za jednotku i na detailu produktu (Za 1000 mAh, TB, GB, Wh); kapacitu nebo spotřebu jde zadat ručně (klik na štítek, „+ doplnit kapacitu“, na kartě „upravit“) – i s napětím, výpis se podle ní seřadí; akumulátor-powerbanka přes napětí z popisku (issue #6)
- Filtr v kategoriích: „Typ ceny“ – Moje sleva (Benefit, Gold…), Cenová bomba, Super cena, Zlevněno, AlzaPlus+, slevový kód, cashback; nahrazuje „Jen s kupónem“ (issue #7)
- Super cena a Cenová bomba v kategoriích s procentem slevy („Cenová bomba -10 %“ z „Ušetříte …“)
- Stav filtru a řazení v kategoriích stručně („Vyhovuje 2 z 24 načtených“), vysvětlení v ikonce (i); počty s mezerou (4 116)
- Powerbanky v kategoriích: cena za 1000 mAh i u sad s powerbankou (cena za celou sadu), startovacích zdrojů, baterií 12 V v Ah (přes Wh) a u množstevní slevy jako „od …“ (issue #6)
- Návrh smazat staré produkty: zmizí hned po smazání produktu v Moje data; místo „Připomenout za měsíc“ tlačítko Skrýt (znovu se ukáže, až přibudou další); text ve správném tvaru (1 produkt, 2 produkty)
- Powerbanky v kategoriích: cena za 1000 mAh i u powerbanek s kapacitou jen v názvu (AlzaPower) nebo dál v popisku; nabíjecí stanice ve výpisu powerbanek v Kč/1000 mAh (přes 3,6 V) a řazené spolu s nimi (issue #6)
- Popup se ukáže hned, i když otevřená stránka Alzy nereaguje – tlačítko Hlídat seznam se doplní, až odpoví
- Logy běhů: nenačtené objednávky s kódem odpovědi Alzy (např. HTTP 503) místo zdvojené hlášky
- Jednotné dialogy v celém rozšíření (historie cen, faktura, odkaz na příběh roku)
- Opravy z auditu 2026-12-07: peněženka poukazů, hlídání, poznámka a cílová cena reagují jen na skutečný klik (skript stránky kódy poukazů nezíská)
- Ceny v eurech se v přehledech, popupu a notifikacích už nezaokrouhlují na celá eura
- Anglická verze Alzy: dostupnost, cena bez DPH a počty kusů (pcs) se čtou správně; nízká akční cena se už nepřepíše na tisícinásobek
- Čísla na stránce: tečka jako oddělovač tisíců, velikosti balení „1 500 g“ a rozdíly cen s pomlčkou
- Hlídání po nákupu: objednávka s nečitelným datem nezpůsobí smazání nákupů; faktury a místa doručení s rozestupem a pauzou po odmítnutí Alzou
- Záloha: velká záloha se obnoví po částech; kontrola seznamů a historie v záloze; CSV deníku nákupů
- Rychlost: seznam a košík čtou historii jedním dotazem, lišta seznamu a zvonečky bez opakovaných výpočtů, přehled procházení s horní hranicí, popup čte přehled roku jednou
- Notifikace z kontroly se doručí i po pádu prohlížeče během kontroly
- Oprava: cena s kódem z karuselů Alzy se ukládala jako akční (historie se střídala – uložená se vyčistí)
- Deník nákupů (jde vypnout): jen v prohlížeči, po účtech Alzy – podklad pro přehled roku
- Rok s AllyZap pro všechny – přehled roku a příběh ke sdílení
- Nápověda a zásady ochrany soukromí: Rok s AllyZap, deník nákupů a připravované AllyZap Extra
- Čitelnější šedé popisky v panelu AllyZap na Alze (kontrast podle WCAG)
- Počítadlo úspor v okně rozšíření, odznaky a Kam tečou peníze v přehledu roku
- Rok s AllyZap: místo doručení – nejčastější výdejní místa a podíl AlzaBox / kurýr / prodejna (i objednávky z aplikace), z detailů, které načítají Moje nákupy
- Rok s AllyZap: útrata stejně jako v Mých nákupech – bez vráceného zboží
- Adresy Alzy se ukládají bez sledovacích parametrů (utm_…, IDP, gclid…) – čistý export i záloha; dřívější data se očistí jednou při aktualizaci
- Upoutávka na přehled roku v okně rozšíření se skutečnou letošní úsporou nebo počtem objednávek (ne u nových instalací, „Teď ne“ na 60 dní)
- Rok s AllyZap: rok v číslech (kusy, průměrná objednávka, proti loňsku), největší a opakovaný nákup s fotkou, značka, nejsilnější měsíc, záruky, vrácené; karty příběhu s fotkou produktu; dlaždice bez dat z deníku shrnuje poznámka
- Rok s AllyZap: nový příběh ve stylu AllyZap – kvíz, tempo roku, první nákup roku, odpočet pěti produktů s fotkami a účtenka roku, souboj se sebou (pořadí roku), stroj času, poděkování; čísla naskakují; Sdílet s výzvou k porovnání
- Rok s AllyZap: celý příběh jedním odkazem (allyzap.cz/rok, asi 800–1 000 znaků) – údaje jsou v odkazu, server je nedostane ani neuloží; Obrázek roku pro chaty
- Rok s AllyZap: místo doručení sčítá stejný AlzaBox i při jiném zápisu (AlzaBox / Alzabox) a ukazuje až 6 míst
- Vzhled rozšíření: podle systému / světlý / tmavý (okno, nastavení, průvodce, nápověda, přehledy)
- Tmavý vzhled: položka menu nebo záložka po přepnutí nezůstane zvýrazněná
- Ceny bez DPH (volba „Zobrazovat ceny bez DPH“ v účtu Alzy): AllyZap je ukazuje stejně jako Alza – seznam, detail, graf a historie, cílová cena, košík, popup, notifikace i nastavení; kontrola na pozadí se už nepřerušuje. Přepnutí volby se projeví i u dřív zjištěných změn v popupu, který u nich ukazuje štítek „s DPH“ / „bez DPH“; poznámku o cenách bez DPH má i popup, zkopírovaná nabídka a v nastavení štítek u karet s cenami. Historie se dál ukládá s DPH, takže se nic nemíchá (zatím jen alza.cz)
- Export historie (CSV): ceny s DPH, sazba DPH a ceny bez DPH
- Detail produktu: podezřelá sleva a hodnocení ceny v historii podle aktuální ceny na stránce, ne podle poslední kontroly
- Nastavení a nápověda: odkaz na web allyzap.cz, zdrojový kód na GitHubu a autor
- Seznam: cena se slevovým kódem má ikonu kupónu – u produktu s kódem i cashbackem měla dřív ikonu cashbacku
- Upozornění na stránce Alzy v jednotné podobě dole vlevo: průběh načítání cen v seznamu se souhrnem (zlevněno / zdraženo), pozastavené ukládání s tlačítkem Přihlásit se
- Po aktualizaci rozšíření nabídne každá otevřená stránka Alzy obnovení – tlačítka AllyZap dřív tiše nefungovala a historie se ukázala prázdná

## 2026.12.3

- Anglická verze Alzy: ceny nad 1 000 se čtou správně (čárka odděluje tisíce – „3,439,-“ se dřív uložilo jako 3,439 Kč); Moje nákupy se u postižených účtů načtou znovu, historie a minimum produktu se opraví při jeho další kontrole
- Hlídání po nákupu: s delší lhůtou pro vrácení se archiv objednávek čte po stránkách, dokud nedojde za začátek lhůty (dřív jen 20 posledních objednávek – starší nákupy ve lhůtě se nehlídaly)
- Hlídání po nákupu: lhůta pro vrácení v nastavení – 14 dní, 30 dní (Alza Premium) nebo vlastní (1–90 dní); po změně se lhůta načtených nákupů hned přepočítá a starší objednávky se načtou
- Opravy z auditu 2026-11-20: graf historie – pás „nesledováno“ je pod čarami a popisky Min / Max / Cíl (už je nezakrývá), malý graf v kartě produktu čáru v nesledované době přeruší, „Změn“ nepočítá návrat po pauze, krátká pauza v hodinách
- Skrytá značka platí stejně na stránce s filtrem Značka i bez něj; značka zařízení v názvu příslušenství (na mobil Samsung, pro Apple) se nebere jako výrobce
- Hlídání z dlaždice: uloží i výchozí cenu, čistý název bez reklamního dovětku a správnou fotku; produkt hlídaný po nákupu má jeden zvoneček; hlídaný samostatně i v seznamu jde zvonečkem vypnout; zvoneček i u položky seznamu bez ceny
- Průvodce: výběr hlavní Alzy bez log (doména, země, měna) – stránky rozšíření nenačítají nic ze sítě
- Přístupnost: fokus klávesnice zůstává po kliknutí na zvoneček a Znovu ukazovat, řazení tabulek klávesnicí, přesnější názvy pro čtečky; titulek stránky rozšíření podle pohledu i v jiném jazyce
- Kontrola na pozadí: odstranění inline handlerů přepsáno na jeden průchod (nezasekne se na neobvyklé stránce, skripty nemění); neprodávaný produkt nenechá v záznamu starou cenu jiného stavu
- Zásady ochrany soukromí a nápověda upřesněny (co zůstane po Smazat všechna data, srovnávače cen, Nahlásit chybu, oprávnění); nápověda jmenuje záložku Skryté ve výpisech
- Odkaz Ohodnotit rozšíření v nastavení (vlevo dole) a prosba o hodnocení na stránce Co je nového (v Safari jen odkaz v nastavení)
- Zvoneček u položek seznamu: ukazuje hlídání (samostatně, jiný seznam, po nákupu), klikem zapne / vypne
- Výpisy kategorií a vyhledávání: zvoneček hlídání (klikem zapne / vypne) a cílová cena přímo na dlaždici
- Filtr kategorie Jen hlídané
- Výpisy: prohlédnuto jen jako ikona s datem, tlačítka zarovnaná vlevo
- Lišty AllyZap nad výpisem s odstupem od krajů
- Kontrola cen na pozadí bez hlášení porušení CSP (inline handlery stránky Alzy se před rozborem odstraní)
- Nápověda: rada k nechodícím notifikacím odkazuje na tlačítko Vyzkoušet notifikace, které radí podle prohlížeče a systému

## 2026.11.16

- Popup: tlačítko Co je nového jen do přečtení novinek a bez prázdného řádku se šipkou, když nejsou žádné kódy ani poukazy
- Košík a seznam: cena jiného stavu (Levněji rozbalený) a množstevní slevy se obnoví i při kontrole na pozadí a po otevření detailu – dřív mohly zůstat staré
- Košík: u zlevněné položky se hodnotí cena k zaplacení, ne přeškrtnutá původní (mylné „nad obvyklou cenou“); platí i pro součet košíku u rozpočtu a poukazů
- Graf a tabulka historie: doba, kdy cena nebyla sledovaná, je vyznačená šedým pásem „nesledováno“ – čára přes ni nevede
- Moje data: nová záložka Skryté ve výpisech – přehled skrytých produktů a značek, odkud je jde vrátit
- Opravy z auditu 2026-11-16: hodnocení ceny, podezřelá sleva, přeškrtnutá cena a Loni touhle dobou počítají jen dobu, kdy byla cena opravdu sledovaná – delší pauza mezi návštěvami se nebere jako známá cena (produkty viděné jen při procházení dostanou hodnocení později)
- Peněženka poukazů: poukaz se označí jako použitý, jen když byl opravdu vložený v košíku; kód je v bublině košíku a v notifikaci skrytý až na poslední znaky; úpravu poukazu jde zrušit; přesnější čtení e-mailu (1.500 Kč, 100,- Kč), nejisté údaje zůstanou prázdné
- Dárkový šek je platba – nesnižuje cenu koupeného zboží (úspora v Mých nákupech, zlevnění po nákupu)
- Moje nákupy se při přihlášení jiného účtu oddělí a po návratu vrátí; druhý účet v kontejneru nebo anonymním okně už nemaže nákupy ani připomínky
- Odhlášení na jedné Alze nezastaví kontrolu ostatních; upozornění jmenuje doménu
- Skrytí značky i u televizí a monitorů; značka se bere z Alzina filtru Značka (víceslovné značky, názvy začínající obecným slovem); skryté produkty se nepočítají do filtru, řazení ani Spočítat provoz
- Spočítat provoz jen u televizí a monitorů; při chybách Alzy se zastaví a po odmítnutí pár minut počká
- Košík: souhrn a štítky podle ceny v košíku; Recenze naruby bez vět typu „nic jsem nenašel“, příklad výtky kliknutím, srozumitelné chyby; poznámka se při chybě uložení neztratí
- Vyplatí se AlzaPlus+? počítá jen nákupy za cenu AlzaPlus+; Dochází vám? počítá s kusy; faktura neotevře dobropis
- Historické minimum bez cashbacku i u dřív uložených cen; návrh čistky nemaže historii zboží koupeného za poslední rok
- Záloha: text říká, že obsahuje poukazy s kódy, poznámky a skryté produkty; import nepřepíše novější poznámku; diagnostika skryje i údaje o nákupu u hlídaného zboží
- Stránka rozšíření bez posuvníku v nastavení, bublina nápovědy celá v okně; Co je nového pro toto vydání
- Odložené notifikace přijdou po startu prohlížeče hned, nedoručené se zkusí znovu za 5 minut; cílová cena se po přerušené kontrole neohlásí dvakrát
- Cashback a výkup (šrotovné) se nepočítají do aktuální, obvyklé, nejnižší za 30 dní, nejvyšší prodejní ceny ani historického minima – platí jen za podmínek; podezřelá sleva srovnává jen cenu k zaplacení
- Cílová cena se ohlásí i s cashbackem / výkupem, s poznámkou „s cashbackem“
- Detail produktu: výstrahy v jednom boxu, doplňující informace jako přehledný seznam (Zobrazit rozbalený kus, Objednávka), Poznámka, Recenze naruby a Kopírovat nabídku jako ikony
- Košík: štítky v jednom řádku u ceny, podezřelá sleva a přeškrtnutá cena v jednom štítku
- Graf historie: přiblížení (tažení myší, Ctrl + kolečko, 24 h / 7 dní / 30 dní), poslední kontrola v záhlaví
- Nový název AllyZap (dřív Alza Price Insight); data, nastavení i aktualizace zůstávají
- Přerušená kontrola (nejste na Alze přihlášeni, ceny bez DPH, Alza blokuje): oranžový „!“ na ikoně a upozornění nahoře v popupu s tlačítky Přihlásit se na Alze a Zkontrolovat znovu; po přihlášení na Alze se kontrola spustí hned; přerušení se ohlásí i u zboží hlídaného jen kvůli nákupu
- Vyzkoušet notifikace: pod tlačítkem rada podle systému (Windows / macOS) a výsledek zkoušky (macOS: povolit i Google Chrome Helper (Alerts), Soustředění, notifikace při sdílení obrazovky; issue #5)
- Stránka rozšíření s bočním panelem: Moje data (seznamy, produkty, nákupy, kódy, uložená data) a Nastavení (volby a Logy běhů); Co je nového, Průvodce a Nápověda dole v panelu
- Popup: tlačítko Moje data a ozubené kolo rovnou do nastavení; Novinky jen dokud nejsou přečtené, bez odkazu na Alzu
- Detail produktu: Poznámka a Recenze naruby se dalším kliknutím zavřou (poznámka i klávesou Esc) a po překreslení karty zůstanou otevřené
- Hlídání po nákupu: víc nákupů téhož zboží se hlídá každý zvlášť (cena i lhůta z téže objednávky); po přihlášení jiného účtu se nákupy předchozího zapomenou
- Hodnocení ceny a kontrola přeškrtnuté ceny počítají jen dny se známou cenou; vyprázdněný hlídaný seznam se po otevření vyprázdní i v rozšíření
- Opravy z auditu (issue #4): nepovedená notifikace se zkusí znovu, nový nákup téhož zboží dostane vlastní upozornění, nenačtená objednávka se načte znovu za 30 minut
- Opravy z auditu: přesná procenta slevy ve filtru (30 % už není 29 %), úspora za kusy v centech, neexistující datum akce se nepoužije, balení „2 × 3 × 4 ks“ a „2 balení po 60 ks“
- Opravy z auditu: smazání dat stáhne novou zálohu, když se data mezitím změnila; úklid starých dat nesmaže mezitím obnovený produkt; diagnostika skryje koupené zboží i po čase
- Lhůta pro vrácení v upozornění „nejméně do“ (počítá se opatrně od objednávky); přesnější popis tlačítka Nahlásit chybu
- Peněženka poukazů: vlastní slevové kódy a dárkové poukazy (vložte text e-mailu, vyplní se samy), v košíku bublina s nabídkou k vložení a kolik chybí do minima, uložení poukazu z košíku, použitý poukaz se pozná z objednávky
- Připomínka poukazu týden před koncem platnosti a poslední den
- Slevové kódy u produktů přesunuty z popupu do záložky Kódy a poukazy v nastavení
- Košík: „Už máte“ u zboží, které jste už koupili
- Košík: souhrn nad položkami – kolik je nad / pod obvyklou cenou, kde počkat, podezřelé slevy
- Měsíční rozpočet (volitelný): v košíku kolik jste tento měsíc utratili, s košíkem a kolik zbývá
- Moje nákupy: odhad, kolik ušetří AlzaPlus+ za poslední rok
- Moje nákupy: faktura (PDF) k nákupu jedním klikem
- Loni touhle dobou: na detailu i v košíku, jestli produkt loni v následujícím měsíci zlevnil (Black Friday)
- Moje nákupy: Dochází vám? – opakovaně kupované zboží, které brzy dojde, s dnešní cenou
- Moje nákupy: výdaje podle kategorií a úspora proti běžné ceně v den nákupu
- Výpisy: „prohlédnuto“ u otevřených produktů, vaše poznámky, skrytí produktu nebo značky; poznámka k produktu na detailu
- Cena provozu i u televizí a monitorů ve výpisech (tlačítko Spočítat provoz, spotřeba i z otevřeného detailu)
- Detail produktu: Recenze naruby – co lidem vadí, vývoj hodnocení, nejkritičtější ověřené recenze

## 2026.11.12

- Moje nákupy (volitelné): všechno koupené na Alze – datum a cena nákupu, stav a délka záruky, vrácené a reklamované zboží, odkaz na objednávku, graf výdajů po letech a měsících se srovnáním, filtr podle roku a měsíce se součtem
- Připomínka konce záruky měsíc předem u dražšího zboží; na detailu produktu „Koupili jste…“
- Cena provozu: v kategoriích u lednic, mrazáků, praček a sušiček s řazením „S provozem“, na detailu produktu i u televizí, monitorů a myček; cena elektřiny, počet let, praní týdně a hodiny televize v nastavení
- Cena za parametr v kategoriích a vyhledávání: Kč/TB a Kč/GB u disků a pamětí, za 1000 mAh u powerbanek, za Wh u nabíjecích stanic; řazení „Za jednotku“ i podle ní
- Co je nového: po aktualizaci stránka s novinkami (sama jen u nové volby), značka Novinky v popupu
- Nastavení po záložkách (Sledování cen, Notifikace, Výpisy kategorií, Obecné), ovladatelné i šipkami a čtečkou obrazovky; průvodce má krok Kategorie, Moje nákupy a připomínku konce záruky
- Hlídané seznamy se před každou kontrolou aktualizují z Alzy – i položky přidané v mobilní aplikaci
- Hlídání po nákupu: nová objednávka se načte už při kontrole na pozadí; zlevnění hned po nákupu se ohlásí; zboží mimo hlídané seznamy hlásí jen zlevnění pod nákupní cenu; vrácené a zrušené zboží se přestane hlídat
- Filtr slev u velkých výpisů filtruje načtené produkty a další dávku přidá „Načíst dalších 480“; správně počítá ceny člena AlzaPlus+
- Běžná cena se přeškrtne, jen když jde opravdu zaplatit míň – ne u samotného cashbacku nebo výkupu
- Šetrněji k Alze: prodlevy mezi dotazy na objednávky, přerušení po odmítnutí
- Zlevnění zjištěné těsně před zavřením prohlížeče se ohlásí po dalším spuštění
- Nahlásit chybu: název napíšete sami; hlášení i diagnostika bez adres, kódů, názvů koupeného zboží a čísel objednávek
- Záloha obsahuje i připomínky cashbacku; Smazat všechna data smaže i nákupy, kódy a připomínky
- Opravy: sleva k položce v objednávce s víc zbožím, zdánlivé zlevnění po nákupu s kódem, připomínky cashbacku (tiché hodiny, maďarská data, eura), slevový kód z textu, košík po překreslení, Přidat s kódem bez dvojího přidání, cenová karta po překreslení stránky, ceny při načítání seznamu, jedno upozornění pro produkt pod dvěma adresami, texty chyb v jazyce rozhraní

## 2026.11.9

- Popup: trezor slevových kódů (kód, cena s kódem, Kopírovat), sbalený na jeden řádek; upozornění na nový kód hlídaného produktu obsahuje kód
- Hlídání po nákupu: zboží z „Moje objednávky“ (14 dní) – když zlevní, upozornění, že jde vrátit a koupit znovu
- Připomínka cashbacku: lhůta registrace ze stránky akce, upozornění, až jde nákup zaregistrovat, a týden před koncem; „Cashback k registraci“ v popupu
- Cashback: termíny akce v tooltipu ceny a na detailu, varování po konci nákupního období
- Košík: hodnocení ceny u položek, „+1 ks → cena za kus“ u množstevní slevy, upozornění na chybějící slevový kód před „Pokračovat“
- Seznam: „Přidat s kódem“ vloží zboží do košíku i se slevovým kódem
- Seznam: zeleně cena za kus podle stupně množstevní slevy; cena s kódem červeně s ikonou kupónu
- Detail: bublina množstevních slev hned, „Kopírovat nabídku“, ikony srovnávačů (Heureka, Zboží.cz, Árukereső); karta řekne, proč se ceny neukládají
- Kategorie a vyhledávání: filtr slev v panelu filtrů (sleva aspoň X %, jen s kupónem, s množstevní slevou), řazení za jednotku jako záložka „Za jednotku“
- Hezčí a přehlednější vzhled: tooltipy jako na Alze (název ceny, rozdíl proti dražším cenám, stupně množstevní slevy, kód ke zkopírování), lišta seznamu s logem jako nastavení, ovládání v kategoriích přímo v záložkách a filtrech Alzy
- Popup: název produktu s chybou kontroly je odkaz
- Oprava: slevový kód výrobce („Koupit s kódem …“) se nepočítal
- Oprava: cena za jednotku v kategoriích u ceny s AlzaPlus+
- Oprava: ceny zboží bez DPH (knihy) se znovu ukládají; jeden takový produkt nezastaví kontrolu seznamu
- Oprava: cena „od …“ u množstevní slevy kazila historii a minimum (staré záznamy se odstraní)

## 2026.11.7

- Po instalaci průvodce nastavením: hlavní Alza, ověření přihlášení a cen s DPH jedním kliknutím (co je hotové a co udělat), hlídání a notifikace ve 3 krocích
- Nastavení: 🧭 Průvodce v záhlaví, volba Hlavní Alza
- Nový vzhled nastavení, nápovědy a popupu (jako průvodce); záhlaví na všech stránkách na stejném místě
- Nastavení: 🐞 Nahlásit chybu – předvyplněné hlášení na GitHubu (verze, prohlížeč, poslední chyby)
- Oprava: nastavení po otevření samo odskočilo dolů
- Popup: odkaz na Alzu vede na doménu otevřené záložky (na alza.sk na alza.sk)
- Popup: když hlídáte víc Alz, seznamy, změny cen i hlídané produkty mají štítek CZ / SK / HU
- Popup: cena v přehledu změn už nezatéká pod posuvník
- Číslo na ikoně počítá i zdražení; barva: zelená = něco zlevnilo, červená = jen zdražení, šedá = jen konec prodeje
- Popup: podbarvené jsou i nové zdražení a změny z kontroly spuštěné při otevřeném popupu
- Oprava: seřazený nákupní seznam znovu obnoví ceny, které Alza přepíše (AlzaPlus+, kód, součet za kusy)
- Odložené notifikace z tichých hodin přijdou hned po jejich konci, ne až s další kontrolou
- Kontrola bez připojení k internetu se zopakuje za 15 minut a nepočítá se jako proběhlá
- Oprava: číslo na ikoně mohlo po otevření popupu zůstat; počítá jen změny, které popup ukáže
- Oprava: na alza.sk a alza.hu se běžné zlevnění mohlo vyhodnotit jako „ceny bez DPH“ a ukládání se zastavilo
- Průvodce: zeleně „vše připraveno“ jen s ověřenými cenami s DPH; mezi hlídanými počítá i cílové ceny
- Nastavení: změny z průvodce už nepřepíše otevřená stránka nastavení
- Import zálohy: kontrola adres, obrázků a časů; hlásí i vynechané položky
- Nahlásit chybu: z veřejného hlášení zmizí adresy produktů
- Malé zlevnění v procentech s desetinnými místy místo „-0 %“
- Popup: odkaz na Alzu vede na hlavní Alzu z nastavení, když není otevřená záložka Alzy

## 2026.11.6

- Oprava: seznam bez přihlášení (nebo s cenami bez DPH) se donekonečna načítal místo upozornění, že se ceny neukládají
- Seznam: sloupec „ks celkem“ se už nepřekrývá se šipkami ▼ ▲ a ikonou změny ceny
- Oprava: při přepnutí záložky seznamu se hlídaný seznam mohl přepsat položkami předchozího seznamu (Alza mění adresu dřív, než vykreslí položky)
- Spolehlivější ukládání: změny z více záložek, popupu a kontroly na pozadí se už navzájem nepřepisují; uložené ceny po produktech (převod proběhne sám)
- Rychlejší seznam: stránky produktů se stahují a čtou na pozadí, s časovým limitem a bez zbytečného opakování
- Smazání všech dat až po potvrzení, že se záloha uložila
- Zkracování textu dostupnosti funguje i s jiným jazykem rozšíření než Alzy
- Šipka změny ceny nezávislá na ikonách Alzy; malé změny v procentech s desetinným místem
- Po aktualizaci rozšíření otevřená stránka Alzy nepohlcuje kliknutí ani nehází chyby
- Chyby akcí v nastavení a popupu se zobrazí (dřív se nic nestalo)
- Nastavení: u každé volby ikona „?“ s nápovědou (ukáže se hned po najetí myší)
- Kontrola na pozadí: v nastavení frekvence – každou hodinu, 3 / 6 / 12 hodin nebo jednou denně ve zvolený čas (zmeškaná proběhne po spuštění prohlížeče); popup ukazuje čas další kontroly
- Nastavení: „?“ s nápovědou i u Zálohy dat a Diagnostiky
- Nastavení: přehlednější členění – Sledování cen (kontrola hlídaných produktů, ukládání z procházení), Notifikace, Výpisy kategorií; jazyk v pravém sloupci u zálohy a diagnostiky
- Popup širší (400 px): řádky změn cen se vejdou na jeden řádek, název rozšíření se nezalamuje
- Popup: v záhlaví jen název, ikona Alzy a ⚙️ (nápověda je v nastavení); změny barevně – zlevnění zeleně, zdražení červeně, nedostupnost / konec prodeje šedě (nové podbarvené, viděné jen barvou textu); v přehledu i zdražení (bez notifikace)
- Popup: u hlídaných seznamů místo křížku shrnutí, kolik produktů za 7 dní zlevnilo ▼ / zdražilo ▲; oprava zdvojeného řádku „Další kontrola“
- Rytmus akcí: jak často a jak hluboko bývá produkt ve slevě, kdy se čeká další; „⏳ vyplatí se počkat“ v seznamu, filtr, na detailu
- Stejný produkt v jiném stavu (rozbalený, zánovní) levněji než vaše nejnižší cena (i s AlzaPlus+ a benefitem): na detailu, v tooltipu ceny, filtr
- Ukládání cen z procházení: výpisy kategorií, vyhledávání, detail, karusely na detailu (zakoupeno společně, alternativy, naposledy navštívené) i homepage tiše do historie (volba v nastavení)
- Čistka navrhne produkty z procházení až po roce
- Nastavení: 📈 u produktu otevře historii cen s grafem a cílovou cenou
- Seznam při více kusech: ceny zůstávají za kus (dřív zmizely), vlevo od nich sloupec „3 ks celkem“ se součtem i s množstevní slevou; řádek se neposune
- Upozornění před vložením do košíku ze seznamu, když nejnižší cena platí jen za podmínky (slevový kód, AlzaPlus+, cashback, výkup)
- Výběr délky: cena za metr; detail produktu i s adresou „…?dq=“ (skupiny variant, např. kabely)
- Výběr velikosti balení: cena za kus u každé velikosti ve sloupci vpravo, nejvýhodnější zeleně, nejdražší červeně; hned i v zavřeném výběru; i velikosti s názvem („Sparkle 120 ks“) a násobkem („2× 60 ks“)
- Množstevní slevy „Kup víc, zaplať míň“: stupně u ceny, filtr, součet podle počtu kusů
- Souhrn seznamu: cashback a výkup zvlášť od částky k zaplacení
- Výstraha ⚠ u podezřelé (chybně načtené) ceny
- Produkt bez cen ukazuje, od kdy trvá jeho dostupnost

## 2026.11.4.2

- Rozšíření i anglicky na stránkách Alzy
- Šipky ▼ ▲ u cen bez kroužků

## 2026.11.4.1

- Nový název Alza Price Insight, nový popup a nastavení
- Historie cen s grafem
- Hodnocení ceny, podezřelé slevy a přeškrtnuté ceny
- Cílová cena s notifikací
- Hlídání seznamů a produktů na pozadí
- Skutečná cena za kus, řazení kategorie podle ní
- Lišta nákupního seznamu: souhrn, filtry, řazení
- Záloha, export do CSV, úklid dat, diagnostika
- Čeština, slovenština, maďarština, angličtina
