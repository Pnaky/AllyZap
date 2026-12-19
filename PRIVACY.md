# Zásady ochrany soukromí – AllyZap

Platí od 20. 12. 2026 pro rozšíření AllyZap pro Chrome, Microsoft Edge a Firefox a pro aplikaci AllyZap s rozšířením pro Safari (macOS). [English version below.](#privacy-policy--allyzap)

**Stručně:** AllyZap nesbírá žádné osobní údaje. Nemá vlastní server, účet, analytiku ani reklamy. Všechno, co si rozšíření pamatuje, zůstává jen ve vašem prohlížeči (v Safari na vašem Macu). Autor ani nikdo jiný k těmto datům nemá přístup.

## Co rozšíření ukládá a kde

Jen lokálně v úložišti rozšíření ve vašem prohlížeči:

- **Ceny a historie cen** produktů, které si na Alze prohlížíte nebo hlídáte (ukládají se, jen když jste na Alze přihlášeni – Alza ukazuje různým zákazníkům různé ceny).
- **Vaše nastavení a seznamy:** hlídané nákupní seznamy a produkty, cílové ceny, čas otevření prohlédnutých produktů, slevové kódy zobrazené u produktů, připomínky cashbacku, měsíční rozpočet.
- **Co sami zadáte:** poukazy a slevové kódy uložené v peněžence poukazů (u použitého poukazu i čas použití a číslo objednávky), poznámky k produktům, skryté produkty a značky.
- **Koupené zboží:** hlídání ceny po nákupu čte s vaším přihlášením na Alze objednávky ve lhůtě pro vrácení – 14 dní, v nastavení 30 (Alza Premium) nebo vlastní, nejvýš 90 dní (lze vypnout). Ukládá se zboží (název, adresa produktu, obrázek), datum, cena, počet kusů a konec lhůty pro vrácení. Volitelná funkce Moje nákupy (ve výchozím stavu vypnutá) čte celý archiv objednávek a ukládá navíc značku a kategorii zboží, číslo objednávky, délku záruky, příznaky nákupu (jde reklamovat, vráceno, reklamováno, firemní nákup) a přehled objednávek (číslo, datum, částka, název místa doručení – pro přehled Rok s AllyZap).
- **Otisk účtu:** 4 znaky z otisku (hash) čísla vašeho účtu na Alze s náhodnou solí – jen aby rozšíření poznalo, že se v prohlížeči přihlásil jiný účet. Číslo účtu se neukládá a z otisku ho určit nejde.
- **Deník nákupů** (jde vypnout a smazat): kdy jste produkt poprvé otevřeli, obsah košíku (čísla produktů), ohlášená zlevnění a cílové ceny a kliknutí na notifikace – zvlášť pro každý účet Alzy (podle otisku účtu), záznamy starší než 13 měsíců se mažou. Z něj, z Mých nákupů a z historie cen se v prohlížeči počítá přehled Rok s AllyZap.
- **Provozní záznamy:** deník posledních 50 běhů kontroly na pozadí (kdy proběhla, které hlídané seznamy a produkty prošla a co se změnilo) a log chyb rozšíření (nejvýš 200 záznamů: čas, verze rozšíření, text chyby a adresa stránky Alzy, na které chyba vznikla – tedy i adresa produktu). Slouží k hledání závad a váš prohlížeč neopustí, dokud je sami neodešlete (hlášení chyby, soubor diagnostiky).

**Neukládá se** vaše jméno, e-mail, telefon, adresa, platební údaje, heslo ani číslo účtu.

## S kým rozšíření komunikuje

- **Jen s weby Alzy** (www.alza.cz, .sk, .hu a jejich servery pro obrázky, recenze a doklady), a to s vaším přihlášením. Načítá stejné stránky a údaje, které si můžete na Alze otevřít sami: ceny produktů, obsah hlídaných seznamů, vaše objednávky. Recenze a fakturu načte jen po kliknutí. Tlačítko **Přidat s kódem** pošle Alze po kliknutí požadavek na vložení produktu se slevovým kódem do košíku; bez vašeho kliknutí rozšíření do košíku nic nevkládá a nikdy samo neobjednává.
- **Srovnávače cen** (Heureka, Zboží.cz, Árukereső) na detailu produktu: jejich ikony se načítají přímo z jejich webů. Srovnávač tak dostane vaši IP adresu a běžné údaje požadavku (například typ prohlížeče, případně své vlastní cookies), ne však stránku, ze které přicházíte. Kliknutí na ikonu otevře srovnávač v nové kartě a vyhledá v něm název produktu.
- **Nahlásit chybu** otevře po kliknutí formulář na GitHubu s předvyplněným textem: verze rozšíření, prohlížeč a systém, jazyk rozšíření, hlavní Alza a nejvýš 5 posledních chyb z logu – bez adres produktů, slevových kódů, názvů koupeného zboží a čísel objednávek. Tento text je součástí adresy stránky, takže ho GitHub dostane už při otevření formuláře; zveřejní se, až hlášení sami odešlete.
- **Ohodnotit rozšíření** otevře po kliknutí stránku rozšíření v obchodě, ze kterého ho máte. Nic se tím neodesílá.
- **Partnerské odkazy Alzy** (AllyZap Extra – připravujeme, zatím je nejde zapnout a rozšíření žádný partnerský kód nepřidává): až je půjde zapnout, po zapnutí se k odkazu na Alzu, na který kliknete v rozšíření (okno, Moje data, přehled roku) nebo v notifikaci, přidá kód partnerského programu Alzy a označení zdroje (utm_source=allyzap). Adresy Alzy rozšíření ukládá bez sledovacích parametrů (utm_…, IDP, gclid a podobné) a odkaz s kódem skládá až při kliknutí. Alza tak pozná, že nákup přišel z AllyZap, a autorovi vyplatí provizi; uloží si přitom vlastní cookie podle svých zásad. Rozšíření autorovi ani nikomu jinému nic neposílá a na stránkách Alzy odkazy nemění. Když na Alzu přijdete odkazem jiného partnera (parametr IDP v adrese), rozšíření si v prohlížeči uloží jen čas této návštěvy (číslo partnera ne) a svůj kód na téže Alze 24 hodin nepřidá – nákup, ke kterému vás přivedl jiný partner, AllyZap nepřebije.
- **Odkaz na příběh roku** (jen když ho sami vytvoříte tlačítkem Odkaz v příběhu Rok s AllyZap): údaje příběhu (čísla roku, názvy a obrázky produktů) se zakódují přímo do odkazu allyzap.cz/rok#… za znak #. Tuto část adresy prohlížeč serveru neposílá, takže ji allyzap.cz nedostane ani neuloží – příběh si složí prohlížeč toho, komu odkaz pošlete. Rozšíření nic nenahrává; odkaz posíláte vy. Odkaz neobsahuje výdejní místo ani čas nákupu, částky jen když je zaškrtnete. Kdo odkaz má, příběh uvidí; stránka nic neměří.
- **Safari:** notifikace zobrazuje aplikace AllyZap přes macOS. Aplikace nic neodesílá a nemá přístup k internetu.

Kromě výše popsaného se autorovi ani žádné třetí straně nic neposílá. Žádná analytika, žádné sledování, žádné reklamy, žádný prodej dat.

## Oprávnění

- **Přístup k alza.cz, alza.sk a alza.hu** (`www.alza.*` a obrázky produktů z `image.alza.*`) – ceny na stránkách Alzy, načítání cen, obsahu hlídaných seznamů a vašich objednávek, obrázky produktů v notifikacích.
- **Úložiště a neomezené úložiště** (`storage`, `unlimitedStorage`) – data popsaná výše, jen ve vašem prohlížeči. Historie cen za delší dobu by se do základního limitu úložiště nevešla.
- **Alarmy** – pravidelná kontrola hlídaných produktů na pozadí.
- **Notifikace** – upozornění na změny cen, dosažené cílové ceny, cashback, konec záruky a platnosti poukazů.
- **Dokument na pozadí** (`offscreen`, jen Chrome a Edge) – kontrola na pozadí v něm načítá a čte stránky Alzy. Nic nezobrazuje a jiné weby nenačítá.
- **Zprávy pro aplikaci** (`nativeMessaging`, jen Safari) – rozšíření jimi předává notifikace aplikaci AllyZap ve vašem Macu. S jinou aplikací nekomunikuje.
- **Volitelný přístup k pdf.alza.cz, .sk a .hu** – jen pro Faktury za rok (AllyZap Extra – připravujeme): rozšíření o něj požádá až po kliknutí na Stáhnout faktury a stahuje z něj PDF vašich faktur do ZIPu ve vašem počítači.

## Vaše data máte pod kontrolou

V nastavení rozšíření si data můžete zálohovat (soubor JSON – obsahuje i kódy vašich poukazů, nikomu ho neposílejte), historii cen exportovat (CSV) a načtené nákupy smazat. Tlačítko **Smazat všechna data** smaže všechno kromě nastavení, logu chyb, záznamu o jednorázových opravách dat a údaje o tom, které novinky jste viděli. Log chyb smažete tlačítkem **Vymazat log chyb** (Nastavení → Obecné → Diagnostika). Hlídání ceny po nákupu i Moje nákupy jde vypnout. V Chrome, Edge a Firefoxu smaže všechna data včetně nastavení a logu chyb i odinstalace rozšíření. V Safari před smazáním aplikace použijte Smazat všechna data a Vymazat log chyb; nastavení rozšíření může v Macu zůstat i potom.

## Ostatní

- AllyZap není určený dětem a žádné údaje o dětech nezpracovává.
- Je to neoficiální projekt bez vazby na Alza.cz a.s. Na vaše nákupy a používání webu Alzy se vztahují zásady ochrany osobních údajů Alzy.
- Změny těchto zásad se zveřejní v tomto souboru (historie změn je v repozitáři).
- Dotazy: [Issues na GitHubu](https://github.com/Pnaky/AllyZap/issues). Bezpečnostní problém hlaste neveřejně podle [SECURITY.md](SECURITY.md).

---

# Privacy Policy – AllyZap

Effective 20 December 2026 for the AllyZap extension for Chrome, Microsoft Edge and Firefox and for the AllyZap app with its Safari extension (macOS).

**In short:** AllyZap does not collect any personal data. It has no server of its own, no account, no analytics and no ads. Everything the extension remembers stays in your browser only (in Safari, on your Mac). Neither the author nor anyone else has access to it.

## What the extension stores and where

Only locally, in the extension's storage in your browser:

- **Prices and price history** of products you view or watch on Alza (saved only while you are logged in to Alza – Alza shows different prices to different customers).
- **Your settings and lists:** watched shopping lists and products, target prices, the time you opened viewed products, discount codes shown on products, cashback reminders, a monthly budget.
- **What you enter yourself:** vouchers and discount codes saved in the voucher wallet (for a used voucher also the time of use and the order number), notes on products, hidden products and brands.
- **Items you bought:** price watching after purchase reads your Alza orders within the return period with your Alza login – 14 days, or 30 (Alza Premium) or a custom period of up to 90 days in the settings (can be turned off). Stored are the items (name, product address, image), date, price, quantity and the end of the return period. The optional My purchases feature (off by default) reads your whole order archive and also stores the brand and category of the items, the order number, warranty length, purchase flags (can be claimed, returned, claimed, business purchase) and an overview of orders (number, date, amount, name of the delivery place – for Your year with AllyZap).
- **Account fingerprint:** 4 characters of a hash of your Alza account number with a random salt – only to notice that a different account logged in. The account number itself is not stored and cannot be derived from the fingerprint.
- **Shopping journal** (can be turned off and deleted): when you first opened a product, the cart contents (product numbers), reported price drops and target prices and clicks on notifications – separately for each Alza account (by the account fingerprint); entries older than 13 months are deleted. From it, My purchases and price history the browser calculates Your year with AllyZap.
- **Operational records:** a log of the last 50 background check runs (when a check ran, which watched lists and products it went through and what changed) and the extension's error log (at most 200 entries: time, extension version, the error text and the address of the Alza page where the error occurred – so also a product address). They help find faults and do not leave your browser unless you send them yourself (a bug report, the diagnostics file).

**Not stored:** your name, e-mail, phone, address, payment details, password or account number.

## Who the extension talks to

- **Only Alza's websites** (www.alza.cz, .sk, .hu and their servers for images, reviews and documents), with your login. It loads the same pages and data you can open on Alza yourself: product prices, the contents of watched lists, your orders. Reviews and invoices are loaded only after you click. The **Add with code** button sends Alza, after you click it, a request to put the product with its discount code into the cart; without your click the extension adds nothing to the cart, and it never orders anything by itself.
- **Price comparison sites** (Heureka, Zboží.cz, Árukereső) on the product page: their icons load directly from those sites. The comparison site therefore receives your IP address and standard request data (such as the browser type and possibly its own cookies), but not the page you came from. Clicking an icon opens the comparison site in a new tab and searches it for the product name.
- **Report a bug** opens, after a click, a form on GitHub with a pre-filled text: the extension version, browser and system, extension language, your main Alza and up to 5 of the last errors from the log – without product addresses, discount codes, names of bought items or order numbers. This text is part of the page address, so GitHub receives it as soon as the form opens; it becomes public only when you submit the report yourself.
- **Rate the extension** opens, after a click, the extension's page in the store you got it from. Nothing is sent.
- **Alza partner links** (AllyZap Extra – coming soon, they cannot be turned on yet and the extension adds no partner code): once they can be and you turn them on, the Alza partner programme code and a source tag (utm_source=allyzap) are added to an Alza link you click in the extension (window, My data, year review) or in a notification. The extension stores Alza addresses without tracking parameters (utm_…, IDP, gclid and similar) and builds the link with the code only when you click. Alza thus knows the purchase came from AllyZap and pays the author a commission; it sets its own cookie under its own policy. The extension sends nothing to the author or anyone else and does not change links on Alza pages. If you arrive at Alza through another partner's link (IDP parameter in the address), the extension stores only the time of that visit in your browser (not the partner number) and does not add its code on that Alza for 24 hours – AllyZap does not take over a purchase another partner referred you to.
- **Year story link** (only when you create it with the Link button in the Year with AllyZap story): the story data (year figures, product names and images) is encoded right into the link allyzap.cz/year#… after the # sign. Browsers never send this part of the address to the server, so allyzap.cz neither receives nor stores it – the story is put together by the browser of whoever you send the link to. The extension uploads nothing; you send the link yourself. The link contains no pickup place or purchase time, and amounts only if you tick them. Anyone with the link can see the story; the page tracks nothing.
- **Safari:** notifications are shown by the AllyZap app through macOS. The app sends nothing and does not access the internet.

Apart from what is described above, nothing is sent to the author or any third party. No analytics, no tracking, no ads, no selling of data.

## Permissions

- **Access to alza.cz, alza.sk and alza.hu** (`www.alza.*` and product images from `image.alza.*`) – prices on Alza pages, loading prices, the contents of watched lists and your orders, product images in notifications.
- **Storage and unlimited storage** (`storage`, `unlimitedStorage`) – the data described above, in your browser only. A price history kept over a long time would not fit into the basic storage limit.
- **Alarms** – the regular background check of watched products.
- **Notifications** – alerts about price changes, reached target prices, cashback, warranty ends and voucher expiry.
- **Offscreen document** (`offscreen`, Chrome and Edge only) – the background check loads and reads Alza pages in it. It displays nothing and loads no other websites.
- **Messages to the app** (`nativeMessaging`, Safari only) – the extension uses them to hand notifications over to the AllyZap app on your Mac. It does not communicate with any other app.
- **Optional access to pdf.alza.cz, .sk and .hu** – only for Invoices for the year (AllyZap Extra – coming soon): the extension asks for it only after you click Download invoices and downloads the PDFs of your invoices from it into a ZIP on your computer.

## You are in control

In the extension settings you can back up your data (a JSON file – it contains your voucher codes, so don't share it), export the price history (CSV) and delete loaded purchases. The **Delete all data** button deletes everything except the settings, the error log, the record of one-off data repairs and the note of which news you have seen. You delete the error log with **Clear error log** (Settings → General → Diagnostics). Price watching after purchase and My purchases can be turned off. In Chrome, Edge and Firefox, uninstalling the extension also deletes all its data, including the settings and the error log. In Safari, use Delete all data and Clear error log before removing the app; the extension's settings may stay on your Mac even after that.

## Other

- AllyZap is not directed at children and processes no data about children.
- It is an unofficial project not affiliated with Alza.cz a.s. Alza's own privacy policy applies to your purchases and your use of the Alza website.
- Changes to this policy are published in this file (the history is in the repository).
- Questions: [GitHub Issues](https://github.com/Pnaky/AllyZap/issues). Report security problems privately as described in [SECURITY.md](SECURITY.md).
