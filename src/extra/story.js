// Příběh roku (Rok s AllyZap) – vykreslení karty do stránky a odkaz ke sdílení. Sdílí ho rozšíření (src/extra/year.js)
// a web allyzap.cz (stránka /rok, kopie web/assets/story.js z web/tools/import.mjs). Bez závislostí na rozšíření.
//
// Karta = { theme: light | dark | lime, quiz?, blocks: [...] }, bloky:
//   kicker { text, verdict? { answer, right, wrong } }  title { text, size: s | m | l }  huge { text, unit, value? }
//   text { text }  photo { image, size }  top { items: [{ image, name, sub }] }  rank { items: [[název, hodnota]] }
//   grid { items: [[popisek, hodnota]] }  sum { items: [[hodnota, popisek]] }  chips { items: [text] }
//   receipt { head, item: { name, image }, rows: [[popisek, hodnota]] }  quiz { answer, options: [[klíč, text]] }
// Texty jsou už přeložené (jazyk toho, kdo příběh vytvořil), obrázky jen z image.alza.*.
//
// Odkaz: allyzap.cz/rok#<data> – data = JSON karet zkomprimovaný (deflate-raw) v base64url. Část za # prohlížeč
// serveru neposílá, takže web příběh dostane jen v prohlížeči příjemce. Web data před vykreslením projde sanitize()
// (jen známé bloky, délky, obrázky z image.alza.*) a vkládá je jako text.
globalThis.AllyZapStory = (() => {
  const IMAGE_URL = /^https:\/\/image\.alza\.(cz|sk|hu)\/[^\s"'<>]+$/;
  const THEMES = ["light", "dark", "lime"];
  const LIMITS = { cards: 40, blocks: 8, items: 8, text: 240 };

  const element = (tag, className = "", text = null) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== null) node.textContent = text;
    return node;
  };

  // Obrázek produktu v dané velikosti (parametry Alzy width/height) – jen adresy z image.alza.*
  function imageUrl(url, size) {
    if (typeof url !== "string" || !IMAGE_URL.test(url)) return null;
    const parsed = new URL(url);
    parsed.searchParams.set("width", size);
    parsed.searchParams.set("height", size);
    return parsed.href;
  }

  const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Text štítku – u odhalení po kvízu předpona „Trefa!“ / „Tentokrát vedle.“ podle tipu
  function kickerText(block, quizAnswer) {
    if (!block.verdict || !quizAnswer) return block.text;
    return `${quizAnswer === block.verdict.answer ? block.verdict.right : block.verdict.wrong} ${block.text}`;
  }

  // Číslo na kartě naskočí od nuly k hodnotě (předpona jako „−“ zůstane, formát podle jazyka)
  function countUp(textNode, finalText, value, locale) {
    const prefix = finalText.startsWith("−") ? "−" : "";
    const format = (number) => number.toLocaleString(locale, { maximumFractionDigits: 0 });
    const started = performance.now();
    const step = (now) => {
      if (!textNode.isConnected) return;
      const progress = Math.min(1, (now - started) / 900);
      const eased = 1 - (1 - progress) ** 3;
      textNode.textContent = progress < 1 ? `${prefix}${format(Math.round(value * eased))}` : finalText;
      if (progress < 1) requestAnimationFrame(step);
    };
    textNode.textContent = `${prefix}0`;
    requestAnimationFrame(step);
  }

  function block(data, options) {
    const img = (image, size) => {
      const node = element("img");
      node.src = imageUrl(image, size) || "";
      node.alt = "";
      return node;
    };
    switch (data.type) {
      case "kicker":
        return element("div", "s-kick", kickerText(data, options.quizAnswer));
      case "title":
        return element("h2", `s-title ${data.size || "m"}`, data.text);
      case "huge": {
        const node = element("div", `s-huge${data.text.length > 6 ? " long" : ""}`, data.text);
        if (data.unit) node.append(element("small", "", data.unit));
        if (data.value > 0 && !reducedMotion()) countUp(node.firstChild, data.text, data.value, options.locale);
        return node;
      }
      case "text":
        return element("p", "s-text", data.text);
      case "photo": {
        const node = element("div", "s-photo");
        node.style.width = node.style.height = `${data.size}px`;
        node.append(img(data.image, 400));
        return node;
      }
      case "top": {
        const list = element("div", "s-top5");
        data.items.forEach((item, index) => {
          const row = element("div");
          const thumb = element("span", "thumb");
          if (item.image) thumb.append(img(item.image, 120));
          const info = element("div");
          info.append(element("b", "", item.name), element("span", "", item.sub));
          row.append(element("i", "", String(index + 1)), thumb, info);
          list.append(row);
        });
        return list;
      }
      case "rank": {
        const list = element("div", "s-rank");
        data.items.forEach(([name, value], index) => {
          const row = element("div");
          row.append(element("i", "", String(index + 1)), element("b", "", name), element("em", "", value));
          list.append(row);
        });
        return list;
      }
      case "grid":
      case "sum": {
        const list = element("div", `s-grid${data.type === "sum" ? " sum" : ""}`);
        data.items.forEach(([first, second]) => {
          const cell = element("div");
          // grid = [popisek, hodnota], sum = [hodnota, popisek]
          if (data.type === "grid") cell.append(element("span", "", first), element("b", "", second));
          else cell.append(element("b", "", first), element("span", "", second));
          list.append(cell);
        });
        return list;
      }
      case "chips": {
        const list = element("div", "s-chips");
        data.items.forEach((item) => list.append(element("span", "", item)));
        return list;
      }
      case "receipt": {
        const node = element("div", "s-receipt");
        node.append(element("div", "head", data.head));
        if (data.item.image) {
          const frame = element("div", "pic");
          frame.append(img(data.item.image, 240));
          node.append(frame);
        }
        node.append(element("b", "name", data.item.name));
        data.rows.forEach(([label, value]) => {
          const row = element("div", "row");
          row.append(element("span", "", label), element("b", "", value));
          node.append(row);
        });
        node.append(element("div", "code"));
        return node;
      }
      case "quiz": {
        const list = element("div", "s-quiz");
        data.options.forEach(([key, label]) => {
          const button = element("button", "", label);
          button.type = "button";
          button.addEventListener("click", (event) => {
            event.stopPropagation();
            options.onQuiz?.(key);
          });
          list.append(button);
        });
        return list;
      }
      default:
        return element("div");
    }
  }

  // Karta do prvku container (třída story + motiv): lišta okna, bloky, průběh a „Další: …“.
  // options = { cards, index, locale, iconUrl, topLabel, nextLabel, footLabel, quizAnswer, onQuiz }
  function render(container, options) {
    const { cards, index } = options;
    const card = cards[index];
    container.className = `story ${card.theme}`;
    const top = element("div", "s-top");
    const dots = element("span", "dots");
    dots.append(element("i"), element("i"), element("i"));
    const logo = element("img");
    logo.src = options.iconUrl;
    logo.alt = "";
    const counter = `${options.topLabel} · ${String(index + 1).padStart(2, "0")} / ${String(cards.length).padStart(2, "0")}`;
    top.append(dots, logo, element("b", "", "AllyZap"), element("span", "", counter));
    const body = element("div", "s-body");
    body.append(...card.blocks.map((data) => block(data, options)));
    // Bloky najedou postupně (bez animací, když je systém vypnul)
    const animate = !reducedMotion();
    if (animate) [...body.children].forEach((child, position) => (child.style.animationDelay = `${position * 90}ms`));
    body.classList.toggle("animate", animate);
    const foot = element("div", "s-foot");
    const segments = element("span", "seg");
    cards.forEach((_, position) => segments.append(element("i", position === index ? "on" : "")));
    const next = cards[index + 1]?.blocks.find((item) => item.type === "kicker" || item.type === "title");
    foot.append(segments, element("span", "next", next ? `${options.nextLabel}: ${next.text} →` : options.footLabel));
    container.replaceChildren(top, body, foot);
  }

  // === Odkaz ===

  const toBase64Url = (bytes) => {
    let binary = "";
    bytes.forEach((byte) => (binary += String.fromCharCode(byte)));
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  };
  const fromBase64Url = (text) => {
    const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  };
  const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

  async function encode(payload) {
    return toBase64Url(await pipe(new TextEncoder().encode(JSON.stringify(payload)), new CompressionStream("deflate-raw")));
  }

  // Odkaz z cizí ruky: napřed délka adresy, pak rozbalování po kouscích – skončí, jakmile data přesáhnou MAX_JSON_BYTES
  // (malá „zip bomba“ v adrese by jinak nafoukla paměť, než by se velikost zkontrolovala)
  const MAX_JSON_BYTES = 200000;
  const MAX_LINK_CHARS = 280000; // base64url (4 znaky na 3 bajty) zkomprimovaných MAX_JSON_BYTES s rezervou – deflate data nezvětší o víc než pár bajtů

  async function decode(text) {
    if (typeof text !== "string" || text.length > MAX_LINK_CHARS) throw new Error("too large");
    const reader = new Blob([fromBase64Url(text)]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_JSON_BYTES) {
        await reader.cancel().catch(() => {});
        throw new Error("too large");
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    chunks.forEach((chunk) => {
      bytes.set(chunk, offset);
      offset += chunk.length;
    });
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  // Kontrola dat z odkazu: jen známé bloky a motivy, texty jako řetězce s omezenou délkou, obrázky z image.alza.*.
  // Co neprojde, vypadne (karta bez bloků celá). Vrací { lang, locale, year, labels, cards } nebo null
  function sanitize(payload) {
    if (!payload || typeof payload !== "object" || payload.v !== 1 || !Array.isArray(payload.cards)) return null;
    const str = (value, max = LIMITS.text) => (typeof value === "string" || typeof value === "number" ? String(value).slice(0, max) : "");
    const list = (value) => (Array.isArray(value) ? value.slice(0, LIMITS.items) : []);
    const pair = (value) => (Array.isArray(value) ? [str(value[0], 80), str(value[1], 80)] : ["", ""]);
    const image = (value) => (typeof value === "string" && IMAGE_URL.test(value) ? value : null);
    const clean = (data) => {
      if (!data || typeof data !== "object") return null;
      switch (data.type) {
        case "kicker": {
          const verdict = data.verdict && typeof data.verdict === "object" ? { answer: str(data.verdict.answer, 10), right: str(data.verdict.right, 40), wrong: str(data.verdict.wrong, 40) } : undefined;
          return { type: "kicker", text: str(data.text, 80), verdict };
        }
        case "title":
          return { type: "title", text: str(data.text, 160), size: ["s", "m", "l"].includes(data.size) ? data.size : "m" };
        case "huge":
          return { type: "huge", text: str(data.text, 16), unit: str(data.unit, 12), value: Number.isFinite(data.value) && data.value >= 0 ? Math.min(Math.round(data.value), 1e9) : null };
        case "text":
          return { type: "text", text: str(data.text) };
        case "photo":
          return image(data.image) ? { type: "photo", image: image(data.image), size: Math.min(300, Math.max(80, Number(data.size) || 200)) } : null;
        case "top":
          return { type: "top", items: list(data.items).map((item) => ({ image: image(item?.image), name: str(item?.name, 160), sub: str(item?.sub, 60) })) };
        case "rank":
        case "grid":
        case "sum":
          return { type: data.type, items: list(data.items).map(pair) };
        case "chips":
          return { type: "chips", items: list(data.items).map((item) => str(item, 40)) };
        case "receipt":
          return { type: "receipt", head: str(data.head, 40), item: { name: str(data.item?.name, 160), image: image(data.item?.image) }, rows: list(data.rows).map(pair) };
        case "quiz":
          return { type: "quiz", answer: str(data.answer, 10), options: list(data.options).slice(0, 3).map((option) => [str(option?.[0], 10), str(option?.[1], 40)]) };
        default:
          return null;
      }
    };
    const cards = payload.cards
      .slice(0, LIMITS.cards)
      .map((card) => ({ theme: THEMES.includes(card?.theme) ? card.theme : "light", quiz: Boolean(card?.quiz), blocks: (Array.isArray(card?.blocks) ? card.blocks.slice(0, LIMITS.blocks) : []).map(clean).filter(Boolean) }))
      .filter((card) => card.blocks.length);
    if (!cards.length) return null;
    const labels = payload.labels && typeof payload.labels === "object" ? payload.labels : {};
    return {
      lang: ["cs", "sk", "hu", "en"].includes(payload.lang) ? payload.lang : "cs",
      locale: /^[a-z]{2}-[A-Z]{2}$/.test(payload.locale) ? payload.locale : "cs-CZ",
      year: Number.isInteger(payload.year) ? payload.year : null,
      labels: { top: str(labels.top, 30), next: str(labels.next, 20), foot: str(labels.foot, 60) },
      cards,
    };
  }

  return { render, kickerText, imageUrl, reducedMotion, encode, decode, sanitize, IMAGE_URL };
})();
