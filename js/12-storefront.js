// ---------- STOREFRONT ----------
function renderStoreSelect() {
  const sel = document.getElementById('store-select');
  if (!sel) return;
  const active = data.merchants.filter(m => m.status === 'active');
  if (active.length === 0) { sel.innerHTML = '<option>ما فيه متاجر متاحة</option>'; document.getElementById('storefront-content').innerHTML = ''; return; }
  sel.innerHTML = active.map(m => `<option value="${m.id}">${esc(m.shop)}</option>`).join('');
  renderStorefront();
}

function renderStorefront() {
  const sel = document.getElementById('store-select');
  const id = parseInt(sel.value);
  renderStorefrontInto(id, document.getElementById('storefront-content'));
}

// Shared renderer used by both the admin preview tool (view-store) and the
// public, no-login customer storefront reached via a merchant's unique link.
// Renders one product card exactly as before — pulled out into its own function so the
// grouped-by-section view below and the old flat view (when a merchant has no sections)
// can both build the same markup.
// Which size / which color / which photo is currently picked for each product on the
// storefront (box UI replaces the old plain <select>) — keyed by product id, read by
// addToCart() below.
let selectedProductSize = {};
let selectedProductColor = {};
let selectedProductImage = {}; // productId -> index into p.images

// Picks the first box that still has stock (or the first box at all if none declare a stock
// number), so a depleted size/color is never silently pre-selected as the default.
function firstAvailableVariant(list) {
  if (!list || !list.length) return null;
  const available = list.find(v => !(typeof v.stock === 'number' && v.stock <= 0));
  return available || list[0];
}

// Makes sure the picked color is a real one (default: first color that still has stock) and the
// picked size belongs to THAT color (default: first size of it that still has stock).
function ensureProductSelection(p) {
  if (p.colors && p.colors.length) {
    let c = p.colors.find(x => x.name === selectedProductColor[p.id]);
    if (!c) { c = p.colors.find(x => !colorDepleted(x)) || p.colors[0]; selectedProductColor[p.id] = c.name; }
  } else {
    delete selectedProductColor[p.id];
  }
  const sizes = sizesForColor(p, selectedProductColor[p.id]);
  if (sizes.length) {
    if (!sizes.some(x => x.value === selectedProductSize[p.id])) {
      selectedProductSize[p.id] = firstAvailableVariant(sizes).value;
    }
  } else {
    delete selectedProductSize[p.id];
  }
}
// The exact { size, color } the customer currently has selected for a product (null where the
// product has no such option).
function currentSelection(p) {
  ensureProductVariants(p);
  ensureProductSelection(p);
  return {
    size: sizesForColor(p, selectedProductColor[p.id]).length ? selectedProductSize[p.id] : null,
    color: p.colors.length ? selectedProductColor[p.id] : null
  };
}
function findProductById(productId) {
  for (const m of data.merchants) {
    const p = (m.products || []).find(x => x.id === productId);
    if (p) return p;
  }
  return null;
}

// Color boxes first, then the sizes of the selected color (sizes differ per color, each with its
// own stock, so changing the color redraws the size row).
function storeSizesBlockHtml(p) {
  const sizes = sizesForColor(p, selectedProductColor[p.id]);
  const curSize = selectedProductSize[p.id];
  return `<div id="size-block-${p.id}">${sizes.length ? `
    <div class="product-sizes-label">اختر المقاس</div>
    <div class="size-chip-row" id="size-chip-row-${p.id}">
      ${sizes.map(s => {
        const depleted = variantDepleted(s);
        return `<span class="size-chip-box${s.value === curSize ? ' selected' : ''}${depleted ? ' disabled' : ''}" style="${depleted ? 'opacity:.4; cursor:not-allowed;' : ''}" onclick="pickStoreSize(${p.id}, this, ${jsAttr(s.value)})">${esc(s.value)}${depleted ? ' (نفدت)' : ''}</span>`;
      }).join('')}
    </div>` : ''}</div>`;
}
function storeVariantPickersHtml(p) {
  ensureProductVariants(p);
  ensureProductSelection(p);
  const curColor = selectedProductColor[p.id];
  return `
    ${p.colors.length ? `
      <div>
        <div class="product-sizes-label">اختر اللون</div>
        <div class="store-color-row" id="color-chip-row-${p.id}">
          ${p.colors.map(c => {
            const depleted = colorDepleted(c);
            return `<span class="store-color-box${c.name === curColor ? ' selected' : ''}${depleted ? ' disabled' : ''}" style="background:${esc(c.hex)};" title="${esc(c.name)}${depleted ? ' — نفدت' : ''}" onclick="pickStoreColor(${p.id}, this, ${jsAttr(c.name)})"></span>`;
          }).join('')}
        </div>
        <div class="store-color-label" id="color-selected-label-${p.id}">${curColor ? `اللون المختار: ${esc(curColor)}` : ''}</div>
      </div>` : ''}
    ${storeSizesBlockHtml(p)}`;
}

function pickStoreSize(productId, el, sizeVal) {
  if (el.classList.contains('disabled')) return;
  selectedProductSize[productId] = sizeVal;
  const row = document.getElementById(`size-chip-row-${productId}`);
  if (!row) return;
  Array.from(row.children).forEach(chip => chip.classList.toggle('selected', chip === el));
}
// The photo the merchant linked to the picked color (index into p.images), or null if none.
function colorImageIndex(p) {
  const c = (p.colors || []).find(x => x.name === selectedProductColor[p.id]);
  return c && p.images && p.images[c.imageIndex] ? c.imageIndex : null;
}
// Shows photo `index` on the product page (main image + strip) or the landing-page slider.
function showProductPhoto(p, index, smooth) {
  selectedProductImage[p.id] = index;
  const img = document.getElementById(`store-img-${p.id}`);
  if (img) img.src = p.images[index];
  const strip = document.getElementById(`store-strip-${p.id}`);
  if (strip) Array.from(strip.children).forEach((el, i) => el.classList.toggle('selected', i === index));
  const slide = document.querySelectorAll('#product-landing-root .store-slide')[index];
  if (slide) slide.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'nearest', inline: 'start' });
}
function pickStoreColor(productId, el, colorName) {
  if (el.classList.contains('disabled')) return;
  selectedProductColor[productId] = colorName;
  const row = document.getElementById(`color-chip-row-${productId}`);
  if (row) Array.from(row.children).forEach(chip => chip.classList.toggle('selected', chip === el));
  const label = document.getElementById(`color-selected-label-${productId}`);
  if (label) label.textContent = colorName ? `اللون المختار: ${colorName}` : '';
  // Sizes belong to the color — redraw them for the newly picked color.
  const p = findProductById(productId);
  const block = document.getElementById(`size-block-${productId}`);
  if (p && block) {
    delete selectedProductSize[productId];
    ensureProductSelection(p);
    block.outerHTML = storeSizesBlockHtml(p);
  }
  const index = p ? colorImageIndex(p) : null;
  if (index !== null) showProductPhoto(p, index, true);
}
function pickStoreImage(merchantId, productId, index) {
  const m = data.merchants.find(x => x.id === merchantId);
  const p = m && m.products.find(x => x.id === productId);
  if (!p || !p.images || !p.images[index]) return;
  const color = (p.colors || []).find(c => c.imageIndex === index && !colorDepleted(c));
  const chip = color && Array.from(document.getElementById(`color-chip-row-${productId}`)?.children || [])[p.colors.indexOf(color)];
  if (chip) pickStoreColor(productId, chip, color.name);
  showProductPhoto(p, index, true);
}

