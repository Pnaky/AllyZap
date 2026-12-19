// Stránka produktu pro stránku na pozadí ve Firefoxu: má DOMParser, fetchProductPage
// (shared/product-page.js) proto běží přímo – bez offscreen dokumentu, který Firefox nemá.
//
// Firefox uspí stránku na pozadí po 30 s bez volání API doplňku – stahování stránek proto drží vzhůru stayAwake
// v background.js (kontrola na pozadí i withProductPages), open / close tu nic dělat nemusí.
const ProductPages = {
  async open() {},
  fetch: (url) => fetchProductPage(url),
  terms: (url) => fetchTermsPage(url), // Stránka akce s cashbackem jako text
  async close() {},
};
