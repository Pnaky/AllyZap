// Karty příběhu roku (Rok s AllyZap) z dat roku – sdílí rozšíření (src/extra/year.js) a web allyzap.cz (stránka /rok,
// kopie web/assets/story-cards.js z web/tools/import.mjs). Rozšíření z přehledu roku (AlzaYear.compute) udělá data
// příběhu (fromStats), web je dostane z odkazu – a obojí z nich skládá stejné karty (build) s texty YEAR_TEXTS
// (src/extra/year-texts.js) v jazyce toho, kdo příběh vytvořil. Karty kreslí AllyZapStory (story.js).
//
// Odkaz: allyzap.cz/rok#<data> – pack() data zkrátí (kódy obrázků místo adres, dny místo časů, názvy nejvýš 70 znaků,
// bez výdejního místa; částky jen na přání) a AllyZapStory.encode je zkomprimuje do adresy. Část za # se serveru
// neposílá – data neopustí prohlížeč, dokud odkaz sami nepošlete. unpack() je vrátí zpět (s kontrolou typů).
globalThis.AllyZapStoryCards = (() => {
  const LOCALES = { cs: "cs-CZ", sk: "sk-SK", hu: "hu-HU", en: "en-GB" };
  // Měna a formát částek jako AlzaCore.formatPrice (Kč a Ft bez desetinných míst, € se dvěma)
  const DOMAINS = { alza_cz: { currency: "Kč", locale: "cs-CZ" }, alza_sk: { currency: "€", locale: "sk-SK" }, alza_hu: { currency: "Ft", locale: "cs-CZ" } };
  const DAY = 24 * 60 * 60 * 1000;

  const fill = (text, params) => String(text).replace(/\{(\d)\}/g, (match, index) => params[index] ?? match);

  // Tvar jednotky podle počtu: text „1|2–4|5 a víc“ (čeština, slovenština; angličtina „order|orders|orders“),
  // text bez „|“ (maďarština) beze změny. Desetinné číslo a 0 = poslední tvar
  function pluralForm(text, count) {
    const forms = String(text).split("|");
    if (forms.length === 1) return forms[0];
    const value = Math.abs(Number(count));
    if (value === 1) return forms[0];
    return Number.isInteger(value) && value >= 2 && value <= 4 ? forms[1] : forms[forms.length - 1];
  }

  // Texty v jazyce (YEAR_TEXTS z year-texts.js; chybějící z češtiny). Rok před letošním (year): místo „letos / loni“
  // text <klíč>Past s rokem {8} a rokem před ním {9}
  function translator(texts, lang, year = null) {
    const dictionary = { cs: "cz", sk: "sk", hu: "hu", en: "en" }[lang] || "cz";
    const past = Number.isInteger(year) && year < new Date().getFullYear();
    const text = (key) => texts[dictionary]?.[key] ?? texts.cz?.[key];
    return (key, ...params) => {
      const pastText = past ? text(`${key}Past`) : undefined;
      if (pastText === undefined) return fill(text(key) ?? key, params);
      const all = [...params];
      all[8] = year;
      all[9] = year - 1;
      return fill(pastText, all);
    };
  }

  function moneyFormatter(domain) {
    const { currency, locale } = DOMAINS[domain] || DOMAINS.alza_cz;
    const digits = currency === "€" ? 2 : 0;
    return (value) => `${(Number(value) || 0).toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits })} ${currency}`;
  }

  // Data příběhu z přehledu roku (AlzaYear.compute) – jen to, co karty potřebují
  function fromStats(stats, { year, domain }) {
    const { facts } = stats;
    const product = (item) => item && { name: item.name || "", image: item.image || null };
    const top = facts.top.map((item) => ({ ...product(item), count: item.count, amount: item.amount, first: item.first }));
    if (top[0] && facts.repeat?.key === facts.top[0].key && facts.repeat.everyDays > 0) top[0].every = facts.repeat.everyDays;
    return {
      year,
      domain,
      orders: stats.orders,
      spent: stats.spent,
      savedPercent: stats.savedPercent,
      saved: { total: stats.saved.total, wait: stats.saved.wait.count, rebuy: stats.saved.rebuy.count, vouchers: stats.saved.vouchers.count },
      think: stats.think && { avg: stats.think.avg, max: stats.think.max, maxName: stats.think.maxName },
      best: stats.best && { ...product(stats.best), percent: stats.best.percent, typical: stats.best.typical, price: stats.best.price },
      persona: stats.persona,
      favorite: stats.favorite && { day: stats.favorite.day, slot: stats.favorite.slot },
      badges: { earned: stats.badges.filter((badge) => badge.earned).map((badge) => badge.id), total: stats.badges.length },
      categories: stats.spend.categories.slice(0, 5).map(({ name, amount }) => [name, amount]),
      pieces: facts.pieces,
      categoryCount: facts.categories,
      yoy: facts.yoy,
      spentLast: facts.spentLast,
      avgOrder: facts.avgOrder,
      everyDays: facts.everyDays,
      recordDay: facts.recordDay && { t: facts.recordDay.t, count: facts.recordDay.count },
      firstOfYear: facts.firstOfYear && { ...product(facts.firstOfYear), t: facts.firstOfYear.t },
      top,
      biggest: facts.biggest && { ...product(facts.biggest), price: facts.biggest.price, t: facts.biggest.t },
      bestMonth: facts.bestMonth,
      streak: facts.streak,
      yearRank: facts.yearRank,
      yearsCount: facts.yearsCount,
      bestYear: facts.bestYear,
      sinceYear: facts.since ? new Date(facts.since).getFullYear() : null,
      firstEver: product(facts.firstEver),
      lifetime: facts.lifetime,
      ordersAll: facts.ordersAll,
      place: facts.place,
    };
  }

  // Karty z dat. options = { texts (YEAR_TEXTS), lang, money?, hideAmounts, forLink, extraOn }
  // forLink = karty v odkazu: bez výdejního místa, času nákupu a poděkování (oslovovalo by příjemce)
  function build(d, { texts, lang, money: moneyOption, hideAmounts = false, forLink = false, extraOn = false }) {
    const t = translator(texts, lang, Number(d.year));
    const locale = LOCALES[lang] || LOCALES.cs;
    const money = moneyOption || moneyFormatter(d.domain);
    const currency = (DOMAINS[d.domain] || DOMAINS.alza_cz).currency;
    const number = (value, digits = 0) => Number(value).toLocaleString(locale, { maximumFractionDigits: digits });
    const dateText = (time) => new Date(time).toLocaleDateString(locale, { day: "numeric", month: "long" });
    const monthName = (month) => {
      const label = new Date(2024, month, 1).toLocaleDateString(locale, { month: "long" });
      return label.charAt(0).toLocaleUpperCase(locale) + label.slice(1);
    };
    const dayName = (day, style) => new Intl.DateTimeFormat(locale, { weekday: style }).format(new Date(2024, 0, 1 + day));
    // Jednotka dní po čísle (čeština a slovenština skloňují, desetinné číslo = 2. pád)
    const daysUnit = (value) => (!Number.isInteger(value) ? t("daysDecimal") : t(value === 1 ? "daysOne" : value >= 2 && value <= 4 ? "daysFew" : "daysMany"));
    const favoriteShort = () => `${dayName(d.favorite.day, "short")} ${d.favorite.slot * 3}–${d.favorite.slot * 3 + 3} h`;
    const imageOk = (image) => Boolean(globalThis.AllyZapStory?.imageUrl(image, 400));

    const cards = [];
    const has = (value) => !hideAmounts && Number.isFinite(value) && value > 0;
    const amount = (value) => (has(value) ? number(Math.round(value)) : null);
    const add = (theme, blocks, extra = {}) => cards.push({ theme, blocks: blocks.filter(Boolean), ...extra });
    const kicker = (text) => ({ type: "kicker", text });
    const title = (text, size = "m") => text && { type: "title", text, size };
    // value = číslo, ke kterému na stránce naskočí počítadlo (jen celá čísla)
    const huge = (text, unit = "", value = null) => text && { type: "huge", text: String(text), unit, value: Number.isFinite(value) ? Math.round(value) : null };
    const money$ = (value) => huge(amount(value), currency, value);
    const text = (value) => value && { type: "text", text: value };
    const photo = (item, size = 260) => item?.image && imageOk(item.image) && { type: "photo", image: item.image, size };
    const yoyKind = d.yoy === null || d.yoy === undefined ? null : d.yoy > 5 ? "more" : d.yoy < -5 ? "less" : "same";
    const yoyText = yoyKind && t(yoyKind === "more" ? "storyYoyMore" : yoyKind === "less" ? "storyYoyLess" : "storyYoySame", number(Math.abs(d.yoy)));
    const quiz = yoyKind && has(d.spentLast) && has(d.spent);

    add("dark", [kicker(t("storyIntroKicker")), huge(d.year), title(t("storyIntroTitle")), text(t("storyIntroFoot"))]);

    // Kvíz: kolik letos proti loňsku (jen s loňskými objednávkami a s částkami), odhalení na další kartě
    if (quiz) {
      add("light", [kicker(t("storyQuizKicker")), title(t("storyQuizTitle"), "s"), money$(d.spentLast), text(t("storyQuizQuestion")), { type: "quiz", answer: yoyKind, options: [["more", t("quizMore")], ["same", t("quizSame")], ["less", t("quizLess")]] }], { quiz: true });
      // Odhalení: „Trefa!“ / „Tentokrát vedle.“ podle tipu (AllyZapStory.kickerText)
      add("dark", [{ type: "kicker", text: t("storyRevealKicker"), verdict: { answer: yoyKind, right: t("quizRight"), wrong: t("quizWrong") } }, money$(d.spent), title(yoyText), has(d.avgOrder) && text(t("storyRevealText", money(d.avgOrder)))]);
    }

    if (d.pieces > 0) {
      add("light", [kicker(t("storyNumbersKicker")), huge(number(d.pieces), t("warrantyUnit"), d.pieces), title(t("storyNumbersTitle", d.orders, d.categoryCount, pluralForm(t("ordersIn"), d.orders), pluralForm(t("categoriesFrom"), d.categoryCount))), text(quiz ? null : yoyText)]);
    }

    // Tempo: jak často letos chodil balík, rekordní den. Od 10 dní celá čísla, pod tím na desetiny
    const pace = d.everyDays >= 10 ? Math.round(d.everyDays) : d.everyDays;
    if (pace && d.orders >= 3) {
      add("dark", [kicker(t("storyPaceKicker")), title(t("storyPaceTitle"), "s"), huge(number(pace, 1), daysUnit(pace)), text(d.recordDay ? t("storyRecordDay", dateText(d.recordDay.t), d.recordDay.count) : null)]);
    }

    if (d.firstOfYear) {
      const when = new Date(d.firstOfYear.t).toLocaleString(locale, forLink ? { day: "numeric", month: "long" } : { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
      add("light", [kicker(t("storyFirstKicker", d.year)), photo(d.firstOfYear), title(when), text(d.firstOfYear.name)]);
    }

    // Žebříček roku jako odpočet: 3. a 2. místo s fotkou, jednička jako účtenka roku, nakonec celá pětka
    if (d.top.length >= 3) {
      const countText = (item) => (item.count > 1 ? t("storyTopCount", item.count) : has(item.amount) ? money(item.amount) : t("storyTopCount", 1));
      const placeText = (item) => (item.count > 1 && has(item.amount) ? `${countText(item)} · ${money(item.amount)}` : countText(item));
      add("dark", [kicker(t("storyTopKicker")), title(t("storyCountdownTitle"), "l"), text(t("storyCountdownText"))]);
      [2, 1].forEach((index) => {
        const item = d.top[index];
        add("light", [kicker(t("storyRankPlace", index + 1)), photo(item, 300), title(item.name, "s"), text(placeText(item))]);
      });
      const first = d.top[0];
      const rows = [[t("receiptBought"), `${first.count}×`], [t("receiptFirst"), dateText(first.first)]];
      if (first.every > 0) rows.push([t("receiptRhythm"), `${first.every} ${daysUnit(first.every)}`]);
      if (has(first.amount)) rows.push([t("receiptTotal"), money(first.amount)]);
      add("dark", [kicker(t("storyRankPlace", 1)), { type: "receipt", head: t("storyReceiptHead", d.year), item: { name: first.name, image: first.image }, rows }, text(t("storyReceiptText"))]);
      add("light", [kicker(t("storyTopKicker")), title(t("storyTopTitle")), { type: "top", items: d.top.map((item) => ({ image: item.image, name: item.name, sub: countText(item) })) }]);
    }

    if (d.biggest) {
      add("light", [kicker(t("storyBiggestKicker")), photo(d.biggest), money$(d.biggest.price), title(d.biggest.name, "s"), text(dateText(d.biggest.t))]);
    }

    if (d.categories.length >= 3) {
      add("light", [kicker(t("storyRankKicker")), title(t("tileSpend")), { type: "rank", items: d.categories.map(([category, value]) => [category, has(value) ? money(value) : ""]) }]);
    }

    if (d.bestMonth) {
      add("dark", [kicker(t("storyMonthKicker")), title(monthName(d.bestMonth.month), "l"), text([has(d.bestMonth.amount) ? t("storyMonthText", money(d.bestMonth.amount)) : "", d.streak >= 2 ? t("streakText", d.streak) : ""].filter(Boolean).join(" "))]);
    }

    // Souboj se sebou: pořadí roku mezi všemi roky na Alze
    if (d.yearRank && d.yearsCount >= 2) {
      const record = d.yearRank === 1;
      const holder = !record && d.bestYear ? (has(d.bestYear.amount) ? t("storyRankHolderAmount", d.bestYear.year, money(d.bestYear.amount)) : t("storyRankHolder", d.bestYear.year)) : null;
      add(record ? "lime" : "dark", [kicker(t("storyRankYearKicker")), huge(`#${d.yearRank}`), title(t(record ? "storyRankYearRecord" : "storyRankYearTitle", d.yearsCount)), text(holder || t("storyRankYearRecordText", d.yearsCount))]);
    }

    // Úspora: mezikarta a limetková karta
    const savedCount = d.saved.wait + d.saved.rebuy + d.saved.vouchers;
    if (savedCount > 0) {
      const parts = [["savedWait", d.saved.wait], ["savedRebuy", d.saved.rebuy], ["savedVouchers", d.saved.vouchers]].filter(([, value]) => value).map(([key, value]) => t(key, value));
      add("dark", [title(t("storyBreakTitle"), "l"), text(t("storyBreakText"))]);
      add("lime", [
        kicker(t("storySavedKicker")),
        has(d.saved.total) ? money$(d.saved.total) : huge(`${savedCount}×`),
        title(has(d.saved.total) && d.savedPercent ? t("storySavedTitle", number(d.savedPercent, 1)) : t("storySavedTitleCount", savedCount)),
        text(parts.join(" · ")),
      ]);
    }

    if (d.think && d.think.max >= 1 && d.think.maxName) {
      add("light", [kicker(t("storyWaitKicker")), title(t("storyWaitTitle"), "s"), huge(number(d.think.max), daysUnit(Math.round(d.think.max)), d.think.max), text(d.think.maxName)]);
    }

    if (d.best) {
      const prices = has(d.best.typical) && has(d.best.price) ? ` · ${money(d.best.typical)} → ${money(d.best.price)}` : "";
      add("light", [kicker(t("storyBestKicker")), photo(d.best, 240), huge(`−${number(d.best.percent)}`, "%", d.best.percent), title(t("storyBestTitle"), "s"), text(`${d.best.name || ""}${prices}`)]);
    }

    if (d.persona) {
      const grid = [];
      if (d.favorite) grid.push([t("gridWhen"), favoriteShort()]);
      // Výdejní místo zkrácené: „AlzaBox - Jenštejn - Hradní (…)“ → „AlzaBox Jenštejn“
      if (d.place && !forLink) grid.push([t("gridPlace"), d.place.replace(/\s*\(.*\)\s*$/, "").split(" - ").slice(0, 2).join(" ")]);
      if (d.think) grid.push([t("gridThink"), `${number(d.think.avg)} ${daysUnit(Math.round(d.think.avg))}`]);
      if (d.sinceYear) grid.push([t("gridSince"), String(d.sinceYear)]);
      add("dark", [kicker(t("storyPersonaKicker")), title(t(`persona_${d.persona}`), "l"), text(t(`persona_${d.persona}Text`)), grid.length && { type: "grid", items: grid.slice(0, 4) }]);
    }

    // Stroj času: od kdy na Alze nakupujete a kolik jste tam od té doby nechali
    if (d.sinceYear && d.sinceYear < d.year && d.firstEver) {
      add("light", [kicker(t("storyPastKicker")), title(t("storyPastTitle"), "s"), huge(d.sinceYear), photo(d.firstEver, 200), text(t("storyPastText", d.firstEver.name))]);
      if (has(d.lifetime)) add("dark", [kicker(t("storyLifetimeKicker", d.sinceYear)), money$(d.lifetime), title(t("storyLifetimeTitle", number(d.ordersAll), pluralForm(t("ordersIn"), d.ordersAll)))]);
    }

    if (d.badges.earned.length) {
      add("dark", [kicker(t("storyBadgesKicker")), title(t("storyBadgesTitle", d.badges.earned.length, d.badges.total), "l"), { type: "chips", items: d.badges.earned.map((id) => t(`badge_${id}`)) }]);
    }

    const sum = [[number(d.orders), pluralForm(t("statOrders"), d.orders)]];
    if (d.pieces > d.orders) sum.push([number(d.pieces), pluralForm(t("numPieces"), d.pieces)]);
    if (savedCount > 0) sum.push([has(d.saved.total) ? `${amount(d.saved.total)} ${currency}` : `${savedCount}×`, t("statSaved")]);
    if (d.yearRank && d.yearsCount >= 2) sum.push([`#${d.yearRank}`, t("statYearRank", d.yearsCount)]);
    if (d.top[0]?.count > 1) sum.push([`${d.top[0].count}×`, d.top[0].name]);
    if (d.bestMonth) sum.push([monthName(d.bestMonth.month), t("tileBestMonth")]);
    add("dark", [kicker(t("storySummaryKicker", d.year)), title(t("storySummaryTitle")), { type: "sum", items: sum.slice(0, 6) }]);

    // Poděkování na konec (v odkazu ne – web tam má pozvánku „Teď vy“)
    if (!forLink) add("lime", [kicker(t("thanksKicker")), huge(t("thanksBig")), title(t("thanksTitle", d.year)), text(`${t("thanksText", d.year + 1)}${extraOn ? ` ${t("thanksExtra")}` : ""}`)]);
    return cards;
  }

  // Obrázek roku pro chaty (WhatsApp, Messenger): jedna karta se vším hlavním – kusy, objednávky, tři nejčastější
  // produkty s fotkou a čtyři čísla; ukládá se a sdílí jako obrázek, nic se nenahrává
  function poster(d, { texts, lang, money: moneyOption, hideAmounts = false }) {
    const t = translator(texts, lang, Number(d.year));
    const locale = LOCALES[lang] || LOCALES.cs;
    const money = moneyOption || moneyFormatter(d.domain);
    const number = (value) => Number(value).toLocaleString(locale, { maximumFractionDigits: 0 });
    const has = (value) => !hideAmounts && Number.isFinite(value) && value > 0;
    const monthName = (month) => {
      const label = new Date(2024, month, 1).toLocaleDateString(locale, { month: "long" });
      return label.charAt(0).toLocaleUpperCase(locale) + label.slice(1);
    };
    const savedCount = d.saved.wait + d.saved.rebuy + d.saved.vouchers;
    const sum = [];
    if (has(d.spent)) sum.push([money(d.spent), t("posterSpent")]);
    if (savedCount > 0) sum.push([has(d.saved.total) ? money(d.saved.total) : `${savedCount}×`, t("statSaved")]);
    if (d.yearRank && d.yearsCount >= 2) sum.push([`#${d.yearRank}`, t("statYearRank", d.yearsCount)]);
    if (d.persona) sum.push([t(`persona_${d.persona}`), t("storyPersonaKicker")]);
    if (d.bestMonth) sum.push([monthName(d.bestMonth.month), t("tileBestMonth")]);
    const count = (item) => (item.count > 1 ? t("storyTopCount", item.count) : has(item.amount) ? money(item.amount) : t("storyTopCount", 1));
    return {
      theme: "dark",
      blocks: [
        { type: "kicker", text: t("posterKicker", d.year) },
        { type: "huge", text: number(d.pieces || d.orders), unit: d.pieces ? t("warrantyUnit") : "", value: null },
        { type: "title", text: t("storyNumbersTitle", d.orders, d.categoryCount, pluralForm(t("ordersIn"), d.orders), pluralForm(t("categoriesFrom"), d.categoryCount)), size: "s" },
        d.top.length && { type: "top", items: d.top.slice(0, 3).map((item) => ({ image: item.image, name: item.name, sub: count(item) })) },
        sum.length && { type: "sum", items: sum.slice(0, 4) },
        { type: "text", text: t("posterCta") },
      ].filter(Boolean),
    };
  }

  // === Kompaktní data pro odkaz ===

  const IMAGE_PREFIX = /^https:\/\/image\.alza\.(cz|sk|hu)\/products\//;
  // Obrázek: „https://image.alza.cz/products/ABC1/ABC1.jpg“ → „cz:ABC1“, jinak cesta za /products/ s předponou domény
  const packImage = (url) => {
    const match = typeof url === "string" && url.match(IMAGE_PREFIX);
    if (!match) return null;
    const rest = url.slice(match[0].length).split("?")[0];
    const short = rest.match(/^([^/]+)\/\1\.jpg$/);
    return `${match[1]}:${short ? short[1] : rest}`;
  };
  const unpackImage = (value) => {
    const match = typeof value === "string" && value.match(/^(cz|sk|hu):([\w./-]+)$/);
    if (!match || match[2].includes("..")) return null;
    const path = match[2].includes("/") ? match[2] : `${match[2]}/${match[2]}.jpg`;
    return `https://image.alza.${match[1]}/products/${path}`;
  };
  // Čas → den (místní datum jako číslo dne od 1970) a zpět (poledne toho dne – datum sedí v každém pásmu)
  const packDay = (time) => {
    if (!Number.isFinite(time)) return null;
    const date = new Date(time);
    return Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY);
  };
  const unpackDay = (day) => {
    if (!Number.isInteger(day) || day < 0 || day > 200000) return null;
    const date = new Date(day * DAY);
    return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 12).getTime();
  };
  const short = (value) => String(value || "").slice(0, 70);

  // Data pro odkaz: produkty [název, obrázek, …], časy jako dny, částky jen withAmounts, bez výdejního místa
  function pack(d, { withAmounts = false } = {}) {
    const money = (value) => (withAmounts && Number.isFinite(value) ? Math.round(value) : null);
    const product = (item) => (item ? [short(item.name), packImage(item.image)] : null);
    return {
      y: d.year,
      dm: d.domain,
      o: d.orders,
      s: money(d.spent),
      sp: withAmounts ? d.savedPercent : null,
      sv: [money(d.saved.total), d.saved.wait, d.saved.rebuy, d.saved.vouchers],
      th: d.think ? [Math.round(d.think.avg * 10) / 10, Math.round(d.think.max), short(d.think.maxName)] : null,
      be: d.best ? [...product(d.best), d.best.percent, money(d.best.typical), money(d.best.price)] : null,
      pe: d.persona,
      fa: d.favorite ? [d.favorite.day, d.favorite.slot] : null,
      bg: [d.badges.earned, d.badges.total],
      ca: d.categories.map(([category, value]) => [short(category), money(value)]),
      pc: d.pieces,
      cc: d.categoryCount,
      yo: d.yoy,
      sl: money(d.spentLast),
      ao: money(d.avgOrder),
      ed: d.everyDays,
      rd: d.recordDay ? [packDay(d.recordDay.t), d.recordDay.count] : null,
      fy: d.firstOfYear ? [...product(d.firstOfYear), packDay(d.firstOfYear.t)] : null,
      tp: d.top.map((item) => [...product(item), item.count, money(item.amount), packDay(item.first), item.every || null]),
      bi: d.biggest ? [...product(d.biggest), money(d.biggest.price), packDay(d.biggest.t)] : null,
      bm: d.bestMonth ? [d.bestMonth.month, money(d.bestMonth.amount)] : null,
      st: d.streak,
      yr: d.yearRank,
      yc: d.yearsCount,
      by: d.bestYear ? [d.bestYear.year, money(d.bestYear.amount)] : null,
      si: d.sinceYear,
      fe: product(d.firstEver),
      lt: money(d.lifetime),
      oa: d.ordersAll,
    };
  }

  // Zpět na data příběhu – s kontrolou typů (odkaz může být podvržený): čísla jako čísla, texty jako krátké řetězce,
  // obrázky jen z image.alza.*. Co nesedí, je null / prázdné. Neplatná data = null
  function unpack(p) {
    if (!p || typeof p !== "object") return null;
    const num = (value, max = 1e10) => (Number.isFinite(value) && Math.abs(value) <= max ? value : null);
    const int = (value, max = 1e10) => (Number.isInteger(value) && value >= 0 && value <= max ? value : null);
    const str = (value, max = 80) => (typeof value === "string" ? value.slice(0, max) : "");
    const arr = (value, max = 10) => (Array.isArray(value) ? value.slice(0, max) : []);
    const product = (value) => (Array.isArray(value) ? { name: str(value[0]), image: unpackImage(value[1]) } : null);
    const year = int(p.y, 3000);
    if (!year || !int(p.o, 1e6)) return null;
    const sv = arr(p.sv, 4);
    const th = Array.isArray(p.th) ? p.th : null;
    const be = Array.isArray(p.be) ? p.be : null;
    const bg = arr(p.bg, 2);
    return {
      year,
      domain: Object.hasOwn(DOMAINS, p.dm) ? p.dm : "alza_cz",
      orders: int(p.o, 1e6),
      spent: num(p.s),
      savedPercent: num(p.sp, 100),
      saved: { total: num(sv[0]), wait: int(sv[1], 1e5) || 0, rebuy: int(sv[2], 1e5) || 0, vouchers: int(sv[3], 1e5) || 0 },
      think: th ? { avg: num(th[0], 1e4) || 0, max: num(th[1], 1e4) || 0, maxName: str(th[2]) } : null,
      best: be && num(be[2], 100) ? { ...product(be), percent: num(be[2], 100), typical: num(be[3]), price: num(be[4]) } : null,
      persona: typeof p.pe === "string" && /^[a-z]{1,20}$/.test(p.pe) ? p.pe : null,
      favorite: Array.isArray(p.fa) && int(p.fa[0], 6) !== null && int(p.fa[1], 7) !== null ? { day: p.fa[0], slot: p.fa[1] } : null,
      badges: { earned: arr(bg[0], 20).filter((id) => typeof id === "string" && /^[a-z]{1,20}$/.test(id)), total: int(bg[1], 50) || 0 },
      categories: arr(p.ca, 5)
        .filter(Array.isArray)
        .map(([category, value]) => [str(category), num(value)]),
      pieces: int(p.pc, 1e6) || 0,
      categoryCount: int(p.cc, 1e4) || 0,
      yoy: num(p.yo, 1e6),
      spentLast: num(p.sl),
      avgOrder: num(p.ao),
      everyDays: num(p.ed, 400),
      recordDay: Array.isArray(p.rd) && unpackDay(p.rd[0]) && int(p.rd[1], 1e4) ? { t: unpackDay(p.rd[0]), count: p.rd[1] } : null,
      firstOfYear: Array.isArray(p.fy) && unpackDay(p.fy[2]) ? { ...product(p.fy), t: unpackDay(p.fy[2]) } : null,
      top: arr(p.tp, 5)
        .filter(Array.isArray)
        .map((item) => ({ ...product(item), count: int(item[2], 1e4) || 1, amount: num(item[3]), first: unpackDay(item[4]), every: int(item[5], 1e4) })),
      biggest: Array.isArray(p.bi) ? { ...product(p.bi), price: num(p.bi[2]), t: unpackDay(p.bi[3]) } : null,
      bestMonth: Array.isArray(p.bm) && int(p.bm[0], 11) !== null ? { month: p.bm[0], amount: num(p.bm[1]) } : null,
      streak: int(p.st, 12) || 0,
      yearRank: int(p.yr, 100),
      yearsCount: int(p.yc, 100) || 0,
      bestYear: Array.isArray(p.by) && int(p.by[0], 3000) ? { year: p.by[0], amount: num(p.by[1]) } : null,
      sinceYear: int(p.si, 3000),
      firstEver: product(p.fe),
      lifetime: num(p.lt),
      ordersAll: int(p.oa, 1e6) || 0,
      place: null,
    };
  }

  return { build, poster, fromStats, pack, unpack, translator, pluralForm, LOCALES };
})();