// Compact grid card shown in the store listing (عامودي) — thumbnail, name, and an "أضف
// للسلة" button below it. Tapping the card itself (not the button) opens the full-page
// product detail; the button adds the default variant straight from the listing without
// leaving it (event.stopPropagation() keeps that tap from also opening the detail page).
function renderStoreProductCardGrid(p, color, m) {
  ensureProductImages(p);
  ensureProductVariants(p);
  const outOfStock = productOutOfStock(p);
  const closed = !isMerchantOpenNow(m);
  const disabled = outOfStock || closed;
  const img = p.images[0];
  return `
    <div class="store-product-card" onclick="openProductDetail(${m.id}, ${p.id})">
      <div class="store-product-card-img">
        ${img ? `<img src="${imgSrc(img)}" loading="lazy" decoding="async">` : `<div class="thumb-placeholder"><svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><rect x="3" y="4" width="18" height="16" rx="2" stroke="#94A3B8" stroke-width="1.6"/><circle cx="8.5" cy="9.5" r="1.5" fill="#94A3B8"/><path d="M21 16l-5.5-5.5a1.5 1.5 0 0 0-2.12 0L4 19" stroke="#94A3B8" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></div>`}
        ${closed ? `<span class="badge rejected">مغلق الآن</span>` : (outOfStock ? `<span class="badge rejected">نفدت الكمية</span>` : '')}
      </div>
      <div class="store-product-card-info">
        <div class="store-product-card-name">${esc(p.name)}</div>
        <div class="store-product-card-price">${oldPriceHtml(p)}${fmtNum(p.price)} د</div>
        <button class="btn small ${disabled ? 'secondary' : ''}" style="width:100%; margin-top:6px;" ${disabled ? 'disabled' : ''} onclick="event.stopPropagation(); addToCart(${m.id}, ${p.id})">${disabled ? (closed ? 'مغلق حالياً' : 'غير متوفر') : 'أضف للسلة'}</button>
      </div>
    </div>
  `;
}

// Same idea, horizontal row (أفقي) — thumbnail + name, "أضف للسلة" button beside it instead
// of below it. Toggled against the grid card above via storeViewMode (see
// toggleStoreViewModeForCurrentStore).
function renderStoreProductCardList(p, color, m) {
  ensureProductImages(p);
  ensureProductVariants(p);
  const outOfStock = productOutOfStock(p);
  const closed = !isMerchantOpenNow(m);
  const disabled = outOfStock || closed;
  const img = p.images[0];
  return `
    <div class="store-product-row" onclick="openProductDetail(${m.id}, ${p.id})">
      <div class="store-product-row-img">
        ${img ? `<img src="${imgSrc(img)}" loading="lazy" decoding="async">` : `<div class="thumb-placeholder"><svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><rect x="3" y="4" width="18" height="16" rx="2" stroke="#94A3B8" stroke-width="1.6"/><circle cx="8.5" cy="9.5" r="1.5" fill="#94A3B8"/><path d="M21 16l-5.5-5.5a1.5 1.5 0 0 0-2.12 0L4 19" stroke="#94A3B8" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></div>`}
      </div>
      <div class="store-product-row-name">${esc(p.name)}<div class="store-product-row-price">${oldPriceHtml(p)}${fmtNum(p.price)} د</div></div>
      <button class="btn small ${disabled ? 'secondary' : ''}" ${disabled ? 'disabled' : ''} onclick="event.stopPropagation(); addToCart(${m.id}, ${p.id})">${disabled ? (closed ? 'مغلق حالياً' : 'غير متوفر') : 'أضف للسلة'}</button>
    </div>
  `;
}

// Groups products by the merchant's optional sections (تيشيرتات، أحذية…). Any product with
// no section, or one that got deleted later, falls into a trailing group — with no header at
// all if the merchant never created any sections in the first place, so nothing changes for
// merchants who don't use this. Each section's products render as a 2-column grid of cards.
// ---------- STOREFRONT SEARCH & CATEGORY FILTER ----------
// Kept per-merchant (keyed by merchantId) so browsing store A and then store B never leaks
// one's search text or selected chip into the other, and so it survives an unrelated
// refreshStorefrontView() call (e.g. after adding to cart) without resetting what the
// customer typed.
let storeFilter = {};
function getStoreFilter(merchantId) {
  if (!storeFilter[merchantId]) storeFilter[merchantId] = { query: '', categoryId: 'all' };
  return storeFilter[merchantId];
}

// ---------- Grid (عامودي) vs list (أفقي) view toggle — single-store page only ----------
// Kept per-merchant like storeFilter, for the same reason (switching stores never carries the
// previous store's view choice over unexpectedly). Grid is the default/original look.
let storeViewMode = {};
function getStoreViewMode(merchantId) {
  return storeViewMode[merchantId] === 'list' ? 'list' : 'grid';
}
function toggleStoreViewModeForCurrentStore() {
  if (!publicStoreMerchantId) return;
  storeViewMode[publicStoreMerchantId] = getStoreViewMode(publicStoreMerchantId) === 'grid' ? 'list' : 'grid';
  updateStoreProductsArea(publicStoreMerchantId);
  updateStoreViewToggleFab();
}
// Shows/hides the fixed corner toggle button and keeps its icon in sync — same auto-detect
// idea as updateCartFab(): lives outside the screen-specific DOM, so it just checks what's
// currently visible instead of being wired into every navigation function individually.
// Hidden while a product's full-page detail is open (see productDetailFullPageActive below) —
// toggling the listing's layout makes no sense while looking at one product's own page.
function updateStoreViewToggleFab() {
  const fab = document.getElementById('store-view-toggle-fab');
  const icon = document.getElementById('store-view-toggle-fab-icon');
  if (!fab || !icon) return;
  const onSingleStore = document.getElementById('public-store-screen').style.display === 'block' && !!publicStoreMerchantId;
  fab.classList.toggle('show', onSingleStore && !productDetailFullPageActive);
  // الأيقونة تعرض الوضع اللي راح ينتقله لو ضغط عليه (متعارف عليه بأغلب التطبيقات)
  icon.textContent = publicStoreMerchantId && getStoreViewMode(publicStoreMerchantId) === 'list' ? '▦' : '☰';
}

// Only redraws the product grid area (not the search input itself), so the customer's
// typing cursor/focus is never lost on every keystroke.
function onStoreSearchInput(merchantId) {
  const input = document.getElementById(`store-search-${merchantId}`);
  if (!input) return;
  getStoreFilter(merchantId).query = input.value;
  updateStoreProductsArea(merchantId);
}
function setStoreFilterCategory(merchantId, catId) {
  getStoreFilter(merchantId).categoryId = catId;
  const m = data.merchants.find(x => x.id === merchantId);
  const chipsEl = document.getElementById(`store-filter-chips-${merchantId}`);
  if (m && chipsEl) chipsEl.innerHTML = renderStoreFilterChips(m);
  updateStoreProductsArea(merchantId);
}
function updateStoreProductsArea(merchantId) {
  const m = data.merchants.find(x => x.id === merchantId);
  if (!m) return;
  const color = safeColor(m.theme && m.theme.primaryColor);
  const area = document.getElementById(`store-products-area-${merchantId}`);
  if (area) area.innerHTML = renderStoreProducts(m, color);
}
function renderStoreFilterChips(m) {
  if (!m.categories || m.categories.length === 0) return '';
  const f = getStoreFilter(m.id);
  // Circular icon shortcuts row (like a store app's top shortcuts): category image (or its
  // first letter when it has none) over its name. Tapping filters the page to that category;
  // tapping "الكل" or the selected one again goes back to the full browsing view.
  const item = (id, label, img, fallback) => {
    const sel = String(f.categoryId) === String(id);
    const arg = typeof id === 'number' ? id : jsAttr(id);
    return `<div class="store-cat-icon${sel ? ' selected' : ''}" onclick="setStoreFilterCategory(${m.id}, ${arg})">
      <div class="store-cat-icon-circle">${img ? `<img src="${imgSrc(img)}" loading="lazy" decoding="async">` : `<span>${fallback}</span>`}</div>
      <div class="store-cat-icon-label">${esc(label)}</div>
    </div>`;
  };
  return `<div class="store-cat-icons-row">${item('all', 'الكل', '', '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/></svg>')}${m.categories.map(c => item(c.id, c.name, c.image, esc((c.name || '?').trim().charAt(0)))).join('')}</div>`;
}

