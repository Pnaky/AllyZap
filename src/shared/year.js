// Výpočet přehledu Rok s AllyZap a měsíčního souhrnu (AllyZap Extra). Jen z dat v prohlížeči, která rozšíření
// prokazatelně vidělo – žádné odhady typu „mohli jste ušetřit“:
//   - nákupy a objednávky z Mých nákupů (storageKeys.owned / ownedOrders – jen přihlášený účet),
//   - deník nákupů (storageKeys.journal): první otevření produktu, košík, ohlášené změny, kliky na notifikace,
//   - historie cen (cena při prvním otevření, obvyklá cena před nákupem),
//   - peněženka poukazů (použité poukazy s pevnou částkou).
// Ušetřeno = „počkali jste“ (cena při prvním otevření − cena nákupu) + „vráceno a koupeno levněji“ (vrácený nákup
// a levnější nový do 45 dní) + poukazy z peněženky. Stejný nákup se nepočítá dvakrát.
const AlzaYear = {
  dayMs: 24 * 60 * 60 * 1000,
  rebuyWindowDays: 45, // Vrácený nákup a nový levnější nákup téhož zboží nejvýš tolik dní po sobě
  alertWindowDays: 30, // Nákup nejvýš tolik dní po ohlášeném zlevnění / cílové ceně = „nákup po upozornění“
  cartWindowMs: 6 * 60 * 60 * 1000, // Košík v tomto prohlížeči nejvýš tolik před objednávkou = objednávka odsud
  minSavingRatio: 0.01, // Rozdíl pod 1 % ceny není úspora (zaokrouhlení, cena s/bez kódu)
  slots: 8, // Dny × 3hodinová okna (0–3, 3–6 … 21–24) pro „Kdy nakupujete“
  placesShown: 6, // Míst doručení v přehledu roku

  // Rozsah kalendářního roku / měsíce (místní čas): { from, to }
  yearRange(year) {
    return { from: new Date(year, 0, 1).getTime(), to: new Date(year + 1, 0, 1).getTime() };
  },
  monthRange(year, month) {
    return { from: new Date(year, month, 1).getTime(), to: new Date(year, month + 1, 1).getTime() };
  },

  // Roky, za které jsou objednávky (sestupně)
  getYears(ownedOrders, domain) {
    const orders = ownedOrders?.[domain] && typeof ownedOrders[domain] === "object" ? Object.values(ownedOrders[domain]) : [];
    return [...new Set(orders.map(([time]) => new Date(time).getFullYear()).filter(Number.isFinite))].sort((a, b) => b - a);
  },

  // Nejnižší cena záznamu historie (cena k zaplacení)
  entryPrice(entry) {
    const price = AlzaCore.getLowestPrice(entry?.p);
    return typeof price === "number" && price > 0 ? price : null;
  },

  // Cena v čase: poslední záznam do time, jinak první do 3 dnů po něm
  priceAt(entries, time) {
    if (!Array.isArray(entries) || entries.length === 0) return null;
    let found = null;
    for (const entry of entries) {
      if (entry.t <= time) found = this.entryPrice(entry) ?? found;
      else {
        if (found === null && entry.t - time <= 3 * this.dayMs) found = this.entryPrice(entry);
        break;
      }
    }
    return found;
  },

  // Záloha obvyklé ceny, když hodnocení ceny nemá dost souvislé historie: medián cen za 180 dní před nákupem (aspoň 3 záznamy)
  medianBefore(entries, time) {
    const prices = entries.filter((entry) => entry.t < time && time - entry.t <= AlzaCore.typicalWindowDays * this.dayMs).map((entry) => this.entryPrice(entry)).filter((price) => price > 0).sort((a, b) => a - b);
    if (prices.length < 3) return null;
    const middle = Math.floor(prices.length / 2);
    return prices.length % 2 ? prices[middle] : (prices[middle - 1] + prices[middle]) / 2;
  },

  // Účty deníku, které patří k přihlášenému: jeho otisk a záznamy bez účtu (zapsané dřív, než byl účet znám)
  accountMatches(entryAccount, account) {
    return !account || entryAccount === account || entryAccount === "";
  },

  // Přehled za rozsah { from, to } pro doménu a účet. data = { owned, ownedOrders, journal, histories, vouchers,
  // watched } (histories = { "<doména>_<id>": historie } koupených produktů). Vrací objekt pro přehled roku i souhrn.
  // facts: false = bez údajů za celý rok (facts, spend.months / monthsLast jsou null) – měsíční souhrn, počítadlo
  // úspor a upoutávka v popupu je nepotřebují a počítají se pro víc rozsahů
  compute({ from, to, domain, account = "", owned = {}, ownedOrders = {}, journal = {}, histories = {}, vouchers = {}, watched = 0 }, { facts: withFacts = true } = {}) {
    const within = (time) => Number.isFinite(time) && time >= from && time < to;
    const orders = Object.entries(ownedOrders?.[domain] || {}).filter(([, value]) => Array.isArray(value) && within(value[0]));

    // Nákupy v rozsahu: { key, product, buy }
    const buys = [];
    Object.entries(owned || {}).forEach(([key, product]) => {
      if (product?.domain !== domain || !Array.isArray(product.buys)) return;
      product.buys.forEach((buy) => within(buy?.t) && buys.push({ key, product, buy }));
    });
    // Útrata stejně jako v Mých nákupech: částky objednávek bez vráceného zboží
    const spent = AlzaCore.getOwnedSpending({ [domain]: ownedOrders?.[domain] || {} }, buys, within).reduce((sum, entry) => sum + entry.total, 0);

    const opened = {};
    Object.entries(journal?.opened || {}).forEach(([entryKey, time]) => {
      const [entryAccount, product] = entryKey.split("|");
      if (!this.accountMatches(entryAccount, account) || !Number.isFinite(time)) return;
      if (!opened[product] || time < opened[product]) opened[product] = time;
    });
    const notes = (journal?.notes || []).filter((note) => Array.isArray(note) && this.accountMatches(note[1], account) && String(note[3]).startsWith(`${domain}_`));
    const carts = (journal?.carts || []).filter((cart) => Array.isArray(cart) && cart[2] === domain && this.accountMatches(cart[1], account));

    // Vráceno a koupeno levněji
    const rebuy = { amount: 0, count: 0, keys: new Set() };
    Object.entries(owned || {}).forEach(([key, product]) => {
      if (product?.domain !== domain || !Array.isArray(product.buys)) return;
      const sorted = [...product.buys].filter((buy) => Number.isFinite(buy?.t)).sort((a, b) => a.t - b.t);
      sorted.forEach((buy, index) => {
        const next = sorted[index + 1];
        if (!buy.ret || !next || !within(next.t) || next.t - buy.t > this.rebuyWindowDays * this.dayMs) return;
        if (!(buy.p > 0) || !(next.p > 0) || next.p >= buy.p * (1 - this.minSavingRatio)) return;
        rebuy.amount += (buy.p - next.p) * Math.max(1, Math.min(buy.n || 1, next.n || 1));
        rebuy.count++;
        rebuy.keys.add(`${key}|${next.o}`);
      });
    });

    // Počkali jste: cena při prvním otevření × cena nákupu; rozmýšlení; impulz; nejlepší úlovek
    const wait = { amount: 0, count: 0 };
    const thinkDays = [];
    let longest = null;
    let impulse = 0;
    let best = null;
    let alerts = 0;
    // Rozmýšlení a „počkali jste“ jen u prvního nákupu po prvním otevření – opakovaný nákup (baterie, drogerie) by
    // jinak počítal měsíce od prvního otevření
    const firstBuy = {};
    buys.forEach(({ key, buy }) => {
      if (!buy.ret && opened[key] && opened[key] <= buy.t && (!firstBuy[key] || buy.t < firstBuy[key].t)) firstBuy[key] = buy;
    });
    buys.forEach(({ key, product, buy }) => {
      if (buy.ret) return; // Vrácené zboží se nepočítá
      const firstOpen = opened[key];
      const entries = Array.isArray(histories[key]) ? histories[key] : [];
      if (firstOpen && firstBuy[key] === buy) {
        const days = (buy.t - firstOpen) / this.dayMs;
        thinkDays.push(days);
        if (!longest || days > longest.days) longest = { days, name: product.name || null };
        if (new Date(firstOpen).toDateString() === new Date(buy.t).toDateString()) impulse++;
        const openPrice = this.priceAt(entries, firstOpen);
        if (buy.p > 0 && openPrice && openPrice - buy.p > openPrice * this.minSavingRatio && !rebuy.keys.has(`${key}|${buy.o}`)) {
          wait.amount += (openPrice - buy.p) * Math.max(1, buy.n || 1);
          wait.count++;
        }
      }
      if (buy.p > 0) {
        const before = entries.filter((entry) => entry.t <= buy.t);
        const typical = before.length ? (AlzaCore.getPriceVerdict(before, buy.p, buy.t)?.typical ?? this.medianBefore(before, buy.t)) : null;
        if (typical > 0 && typical > buy.p) {
          const percent = Math.round(((typical - buy.p) / typical) * 100);
          if (!best || percent > best.percent) best = { percent, name: product.name || null, image: product.image || null, price: buy.p, typical, t: buy.t, url: product.url || null };
        }
      }
      if (notes.some((note) => note[3] === key && note[0] <= buy.t && buy.t - note[0] <= this.alertWindowDays * this.dayMs)) alerts++;
    });

    // Poukazy z peněženky použité v rozsahu (pevná částka = úspora; procentní jen počet)
    const voucherStats = { amount: 0, count: 0 };
    Object.values(vouchers || {}).forEach((voucher) => {
      if (voucher?.domain !== domain || !within(voucher.usedAt)) return;
      voucherStats.count++;
      if (voucher.kind === "amount" && voucher.value > 0) voucherStats.amount += voucher.value;
    });

    // Kdy nakupujete: den v týdnu (po = 0) × 3hodinové okno
    const heat = Array.from({ length: 7 }, () => Array(this.slots).fill(0));
    orders.forEach(([, [time]]) => {
      const date = new Date(time);
      heat[(date.getDay() + 6) % 7][Math.floor(date.getHours() / (24 / this.slots))]++;
    });
    let favorite = null;
    heat.forEach((row, day) => row.forEach((count, slot) => (!favorite || count > favorite.count) && count > 0 && (favorite = { day, slot, count })));
    const night = orders.filter(([, [time]]) => {
      const hour = new Date(time).getHours();
      return hour >= 22 || hour < 5;
    }).length;

    // Odkud: objednávka s košíkem v tomto prohlížeči krátce předtím (aspoň jeden společný produkt)
    const orderProducts = {};
    buys.forEach(({ key, buy }) => (orderProducts[buy.o] ||= new Set()).add(key.slice(domain.length + 1)));
    let here = 0;
    orders.forEach(([id, [time]]) => {
      const ids = orderProducts[id];
      if (!ids) return;
      if (carts.some(([cartTime, , , cartIds]) => cartTime <= time && time - cartTime <= this.cartWindowMs && (cartIds || []).some((cartId) => ids.has(cartId)))) here++;
    });

    // Kategorie (první úroveň) podle počtu nákupů
    const categories = {};
    buys.forEach(({ product, buy }) => {
      if (buy.ret) return;
      const name = Array.isArray(product.cat) && product.cat[0] ? product.cat[0] : null;
      if (name) categories[name] = (categories[name] || 0) + 1;
    });

    // Kam tečou peníze: útrata podle kategorie a značky (jen nákupy se známou cenou kusu z detailu objednávky)
    // { název: { amount, count } } – count = počet nákupů (produkt v objednávce)
    const spendCategories = {};
    const spendBrands = {};
    const addSpend = (map, name, amount) => {
      const entry = (map[name] ||= { amount: 0, count: 0 });
      entry.amount += amount;
      entry.count++;
    };
    buys.forEach(({ product, buy }) => {
      if (buy.ret || !(buy.p > 0)) return;
      const amount = buy.p * Math.max(1, buy.n || 1);
      const category = Array.isArray(product.cat) && product.cat[0] ? product.cat[0] : null;
      if (category) addSpend(spendCategories, category, amount);
      if (product.brand) addSpend(spendBrands, product.brand, amount);
    });
    const top = (map, count) =>
      Object.entries(map)
        .sort((a, b) => b[1].amount - a[1].amount)
        .slice(0, count)
        .map(([name, { amount, count: purchases }]) => ({ name, amount, count: purchases }));

    const thinkAvg = thinkDays.length ? thinkDays.reduce((sum, days) => sum + days, 0) / thinkDays.length : null;
    const impulsePercent = thinkDays.length ? Math.round((impulse / thinkDays.length) * 100) : null;
    const saved = { total: wait.amount + rebuy.amount + voucherStats.amount, wait, rebuy: { amount: rebuy.amount, count: rebuy.count }, vouchers: voucherStats, alerts };
    const months = withFacts ? this.monthlySpend(ownedOrders, domain, new Date(from).getFullYear(), owned) : null;
    const facts = withFacts ? this.computeFacts({ from, domain, owned, ownedOrders, buys, orders, spent, journal, months }) : null;
    const stats = {
      from,
      to,
      domain,
      orders: orders.length,
      spent,
      saved,
      savedPercent: spent > 0 ? Math.round((saved.total / spent) * 1000) / 10 : null,
      think: thinkAvg === null ? null : { avg: thinkAvg, max: longest?.days ?? null, maxName: longest?.name ?? null, count: thinkDays.length },
      impulse: impulsePercent,
      best,
      heat,
      favorite,
      nightPercent: orders.length ? Math.round((night / orders.length) * 100) : null,
      devices: { here, elsewhere: Math.max(0, orders.length - here) },
      categories: Object.entries(categories)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([name, count]) => ({ name, count })),
      notes: notes.filter((note) => within(note[0])).length,
      clicks: (journal?.clicks || []).filter((click) => Array.isArray(click) && within(click[0]) && String(click[1]).startsWith(`${domain}_`)).length,
      watched,
      spend: {
        categories: top(spendCategories, 6),
        brands: top(spendBrands, 5),
        months,
        monthsLast: withFacts ? this.monthlySpend(ownedOrders, domain, new Date(from).getFullYear() - 1, owned) : null,
      },
      facts,
    };
    stats.persona = this.getPersona(stats);
    stats.badges = this.getBadges(stats);
    return stats;
  },

  // Rok v číslech jen z Mých nákupů (funguje i za roky před deníkem): kusy, průměrná objednávka a srovnání s loňskem,
  // největší nákup, nejčastěji kupovaný produkt (s rytmem), věrnost značce, vrácené zboží, záruky, nejsilnější měsíc
  // a nejdelší řada měsíců s nákupem. journalFrom = první záznam deníku (dlaždice z deníku před ním nemají data)
  computeFacts({ from, domain, owned, ownedOrders, buys, orders, spent, journal, months, now = Date.now() }) {
    const kept = buys.filter(({ buy }) => !buy.ret);
    const pieces = kept.reduce((sum, { buy }) => sum + Math.max(1, buy.n || 1), 0);
    const year = new Date(from).getFullYear();
    const last = this.yearRange(year - 1);
    const lastRows = [];
    Object.values(owned || {}).forEach((product) => product?.domain === domain && Array.isArray(product.buys) && product.buys.forEach((buy) => lastRows.push({ product, buy })));
    const spentLast = AlzaCore.getOwnedSpending({ [domain]: ownedOrders?.[domain] || {} }, lastRows, (time) => time >= last.from && time < last.to).reduce((sum, entry) => sum + entry.total, 0);
    const view = ({ key, product, buy }) => ({ key, name: product.name || "", image: product.image || null, url: product.url || null, price: buy.p || null, t: buy.t });

    // Největší nákup: nejdražší kus (bez vráceného)
    const priced = kept.filter(({ buy }) => buy.p > 0);
    const biggest = priced.length ? view(priced.reduce((max, item) => (item.buy.p > max.buy.p ? item : max))) : null;

    // Nejčastěji kupovaný produkt: aspoň dva nákupy, rytmus = průměrný odstup
    const byProduct = new Map();
    kept.forEach((item) => byProduct.set(item.key, [...(byProduct.get(item.key) || []), item]));
    let repeat = null;
    byProduct.forEach((items) => {
      if (items.length < 2 || (repeat && items.length <= repeat.count)) return;
      const times = items.map(({ buy }) => buy.t).sort((a, b) => a - b);
      repeat = { ...view(items[items.length - 1]), count: items.length, pieces: items.reduce((sum, { buy }) => sum + Math.max(1, buy.n || 1), 0), everyDays: Math.round((times[times.length - 1] - times[0]) / (times.length - 1) / this.dayMs) };
    });

    // Značky a kategorie
    const brandCounts = {};
    const categorySet = new Set();
    kept.forEach(({ product }) => {
      if (product.brand) brandCounts[product.brand] = (brandCounts[product.brand] || 0) + 1;
      if (Array.isArray(product.cat) && product.cat[0]) categorySet.add(product.cat[0]);
    });
    const topBrand = Object.entries(brandCounts).sort((a, b) => b[1] - a[1])[0];

    // Vrácené zboží a záruky (stav k dnešku)
    const returnedItems = buys.filter(({ buy }) => buy.ret);
    const returned = { count: returnedItems.length, amount: returnedItems.reduce((sum, { buy }) => sum + (buy.p > 0 ? buy.p * Math.max(1, buy.n || 1) : 0), 0) };
    const endOfThisYear = new Date(new Date(now).getFullYear() + 1, 0, 1).getTime();
    const warranty = { active: 0, ending: 0 };
    kept.forEach(({ buy }) => {
      const { state, until } = AlzaCore.getWarrantyState(buy, now);
      if (!["active", "ending", "extended"].includes(state)) return;
      warranty.active++;
      if (until < endOfThisYear) warranty.ending++;
    });

    // Nejsilnější měsíc (útrata) a nejdelší řada měsíců s objednávkou
    const bestMonthIndex = months.reduce((best, value, index) => (value > months[best] ? index : best), 0);
    const active = Array(12).fill(false);
    orders.forEach(([, [time]]) => (active[new Date(time).getMonth()] = true));
    let streak = 0;
    let run = 0;
    active.forEach((on) => {
      run = on ? run + 1 : 0;
      streak = Math.max(streak, run);
    });
    const times = orders.map(([, [time]]) => time).sort((a, b) => a - b);

    // Pět produktů roku: podle počtu nákupů, pak útraty (vrácené ne). Útrata jen se známou cenou kusu
    const top = [...byProduct.values()]
      .map((items) => ({
        ...view(items[items.length - 1]),
        count: items.length,
        amount: items.reduce((sum, { buy }) => sum + (buy.p > 0 ? buy.p * Math.max(1, buy.n || 1) : 0), 0),
        first: Math.min(...items.map(({ buy }) => buy.t)),
      }))
      .sort((a, b) => b.count - a.count || b.amount - a.amount)
      .slice(0, 5);
    // První nákup roku a první nákup vůbec (stroj času: od kdy nakupujete, kolik objednávek od té doby)
    const firstOf = (rows) => rows.reduce((min, item) => (!min || item.buy.t < min.buy.t ? item : min), null);
    const firstOfYear = firstOf(kept);
    const allRows = [];
    Object.entries(owned || {}).forEach(([key, product]) => product?.domain === domain && Array.isArray(product.buys) && product.buys.forEach((buy) => Number.isFinite(buy?.t) && allRows.push({ key, product, buy })));
    const firstEver = firstOf(allRows);
    const domainOrders = Object.values(ownedOrders?.[domain] || {}).filter((value) => Array.isArray(value) && Number.isFinite(value[0]));
    const since = domainOrders.reduce((min, [time]) => Math.min(min, time), firstEver?.buy.t ?? Infinity);
    const places = this.places(ownedOrders?.[domain], from, new Date(year + 1, 0, 1).getTime());
    // Souboj se sebou: útrata po letech (stejně jako Moje nákupy), pořadí letošního roku, nejsilnější rok a součet
    // od první objednávky
    const years = AlzaCore.getOwnedSpending({ [domain]: ownedOrders?.[domain] || {} }, allRows).filter((entry) => entry.total > 0);
    const ranked = [...years].sort((a, b) => b.total - a.total);
    const yearRank = ranked.findIndex((entry) => entry.year === year) + 1 || null;
    const lifetime = years.reduce((sum, entry) => sum + entry.total, 0);
    // Tempo: dní roku (do dneška) na jednu objednávku; rekordní den (nejvíc objednávek v jednom dni, aspoň dvě)
    const elapsed = Math.max(1, (Math.min(now, new Date(year + 1, 0, 1).getTime()) - from) / this.dayMs);
    const perDay = {};
    orders.forEach(([, [time]]) => {
      const day = new Date(time).toDateString();
      perDay[day] = { t: Math.min(perDay[day]?.t ?? time, time), count: (perDay[day]?.count || 0) + 1 };
    });
    const recordDay = Object.values(perDay).reduce((best, day) => (day.count >= 2 && (!best || day.count > best.count) ? day : best), null);

    const journalTimes = [...Object.values(journal?.opened || {}), ...(journal?.notes || []).map((note) => note?.[0]), ...(journal?.carts || []).map((cart) => cart?.[0])].filter((time) => Number.isFinite(time));
    return {
      pieces,
      avgOrder: orders.length ? spent / orders.length : 0,
      spentLast,
      yoy: spentLast > 0 ? Math.round(((spent - spentLast) / spentLast) * 100) : null,
      biggest,
      repeat,
      brand: topBrand ? { name: topBrand[0], count: topBrand[1] } : null,
      brands: Object.keys(brandCounts).length,
      categories: categorySet.size,
      returned,
      warranty,
      bestMonth: months[bestMonthIndex] > 0 ? { month: bestMonthIndex, amount: months[bestMonthIndex] } : null,
      streak,
      firstOrder: times[0] ?? null,
      lastOrder: times[times.length - 1] ?? null,
      top,
      firstOfYear: firstOfYear ? view(firstOfYear) : null,
      firstEver: firstEver ? view(firstEver) : null,
      since: Number.isFinite(since) ? since : null,
      ordersAll: domainOrders.length,
      place: places?.top[0]?.name || null,
      yearRank,
      yearsCount: years.length,
      bestYear: ranked[0] ? { year: ranked[0].year, amount: ranked[0].total } : null,
      lifetime,
      everyDays: orders.length ? Math.round((elapsed / orders.length) * 10) / 10 : null,
      recordDay,
      journalFrom: journalTimes.length ? journalTimes.reduce((min, time) => Math.min(min, time)) : null,
    };
  },

  // Nákupní typ: první, který sedí (pořadí = priorita)
  getPersona(stats) {
    if (!stats.orders) return null;
    if (stats.think && stats.think.avg >= 10) return "patient";
    if (stats.nightPercent !== null && stats.nightPercent >= 40) return "night";
    if (stats.impulse !== null && stats.impulse >= 50) return "quick";
    if (stats.saved.vouchers.count >= 3) return "codes";
    return "planner";
  },

  // Druh místa doručení podle názvu (cz / sk / hu / en)
  placeKind(name) {
    if (/alzabox/i.test(name)) return "box";
    if (/kurýr|kuriér|kurier|courier|futár|na adresu|házhoz|home/i.test(name)) return "courier";
    if (/prodejn|predajň|showroom|üzlet|store|pobočk/i.test(name)) return "store";
    return "other";
  },

  // Místa doručení za rozsah z přehledu objednávek domény (storageKeys.ownedOrders[doména] – třetí položka):
  // { count, top: [{ name, count }], kinds: { box, courier, store, other } } | null
  places(orders, from, to) {
    const names = Object.values(orders || {}).filter((value) => Array.isArray(value) && value[0] >= from && value[0] < to && value[2]).map((value) => value[2]);
    if (!names.length) return null;
    // Stejné místo Alza píše různě („AlzaBox“ / „Alzabox“, mezery, pomlčky) – sčítá se podle zjednodušeného názvu,
    // zobrazí se nejčastější zápis
    const groups = new Map();
    const kinds = { box: 0, courier: 0, store: 0, other: 0 };
    names.forEach((name) => {
      const key = String(name).toLocaleLowerCase("cs").replace(/[‐-―−]/g, "-").replace(/\s+/g, " ").trim();
      const group = groups.get(key) || { count: 0, spellings: {} };
      group.count++;
      group.spellings[name] = (group.spellings[name] || 0) + 1;
      groups.set(key, group);
      kinds[this.placeKind(name)]++;
    });
    const top = [...groups.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, this.placesShown)
      .map(({ count, spellings }) => ({ name: Object.entries(spellings).sort((a, b) => b[1] - a[1])[0][0], count }));
    return { count: names.length, top, kinds };
  },


  // Útrata po měsících kalendářního roku (12 čísel) – bez vráceného zboží jako v Mých nákupech (owned = storageKeys.owned)
  monthlySpend(ownedOrders, domain, year, owned = {}) {
    const months = Array(12).fill(0);
    const rows = [];
    Object.values(owned || {}).forEach((product) => product?.domain === domain && Array.isArray(product.buys) && product.buys.forEach((buy) => rows.push({ product, buy })));
    const inYear = (time) => new Date(time).getFullYear() === year;
    AlzaCore.getOwnedSpending({ [domain]: ownedOrders?.[domain] || {} }, rows, inYear, (time) => new Date(time).getMonth()).forEach((entry) => {
      months[entry.year] += entry.total;
    });
    return months;
  },

  // Odznaky roku – id, splněno a ikona (AlzaIcons). Podmínky jen z toho, co rozšíření vidělo
  badgeRules: [
    { id: "year", icon: "event", test: (stats) => stats.orders > 0 },
    { id: "patient", icon: "hourglass", test: (stats) => stats.saved.wait.count >= 3 },
    { id: "rebuy", icon: "refresh", test: (stats) => stats.saved.rebuy.count >= 1 },
    { id: "codes", icon: "tag", test: (stats) => stats.saved.vouchers.count >= 3 },
    { id: "catch", icon: "target", test: (stats) => (stats.best?.percent || 0) >= 30 },
    { id: "planner", icon: "list", test: (stats) => stats.impulse !== null && stats.impulse <= 20 && (stats.think?.count || 0) >= 5 },
    { id: "night", icon: "moon", test: (stats) => (stats.nightPercent || 0) >= 30 },
    { id: "watcher", icon: "bell", test: (stats) => stats.watched >= 20 },
  ],
  getBadges(stats) {
    return this.badgeRules.map(({ id, icon, test }) => ({ id, icon, earned: Boolean(test(stats)) }));
  },

  // Kdy koupit: medián ceny po kalendářních měsících z historie (i přes roky) – { months: [12× cena | null], best: index
  // nejlevnějšího měsíce, saving: o kolik % je nejlevnější měsíc pod mediánem všech měsíců }; null = málo dat
  bestMonths(entries) {
    const byMonth = Array.from({ length: 12 }, () => []);
    (Array.isArray(entries) ? entries : []).forEach((entry) => {
      const price = this.entryPrice(entry);
      if (price && Number.isFinite(entry.t)) byMonth[new Date(entry.t).getMonth()].push(price);
    });
    const median = (values) => {
      const sorted = [...values].sort((a, b) => a - b);
      const middle = Math.floor(sorted.length / 2);
      return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    };
    const months = byMonth.map((values) => (values.length ? median(values) : null));
    const known = months.filter((value) => value !== null);
    if (known.length < 2) return null;
    const overall = median(known);
    const best = months.reduce((index, value, month) => (value !== null && (index === -1 || value < months[index]) ? month : index), -1);
    return { months, best, saving: overall > 0 ? Math.round(((overall - months[best]) / overall) * 100) : 0 };
  },

  // Klíče historií, které přehled potřebuje (koupené produkty v rozsahu na doméně)
  getHistoryKeys(owned, domain, from, to) {
    return Object.entries(owned || {})
      .filter(([, product]) => product?.domain === domain && Array.isArray(product.buys) && product.buys.some((buy) => buy?.t >= from && buy.t < to))
      .map(([key]) => AlzaCore.storagePrefixes.history + key);
  },

  // Data přehledu z úložiště jedním čtením (+ historie cen koupeného zboží s nákupem mezi from a to): { domain,
  // account, owned, ownedOrders, journal, histories, vouchers, watched } – vstup pro compute. Víc rozsahů (popup:
  // letošní rok a půl roku po měsících) se počítá z jednoho čtení s rozsahem, který je pokryje všechny
  async read({ from, to, domain }) {
    const keys = AlzaCore.storageKeys;
    const data = await chrome.storage.local.get([keys.owned, keys.ownedOrders, keys.journal, keys.vouchers, keys.purchasesSync, keys.watchProducts, keys.watchLists]);
    const owned = data[keys.owned] && typeof data[keys.owned] === "object" ? data[keys.owned] : {};
    const historyKeys = this.getHistoryKeys(owned, domain, from, to);
    const stored = historyKeys.length ? await chrome.storage.local.get(historyKeys) : {};
    const histories = Object.fromEntries(historyKeys.map((key) => [key.slice(AlzaCore.storagePrefixes.history.length), stored[key] || []]));
    const account = typeof data[keys.purchasesSync]?.[`${domain}:account`] === "string" ? data[keys.purchasesSync][`${domain}:account`] : "";
    const lists = data[keys.watchLists] && typeof data[keys.watchLists] === "object" ? Object.values(data[keys.watchLists]) : [];
    const watchedKeys = new Set([
      ...Object.keys(data[keys.watchProducts] || {}),
      ...lists.flatMap((list) => Object.keys(list?.products || {})),
    ]);
    return {
      domain,
      account,
      owned,
      ownedOrders: data[keys.ownedOrders] || {},
      journal: data[keys.journal] || {},
      histories,
      vouchers: data[keys.vouchers] || {},
      watched: watchedKeys.size,
    };
  },

  // Načte data z úložiště a spočítá přehled za rozsah (stránka přehledu roku i služba na pozadí); options jako compute
  async load({ from, to, domain }, options = {}) {
    return this.compute({ ...(await this.read({ from, to, domain })), from, to }, options);
  },
};

globalThis.AlzaYear = AlzaYear;
