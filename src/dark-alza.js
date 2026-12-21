// Tmavá Alza (AllyZap Extra – volba darkAlza, základní styly css/dark-alza.css). Spouští se na začátku načítání stránky
// (manifest run_at document_start, samostatný záznam bez core.js – sdílí globální prostor s hlavním content scriptem
// a druhé načtení core.js by skončilo chybou). Třídu html.allyzap-dark přepne hned podle příznaku v localStorage Alzy,
// ať stránka při načítání nebliká bíle; skutečný stav podle nastavení a Extra pak potvrdí hlavní content script
// (content.js setupExtraLook → AllyZapDark.set), který příznak i zapisuje. Stejně ztmavuje i stránky rozšíření, když je
// tmavý vzhled rozšíření (src/shared/ui-theme.js – příznak je pak v localStorage rozšíření); podstrom s data-azd-keep
// (karty příběhu roku) nechává v jeho barvách.
//
// Bez filtru: stránka se nepřevrací, jen se přebarví světlá pozadí, tmavé texty, světlé rámečky, přechody barev a malé
// ikony (SVG) – podle vypočteného stylu každého prvku, inline s !important. Obrázky, videa, bannery, reklamní tapeta
// a fotky produktů zůstávají přesně původní pixely (filtr by syté barvy reklam znehodnotil – červená #e30613 vycházela
// #9f3946). Velké dekorace vzhledu webu (obrázky na pozadí z cdn.alza.*/Styles nebo /dist, ne obsah z image.alza.*)
// se ve tmavém vzhledu nezobrazují. Text se přebarví jen tam, kde by na výsledném pozadí nebyl čitelný (černý text na
// žlutém štítku zůstane). Pseudo-prvky (::before / ::after) dostanou pravidla ve vlastním stylu podle data-azd-p.
(() => {
  // === Barvy (čisté funkce – testuje tests/extra.test.js i bez stránky) ===
  const parse = (value) => {
    const match = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)/.exec(String(value || ""));
    if (!match) return null;
    const alpha = match[4] === undefined ? 1 : match[4].endsWith("%") ? parseFloat(match[4]) / 100 : parseFloat(match[4]);
    return { r: Number(match[1]) / 255, g: Number(match[2]) / 255, b: Number(match[3]) / 255, a: alpha };
  };
  const toHsl = ({ r, g, b }) => {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return { h: 0, s: 0, l };
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
    return { h, s, l };
  };
  const fromHsl = (h, s, l) => {
    const k = (n) => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return { r: f(0), g: f(8), b: f(4) };
  };
  const format = ({ r, g, b }, a) => `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${Math.round(a * 1000) / 1000})`;
  // Relativní jas a kontrast podle WCAG
  const luminance = ({ r, g, b }) => {
    const lin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  };
  const contrast = (a, b) => {
    const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  const colors = {
    page: { r: 0x16 / 255, g: 0x18 / 255, b: 0x1c / 255 },
    parse,
    contrast,
    // Pozadí: světlé (L ≥ 0,6) a málo syté nebo bledé → tmavé se stejným odstínem; výrazné barvy (tlačítka, žluté
    // a modré štítky) zůstávají i světlé
    background(color) {
      const { h, s, l } = toHsl(color);
      if (l < 0.6 || (s > 0.45 && l < 0.85)) return null;
      return { ...fromHsl(h, Math.min(s, 0.35), 0.11 + (1 - l) * 0.5), a: color.a };
    },
    // Text a ikony: tmavé (L ≤ 0,5) → světlé se stejným odstínem (modrý odkaz zůstane modrý)
    text(color) {
      const { h, s, l } = toHsl(color);
      if (l > 0.5) return null;
      return { ...fromHsl(h, Math.min(s, 0.8), Math.max(0.72, 0.92 - l * 0.35)), a: color.a };
    },
    // Rámečky a linky: světlé → tlumeně tmavé
    line(color) {
      const { h, s, l } = toHsl(color);
      if (l < 0.6) return null;
      return { ...fromHsl(h, Math.min(s, 0.3), 0.26), a: color.a };
    },
    // Text na výsledném pozadí: původní barva, pokud je čitelná (WCAG 4,5 : 1), jinak světlá varianta
    textOn(color, background) {
      if (background && contrast(color, background) >= 4.5) return null;
      return this.text(color);
    },
    // Přechod barev: světlé zastávky jako pozadí
    gradient(value) {
      return String(value).replace(/rgba?\([^)]*\)/g, (match) => {
        const color = parse(match);
        const mapped = color && this.background(color);
        return mapped ? format(mapped, mapped.a) : match;
      });
    },
    format,
  };
  globalThis.AllyZapDarkColors = colors;
  if (typeof document === "undefined") return;

  const FLAG = "allyzapDark";
  const DARK_CLASS = "allyzap-dark";
  const MARK = "data-azd"; // Prvek s přebarvením (inline styly)
  const PSEUDO = "data-azd-p"; // Prvek s pravidlem pro ::before / ::after
  const KEEP = "[data-azd-keep]"; // Podstrom s vlastními barvami – nepřebarvuje se (stránky rozšíření)
  const SKIP = /^(img|video|canvas|iframe|picture|source|script|style|link|meta|noscript|template|object|embed|br|image|foreignObject)$/i;
  // Obrázky vzhledu webu (ne obsah, ne reklamy – ty jsou JPG / PNG / WebP z image.alza.*): styly a sestavení webu
  // a vektorové dekorace z cdn.alza.* (pozadí patičky footer-background.svg)
  const DECOR = /url\("?https:\/\/cdn\.alza\.[a-z.]+\/((Styles|dist)\/|[^")?#]*\.svg([?#][^")]*)?["')])/i;
  const DECOR_MIN_WIDTH = 300; // Menší obrázek vzhledu = ikona / šipka, ten zůstává
  const BANNER = /url\("?https:\/\/image\.alza\./i; // Obsah a reklamy (bannery, tapeta, fotky)
  const BANNER_MIN = { width: 120, height: 60 }; // Jiný obrázek na pozadí aspoň takový = banner
  const ICON_MAX = 48; // px – větší vložené SVG je ilustrace nebo logo, to se nepřebarvuje
  const FRAME_MAX = 400; // px – rámeček obrázku nejvýš takový (větší prvek je karta nebo sekce)
  const FRAME_SHARE = 0.5; // Obrázek vyplňuje aspoň polovinu rámečku
  const CHUNK = 800; // Prvků v jedné části velkého průchodu (desítky ms)
  const HOVER_SUBTREE = 60; // Najetí myší / fokus: prvek s nejvýš tolika potomky se přebarví i s nimi
  const STYLE_PASS_MS = 3000; // Po změně stylů stránky kontrola nejvýš jednou za tolik ms
  const PSEUDO_CACHE_MAX = 5000; // Pamatovaných druhů prvků bez pseudo-prvků (pak se paměť vyprázdní)
  // Přechody vlastností, které přebarvujeme – s nulovou dobou na konec přechodů prvku (viz processAll)
  const COLOR_PROPS = ["background-color", "background-image", "color", "border-top-color", "border-right-color", "border-bottom-color", "border-left-color", "fill", "stroke", "-webkit-text-fill-color"];
  const COLOR_TRANSITIONS_OFF = COLOR_PROPS.map((prop) => `${prop} 0s`).join(", ");
  // Styl do otevřené komponenty: zástupný text jen u ztmavených polí (jako css/dark-alza.css pro stránku)
  const SHADOW_CSS = "[data-azd]::placeholder { color: #9aa0a8 !important; opacity: 1; }";
  // Atributy, podle kterých stránka mění vzhled (neaktivní tlačítko se po načtení odemkne jen přes aria-disabled)
  const STATE_ATTRIBUTES = ["class", "disabled", "aria-disabled", "aria-selected", "aria-expanded", "aria-checked", "aria-current", "data-state", "open", "checked", "selected"];
  const OBSERVE = { childList: true, subtree: true, attributes: true, attributeFilter: STATE_ATTRIBUTES };
  const root = document.documentElement;
  const saved = new WeakMap(); // prvek → { vlastnost: [původní hodnota, priorita] } – pro vrácení a nové čtení
  let on = false;
  let observer = null;
  let timer = null;
  let style = null;
  let pseudoRules = new Map(); // id → text pravidel
  let pseudoId = 0;
  const pending = new Map(); // prvek → přidaný (true = celý podstrom) / změněná třída (false)
  let pendingFull = false;
  const pseudoNone = new Map(); // druh prvku (tag a třída s rodičem) → nemá pseudo-prvky (processAll)

  const readFlag = () => {
    try {
      return window.localStorage.getItem(FLAG) === "1";
    } catch {
      return false; // Úložiště stránky zakázané – rozhodne až hlavní content script
    }
  };
  const writeFlag = (value) => {
    try {
      if (value) window.localStorage.setItem(FLAG, "1");
      else window.localStorage.removeItem(FLAG);
    } catch {
      // Bez příznaku jen chvíli bliká při načítání
    }
  };
  const forced = () => window.matchMedia?.("(forced-colors: active)").matches === true;

  // Vrátí prvku původní inline hodnoty (před novým čtením vypočteného stylu nebo při vypnutí)
  const restore = (element) => {
    const props = saved.get(element);
    if (!props) return;
    Object.entries(props).forEach(([prop, [value, priority]]) => (value ? element.style.setProperty(prop, value, priority) : element.style.removeProperty(prop)));
    saved.delete(element);
    element.removeAttribute(MARK);
  };
  const write = (element, prop, value) => {
    const props = saved.get(element) || {};
    if (!props[prop]) props[prop] = [element.style.getPropertyValue(prop), element.style.getPropertyPriority(prop)];
    saved.set(element, props);
    element.style.setProperty(prop, value, "important");
    element.setAttribute(MARK, "");
  };

  // Shadow DOM (komponenty Alzy – chat <alza-hugo>, platební okna): rodič přes hranici komponenty, všechny prvky
  // i uvnitř otevřených komponent, pořadí dokumentu (prvky komponenty až za jejím hostitelem)
  const parentOf = (node) => node.parentElement || (node.parentNode instanceof ShadowRoot ? node.parentNode.host : null);
  const collect = (root, out = []) => {
    for (const element of root.querySelectorAll("*")) {
      out.push(element);
      if (element.shadowRoot) collect(element.shadowRoot, out);
    }
    return out;
  };
  const shadowDepth = (node) => {
    let depth = 0;
    for (let root = node.getRootNode(); root instanceof ShadowRoot; root = root.host.getRootNode()) depth++;
    return depth;
  };
  const documentOrder = (a, b) => {
    const position = a.compareDocumentPosition(b);
    if (position & Node.DOCUMENT_POSITION_DISCONNECTED) return shadowDepth(a) - shadowDepth(b);
    return position & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
  };

  // Výsledné pozadí za prvkem: první neprůhledné pozadí od prvku nahoru (z této dávky nebo už přebarvené).
  // "image" = obrázek na pozadí (banner) – text na něm zůstává původní
  const backgroundBehind = (element, batch, memo) => {
    const chain = [];
    let result = colors.page;
    for (let node = element; node && node.nodeType === 1; node = parentOf(node)) {
      if (memo.has(node)) {
        result = memo.get(node);
        break;
      }
      chain.push(node);
      const own = batch.get(node);
      if (own !== undefined) {
        if (own) {
          result = own;
          break;
        }
        continue;
      }
      const computed = window.getComputedStyle(node);
      if (computed.backgroundImage.includes("url(") && !DECOR.test(computed.backgroundImage)) {
        result = "image";
        break;
      }
      const color = parse(computed.backgroundColor);
      if (color && color.a >= 0.5) {
        result = color;
        break;
      }
    }
    chain.forEach((node) => memo.set(node, result));
    return result;
  };

  // Malý prvek, který z větší části vyplňuje obrázek (img / picture / svg / canvas)
  // Nejdřív levné kontroly (text, obrázek uvnitř), rozměry (přepočet rozložení stránky) až nakonec
  const imageFrame = (element) => {
    const media = element.querySelector("img, picture, svg, canvas");
    if (!media) return false;
    if (element.textContent.trim().length > 2) return false; // S textem jde o kartu (obrázek + popis), ne o rámeček
    const box = element.getBoundingClientRect();
    if (box.width > FRAME_MAX || box.height > FRAME_MAX || box.width * box.height === 0) return false;
    const inner = media.getBoundingClientRect();
    // Malé SVG je ikona (tlačítko s ikonou se přebarví i s ní), větší SVG je obrázek (QR kód, logo)
    if (media.tagName.toLowerCase() === "svg" && inner.width <= ICON_MAX && inner.height <= ICON_MAX) return false;
    return (inner.width * inner.height) / (box.width * box.height) >= FRAME_SHARE;
  };

  // Přebarvení dávky prvků: vrátit → přečíst vše → zapsat vše najednou. Zápis mezi čteními by pokaždé vynutil přepočet
  // stylu skoro celé stránky (zděděná barva textu), proto se velká dávka čte po částech (stránka nezamrzne) a zapíše
  // se až na konci jedním krokem
  const processAll = (elements, inOrder = false) => {
    // Předci před potomky (výsledné pozadí rodiče se čte z této dávky); celá stránka a přidané podstromy jsou
    // v pořadí už z querySelectorAll (inOrder), řadit se musí jen sesbírané prvky (najetí myší)
    const ordered = !inOrder && elements.length <= CHUNK ? [...elements].sort(documentOrder) : elements;
    // Část stránky s vlastními barvami (data-azd-keep – karty příběhu roku na stránce rozšíření) se nepřebarvuje.
    // Na Alze se atribut nevyskytuje – jedno levné hledání na dávku, closest() jen když existuje
    const keep = document.querySelector(KEEP) !== null;
    const list = ordered.filter((element) => element.isConnected && !SKIP.test(element.tagName) && !(keep && element.closest(KEEP)));
    // Přechody barev vypnout po dobu čtení a zápisu u prvků, které animují – jinak by se četl mezistav animace
    // (tlačítko ±, karta v karuselu: na začátku průhledná, za 0,2 s bílá → probliknutí). Jen barvy: k přechodům
    // prvku se připojí barvy s nulovou dobou (pozdější položka platí), posun, průhlednost a velikost animují dál
    // (transition: none by rozbil karusely a rozbalování). Jen u animovaných prvků – zápis do všech by zdržoval
    const guarded = list.filter((element) => window.getComputedStyle(element).transitionDuration.split(",").some((value) => parseFloat(value) > 0));
    const transitions = guarded.map((element) => [element, element.style.getPropertyValue("transition"), element.style.getPropertyPriority("transition")]);
    guarded.forEach((element) => {
      const current = window.getComputedStyle(element).transition;
      element.style.setProperty("transition", `${current && current !== "none" ? `${current}, ` : ""}${COLOR_TRANSITIONS_OFF}`, "important");
    });
    list.forEach(restore);
    // Staré pravidlo pseudo-prvku pryč (i ze stránky – číst se má původní styl); po čtení se zapíše znovu, je-li třeba
    let pseudoChanged = false;
    list.forEach((element) => {
      const id = element.getAttribute(PSEUDO);
      if (id && pseudoRules.delete(id)) pseudoChanged = true;
    });
    if (pseudoChanged) renderPseudo();
    const writes = [];
    const batch = new Map(); // prvek → výsledné neprůhledné pozadí (null = průhledné)
    const memo = new Map();
    const iconSvgs = new Map(); // svg → je ikona (změřeno jednou za dávku)
    const read = (element) => {
      if (!element.isConnected) return;
      if (element.shadowRoot) watchShadow(element.shadowRoot); // Nově vložená komponenta
      const computed = window.getComputedStyle(element);
      // Pozadí
      const image = computed.backgroundImage;
      let final = null;
      let decorHidden = false;
      if (image !== "none") {
        if (DECOR.test(image) && element.offsetWidth >= DECOR_MIN_WIDTH) {
          writes.push([element, "background-image", "none"]);
          decorHidden = true;
        } else if (image.includes("gradient(") && !image.includes("url(")) {
          const mapped = colors.gradient(image);
          if (mapped !== image) writes.push([element, "background-image", mapped]);
        }
      }
      // Prvek s obsahovým obrázkem na pozadí (banner, reklamní tapeta – obrázek z image.alza.* nebo velká plocha): ani
      // jeho barva pozadí se nemění, patří k reklamě. Malá ikona na pozadí (lupa v poli, šipka) přebarvení nebrání
      const content = image.includes("url(") && !DECOR.test(image) && (BANNER.test(image) || (element.offsetWidth >= BANNER_MIN.width && element.offsetHeight >= BANNER_MIN.height));
      const background = parse(computed.backgroundColor);
      if (background && background.a > 0 && !content) {
        // Rámeček obrázku (QR kód, logo s průhledným pozadím, fotka) zůstává světlý – na tmavém by tmavý obsah zmizel
        const mapped = colors.background(background) && !imageFrame(element) ? colors.background(background) : null;
        if (mapped) writes.push([element, "background-color", format(mapped, mapped.a)]);
        if (background.a >= 0.5) final = mapped || background;
      }
      // Skrytá dekorace byla jediným (světlým) pozadím prvku (patička) – místo ní tmavá plocha jako u ostatních karet,
      // jinak by prosvítala reklamní tapeta pod prvkem
      if (decorHidden && !final) {
        const surface = colors.background({ r: 1, g: 1, b: 1, a: 1 });
        writes.push([element, "background-color", format(surface, 1)]);
        final = surface;
      }
      if (content) final = "image";
      batch.set(element, final);
      // Rámečky
      ["top", "right", "bottom", "left"].forEach((side) => {
        if (computed.getPropertyValue(`border-${side}-width`) === "0px" || computed.getPropertyValue(`border-${side}-style`) === "none") return;
        const color = parse(computed.getPropertyValue(`border-${side}-color`));
        const mapped = color && color.a > 0 && colors.line(color);
        if (mapped) writes.push([element, `border-${side}-color`, format(mapped, mapped.a)]);
      });
      // Text a ikony – podle výsledného pozadí za prvkem
      const behind = backgroundBehind(element, batch, memo);
      const textOn = (value) => {
        const color = parse(value);
        if (!color || color.a === 0 || behind === "image") return null;
        const mapped = colors.textOn(color, behind);
        return mapped ? format(mapped, mapped.a) : null;
      };
      const isSvg = element instanceof SVGElement;
      if (!isSvg) {
        const text = textOn(computed.color);
        if (text) writes.push([element, "color", text]);
        // Text polí a neaktivních polí (MUI: -webkit-text-fill-color má přednost před color)
        const fill = computed.getPropertyValue("-webkit-text-fill-color");
        if (fill && fill !== computed.color) {
          const mapped = textOn(fill);
          if (mapped) writes.push([element, "-webkit-text-fill-color", mapped]);
        }
      } else {
        // Velikost se měří jednou za celé SVG (ne u každé jeho části) – měření vynucuje přepočet rozložení
        const svg = element.closest("svg") || element;
        let icon = iconSvgs.get(svg);
        if (icon === undefined) {
          const box = svg.getBoundingClientRect();
          icon = box.width <= ICON_MAX && box.height <= ICON_MAX;
          iconSvgs.set(svg, icon);
        }
        if (icon) {
          // Přepínač a zaškrtávátko (MUI) kreslí i svou bílou výplň jako SVG – ta je pozadím prvku, ztmaví se
          const control = Boolean(svg.closest(".MuiRadio-root, .MuiCheckbox-root"));
          ["fill", "stroke"].forEach((prop) => {
            const value = computed.getPropertyValue(prop);
            const color = control && parse(value);
            const filled = color && color.a > 0 ? colors.background(color) : null;
            const mapped = filled ? format(filled, filled.a) : textOn(value);
            if (mapped) writes.push([element, prop, mapped]);
          });
        }
      }
      // Pseudo-prvky s obsahem (přechody, podtržení, štítky) – jen mimo komponenty (pravidla stránky do nich nepronikají)
      // Prvky se stejnou třídou ve stejném rodiči mají pseudo-prvky stejně – „nemá žádný“ se pamatuje (dva drahé
      // dotazy na prvek; rozbalené menu katalogu jsou stovky stejných položek). Při změně stylů stránky se zapomene
      const pseudoKey = `${element.tagName}|${element.className}|${element.parentElement?.tagName}|${element.parentElement?.className}`;
      if (!isSvg && element.getRootNode() === document && pseudoNone.get(pseudoKey) !== true) {
        const rules = [];
        let found = false;
        ["before", "after"].forEach((which) => {
          const pseudo = window.getComputedStyle(element, `::${which}`);
          if (pseudo.content === "none" || pseudo.content === "normal") return;
          found = true;
          const parts = [];
          const pseudoBackground = parse(pseudo.backgroundColor);
          const mappedBackground = pseudoBackground && pseudoBackground.a > 0 && colors.background(pseudoBackground);
          if (mappedBackground) parts.push(`background-color: ${format(mappedBackground, mappedBackground.a)} !important`);
          if (pseudo.backgroundImage.includes("gradient(") && !pseudo.backgroundImage.includes("url(")) {
            const mapped = colors.gradient(pseudo.backgroundImage);
            if (mapped !== pseudo.backgroundImage) parts.push(`background-image: ${mapped} !important`);
          } else if (DECOR.test(pseudo.backgroundImage) && parseFloat(pseudo.width) >= DECOR_MIN_WIDTH) parts.push("background-image: none !important");
          const pseudoText = textOn(pseudo.color);
          if (pseudoText) parts.push(`color: ${pseudoText} !important`);
          ["top", "right", "bottom", "left"].forEach((side) => {
            if (pseudo.getPropertyValue(`border-${side}-width`) === "0px") return;
            const color = parse(pseudo.getPropertyValue(`border-${side}-color`));
            const mapped = color && color.a > 0 && colors.line(color);
            if (mapped) parts.push(`border-${side}-color: ${format(mapped, mapped.a)} !important`);
          });
          if (parts.length) rules.push([which, parts.join("; ")]);
        });
        if (rules.length) writes.push([element, PSEUDO, rules]);
        if (!found) {
          if (pseudoNone.size > PSEUDO_CACHE_MAX) pseudoNone.clear();
          pseudoNone.set(pseudoKey, true);
        }
      }
    };
    const apply = () => {
      for (const [element, prop, value] of writes) {
        if (!on || !element.isConnected) continue;
        if (prop === PSEUDO) {
          const id = element.getAttribute(PSEUDO) || String(++pseudoId);
          element.setAttribute(PSEUDO, id);
          pseudoRules.set(id, value.map(([which, body]) => `html.${DARK_CLASS} [${PSEUDO}="${id}"]::${which} { ${body} }`).join("\n"));
        } else write(element, prop, value);
      }
      if (pseudoChanged || writes.some(([, prop]) => prop === PSEUDO)) renderPseudo();
      // Nové barvy se ustálí bez animace (stačí přepočet stylu), pak přechody zpět
      if (guarded.length) {
        guarded.forEach((element) => window.getComputedStyle(element).backgroundColor);
        transitions.forEach(([element, value, priority]) => (value ? element.style.setProperty("transition", value, priority) : element.style.removeProperty("transition")));
      }
    };
    // Při načítání stránky najednou (jinak by se mezi částmi stihla vykreslit bílá), potom po částech
    if (list.length <= CHUNK || document.readyState === "loading") {
      list.forEach(read);
      apply();
      return;
    }
    let index = 0;
    const step = () => {
      if (!on) {
        transitions.forEach(([element, value, priority]) => (value ? element.style.setProperty("transition", value, priority) : element.style.removeProperty("transition")));
        return;
      }
      const end = Math.min(index + CHUNK, list.length);
      for (; index < end; index++) read(list[index]);
      if (index < list.length) setTimeout(step, 0);
      else apply();
    };
    step();
  };

  const renderPseudo = () => {
    if (!style) {
      style = document.createElement("style");
      style.id = "allyzap-dark-pseudo";
      root.append(style);
    }
    style.textContent = [...pseudoRules.values()].join("\n");
  };

  const all = () => (document.body ? [document.body, ...collect(document.body)] : []);
  // Přidaný prvek celý (nová sekce, patička). Změna třídy u velkého obalu (třeba body při rolování – přilepená hlavička
  // dostane bílé pozadí): jen rychlá kontrola barev a znovu jen prvky, které zůstaly světlé nebo mají tmavý text bez
  // přebarvení
  // Změna třídy / stavu: prvek sám celý znovu (jeho barvy se mohly změnit), potomci jen podezřelí (rychlé čtení) –
  // karusely a menu mění třídy často, plné zpracování celého podstromu by zdržovalo animace. U malého prvku (položka
  // menu, záložka) znovu i potomci, které jsme už přebarvili: jejich barva vznikla z předchozího stavu (aktivní položka
  // s modrým textem by po přepnutí zůstala modrá – barva značky nepůsobí podezřele)
  const subtree = (element, added) => {
    const children = collect(element);
    if (added) return [element, ...children];
    const small = children.length <= HOVER_SUBTREE;
    return [element, ...children.filter((child) => (small && child.hasAttribute(MARK)) || suspect(child))];
  };

  // Otevřená komponenta (shadow root): sledovat změny i v ní, události, které z ní nevyplavou, a vlastní styl
  // (styly stránky ani naše pravidla do komponenty nepronikají)
  const shadows = new Set();
  const watchShadow = (shadow) => {
    if (shadows.has(shadow) || !observer) return;
    shadows.add(shadow);
    observer.observe(shadow, OBSERVE);
    shadow.addEventListener("transitionend", onSettled, true);
    shadow.addEventListener("animationend", onSettled, true);
    const sheet = document.createElement("style");
    sheet.setAttribute("data-azd-shadow", "");
    sheet.textContent = SHADOW_CSS;
    shadow.append(sheet);
  };
  const unwatchShadows = () => {
    shadows.forEach((shadow) => {
      shadow.removeEventListener("transitionend", onSettled, true);
      shadow.removeEventListener("animationend", onSettled, true);
      shadow.querySelectorAll(`[${MARK}]`).forEach(restore);
      shadow.querySelectorAll("style[data-azd-shadow]").forEach((sheet) => sheet.remove());
    });
    shadows.clear();
  };
  const suspect = (element) => {
    if (SKIP.test(element.tagName) || element instanceof SVGElement) return false;
    const done = saved.get(element) || {};
    const computed = window.getComputedStyle(element);
    const background = parse(computed.backgroundColor);
    if (!done["background-color"] && background && background.a > 0 && colors.background(background)) return true;
    // Světlý přechod na pozadí (karty výpisu od druhého řádku: z #f5f5f5 do bílé), který ještě nemá náš
    const image = computed.backgroundImage;
    if (!done["background-image"] && image.includes("gradient(") && !image.includes("url(") && colors.gradient(image) !== image) return true;
    const text = parse(computed.color);
    return Boolean(!done.color && text && text.a > 0 && colors.text(text) && element.firstChild?.nodeType === 3);
  };
  // Totéž i se světlým pseudo-prvkem bez pravidla (pozdě načtené styly) – dražší, jen u průchodu celou stránkou
  const suspectDeep = (element) => {
    if (suspect(element)) return true;
    if (element.hasAttribute(PSEUDO) || SKIP.test(element.tagName) || element instanceof SVGElement) return false;
    return ["::before", "::after"].some((which) => {
      const pseudo = window.getComputedStyle(element, which);
      if (pseudo.content === "none" || pseudo.content === "normal") return false;
      const background = parse(pseudo.backgroundColor);
      return Boolean((background && background.a > 0 && colors.background(background)) || (pseudo.backgroundImage.includes("gradient(") && colors.gradient(pseudo.backgroundImage) !== pseudo.backgroundImage));
    });
  };
  const flush = () => {
    timer = null;
    if (!on) return;
    // Celá stránka znovu (pozdě načtené styly, po tisku): jen prvky, které zůstaly světlé nebo s tmavým textem –
    // přebarvené se nevrací, stránka nebliká. „deep“ i s pseudo-prvky (načtení stránky), „light“ bez nich (změna
    // stylů za běhu – levnější). Čekající nové prvky se zpracují v každém případě
    const full = pendingFull;
    pendingFull = false;
    if (full) processAll(all().filter(full === "deep" ? suspectDeep : suspect), true);
    const entries = [...pending].filter(([node]) => node.isConnected);
    pending.clear();
    // Prvek uvnitř přidaného podstromu se zpracuje s ním (předci přes hranici komponent; O(n · hloubka) – při načítání
    // stránky přibývají tisíce prvků)
    const added = new Set(entries.filter(([, whole]) => whole).map(([node]) => node));
    const covered = (node) => {
      for (let parent = parentOf(node); parent; parent = parentOf(parent)) if (added.has(parent)) return true;
      return false;
    };
    // Změny v pořadí dokumentu (předek před potomkem): processAll nejdřív vrátí původní barvy všech prvků dávky a pak
    // je čte popořadě – potomek přečtený před předkem by viděl jeho původní světlé pozadí a zůstal by bez přebarvení
    // (přilepená hlavička: změna třídy obalu a konec přechodu ikon ve stejném snímku → tmavě modré ikony na černé)
    const elements = new Set();
    const roots = entries.filter(([node]) => !covered(node));
    if (roots.length > 1) roots.sort(([a], [b]) => documentOrder(a, b));
    roots.forEach(([node, whole]) => subtree(node, whole).forEach((element) => elements.add(element)));
    processAll([...elements], true);
  };
  // Zpracování těsně před dalším vykreslením (requestAnimationFrame) – nový nebo změněný prvek se nikdy neukáže
  // v původní světlé barvě (blikání). Ve skryté záložce se počká, až bude vidět
  const schedule = (node, full = false, added = false) => {
    if (full) pendingFull = full === "light" && pendingFull !== "deep" ? "light" : "deep";
    else if (node) pending.set(node, added || pending.get(node) === true);
    if (!timer) timer = requestAnimationFrame(flush);
  };

  // Najetí myší a fokus: :hover / :focus mění barvy v CSS stránky – prvek a pár předků se přebarví znovu hned
  // :hover / :focus mění i barvy potomků (otevřené menu účtu, karta produktu) – u malých prvků s celým podstromem.
  // Jedno zpracování na snímek (rychlý pohyb myší)
  let pointerTargets = new Set();
  let pointerFrame = 0;
  const onPointer = (event) => {
    const target = event.composedPath?.()[0] || event.target; // Uvnitř komponenty skutečný prvek, ne hostitel
    if (!(target instanceof Element)) return;
    pointerTargets.add(target);
    if (pointerFrame) return;
    pointerFrame = requestAnimationFrame(() => {
      pointerFrame = 0;
      const targets = pointerTargets;
      pointerTargets = new Set();
      if (!on) return;
      const elements = new Set();
      targets.forEach((target) => {
        for (let node = target, depth = 0; node && node !== document.body && depth < 5; node = parentOf(node), depth++) {
          elements.add(node);
          if (node.getElementsByTagName("*").length <= HOVER_SUBTREE) collect(node).forEach((child) => elements.add(child));
        }
      });
      // Jen prvky, které při najetí zůstaly světlé nebo s tmavým textem (rychlé čtení) – přebarvené se nevrací ani
      // nepřepisují, pohyb myší stránku nezdržuje
      const suspects = [...elements].filter(suspect);
      if (suspects.length) processAll(suspects);
    });
  };
  const onSettled = (event) => event.target instanceof Element && schedule(event.target);
  const onStyleLoad = (event) => event.target instanceof Element && event.target.tagName === "LINK" && schedule(null, true);
  // Styly, které přibudou bez události load (React / MUI vkládá pravidla skriptem): podpis stylů stránky (počet
  // stylů a pravidel u čitelných) jednou za sekundu; po změně kontrola zbylých světlých míst, nejvýš jednou za 2 s
  let sheetSignature = "";
  let lastSheetPass = 0;
  let sheetTimer = 0;
  let sheetDelay = 0;
  const checkSheets = () => {
    let signature = String(document.styleSheets.length);
    for (const sheet of document.styleSheets) {
      try {
        signature += `.${sheet.cssRules.length}`;
      } catch {
        // Styl z jiné domény – pravidla nečitelná, stačí počet
      }
    }
    if (signature === sheetSignature) return;
    pseudoNone.clear(); // Nové styly mohou přidat pseudo-prvky
    const first = !sheetSignature;
    sheetSignature = signature;
    if (first || sheetDelay) return;
    // Krátce po předchozí kontrole se nezahodí, jen odloží
    const wait = Math.max(0, lastSheetPass + STYLE_PASS_MS - Date.now());
    sheetDelay = setTimeout(() => {
      sheetDelay = 0;
      lastSheetPass = Date.now();
      // Až stránka nic nedělá (animace, rolování mají přednost); kde to prohlížeč neumí, hned
      const run = () => on && schedule(null, "light");
      if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout: 1500 });
      else run();
    }, wait);
  };
  const beforePrint = () => all().forEach(restore);
  const afterPrint = () => on && schedule(null, true);

  // Spouští se hned na začátku načítání (zapnutá volba) – prvky se přebarví průběžně, jak je stránka skládá, ještě
  // před prvním vykreslením (stránka neprobleskne bíle). Jinak při zapnutí na hotové stránce
  const start = () => {
    if (observer) return;
    processAll(all(), true);
    observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === "attributes") schedule(mutation.target);
        else mutation.addedNodes.forEach((node) => node.nodeType === Node.ELEMENT_NODE && schedule(node, false, true));
      }
    });
    observer.observe(root, OBSERVE);
    all().forEach((element) => element.shadowRoot && watchShadow(element.shadowRoot));
    document.addEventListener("mouseover", onPointer, true);
    document.addEventListener("mouseout", onPointer, true);
    document.addEventListener("focusin", onPointer, true);
    document.addEventListener("focusout", onPointer, true);
    document.addEventListener("transitionend", onSettled, true);
    document.addEventListener("animationend", onSettled, true);
    document.addEventListener("load", onStyleLoad, true); // Pozdě načtené CSS stránky
    window.addEventListener("beforeprint", beforePrint);
    window.addEventListener("afterprint", afterPrint);
    sheetTimer = setInterval(checkSheets, 1000);
  };
  const stop = () => {
    clearInterval(sheetTimer);
    clearTimeout(sheetDelay);
    sheetDelay = 0;
    sheetSignature = "";
    observer?.disconnect();
    observer = null;
    cancelAnimationFrame(timer);
    timer = null;
    pending.clear();
    pendingFull = false;
    ["mouseover", "mouseout", "focusin", "focusout"].forEach((type) => document.removeEventListener(type, onPointer, true));
    document.removeEventListener("transitionend", onSettled, true);
    document.removeEventListener("animationend", onSettled, true);
    document.removeEventListener("load", onStyleLoad, true);
    window.removeEventListener("beforeprint", beforePrint);
    window.removeEventListener("afterprint", afterPrint);
    document.querySelectorAll(`[${MARK}]`).forEach(restore);
    document.querySelectorAll(`[${PSEUDO}]`).forEach((element) => element.removeAttribute(PSEUDO));
    unwatchShadows();
    style?.remove();
    style = null;
    pseudoRules = new Map();
  };

  const set = (value) => {
    const next = Boolean(value) && !forced();
    writeFlag(Boolean(value));
    if (next === on) return;
    on = next;
    root.classList.toggle(DARK_CLASS, on);
    if (!on) stop();
    else start();
  };

  // Pozůstatky předchozí instance: Firefox po aktualizaci rozšíření vloží skript do otevřené stránky znovu – původní
  // hodnoty inline stylů zná jen stará instance (saved), nová by přebarvené prvky četla jako původní a styl pseudo-prvků
  // by zůstal dvakrát. Naše barvy jsou vždy !important (write) – odeberou se jen ty, spolu s příznaky a stylem
  const cleanUpStale = () => {
    const staleStyle = document.getElementById("allyzap-dark-pseudo");
    if (!staleStyle && !document.querySelector(`[${MARK}], [${PSEUDO}], [data-azd-shadow]`)) return;
    staleStyle?.remove();
    collect(root).forEach((element) => {
      if (element.hasAttribute(MARK)) {
        COLOR_PROPS.forEach((prop) => element.style.getPropertyPriority(prop) === "important" && element.style.removeProperty(prop));
        // Přechody vypnuté během zápisu (processAll), kdyby je stará instance nestihla vrátit
        const transition = element.style.getPropertyValue("transition");
        if (transition.includes(COLOR_TRANSITIONS_OFF)) {
          const rest = transition.replace(COLOR_TRANSITIONS_OFF, "").replace(/^\s*,\s*|\s*,\s*$/g, "");
          if (rest) element.style.setProperty("transition", rest);
          else element.style.removeProperty("transition");
        }
        element.removeAttribute(MARK);
      }
      element.removeAttribute(PSEUDO);
      if (element.shadowRoot) element.shadowRoot.querySelectorAll("style[data-azd-shadow]").forEach((sheet) => sheet.remove());
    });
  };

  globalThis.AllyZapDark = { set, isOn: () => on };

  cleanUpStale();
  on = readFlag() && !forced();
  root.classList.toggle(DARK_CLASS, on);
  if (on) start();
  // Vysoký kontrast Windows zapnutý za běhu – barvy si určuje systém
  window.matchMedia?.("(forced-colors: active)").addEventListener?.("change", () => set(readFlag()));
  // Po úplném načtení znovu celé (pozdě načtené styly a líně vložené části)
  window.addEventListener(
    "load",
    () => {
      if (on) schedule(null, true);
      // Ještě jednou chvíli po načtení – dovykreslené části (React) a styly vložené skriptem
      setTimeout(() => on && schedule(null, true), 1500);
    },
    { once: true }
  );
})();