// ---------- BANNER SLIDER (سلايدر العروض) ----------
// Merchant can upload several banner images (theme.banners); they auto-rotate and can be
// swiped. Older stores that only have the single theme.banner (or none) still render exactly
// as before — one image / the default gradient.
function storeBannerList(m) {
  const list = (m.theme.banners || []).filter(Boolean);
  if (list.length) return list;
  return m.theme.banner ? [m.theme.banner] : [];
}
function renderStoreBannerSlider(m, color) {
  const list = storeBannerList(m);
  if (!list.length) return null; // no banners: caller falls back to the default gradient banner
  return `
    <div class="store-slider-wrap">
      <div class="store-slider" id="store-slider-${m.id}" onscroll="onStoreSliderScroll(this)">
        ${list.map(src => `<div class="store-slide" style="--slide-bg:url('${esc(imgSrc(src)).replace(/'/g, '%27')}')"><img src="${imgSrc(src)}"></div>`).join('')}
      </div>
      ${list.length > 1 ? `<div class="store-slider-dots" id="store-slider-dots-${m.id}">${list.map((_, i) => `<span class="${i === 0 ? 'on' : ''}"></span>`).join('')}</div>` : ''}
    </div>`;
}
function onStoreSliderScroll(el) {
  const w = el.clientWidth || 1;
  const idx = Math.round(Math.abs(el.scrollLeft) / w);
  const dots = el.parentElement.querySelector('.store-slider-dots');
  if (dots) Array.from(dots.children).forEach((d, i) => d.classList.toggle('on', i === idx));
}
// One global timer for every slider on the page; sliders that left the DOM are just skipped,
// and one the customer is touching right now is left alone until they let go.
setInterval(() => {
  document.querySelectorAll('.store-slider').forEach(el => {
    if (!el.isConnected || el.children.length < 2 || el.dataset.touching === '1') return;
    const w = el.clientWidth || 1;
    const cur = Math.round(Math.abs(el.scrollLeft) / w);
    const next = (cur + 1) % el.children.length;
    // scrollIntoView also scrolls the PAGE to show the banner, which yanked a customer who had
    // scrolled down back to the top every 4 seconds. Remember the page position and restore it.
    const px = window.scrollX, py = window.scrollY;
    el.children[next].scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' });
    window.scrollTo(px, py);
  });
}, 4000);
document.addEventListener('touchstart', e => { const s = e.target.closest && e.target.closest('.store-slider'); if (s) s.dataset.touching = '1'; }, { passive: true });
document.addEventListener('touchend', e => { document.querySelectorAll('.store-slider[data-touching="1"]').forEach(s => { setTimeout(() => { s.dataset.touching = '0'; }, 2500); }); }, { passive: true });
// ---------- شريط الإعلانات / الهيدر / القائمة الجانبية / زر البانر ----------
const STORE_ICONS = {
  menu: '<svg viewBox="0 0 24 24" fill="none"><path d="M4 6h16M4 12h16M4 18h16" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none"><circle cx="11" cy="11" r="6.5" stroke="currentColor" stroke-width="1.8"/><path d="M16 16l4.5 4.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  cart: '<svg viewBox="0 0 24 24" fill="none"><path d="M3 4h2.2l2.1 10.2a1.6 1.6 0 0 0 1.6 1.3h8.1a1.6 1.6 0 0 0 1.6-1.2L20.4 8H6.2" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="9.5" cy="19" r="1.4" fill="currentColor"/><circle cx="17" cy="19" r="1.4" fill="currentColor"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'
};

// الشريط البني المتحرك: كل سطر عبارة، يتكرر بشكل متصل بدون فجوة
function renderStoreTicker(m) {
  const t = m.theme && m.theme.ticker;
  if (!t || !t.visible) return '';
  const items = String(t.text || '').split('\n').map(s => s.trim()).filter(Boolean);
  if (!items.length) return '';
  const seg = items.map(s => `<span class="store-ticker-item">${esc(s)}</span><span class="store-ticker-sep">✦</span>`).join('');
  const chars = items.join('').length;
  const secs = Math.max(14, Math.round(chars * 0.45));
  return `<div class="store-ticker" aria-label="إعلانات المتجر"><div class="store-ticker-track" style="animation-duration:${secs}s">${seg.repeat(3)}${seg.repeat(3)}</div></div>`;
}

function storeCartCountFor(merchantId) {
  return cart.length && String(cart[0].merchantId) === String(merchantId) ? cartCount() : 0;
}
// يحدّث عدّاد أيقونة السلة بالهيدر (يُستدعى من updateCartFab عند كل تغيير بالسلة)
function updateStoreHeaderCart() {
  document.querySelectorAll('.store-hdr-cart-count').forEach(el => {
    const c = storeCartCountFor(el.dataset.mid);
    el.textContent = c > 99 ? '99+' : c;
    el.classList.toggle('zero', c === 0);
  });
}

function renderStoreTopbar(m, color, logoHtml) {
  const hasProducts = m.products.length > 0;
  return `
    <div class="store-topbar" id="store-topbar-${m.id}">
      <button type="button" class="store-hdr-btn" onclick="openStoreMenu(${m.id})" aria-label="القائمة">${STORE_ICONS.menu}</button>
      <div class="store-header store-header-in-bar">
        ${logoHtml}
        <div class="card-title" style="color:${color};">${esc(m.shop)} ${restaurantOpenBadgeHtml(m)}</div>
      </div>
      ${hasProducts ? `<button type="button" class="store-hdr-btn" onclick="toggleStoreSearch(${m.id})" aria-label="بحث">${STORE_ICONS.search}</button>` : ''}
      <button type="button" class="store-hdr-btn store-hdr-cart" onclick="openCartModal()" aria-label="السلة">${STORE_ICONS.cart}<span class="store-hdr-cart-count${storeCartCountFor(m.id) ? '' : ' zero'}" data-mid="${m.id}">${storeCartCountFor(m.id)}</span></button>
    </div>`;
}

function toggleStoreSearch(merchantId) {
  const bar = document.getElementById(`store-search-bar-${merchantId}`);
  if (!bar) return;
  const opening = bar.classList.contains('is-collapsed');
  bar.classList.toggle('is-collapsed', !opening);
  const input = document.getElementById(`store-search-${merchantId}`);
  if (opening && input) setTimeout(() => input.focus(), 50);
}

