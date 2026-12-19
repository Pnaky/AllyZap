// Stránka produktu pro službu na pozadí v Chromu: service worker nemá DOMParser, stránku proto stáhne
// a rozebere offscreen dokument (offscreen/, fetchProductPage ze shared/product-page.js).
//
// Offscreen dokument se nezavírá hned po posledním použití (background.js releaseProductPages), ale až po
// OFFSCREEN_IDLE_MS bez dalšího – stránky seznamu a termíny cashbacku chodí po jedné a každá by ho jinak vytvářela
// znovu. Doba je kratší než 30 s, po kterých Chrome nečinný service worker ukončí, ať časovač stihne doběhnout;
// dokument, který by přesto zůstal otevřený, převezme další open (getContexts)
const OFFSCREEN_IDLE_MS = 20000;
let offscreenIdleTimer = null;
let offscreenClosing = null;

const ProductPages = {
  async open() {
    clearTimeout(offscreenIdleTimer);
    offscreenIdleTimer = null;
    await offscreenClosing; // Zavírání, které už začalo, musí doběhnout – jinak by zavřelo i nově otevřený dokument
    // Dokument už existuje (např. z přerušeného běhu nebo ještě nezavřený po předchozím použití)
    const existing = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
    if (existing.length > 0) return;
    try {
      await chrome.offscreen.createDocument({
        url: "src/chrome/offscreen/offscreen.html",
        reasons: ["DOM_PARSER"],
        justification: "Parsování stránky produktu Alza při kontrole cen na pozadí",
      });
    } catch (error) {
      // Souběžné vytvoření – druhý pokus skončí touto chybou
      if (!String(error?.message).includes("single offscreen")) throw error;
    }
  },

  fetch(url) {
    return chrome.runtime.sendMessage({ target: "offscreen", action: "checkProduct", url });
  },

  // Stránka akce s cashbackem jako text (fetchTermsPage)
  terms(url) {
    return chrome.runtime.sendMessage({ target: "offscreen", action: "termsPage", url });
  },

  // Zavření až po OFFSCREEN_IDLE_MS nečinnosti (další open ho zruší)
  async close() {
    clearTimeout(offscreenIdleTimer);
    offscreenIdleTimer = setTimeout(() => {
      offscreenIdleTimer = null;
      offscreenClosing = chrome.offscreen
        .closeDocument()
        .catch(() => {}) // nebyl otevřený
        .finally(() => (offscreenClosing = null));
    }, OFFSCREEN_IDLE_MS);
  },
};
