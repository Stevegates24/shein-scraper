// content.js — SHEIN Product Scraper v1.0 by Steve Gates

(function () {
  if (window.__sheinScraperReady) return;
  window.__sheinScraperReady = true;

  const DATE_SIMPLE       = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z.]*\.?\s+(\d{1,2})\s*[-–]\s*(\d{1,2})\b/i;
  const DATE_CROSS_MONTH  = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z.]*\.?\s+(\d{1,2})\s*[-–]\s*(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z.]*\.?\s+(\d{1,2})\b/i;
  const MONTH_MAP         = { jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12 };
  const BIZ_RANGE_PATTERN = /(\d+)\s*[-–]\s*(\d+)\s*(?:business\s*)?days?/i;
  const BIZ_SINGLE        = /(\d+)\s*(?:business\s*)?days?/i;

  function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

  function addBusinessDays(date, days) {
    const d = new Date(date);
    let added = 0;
    while (added < days) {
      d.setDate(d.getDate() + 1);
      if (d.getDay() !== 0 && d.getDay() !== 6) added++;
    }
    return d;
  }

  function formatDate(d) {
    return `${String(d.getMonth()+1).padStart(2,"0")}/${String(d.getDate()).padStart(2,"0")}/${d.getFullYear()}`;
  }

  function parseDateRange(text) {
    if (!text) return null;
    const yr = new Date().getFullYear();

    // Cross-month: "May 28 - Jun 3"
    const cx = text.match(DATE_CROSS_MONTH);
    if (cx) {
      const m1 = MONTH_MAP[cx[1].toLowerCase().slice(0,3)];
      const m2 = MONTH_MAP[cx[3].toLowerCase().slice(0,3)];
      if (!m1 || !m2) return null;
      return {
        start: `${String(m1).padStart(2,"0")}/${String(parseInt(cx[2])).padStart(2,"0")}/${yr}`,
        end:   `${String(m2).padStart(2,"0")}/${String(parseInt(cx[4])).padStart(2,"0")}/${yr}`,
      };
    }

    // Same month: "May 22 - 28"
    const sm = text.match(DATE_SIMPLE);
    if (sm) {
      const mon = MONTH_MAP[sm[1].toLowerCase().slice(0,3)];
      if (!mon) return null;
      const mm = String(mon).padStart(2,"0");
      const d1 = parseInt(sm[2]), d2 = parseInt(sm[3]);
      if (d1 < 1 || d2 < 1 || d2 > 31) return null;
      return {
        start: `${mm}/${String(d1).padStart(2,"0")}/${yr}`,
        end:   `${mm}/${String(d2).padStart(2,"0")}/${yr}`,
      };
    }
    return null;
  }

  function parseBusinessDays(text) {
    if (!text) return null;
    const today = new Date();
    const rm = text.match(BIZ_RANGE_PATTERN);
    if (rm) return {
      start: formatDate(addBusinessDays(today, parseInt(rm[1]))),
      end:   formatDate(addBusinessDays(today, parseInt(rm[2]))),
    };
    const sm = text.match(BIZ_SINGLE);
    if (sm) {
      const days = parseInt(sm[1]);
      return {
        start: formatDate(addBusinessDays(today, 1)),
        end:   formatDate(addBusinessDays(today, days)),
      };
    }
    return null;
  }

  // ── PRICE ────────────────────────────────────────────────────
  function scrapePrice() {
    function parsePrice(t) {
      if (!t) return null;
      const clean = t.replace(/[£$€¥₹,\s]/g, "");
      const m = clean.match(/^(\d+\.?\d*)$/);
      if (!m) return null;
      const n = parseFloat(m[1]);
      return (n > 0 && n < 100000) ? String(n) : null;
    }

    // Strategy 1: SHEIN main price aria-label (most reliable — already clean)
    const mainPrice =
      document.querySelector('#productMainPriceId') ||
      document.querySelector('[class*="productPrice__main"]');
    if (mainPrice) {
      const label = mainPrice.getAttribute("aria-label") || "";
      if (label) {
        const m = label.match(/[\d.]+/);
        if (m) { const n = parseFloat(m[0]); if (n > 0) return String(n); }
      }
      // innerText fallback
      const p = parsePrice(mainPrice.innerText?.trim());
      if (p) return p;
    }

    // Strategy 2: span.fs-18 inside the price container (devtools shows this)
    const fs18 =
      document.querySelector('#productMainPriceId .fs-18') ||
      document.querySelector('[class*="productPrice__main"] .fs-18') ||
      document.querySelector('.productPrice__main .fs-18');
    if (fs18) {
      const p = parsePrice(fs18.innerText?.trim());
      if (p) return p;
    }

    // Strategy 3: productPriceId — skip line-through (MRP) spans
    const priceContainer =
      document.querySelector('#productPriceId') ||
      document.querySelector('[class*="productPrice"]:not([class*="__main"])');
    if (priceContainer) {
      for (const span of priceContainer.querySelectorAll("span")) {
        if (span.querySelector("span")) continue;
        const cs = window.getComputedStyle(span);
        const style = span.getAttribute("style") || "";
        if (/line-through/i.test(style) || /line-through/i.test(cs.textDecorationLine || "")) continue;
        const p = parsePrice(span.innerText?.trim());
        if (p) return p;
      }
    }

    // Strategy 4: Smallest price on page (sale price is always lower than MRP)
    let smallest = Infinity, smallestStr = "";
    for (const el of document.querySelectorAll("span")) {
      const t = (el.innerText?.trim() || "").replace(/[£$€¥₹,]/g, "");
      if (!/^\d+\.\d{2}$/.test(t)) continue;
      const n = parseFloat(t);
      if (n > 0.5 && n < 10000 && n < smallest) { smallest = n; smallestStr = t; }
    }
    return smallestStr;
  }

  // ── BRAND ────────────────────────────────────────────────────
  function scrapeBrand() {
    // SHEIN's store/brand name lives in the "About Store" section
    // DevTools: .shop-entry__storeEntry .name-line .title → "OTTIMOZO"

    // Direct class selectors (Vue component classes)
    const directSelectors = [
      '[class*="storeEntry"] [class*="name-line"] [class*="title"]',
      '[class*="storeEntry"] h3',
      '[class*="shop-entry"] [class*="title"]',
      '[class*="storeName"]',
      '[class*="brandName"]',
    ];
    for (const sel of directSelectors) {
      const el = document.querySelector(sel);
      if (el) {
        const t = el.innerText?.trim().split("\n")[0].trim();
        if (t && t.length > 0 && t.length < 80 && !/rating|follower|sold/i.test(t)) return t;
      }
    }

    // "About Store" section — find the store name heading
    const aboutHeader = Array.from(document.querySelectorAll("h2, h3, [class*='sectionHeader']")).find(el =>
      /About Store/i.test(el.innerText?.trim())
    );
    if (aboutHeader) {
      // Store name is usually the next sibling or child of the next container
      let node = aboutHeader.nextElementSibling;
      for (let i = 0; i < 5 && node; i++) {
        for (const el of [node, ...node.querySelectorAll("h3, h4, strong, [class*='name']")]) {
          const t = el.innerText?.trim().split("\n")[0].trim();
          if (t && !/About Store|rating|follower|sold/i.test(t) && t.length > 1 && t.length < 80)
            return t;
        }
        node = node.nextElementSibling;
      }
    }

    // "Sold by Business Trader: BRAND" — the legal seller name
    const soldBy = Array.from(document.querySelectorAll("span, div, p")).find(el =>
      /Sold by Business Trader/i.test(el.innerText?.trim()) && el.innerText.length < 200
    );
    if (soldBy) {
      const m = soldBy.innerText.match(/Sold by Business Trader[:\s]+([^\n·•,<\d]+)/i);
      if (m) return m[1].trim();
    }

    return "";
  }

  // ── SELLER ───────────────────────────────────────────────────
  function scrapeSeller() {
    // "Sold by Business Trader: X" — the platform/legal seller
    const soldBy = Array.from(document.querySelectorAll("span, div, p")).find(el =>
      /Sold by Business Trader/i.test(el.innerText?.trim()) && el.innerText.length < 200
    );
    if (soldBy) {
      const m = soldBy.innerText.match(/Sold by Business Trader[:\s]+([^\n·•,<]+)/i);
      if (m) return m[1].trim();
    }

    // "Ships from X"
    const shipsFrom = Array.from(document.querySelectorAll("span, div, p")).find(el => {
      const t = el.innerText?.trim();
      return t && /^Ships from\s/i.test(t) && t.length < 60;
    });
    if (shipsFrom) {
      const m = shipsFrom.innerText.match(/Ships from\s+([^\n·•,<]+)/i);
      if (m) return m[1].trim();
    }

    // Store name as fallback seller
    const storeEl = document.querySelector('[class*="storeEntry"] [class*="title"], [class*="storeName"]');
    if (storeEl) {
      const t = storeEl.innerText?.trim().split("\n")[0];
      if (t && t.length < 80) return t;
    }

    return "SHEIN";
  }

  // ── ORIGIN ───────────────────────────────────────────────────
  function scrapeOrigin() {
    const pageText = document.body.innerText || "";

    // "Ships from X" — clearest indicator
    const shipsM = pageText.match(/Ships\s+from\s+([A-Za-z][A-Za-z ]{1,40})(?:\n|[.,|])/i);
    if (shipsM) {
      const c = shipsM[1].trim();
      if (c.length < 50 && !/\d/.test(c)) return c;
    }

    // "Made in X"
    const madeM = pageText.match(/Made\s+in\s*[:\s]*([A-Za-z][A-Za-z ]{1,40})(?:\n|[,.])/i);
    if (madeM) {
      const c = madeM[1].trim();
      if (c.length < 50 && !/\d/.test(c)) return c;
    }

    // "Country of Origin: X"
    const countryM = pageText.match(/Country(?:\/Region)?\s+of\s+Origin\s*[:\s]*([A-Za-z][A-Za-z ]{1,40})(?:\n|[,.])/i);
    if (countryM) {
      const c = countryM[1].trim();
      if (c.length < 50) return c;
    }

    // Scan detail/description rows
    for (const el of document.querySelectorAll('[class*="detail"], [class*="Detail"]')) {
      const t = el.innerText?.trim();
      if (!t || t.length > 600) continue;
      const m = t.match(/(?:Ships from|Origin|Made in)\s*[:\s]*([A-Za-z ]{2,40})/i);
      if (m) {
        const c = m[1].trim();
        if (c.length < 50 && !/\d/.test(c)) return c;
      }
    }

    return "NA";
  }

  // ── WAREHOUSE ────────────────────────────────────────────────
  function scrapeWarehouse() {
    // Check if product ships locally (within same country)
    const shippingEl =
      document.querySelector('[class*="productShippingNew"]') ||
      document.querySelector('[class*="productShipping"]');
    const shippingText = shippingEl?.innerText?.trim() || "";

    // Short delivery (0-3 days) = local
    if (/Next\s+Day|Same\s+Day/i.test(shippingText)) return "Local";

    // "Ships from [same country domain]" — infer from hostname
    const host = window.location.hostname;
    const shipsFromText = document.body.innerText.match(/Ships\s+from\s+([A-Za-z ]{2,30})/i)?.[1]?.trim() || "";
    if (shipsFromText) {
      const localCountries = {
        "shein.co.uk": ["UK", "United Kingdom", "Great Britain"],
        "shein.com":   ["US", "USA", "United States"],
        "shein.de":    ["Germany", "Deutschland"],
        "shein.fr":    ["France"],
        "shein.es":    ["Spain", "España"],
        "shein.it":    ["Italy", "Italia"],
      };
      for (const [domain, countries] of Object.entries(localCountries)) {
        if (host.includes(domain.replace("shein.", ""))) {
          if (countries.some(c => shipsFromText.toLowerCase().includes(c.toLowerCase()))) return "Local";
        }
      }
    }

    // Delivery time ≤ 3 days from today = likely local
    const deliveryText = extractDeliveryTextRaw();
    if (deliveryText) {
      const r = parseDateRange(deliveryText) || parseBusinessDays(deliveryText);
      if (r?.start) {
        const startDate = new Date(r.start);
        const today     = new Date();
        const diffDays  = Math.round((startDate - today) / 86400000);
        if (diffDays >= 0 && diffDays <= 3) return "Local";
      }
    }

    return "Non Local";
  }

  // ── DELIVERY DATES ───────────────────────────────────────────
  function extractDeliveryTextRaw() {
    // Priority 1: SHEIN's dedicated date span inside shipping section
    const dateSelectors = [
      '[class*="productShippingNewContent__detailInfoLeft-price"]',
      '[class*="detailInfoLeft-price"]',
      '[class*="detailInfoLeftt-price"]',
      '[class*="shippingTimeInfo"]',
      '[class*="deliveryTime"]',
      '[class*="estimatedTime"]',
    ];
    for (const sel of dateSelectors) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const t = el.innerText?.trim();
      if (t && (DATE_SIMPLE.test(t) || DATE_CROSS_MONTH.test(t) || BIZ_RANGE_PATTERN.test(t))) return t;
    }

    // Priority 2: "Est. Delivery: May 22 - May 28" pattern in any element
    for (const el of document.querySelectorAll("span, div, p")) {
      if (el.children.length > 4) continue;
      const t = el.innerText?.trim();
      if (!t || t.length > 250) continue;
      if (/Est\.?\s*Delivery\s*[:\s]/i.test(t)) {
        const part = t.replace(/^.*Est\.?\s*Delivery\s*[:\s]+/i, "").split(/[|•\n]/)[0].trim();
        if (DATE_SIMPLE.test(part) || DATE_CROSS_MONTH.test(part)) return part;
      }
    }

    // Priority 3: Shipping section full text scan
    const shippingSection =
      document.querySelector('[class*="productShippingNew"]') ||
      document.querySelector('[class*="productShipping"]') ||
      document.querySelector('[class*="shippingSection"]');
    if (shippingSection) {
      const fullText = shippingSection.innerText || "";
      const m = fullText.match(/([A-Za-z]{3,9}\s+\d{1,2}\s*[-–]\s*(?:[A-Za-z]{3,9}\s+)?\d{1,2})/);
      if (m) return m[1].trim();
    }

    // Priority 4: Standalone date range spans anywhere on page
    for (const el of document.querySelectorAll("span")) {
      if (el.children.length > 0) continue;
      const t = el.innerText?.trim();
      if (!t || t.length > 80 || t.length < 5) continue;
      if (DATE_SIMPLE.test(t) || DATE_CROSS_MONTH.test(t)) return t;
    }

    return "";
  }

  function scrapeDates() {
    const raw = extractDeliveryTextRaw();
    if (!raw) return { shippingStart: "", shippingEnd: "" };
    const r = parseDateRange(raw) || parseBusinessDays(raw);
    return { shippingStart: r?.start || "", shippingEnd: r?.end || "" };
  }

  // ── MAIN ─────────────────────────────────────────────────────
  async function scrapeSheinData() {
    await sleep(1500);
    const price     = scrapePrice()     || "";
    const brand     = scrapeBrand()     || "Brand Not Mentioned";
    const seller    = scrapeSeller()    || "SHEIN";
    const origin    = scrapeOrigin()    || "NA";
    const warehouse = scrapeWarehouse() || "Non Local";
    const { shippingStart, shippingEnd } = scrapeDates();

    console.log("🛍️ SHEIN Scraper v1.0:", { price, brand, seller, origin, warehouse, shippingStart, shippingEnd });
    return { price, brand, seller, origin, warehouse, shippingStart, shippingEnd };
  }

  // ── MESSAGE LISTENER ─────────────────────────────────────────
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.type === "SCRAPE_SHEIN") {
      const url = window.location.href;
      const isProductPage =
        /-p-\d{5,}\.html/i.test(url) ||
        /\/p\/\d{5,}/i.test(url) ||
        /shein\.[a-z.]+\/product\//i.test(url);
      if (!isProductPage) {
        sendResponse({ __error: "not_product_page" }); return true;
      }
      window.__sheinScraperReady = false;
      scrapeSheinData().then(data => sendResponse(data));
      return true;
    }
  });
})();