function scrollToStoreProducts(merchantId) {
  const el = document.getElementById(`store-products-area-${merchantId}`);
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function openStoreMenu(merchantId) {
  const el = document.getElementById(`store-menu-${merchantId}`);
  if (el) el.classList.add('show');
}
function closeStoreMenu(merchantId) {
  const el = document.getElementById(`store-menu-${merchantId}`);
  if (el) el.classList.remove('show');
}
function storeMenuGoCategory(merchantId, catId) {
  closeStoreMenu(merchantId);
  setStoreFilterCategory(merchantId, catId);
  setTimeout(() => scrollToStoreProducts(merchantId), 60);
}
function storeMenuGoTop(merchantId) {
  closeStoreMenu(merchantId);
  const el = document.getElementById(`store-topbar-${merchantId}`);
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function storeMenuAction(merchantId, fn) {
  closeStoreMenu(merchantId);
  setTimeout(fn, 120);
}

function renderStoreMenu(m, color, visibleSocials) {
  const cats = m.categories || [];
  const hasTerms = m.theme.customTerms && m.theme.customTerms.visible && m.theme.customTerms.text;
  return `
    <div class="store-menu" id="store-menu-${m.id}">
      <div class="store-menu-backdrop" onclick="closeStoreMenu(${m.id})"></div>
      <aside class="store-menu-panel" role="dialog" aria-label="قائمة المتجر">
        <div class="store-menu-head">
          <span class="store-menu-title" style="color:${color};">${esc(m.shop)}</span>
          <button type="button" class="store-hdr-btn" onclick="closeStoreMenu(${m.id})" aria-label="إغلاق">${STORE_ICONS.close}</button>
        </div>
        <button type="button" class="store-menu-item" onclick="storeMenuGoTop(${m.id})">🏠 الرئيسية</button>
        ${cats.length ? `
          <div class="store-menu-section">الأقسام</div>
          <button type="button" class="store-menu-item" onclick="storeMenuGoCategory(${m.id}, 'all')">🛍 كل المنتجات</button>
          ${cats.map(c => `<button type="button" class="store-menu-item" onclick="storeMenuGoCategory(${m.id}, ${typeof c.id === 'number' ? c.id : jsAttr(c.id)})">${esc(c.name)}</button>`).join('')}
        ` : ''}
        <div class="store-menu-section">خدمات</div>
        <button type="button" class="store-menu-item" onclick="storeMenuAction(${m.id}, openCartModal)">🛒 السلة</button>
        <button type="button" class="store-menu-item" onclick="storeMenuAction(${m.id}, () => openOrderTrackModal(${m.id}))">📦 تتبع طلبي</button>
        ${hasTerms ? `<button type="button" class="store-menu-item" onclick="storeMenuAction(${m.id}, () => openMerchantTermsModal(${m.id}))">📄 شروط وأحكام المتجر</button>` : ''}
        ${visibleSocials.length ? `
          <div class="store-menu-section">تابعنا</div>
          ${visibleSocials.map(p => `<a class="store-menu-item" href="${esc(safeUrl(m.theme.social[p.key].url))}" target="_blank" rel="noopener">${p.label}</a>`).join('')}
        ` : ''}
      </aside>
    </div>`;
}

// زر الدعوة للإجراء فوق البانر
function renderStoreHeroCta(m) {
  const c = m.theme && m.theme.heroCta;
  if (!c || !c.visible || !c.label) return '';
  return `<button type="button" class="store-hero-cta" onclick="storeHeroCtaClick(${m.id})">${esc(c.label)} <span aria-hidden="true">‹</span></button>`;
}
function storeHeroCtaClick(merchantId) {
  const m = data.merchants.find(x => x.id === merchantId);
  const c = m && m.theme && m.theme.heroCta;
  if (c && c.url && safeUrl(c.url) !== '#') { window.open(safeUrl(c.url), '_blank', 'noopener'); return; }
  scrollToStoreProducts(merchantId);
}

function renderStoreSearchBar(m) {
  const f = getStoreFilter(m.id);
  return `
    <div class="store-search-bar${f.query ? '' : ' is-collapsed'}" id="store-search-bar-${m.id}">
      <input id="store-search-${m.id}" type="text" placeholder="دور عن منتج بالاسم…" value="${esc(f.query)}" oninput="onStoreSearchInput(${m.id})">
    </div>
    <div id="store-filter-chips-${m.id}">${renderStoreFilterChips(m)}</div>
  `;
}

function renderStoreProducts(m, color) {
  if (m.products.length === 0) return '<div class="empty">ما فيه منتجات معروضة</div>';
  const mode = getStoreViewMode(m.id);
  const grid = (items) => mode === 'list'
    ? `<div class="store-products-list">${items.map(p => renderStoreProductCardList(p, color, m)).join('')}</div>`
    : `<div class="store-products-grid">${items.map(p => renderStoreProductCardGrid(p, color, m)).join('')}</div>`;

  // Horizontal scrolling shelf (one per section) — used on the default browsing view in grid
  // mode instead of a tall wrapped grid; list mode keeps its vertical rows.
  const shelf = (items) => mode === 'list'
    ? grid(items)
    : `<div class="store-shelf">${items.map(p => renderStoreProductCardGrid(p, color, m)).join('')}</div>`;
  const f = getStoreFilter(m.id);
  const q = (f.query || '').trim().toLowerCase();
  const catActive = f.categoryId && f.categoryId !== 'all';
  let items = m.products;
  if (q) items = items.filter(p => (p.name || '').toLowerCase().includes(q));
  if (catActive) items = items.filter(p => String(p.categoryId) === String(f.categoryId));

  if (items.length === 0) {
    return `<div class="empty">${q || catActive ? 'ما فيه منتجات مطابقة لبحثك' : 'ما فيه منتجات معروضة'}</div>`;
  }

  // Once a search or category filter is active, show one flat grid (sections/best-sellers
  // stop being useful when you're already narrowing down).
  if (q || catActive) {
    return grid(items);
  }
  let html = '';
  // "الأكثر مبيعاً" — cached on the merchant doc (bestSellerProductIds), see
  // recomputeMerchantBestSellers() in 09-merchant-store-products.js. Shown first, above the
  // regular sections (independent of whether the merchant set up any sections at all); the
  // same products can also still appear again under their own section below — this is just a
  // shortcut shelf, not a real reclassification.
  if (m.bestSellerProductIds && m.bestSellerProductIds.length) {
    const idIndex = new Map(m.bestSellerProductIds.map((id, i) => [id, i]));
    const bestSellers = items.filter(p => idIndex.has(p.id)).sort((a, b) => idIndex.get(a.id) - idIndex.get(b.id));
    if (bestSellers.length) {
      html += `<div class="store-section-title">🔥 الأكثر مبيعاً</div>`;
      html += shelf(bestSellers);
    }
  }
  if (!m.categories || m.categories.length === 0) {
    if (!html) return grid(items);
    html += `<div class="store-section-title">كل المنتجات</div>`;
    html += grid(items);
    return html;
  }
  m.categories.forEach(c => {
    const catItems = items.filter(p => p.categoryId === c.id);
    if (catItems.length === 0) return;
    html += `<div class="store-section-title" style="display:flex; align-items:center; gap:8px;">${c.image ? `<img src="${imgSrc(c.image)}" loading="lazy" decoding="async" style="width:28px; height:28px; border-radius:8px; object-fit:cover;">` : ''}<span style="flex:1;">${esc(c.name)}</span><a class="store-see-all" onclick="setStoreFilterCategory(${m.id}, ${typeof c.id === 'number' ? c.id : `'${c.id}'`})">عرض الكل ›</a></div>`;
    html += shelf(catItems);
  });
  const catIds = new Set(m.categories.map(c => c.id));
  const uncategorized = items.filter(p => !p.categoryId || !catIds.has(p.categoryId));
  if (uncategorized.length > 0) {
    html += `<div class="store-section-title">منتجات أخرى</div>`;
    html += shelf(uncategorized);
  }
  return html;
}

// ---- Product detail: on the single-store page this opens full-page (replaces the store
// listing's own content, no overlay on top of it); everywhere else (general market,
// restaurants market) it still opens the shared modal. Shows the big image gallery, full
// description, size/color pickers, reviews, and the real "أضف للسلة" button either way. ----
let openProductDetailId = null; // { merchantId, productId } of whichever detail view is open, so re-renders (after picking a size/color, or a live data refresh) can redraw the same one.
let productDetailFullPageActive = false; // true only while the single-store full-page detail (not the modal) is showing

// ---------- SEO: بيانات المنتج المنظمة (schema.org / JSON-LD) ----------
// تنحقن لما يُفتح منتج (تفاصيل أو لاندنج) وتنشال لما يُغلق. جوجل يقرأ JSON-LD المحقون بالجافاسكربت،
// فيقدر يعرض السعر والتوفر والتقييم بنتائج البحث. الصور تنضاف بس لو رابط http(s) حقيقي (مو base64).
function setProductJsonLd(m, p) {
  try {
    clearProductJsonLd();
    if (!m || !p) return;
    const imgs = (p.images || []).map(i => String(i || '')).filter(i => /^https?:\/\//i.test(i));
    const avg = typeof productAvgRating === 'function' ? productAvgRating(p) : null;
    const ld = {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: String(p.name || ''),
      description: String(p.description || p.name || ''),
      brand: { '@type': 'Brand', name: String(m.shop || 'تاجرلي') },
      offers: {
        '@type': 'Offer',
        url: productShareLink(m, p),
        priceCurrency: 'IQD',
        price: String(Number(p.price) || 0),
        availability: productOutOfStock(p) ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock',
        seller: { '@type': 'Organization', name: String(m.shop || 'تاجرلي') }
      }
    };
    if (imgs.length) ld.image = imgs;
    if (avg !== null && p.reviews && p.reviews.length) {
      ld.aggregateRating = { '@type': 'AggregateRating', ratingValue: String(avg), reviewCount: String(p.reviews.length) };
    }
    const el = document.createElement('script');
    el.type = 'application/ld+json';
    el.id = 'product-jsonld';
    el.textContent = JSON.stringify(ld).replace(/</g, '\\u003c');
    document.head.appendChild(el);
  } catch (e) { /* SEO فقط — لا نكسر المتجر لو فشل */ }
}
function clearProductJsonLd() {
  const old = document.getElementById('product-jsonld');
  if (old) old.remove();
}

function renderProductDetailContent(p, color, m) {
  ensureProductImages(p);
  ensureProductVariants(p);
  const outOfStock = productOutOfStock(p);
  ensureProductSelection(p);
  const shownIndex = selectedProductImage[p.id] ?? colorImageIndex(p) ?? 0;
  const mainImg = p.images[shownIndex] || p.images[0];
  setProductJsonLd(m, p);
  return `
    <div class="pd-grid"><div>
    <div class="product-detail-main-img-wrap">
      ${mainImg ? `<img id="store-img-${p.id}" src="${imgSrc(mainImg)}">` : `<div class="thumb-placeholder"><svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><rect x="3" y="4" width="18" height="16" rx="2" stroke="#94A3B8" stroke-width="1.6"/><circle cx="8.5" cy="9.5" r="1.5" fill="#94A3B8"/><path d="M21 16l-5.5-5.5a1.5 1.5 0 0 0-2.12 0L4 19" stroke="#94A3B8" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></div>`}
    </div>
    ${p.images.length > 1 ? `
      <div class="store-photo-strip" id="store-strip-${p.id}">
        ${p.images.map((img, i) => `<img src="${imgSrc(img)}" loading="lazy" decoding="async" class="${i === shownIndex ? 'selected' : ''}" onclick="pickStoreImage(${m.id}, ${p.id}, ${i})">`).join('')}
      </div>
    ` : ''}
    </div><div>
    <div class="product-detail-name">${esc(p.name)} <button class="btn secondary small" style="padding:3px 10px; font-size:12px;" onclick="shareProduct(${m.id}, ${p.id})" aria-label="شارك المنتج">↗ شارك</button></div>
    <div class="product-detail-price">${oldPriceHtml(p)}${fmtNum(p.price)} د ${outOfStock ? '<span class="badge rejected">نفدت الكمية</span>' : ''}</div>
    ${!isMerchantOpenNow(m) ? `<div class="empty" style="margin:6px 0;">🕓 هذا المطعم مغلق حالياً — تقدر تشوف القائمة بس ما تقدر تطلب${nextOpenTimeLabel(m) ? ` (${nextOpenTimeLabel(m)})` : ' لين يفتح'}</div>` : ''}
    ${(() => { const avg = productAvgRating(p); return avg !== null ? `<div class="store-product-card-rating"><span class="stars-row">${starsHtml(avg)}</span> ${avg} من 5 (${p.reviews.length} تقييم)</div>` : `<div class="store-product-card-rating">لا يوجد تقييمات بعد — كن أول من يقيّم</div>`; })()}
    ${p.description ? `<div class="product-desc">${esc(p.description)}</div>` : ''}
    ${storeVariantPickersHtml(p)}
    <div style="margin-top:12px;">
      ${outOfStock
        ? `<button class="btn secondary" disabled style="width:100%;">غير متوفر</button>`
        : (!isMerchantOpenNow(m)
          ? `<button class="btn secondary" disabled style="width:100%;">المطعم مغلق حالياً</button>`
          : `<button class="btn" style="background:${color}; width:100%;" onclick="addToCart(${m.id}, ${p.id})">أضف للسلة</button>`)}
    </div>
    </div></div>
    ${renderRelatedProducts(p, m, color)}
    ${renderProductReviewsSection(p, m)}
  `;
}

// ---------- SHARE PRODUCT (زر "شارك" بصفحة تفاصيل المنتج) ----------
// رابط مباشر للمنتج نفسه (؟store=SLUG&product=ID) — يفتحه أي شخص يوصله مباشرة على تفاصيل
// هذا المنتج بالذات (شوف معالجة ?product= بـ openPublicStore، 04-session-routing.js)، مو
// بس على قائمة المتجر العامة.
function productShareLink(m, p) {
  if (m && m.customDomain) return `https://${m.customDomain}?product=${p.id}`;
  const slug = m ? shortSlugFor(m) : '';
  return `${location.origin}${location.pathname}?s=${encodeURIComponent(slug)}&product=${p.id}`;
}

async function dataUrlToImageFile(dataUrl, filename) {
  try {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    return new File([blob], filename, { type: blob.type || 'image/jpeg' });
  } catch (e) { return null; }
}

// رابط wa.me نفسه ما يدعم إرفاق صورة — نص بس. الطريقة الوحيدة اللي فعلياً "ترفق صورة" مع
// الرسالة (مو مجرد رابط) هي Web Share API بملف، المدعومة بأغلب متصفحات الموبايل (اللي منها
// المستخدم يختار واتساب كوجهة المشاركة). لو مو مدعومة (أغلب متصفحات الديسكتوب)، نرجع
// لرابط wa.me نص بس + رابط المنتج.
async function shareProduct(merchantId, productId) {
  const m = data.merchants.find(x => x.id === merchantId);
  const p = m && m.products.find(x => x.id === productId);
  if (!p) return;
  ensureProductImages(p);
  const link = productShareLink(m, p);
  const text = `${p.name}\nالسعر: ${fmtNum(p.price)} د\n${link}`;
  if (navigator.share) {
    try {
      const img = await resolveImage(p.images && p.images[0]).catch(() => null);
      if (img && navigator.canShare) {
        const file = await dataUrlToImageFile(img, 'product.jpg');
        if (file && navigator.canShare({ files: [file] })) {
          await navigator.share({ text, files: [file] });
          return;
        }
      }
      await navigator.share({ text });
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return; // المستخدم سكر نافذة المشاركة بنفسه — مو خطأ
      // أي خطأ ثاني: نكمل عالاحتياطي بالأسفل بدل ما نوقف بصمت
    }
  }
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
}

// ---------- RELATED / SUGGESTED PRODUCTS ----------
// Shown at the bottom of a product's detail view to keep the customer browsing instead of
// leaving right after they decide on (or against) one piece. Prefers other products from the
// same section/category first (most relevant), then tops up with anything else from the same
// merchant so it still shows something useful for merchants who don't use categories at all.
function renderRelatedProducts(p, m, color) {
  const others = m.products.filter(x => x.id !== p.id);
  if (others.length === 0) return '';
  let related = p.categoryId ? others.filter(x => x.categoryId === p.categoryId) : [];
  if (related.length < 4) {
    const rest = others.filter(x => !related.includes(x));
    related = related.concat(rest.slice(0, 4 - related.length));
  }
  related = related.slice(0, 4);
  if (related.length === 0) return '';
  return `
    <div class="card-title" style="margin-top:18px;">منتجات مقترحة من نفس المتجر</div>
    <div class="store-products-grid">${related.map(rp => renderStoreProductCardGrid(rp, color, m)).join('')}</div>
  `;
}

// ---------- RATINGS & REVIEWS ----------
let reviewStarsDraft = {}; // productId -> stars currently picked in the "write a review" form (default 5)
const REVIEW_COOLDOWN_MS = 15000; // minimum gap between two review submissions from the same browser (see checkout's CHECKOUT_COOLDOWN_MS for the same idea)

// منع تقييم نفس المنتج أكثر من مرة من نفس المتصفح. localStorage (مو متغير بالذاكرة) عشان
// يستمر حتى لو الزبون سكر المتصفح ورجع بعد فترة — عكس قفل السلة اللي يكفيه يبقى بالجلسة بس.
function hasReviewedProduct(merchantId, productId) {
  try {
    const list = JSON.parse(localStorage.getItem('tajerly-reviewed-products') || '[]');
    return list.includes(`${merchantId}:${productId}`);
  } catch (e) { return false; }
}
function markProductReviewed(merchantId, productId) {
  try {
    const list = JSON.parse(localStorage.getItem('tajerly-reviewed-products') || '[]');
    const key = `${merchantId}:${productId}`;
    if (!list.includes(key)) { list.push(key); localStorage.setItem('tajerly-reviewed-products', JSON.stringify(list)); }
  } catch (e) {}
}
// يشيل القفل لو الحفظ فعلياً فشل بالسيرفر (submitReview بالأسفل) — حتى ما يبقى الزبون
// عالق بلا تقييم محفوظ وبلا قدرة يعيد المحاولة.
function unmarkProductReviewed(merchantId, productId) {
  try {
    const list = JSON.parse(localStorage.getItem('tajerly-reviewed-products') || '[]');
    const idx = list.indexOf(`${merchantId}:${productId}`);
    if (idx !== -1) { list.splice(idx, 1); localStorage.setItem('tajerly-reviewed-products', JSON.stringify(list)); }
  } catch (e) {}
}

function reviewStarsInputHtml(productId) {
  const cur = reviewStarsDraft[productId] || 5;
  let html = '';
  for (let i = 1; i <= 5; i++) html += `<span class="${i <= cur ? 'on' : ''}" onclick="pickReviewStars(${productId}, ${i})">★</span>`;
  return html;
}
// Redraws only the star widget (not the whole product detail modal), so picking a star
// doesn't wipe out a name/comment the customer already started typing.
function pickReviewStars(productId, stars) {
  reviewStarsDraft[productId] = stars;
  const el = document.getElementById(`review-stars-${productId}`);
  if (el) el.innerHTML = reviewStarsInputHtml(productId);
}

function renderProductReviewsSection(p, m) {
  const list = (p.reviews || []).slice().sort((a, b) => new Date(b.date) - new Date(a.date));
  return `
    <div class="card-title" style="margin-top:16px;">التقييمات والمراجعات (${list.length})</div>
    <div id="reviews-list-${p.id}">
      ${list.length === 0 ? '<div class="empty">ما فيه تقييمات بعد — كن أول من يقيّم هذي القطعة</div>' :
        list.map(r => `
          <div class="review-item">
            <div><b>${esc(r.name)}</b> <span class="stars-row">${starsHtml(r.stars)}</span></div>
            ${r.comment ? `<div style="font-size:13px; color:var(--text-mute); margin-top:2px;">${esc(r.comment)}</div>` : ''}
            <div style="font-size:11px; color:var(--text-mute); margin-top:2px;">${orderDateTimeLabel(r.date)}</div>
          </div>
        `).join('')}
    </div>
    <div style="margin-top:12px;">
      <div class="card-title" style="font-size:13px;">أضف تقييمك</div>
      ${hasReviewedProduct(m.id, p.id) ? `<div class="empty">قيّمت هذا المنتج من قبل من هالجهاز — شكراً! 🙏</div>` : `
      <div class="review-stars-input" id="review-stars-${p.id}">${reviewStarsInputHtml(p.id)}</div>
      <input id="review-name-${p.id}" placeholder="اسمك">
      <textarea id="review-comment-${p.id}" placeholder="رأيك بالمنتج (اختياري)"></textarea>
      <button class="btn secondary small" onclick="submitReview(${m.id}, ${p.id})">إرسال التقييم</button>
      `}
    </div>
  `;
}

function submitReview(merchantId, productId) {
  const m = data.merchants.find(x => x.id === merchantId);
  const p = m && m.products.find(x => x.id === productId);
  if (!p) return;
  ensureProductVariants(p);
  if (hasReviewedProduct(merchantId, productId)) { showToast('قيّمت هذا المنتج من قبل'); return; }
  const lastReviewAt = parseInt((() => { try { return sessionStorage.getItem('tajerly-last-review-ts'); } catch (e) { return null; } })() || '0', 10);
  if (lastReviewAt && (Date.now() - lastReviewAt) < REVIEW_COOLDOWN_MS) { showToast('أرسلت تقييم للتو — خلي شوية وجرب مرة ثانية'); return; }
  const nameInput = document.getElementById(`review-name-${productId}`);
  const commentInput = document.getElementById(`review-comment-${productId}`);
  const name = nameInput.value.trim();
  const comment = commentInput.value.trim();
  const stars = reviewStarsDraft[productId] || 5;
  if (!name) { showToast('اكتب اسمك قبل إرسال التقييم'); return; }
  const review = { id: genId(), merchantId: m.id, productId: p.id, merchantAuthUid: m.authUid, name, stars, comment, date: new Date().toISOString() };
  // Written to its own product_reviews doc (see firestore.rules) — NOT saved as part of the
  // merchant document. A guest here has no write access to the merchant doc itself (only the
  // merchant/its employee/admin do), so embedding it there used to silently fail to persist:
  // it looked saved in this one browser tab but was never actually written to the server and
  // vanished for everyone else on refresh. Optimistic local push below still happens first so
  // the reviewer sees it immediately without waiting on the network round-trip.
  p.reviews.push(review);
  markProductReviewed(merchantId, productId);
  try { sessionStorage.setItem('tajerly-last-review-ts', String(Date.now())); } catch (e) {} // anti-spam cooldown, see checks above
  reviewStarsDraft[productId] = 5;
  refreshOpenProductDetail();
  updateStoreProductsArea(merchantId); // keep the card's average rating in sync too
  showToast('تم إرسال تقييمك، شكراً! ');
  if (window.authApi) {
    window.authApi.saveDoc('product_reviews', String(review.id), review).catch(() => {
      // Genuinely failed to save (not just "no backend configured") — don't leave the
      // reviewer thinking it went through when it didn't, and let them try again.
      showToast('تعذر حفظ التقييم، حاول مرة ثانية');
      const idx = p.reviews.indexOf(review);
      if (idx !== -1) p.reviews.splice(idx, 1);
      unmarkProductReviewed(merchantId, productId);
      refreshOpenProductDetail();
      updateStoreProductsArea(merchantId);
    });
  }
}

function openProductDetail(merchantId, productId) {
  const m = data.merchants.find(x => x.id === merchantId);
  const p = m && m.products.find(x => x.id === productId);
  if (!m || !p) return;
  openProductDetailId = { merchantId, productId };
  if (typeof trackEvent === 'function') trackEvent('view', { id: productId, name: p.name, price: p.price, shop: m.shop });
  const color = safeColor(m.theme && m.theme.primaryColor);
  // على صفحة المتجر الفردي بس (مو السوق العام ولا صفحة المطاعم — هذولا يبقون بنفس نافذة
  // التفاصيل المنبثقة القديمة): التفاصيل تفتح بملء الصفحة، بمعنى تستبدل محتوى المتجر نفسه
  // بدل ما تفتح كطبقة فوقه.
  if (publicStoreMerchantId === merchantId && !generalMarketActive && !restaurantsMarketActive) {
    productDetailFullPageActive = true;
    const content = document.getElementById('public-storefront-content');
    if (content) {
      content.innerHTML = `
        <button class="btn secondary small" style="margin-bottom:10px;" onclick="closeStoreProductDetailFullPage()">→ الرجوع للمتجر</button>
        <div id="store-product-detail-fullpage-body">${renderProductDetailContent(p, color, m)}</div>
      `;
      content.scrollTop = 0;
    }
    window.scrollTo(0, 0);
    updateStoreViewToggleFab();
    return;
  }
  const content = document.getElementById('product-detail-content');
  if (content) content.innerHTML = renderProductDetailContent(p, color, m);
  document.getElementById('product-detail-modal').classList.add('show');
}
function closeProductDetail() {
  openProductDetailId = null;
  clearProductJsonLd();
  document.getElementById('product-detail-modal').classList.remove('show');
}
// الرجوع من التفاصيل بملء الصفحة لقائمة المتجر — عكس فتحها بـ openProductDetail أعلاه.
function closeStoreProductDetailFullPage() {
  clearProductJsonLd();
  productLandingActive = false;
  productDetailFullPageActive = false;
  openProductDetailId = null;
  if (publicStoreMerchantId) renderStorefrontInto(publicStoreMerchantId, document.getElementById('public-storefront-content'));
  updateStoreViewToggleFab();
}
// Redraws whichever product detail view is currently open — called after picking a
// size/color box's live-refresh redraw, and after adding to cart, so stock/labels stay accurate.
function refreshOpenProductDetail() {
  if (productLandingActive) { renderProductLandingBody(); return; }
  if (!openProductDetailId) return;
  const { merchantId, productId } = openProductDetailId;
  const m = data.merchants.find(x => x.id === merchantId);
  const p = m && m.products.find(x => x.id === productId);
  if (!m || !p) { if (productDetailFullPageActive) closeStoreProductDetailFullPage(); else closeProductDetail(); return; }
  const color = safeColor(m.theme && m.theme.primaryColor);
  if (productDetailFullPageActive) {
    const body = document.getElementById('store-product-detail-fullpage-body');
    if (body) body.innerHTML = renderProductDetailContent(p, color, m);
    return;
  }
  const content = document.getElementById('product-detail-content');
  if (content) content.innerHTML = renderProductDetailContent(p, color, m);
}

function storeDeliveryLabel(m) {
  const govs = m.ownDelivery ? (m.ownDeliveryGovernorates || []) : [];
  if (govs.length) return govs.length > 3 ? `توصيل إلى ${govs.length} محافظات` : `توصيل إلى: ${govs.join('، ')}`;
  return !m.ownDelivery && m.deliveryPriceSource === 'agent' ? 'التوصيل حسب المنطقة' : 'توصيل لكل المحافظات';
}

function renderStorefrontInto(merchantId, content, opts) {
  const { ignoreDisabled = false } = opts || {};
  const m = data.merchants.find(x => x.id === merchantId);
  if (!m) { content.innerHTML = ''; return; }
  ensureMerchantTheme(m);
  applyStoreTheme(content, m); // ثيم المتجر المختار (الكلاسيكي = بدون أي تغيير)

  // ignoreDisabled is used by the merchant's own "لens" preview: the merchant should always
  // be able to see their real store/products, even while the admin has it disabled (e.g. before
  // launch). Real customers (public link) and the admin's store-browser still get blocked as before.
  if (m.status === 'disabled' && !ignoreDisabled) {
    content.innerHTML = `<div class="card"><div class="empty">المتجر غير متاح حالياً</div></div>`;
    return;
  }

  const color = safeColor(m.theme.primaryColor, '#C77B4A');
  const visibleSocials = SOCIAL_PLATFORMS.filter(p => m.theme.social[p.key].visible && m.theme.social[p.key].url);

  content.innerHTML = `
    <div class="card">
      ${ignoreDisabled && m.status === 'disabled' ? `
        <div class="subtitle" style="background:#FFF4E5; border:1px solid #F0C879; border-radius:8px; padding:8px 10px; margin-bottom:10px; color:#8A5A00;">
          هذي معاينة بس — متجرك حالياً معطّل من الأدمن وما يشوفه الزبون لين يتفعّل.
        </div>` : ''}
      ${renderStoreTicker(m)}
      ${renderStoreTopbar(m, color, m.theme.logo ? `<img class="store-logo" src="${imgSrc(m.theme.logo)}">` : `<div class="store-logo store-logo-default" style="background:${color};">${esc((m.shop||'م').trim().charAt(0))}</div>`)}
      ${m.products.length > 0 ? renderStoreSearchBar(m) : ''}
      <div class="store-hero">
      ${renderStoreBannerSlider(m, color) || (m.theme.banner ? `<img class="store-banner" src="${imgSrc(m.theme.banner)}">` : `
        <div class="store-banner store-banner-default" style="background:linear-gradient(120deg, ${color}, ${color}CC), url('data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22120%22 height=%22120%22%3E%3Ccircle cx=%2220%22 cy=%2220%22 r=%221.6%22 fill=%22white%22 fill-opacity=%220.35%22/%3E%3Ccircle cx=%2270%22 cy=%2250%22 r=%221.6%22 fill=%22white%22 fill-opacity=%220.35%22/%3E%3Ccircle cx=%22100%22 cy=%2290%22 r=%221.6%22 fill=%22white%22 fill-opacity=%220.35%22/%3E%3Ccircle cx=%2240%22 cy=%22100%22 r=%221.6%22 fill=%22white%22 fill-opacity=%220.35%22/%3E%3C/svg%3E');">
          <svg class="store-banner-default-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M4 9l1-5h14l1 5" stroke="white" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" opacity=".85"/><path d="M4 9a2 2 0 0 0 4 0 2 2 0 0 0 4 0 2 2 0 0 0 4 0 2 2 0 0 0 4 0" stroke="white" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" opacity=".85"/><path d="M5 9v9a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9" stroke="white" stroke-width="1.4" opacity=".85"/><path d="M9.5 19v-4a1.5 1.5 0 0 1 1.5-1.5h2a1.5 1.5 0 0 1 1.5 1.5v4" stroke="white" stroke-width="1.4" opacity=".85"/></svg>
        </div>`)}
      ${renderStoreHeroCta(m)}
      </div>
      ${m.bio ? `<div class="store-bio">${esc(m.bio)}</div>` : ''}
      ${visibleSocials.length > 0 ? `
        <div class="store-social-row">
          ${visibleSocials.map(p => `<a class="store-social-btn" href="${esc(safeUrl(m.theme.social[p.key].url))}" target="_blank" rel="noopener">${p.label}</a>`).join('')}
        </div>
      ` : ''}
      ${m.welcomeMessage ? `<div class="store-welcome">${esc(m.welcomeMessage)}</div>` : ''}
      <div class="store-trust-row">
        <div class="store-trust-item"><svg viewBox="0 0 24 24" fill="none"><path d="M3 7h11v9H3z" stroke="currentColor" stroke-width="1.6"/><path d="M14 10h4l3 3v3h-7z" stroke="currentColor" stroke-width="1.6"/><circle cx="7" cy="18" r="1.8" stroke="currentColor" stroke-width="1.6"/><circle cx="17.5" cy="18" r="1.8" stroke="currentColor" stroke-width="1.6"/></svg><span>${esc(storeDeliveryLabel(m))}</span></div>
        <div class="store-trust-item"><svg viewBox="0 0 24 24" fill="none"><path d="M12 2l8 4v6c0 5-3.4 8.4-8 10-4.6-1.6-8-5-8-10V6l8-4z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M9 12l2 2 4-4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg><span>دفع عند الاستلام</span></div>
      </div>
      ${m.theme.customTerms && m.theme.customTerms.visible && m.theme.customTerms.text ? `
        <div style="margin-top:6px;"><a onclick="openMerchantTermsModal(${m.id})" style="font-size:11.5px; text-decoration:underline; cursor:pointer; color:var(--text-mute);">شروط وأحكام المتجر</a></div>
      ` : ''}
      ${cart.length && cart[0].merchantId === m.id ? `
        <div class="cart-bar" onclick="openCartModal()">
          <span>السلة (${cartCount()} قطعة)</span>
          <span>${fmtNum(cartSubtotal())} د — إتمام الشراء ›</span>
        </div>
      ` : ''}
      <div id="store-products-area-${m.id}">${renderStoreProducts(m, color)}</div>
    </div>
    ${renderStoreMenu(m, color, visibleSocials)}
  `;
  updateStoreViewToggleFab();
}

// "العدسة": يفتح للتاجر معاينة حية لمتجره بالضبط متل ما يشوفه الزبون — الشعار، الألوان،
// البنر، والمنتجات بأسعارها — حتى لو المتجر لسا قيد المراجعة وما انفعّل من الأدمن بعد.
// الوحيد اللي يوقف المعاينة هو إذا الأدمن عطّل المتجر (status === 'disabled')، متل حال الزبون تماماً.
function openMerchantPreview(merchantId) {
  const content = document.getElementById('merchant-preview-content');
  renderStorefrontInto(merchantId, content, { ignoreDisabled: true });
  document.getElementById('merchant-preview-modal').classList.add('show');
}
function closeMerchantPreview() {
  document.getElementById('merchant-preview-modal').classList.remove('show');
}

function calcFee(m, price, productId) {
  // If a merchant is passed, use that merchant's own fee settings; otherwise fall back to global (for the settings-page preview)
  const s = m || data.settings;
  // Per-merchant exemption: any item priced at or below feeExemptMaxPrice pays no platform
  // fee at all — protects merchants who sell very cheap items where a fixed fee (or even a
  // percentage) would eat an unreasonable chunk of (or more than) the item's own price.
  const exemptMax = (m && m.feeExemptMaxPrice) || 0;
  if (exemptMax > 0 && (price || 0) <= exemptMax) return {customer: 0, merchant: 0, exempt: true};
  // Per-product exemption: a merchant can ask the admin to stop taking any commission on a
  // specific product; once the admin approves that request, this product pays no platform
  // fee (customer side or merchant side) at all, for every future sale — see
  // isProductCommissionExempt() and the commission-request admin/merchant UI below. A
  // rejected or still-pending request has no effect — commission keeps being deducted as usual.
  if (productId != null && isProductCommissionExempt(m, productId)) return {customer: 0, merchant: 0, exempt: true};
  const isPercent = s.feeType === 'percent';
  const toAmount = (v) => isPercent ? Math.round(((price || 0) * v) / 100) : v;
  if (s.feeSource === 'both') return {customer: toAmount(s.feeCustomer), merchant: toAmount(s.feeMerchant), exempt: false};
  if (s.feeSource === 'customer') return {customer: toAmount(s.feeAmount), merchant: 0, exempt: false};
  return {customer: 0, merchant: toAmount(s.feeAmount), exempt: false};
}


// ---------- PRODUCT LANDING PAGE (صفحة هبوط لكل منتج) ----------
// A standalone, sales-focused page for ONE product, reached by its own link
// (?store=SLUG&lp=ID — merchants copy it from the product list). No store header/search/other
// products: photo slider, price, offer badges, variant pickers, description, trust row,
// reviews, and a sticky "اطلب الآن" bar that jumps straight into the normal checkout (same
// cart, stock checks, coupons and delivery pricing as everywhere else).
let productLandingActive = false;
let productLandingIds = null; // { merchantId, productId }

function productLandingLink(m, p) {
  if (m && m.customDomain) return `https://${m.customDomain}?lp=${p.id}`;
  const slug = m ? shortSlugFor(m) : '';
  return `${location.origin}${location.pathname}?s=${encodeURIComponent(slug)}&lp=${p.id}`;
}

function openProductLanding(merchantId, productId) {
  const m = data.merchants.find(x => x.id === merchantId);
  const p = m && m.products.find(x => x.id === productId);
  if (!m || !p) return;
  productLandingActive = true;
  productLandingIds = { merchantId, productId };
  openProductDetailId = { merchantId, productId };
  if (typeof trackEvent === 'function') trackEvent('view', { id: productId, name: p.name, price: p.price, shop: m.shop });
  setProductJsonLd(m, p);
  productDetailFullPageActive = true; // hides the list-view toggle button, keeps refreshStorefrontView from redrawing the list
  const content = document.getElementById('public-storefront-content');
  if (content) content.innerHTML = '<div id="product-landing-root"></div>';
  renderProductLandingBody();
  window.scrollTo(0, 0);
  updateStoreViewToggleFab();
}

function leaveProductLanding() {
  productLandingActive = false;
  productLandingIds = null;
  closeStoreProductDetailFullPage();
}

// "اطلب الآن": puts this product (with the picked size/color) in the cart and opens checkout.
// A one-product landing page shouldn't leave the customer with an unrelated old cart, so only
// this product is checked out — but if the cart already holds exactly this variant we don't
// double-add it.
function landingOrderNow(merchantId, productId) {
  const m = data.merchants.find(x => x.id === merchantId);
  const p = m && m.products.find(x => x.id === productId);
  if (!m || !p) return;
  ensureProductVariants(p);
  const { size, color: colorVal } = currentSelection(p);
  const already = cart.length === 1 && cart[0].merchantId === merchantId && cart[0].productId === productId && cart[0].size === size && cart[0].color === colorVal;
  if (!already) {
    cart = []; appliedCoupon = null;
    addToCart(merchantId, productId);
    if (!cart.length) return; // blocked (closed / no stock) — addToCart already toasted why
  }
  openCheckoutFromCart();
}

function landingSlideScroll(el) {
  const w = el.clientWidth || 1;
  const idx = Math.round(Math.abs(el.scrollLeft) / w);
  const dots = el.parentElement.querySelector('.store-slider-dots');
  if (dots) Array.from(dots.children).forEach((d, i) => d.classList.toggle('on', i === idx));
}

function renderProductLandingBody() {
  const root = document.getElementById('product-landing-root');
  if (!root || !productLandingIds) return;
  const m = data.merchants.find(x => x.id === productLandingIds.merchantId);
  const p = m && m.products.find(x => x.id === productLandingIds.productId);
  if (!m || !p) { leaveProductLanding(); return; }
  ensureMerchantTheme(m);
  ensureProductImages(p);
  ensureProductVariants(p);
  const color = safeColor(m.theme.primaryColor, '#C77B4A');
  const outOfStock = productOutOfStock(p);
  const closed = !isMerchantOpenNow(m);
  const disabled = outOfStock || closed;
  ensureProductSelection(p);
  const avg = productAvgRating(p);
  const gallery = p.images.length
    ? (p.images.length > 1
      ? `<div class="store-slider-wrap"><div class="store-slider" onscroll="landingSlideScroll(this)">${p.images.map(src => `<div class="store-slide landing-slide"><img src="${imgSrc(src)}"></div>`).join('')}</div>
          <div class="store-slider-dots">${p.images.map((_, i) => `<span class="${i === 0 ? 'on' : ''}"></span>`).join('')}</div></div>`
      : `<div class="store-slider-wrap"><div class="store-slide landing-slide" style="border-radius:14px; overflow:hidden;"><img src="${imgSrc(p.images[0])}"></div></div>`)
    : '';
  root.innerHTML = `
    <div class="landing-page">
      <div class="landing-brand" onclick="leaveProductLanding()">
        ${m.theme.logo ? `<img class="store-logo" src="${imgSrc(m.theme.logo)}">` : `<div class="store-logo store-logo-default" style="background:${color};">${esc((m.shop || 'م').trim().charAt(0))}</div>`}
        <span style="color:${color};">${esc(m.shop)}</span>
        <span class="landing-brand-link">زيارة المتجر ›</span>
      </div>
      ${gallery}
      <h1 class="landing-title">${esc(p.name)}</h1>
      ${avg !== null ? `<div class="store-product-card-rating"><span class="stars-row">${starsHtml(avg)}</span> ${avg} من 5 (${p.reviews.length} تقييم)</div>` : ''}
      <div class="landing-price" style="color:${color};">${oldPriceHtml(p)}${fmtNum(p.price)} د ${outOfStock ? '<span class="badge rejected">نفدت الكمية</span>' : ''}</div>
      ${closed ? `<div class="empty" style="margin:6px 0;">🕓 المتجر مغلق حالياً${nextOpenTimeLabel(m) ? ` (${nextOpenTimeLabel(m)})` : ''}</div>` : ''}
      ${storeVariantPickersHtml(p)}
      <button class="btn landing-cta" style="background:${disabled ? '' : color};" ${disabled ? 'disabled' : ''} onclick="landingOrderNow(${m.id}, ${p.id})">${outOfStock ? 'غير متوفر' : (closed ? 'المتجر مغلق حالياً' : 'اطلب الآن')}</button>
      ${p.description ? `<div class="landing-section-title">عن المنتج</div><div class="product-desc" style="white-space:pre-wrap;">${esc(p.description)}</div>` : ''}
      <div class="store-trust-row">
        <div class="store-trust-item"><svg viewBox="0 0 24 24" fill="none"><path d="M3 7h11v9H3z" stroke="currentColor" stroke-width="1.6"/><path d="M14 10h4l3 3v3h-7z" stroke="currentColor" stroke-width="1.6"/><circle cx="7" cy="18" r="1.8" stroke="currentColor" stroke-width="1.6"/><circle cx="17.5" cy="18" r="1.8" stroke="currentColor" stroke-width="1.6"/></svg><span>${esc(storeDeliveryLabel(m))}</span></div>
        <div class="store-trust-item"><svg viewBox="0 0 24 24" fill="none"><path d="M12 2l8 4v6c0 5-3.4 8.4-8 10-4.6-1.6-8-5-8-10V6l8-4z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M9 12l2 2 4-4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg><span>دفع عند الاستلام</span></div>
      </div>
      ${renderProductReviewsSection(p, m)}
    </div>
    <div class="landing-sticky">
      <div class="landing-sticky-price" style="color:${color};">${oldPriceHtml(p)}${fmtNum(p.price)} د</div>
      <button class="btn" style="background:${disabled ? '' : color};" ${disabled ? 'disabled' : ''} onclick="landingOrderNow(${m.id}, ${p.id})">${outOfStock ? 'غير متوفر' : (closed ? 'مغلق حالياً' : 'اطلب الآن')}</button>
    </div>
  `;
  const colorIndex = colorImageIndex(p);
  if (colorIndex) showProductPhoto(p, colorIndex, false);
}
