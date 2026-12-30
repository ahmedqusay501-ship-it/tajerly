// ---------- MERCHANT DASHBOARD SUB-TABS ----------
// Same idea as the admin dashboard: split the merchant panel into sections
// (store / orders / products / appearance / earnings / charts) instead of one long
// page. currentMerchantDashTab persists the open section across re-renders (the panel
// gets rebuilt often — after actions, and every 5s by the live-refresh poll).
let currentMerchantDashTab = (() => { try { return sessionStorage.getItem('tajerly-mtab') || 'home'; } catch (e) { return 'home'; } })(); // يبقى بعد تحديث الصفحة
// التبويبات الظاهرة = مجموعات من الأقسام القديمة. الصلاحيات تبقى على مستوى القسم مثل قبل.
const MERCHANT_TAB_GROUPS = {
  home: ['home'], orders: ['orders'], products: ['products'],
  accounts: ['earnings', 'charts'], mystore: ['store', 'appearance'],
  more: ['messages', 'employees', 'faq']
};
function merchantTabGroup(id) {
  return MERCHANT_TAB_GROUPS[id] ? id : (Object.keys(MERCHANT_TAB_GROUPS).find(g => MERCHANT_TAB_GROUPS[g].includes(id)) || 'home');
}
function merchantSectionAllowed(id) {
  const allowed = merchantPanelAllowedTabs();
  if (allowed === null || id === 'messages' || id === 'faq') return true;
  if (id === 'employees') return false;
  if (id === 'home') return ['orders', 'products', 'earnings', 'store'].some(x => allowed.includes(x));
  return allowed.includes(id);
}
function showMerchantDashTab(id) {
  currentMerchantDashTab = merchantTabGroup(id);
  try { sessionStorage.setItem('tajerly-mtab', currentMerchantDashTab); } catch (e) {}
  applyMerchantDashTab();
  if (currentMerchantDashTab === 'more' && loggedInMerchantId) {
    markAnnouncementsRead(loggedInMerchantId).then(() => {
      // Only re-render the badge/list, not the whole panel, so we don't yank the tab away
      const m = data.merchants.find(x => x.id === loggedInMerchantId);
      if (!m) return;
      const box = document.getElementById(`merchant-announcements-${m.id}`);
      if (box) box.innerHTML = renderMerchantAnnouncements(m);
      document.querySelectorAll('#merchant-dash-subnav .toggle[data-mdashtab="more"]').forEach(btn => {
        btn.innerHTML = `${unreadAnnouncementsBadgeHtml(m)}المزيد`;
      });
    });
  }
}

// تغيير اسم المتجر من تبويب "متجري" (التاجر أو موظفه بصلاحية المتجر)
async function saveShopName(merchantId) {
  const m = data.merchants.find(x => x.id === merchantId);
  const input = document.getElementById(`shop-name-${merchantId}`);
  if (!m || !input) return;
  const name = input.value.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
  if (name.length < 2 || name.length > 60) { showToast('اسم المتجر لازم يكون من 2 إلى 60 حرف'); return; }
  if (name === m.shop) { showToast('هذا نفس الاسم الحالي'); return; }
  const key = v => String(v || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (data.merchants.some(x => x.id !== m.id && key(x.shop) === key(name))) { showToast('هذا الاسم مستخدم لمتجر ثاني'); return; }
  const oldName = m.shop;
  m.shop = name;
  if (await saveData() === false) { m.shop = oldName; renderMerchantPanel(); return; }
  if (currentRole === 'merchant') document.getElementById('topbar-name').textContent = name;
  renderMerchantPanel();
  showToast('تم تغيير اسم المتجر');
}

// ملخص سريع لأول شاشة — كل رقم يظهر بس لصاحب صلاحيته
function merchantHomeHtml(m) {
  const stat = (num, label, tab) => `<div class="stat" style="cursor:pointer;" onclick="showMerchantDashTab('${tab}')"><div class="stat-num">${num}</div><div class="stat-label">${label}</div></div>`;
  const today = new Date().toDateString();
  const todays = data.orders.filter(o => o.merchantId === m.id && !o.cancelled && new Date(o.date).toDateString() === today);
  let stats = '';
  if (merchantSectionAllowed('orders')) {
    const pending = data.orders.filter(o => o.merchantId === m.id && o.status === 'pending' && !o.cancelled && (!o.cancelStage || o.cancelStage === 'none'));
    stats += stat(groupOrders(pending).length, 'تنتظر ردك', 'orders') + stat(groupOrders(todays).length, 'طلبات اليوم', 'orders');
  }
  if (merchantSectionAllowed('earnings')) stats += stat(fmtNum(todays.filter(o => o.status === 'accepted').reduce((s, o) => s + o.price, 0)), 'مبيعات اليوم (د)', 'earnings');
  if (merchantSectionAllowed('products')) stats += stat(getLowStockItems(m).length, 'تنبيهات المخزون', 'products');
  const link = merchantSectionAllowed('store') ? `<div class="card"><div class="card-title">رابط متجرك</div><div class="link-chip" onclick="copyStoreLink(${m.id})">${storeLinkUrl(m)}</div></div>` : '';
  return `<div class="card"><div class="card-title">${esc(m.shop)}</div><div class="grid3">${stats}</div></div>${link}`;
}

// Returns null for the real merchant (sees everything), or the array of tab ids their
// logged-in employee is allowed to use. An employee's account is never allowed to manage
// other employees — that stays with the real merchant only.
function merchantPanelAllowedTabs() {
  const emp = currentEmployee();
  if (emp && emp.ownerType === 'merchant') return emp.permissions;
  return null;
}
function applyEmployeeGating() {
  const subnav = document.getElementById('merchant-dash-subnav');
  if (!subnav) return;
  const open = Object.keys(MERCHANT_TAB_GROUPS).filter(g => MERCHANT_TAB_GROUPS[g].some(merchantSectionAllowed));
  subnav.querySelectorAll('.toggle').forEach(btn => {
    btn.style.display = open.includes(btn.dataset.mdashtab) ? '' : 'none';
  });
  // If the current tab isn't open to this viewer, fall back to the first one that is.
  if (!open.includes(currentMerchantDashTab)) currentMerchantDashTab = open[0] || 'more';
  // Employees never see the merchant's own account credentials.
  const credCard = document.getElementById('own-credentials-card-' + (loggedInMerchantId || ''));
  if (credCard) credCard.style.display = merchantPanelAllowedTabs() === null ? '' : 'none';
}
function applyMerchantDashTab() {
  if (!document.getElementById('merchant-dash-subnav')) return;
  const sections = MERCHANT_TAB_GROUPS[currentMerchantDashTab] || [];
  document.querySelectorAll('#merchant-dash-subnav .toggle').forEach(b => b.classList.toggle('selected', b.dataset.mdashtab === currentMerchantDashTab));
  document.querySelectorAll('#merchant-panel .dash-tab').forEach(el => el.classList.toggle('active', sections.includes(el.dataset.mdashtabContent) && merchantSectionAllowed(el.dataset.mdashtabContent)));
  // Chart.js can't size a canvas that was hidden (display:none) when it was drawn,
  // so re-render the charts now that their tab is actually visible.
  if (sections.includes('charts') && merchantSectionAllowed('charts')) {
    const m = data.merchants.find(x => x.id === loggedInMerchantId);
    if (m) renderMerchantCharts(m);
  }
}

// ---------- MERCHANT DASHBOARD COLOR (own admin panel look, admin unaffected) ----------
// Lightens (positive percent) or darkens (negative percent) a hex color, used to derive
// dark/light/soft accent shades from the single color a merchant picks.
function shadeColor(hex, percent) {
  hex = (hex || '#10B981').replace('#', '');
  if (hex.length === 3) hex = hex.split('').map(c => c + c).join('');
  const num = parseInt(hex, 16);
  let r = (num >> 16) + Math.round(255 * (percent / 100));
  let g = ((num >> 8) & 0x00FF) + Math.round(255 * (percent / 100));
  let b = (num & 0x0000FF) + Math.round(255 * (percent / 100));
  r = Math.max(0, Math.min(255, r));
  g = Math.max(0, Math.min(255, g));
  b = Math.max(0, Math.min(255, b));
  return '#' + (0x1000000 + r * 0x10000 + g * 0x100 + b).toString(16).slice(1);
}

// Applies (or resets) the merchant-chosen dashboard color. Pass null to restore the
// platform's default gold accent (used for admin / logged-out screens).
function applyMerchantDashboardColor(m) {
  const root = document.documentElement;
  if (m && m.dashboardColor) {
    root.style.setProperty('--accent', m.dashboardColor);
    root.style.setProperty('--accent-dark', shadeColor(m.dashboardColor, -20));
    root.style.setProperty('--accent-light', shadeColor(m.dashboardColor, 20));
    root.style.setProperty('--accent-soft', shadeColor(m.dashboardColor, 85));
  } else {
    root.style.setProperty('--accent', '#10B981');
    root.style.setProperty('--accent-dark', '#059669');
    root.style.setProperty('--accent-light', '#34D399');
    root.style.setProperty('--accent-soft', '#D1FAE5');
  }
}

function setDashboardColor(id, color) {
  const m = data.merchants.find(x => x.id === id);
  m.dashboardColor = color;
  saveData();
  applyMerchantDashboardColor(m);
}

// ملاحظة: إخفاء/إظهار رابط السوق العام وصفحة المطاعم بصفحة متجر التاجر صار قرار الأدمن فقط (toggleHideMarketLink / toggleHideRestaurantsLink بـ 15-admin-tools.js).

// ---------- MERCHANT THEME (color / logo / banner) ----------
function setThemeColor(id, color) {
  const m = data.merchants.find(x => x.id === id);
  ensureMerchantTheme(m).theme.primaryColor = color;
  saveData();
  renderMerchantPanel();
}

async function setThemeLogo(id, inputEl) {
  const file = inputEl.files[0];
  if (!file) return;
  try {
    const dataUrl = await resizeImageFile(file, 300, 0.85);
    const m = data.merchants.find(x => x.id === id);
    ensureMerchantTheme(m).theme.logo = dataUrl;
    saveData();
    renderMerchantPanel();
    showToast('تم حفظ الشعار');
  } catch (e) {
    showToast('صار خطأ بمعالجة الصورة');
  }
}

async function setThemeBanner(id, inputEl) {
  const file = inputEl.files[0];
  if (!file) return;
  try {
    const dataUrl = await storeImage(await resizeImageFile(file, 900, 0.75));
    const m = data.merchants.find(x => x.id === id);
    ensureMerchantTheme(m).theme.banner = dataUrl;
    saveData();
    renderMerchantPanel();
    showToast('تم حفظ صورة الغلاف');
  } catch (e) {
    showToast('صار خطأ بمعالجة الصورة');
  }
}

// Slider banners (سلايدر العروض أعلى المتجر) — up to MAX_THEME_BANNERS images, auto-rotating on
// the customer's storefront. Independent of the single cover image above (still used as the
// fallback when no slider images were added).
const MAX_THEME_BANNERS = 6;
async function addThemeBanners(id, inputEl) {
  const files = Array.from(inputEl.files || []);
  if (!files.length) return;
  const m = data.merchants.find(x => x.id === id);
  ensureMerchantTheme(m);
  if (!Array.isArray(m.theme.banners)) m.theme.banners = [];
  const room = MAX_THEME_BANNERS - m.theme.banners.length;
  if (room <= 0) { showToast(`الحد الأقصى ${MAX_THEME_BANNERS} صور`); return; }
  try {
    for (const f of files.slice(0, room)) m.theme.banners.push(await storeImage(await resizeImageFile(f, 900, 0.75)));
    saveData();
    renderMerchantPanel();
    showToast(files.length > room ? `انضافت ${room} صور (الحد الأقصى ${MAX_THEME_BANNERS})` : 'تمت إضافة الصور');
  } catch (e) {
    showToast('صار خطأ بمعالجة الصورة');
  }
}
function removeThemeBannerAt(id, index) {
  const m = data.merchants.find(x => x.id === id);
  ensureMerchantTheme(m);
  if (!Array.isArray(m.theme.banners)) return;
  m.theme.banners.splice(index, 1);
  saveData();
  renderMerchantPanel();
}

function removeThemeImage(id, which) {
  const m = data.merchants.find(x => x.id === id);
  ensureMerchantTheme(m).theme[which] = null;
  saveData();
  renderMerchantPanel();
}

// ---------- AI SMART DESIGN (analyzes the merchant's logo colors and suggests a theme) ----------
// Purely additive feature: it only ever proposes a suggestion (aiDesignSuggestion) that the
// merchant must explicitly apply — it never touches theme.primaryColor/banner on its own,
// and never runs automatically, so nothing existing changes unless the merchant approves it.
let aiDesignSuggestion = null;

function hexToRgbAI(hex) {
  hex = (hex || '#10B981').replace('#', '');
  if (hex.length === 3) hex = hex.split('').map(c => c + c).join('');
  const num = parseInt(hex, 16);
  return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
}

function pickReadableTextColor(hex) {
  const { r, g, b } = hexToRgbAI(hex);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b);
  return luminance > 150 ? '#1E293B' : '#FFFFFF';
}

// Samples the logo's pixels and finds the most prominent saturated color (skipping
// near-white/near-black/near-gray pixels, which are usually just background/outline).
function extractDominantColorAI(imgDataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const size = 60;
        const canvas = document.createElement('canvas');
        canvas.width = size; canvas.height = size;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, size, size);
        const px = ctx.getImageData(0, 0, size, size).data;
        const buckets = {};
        for (let i = 0; i < px.length; i += 4) {
          const r = px[i], g = px[i + 1], b = px[i + 2], a = px[i + 3];
          if (a < 100) continue;
          const max = Math.max(r, g, b), min = Math.min(r, g, b);
          const lightness = (max + min) / 2;
          if (lightness > 235 || lightness < 20) continue;
          const sat = max === min ? 0 : (max - min) / (255 - Math.abs(2 * lightness - 255));
          if (sat < 0.15) continue;
          const key = [Math.round(r / 24) * 24, Math.round(g / 24) * 24, Math.round(b / 24) * 24].join(',');
          if (!buckets[key]) buckets[key] = { r: 0, g: 0, b: 0, count: 0, satSum: 0 };
          buckets[key].r += r; buckets[key].g += g; buckets[key].b += b;
          buckets[key].count++; buckets[key].satSum += sat;
        }
        let best = null, bestScore = -1;
        for (const k in buckets) {
          const bucket = buckets[k];
          const score = bucket.count * (bucket.satSum / bucket.count);
          if (score > bestScore) { bestScore = score; best = bucket; }
        }
        if (!best) { resolve('#C77B4A'); return; }
        const r = Math.round(best.r / best.count), g = Math.round(best.g / best.count), b = Math.round(best.b / best.count);
        resolve('#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join(''));
      } catch (e) { reject(e); }
    };
    img.onerror = () => reject(new Error('logo load failed'));
    img.src = imgDataUrl;
  });
}

// Draws a ready-made storefront banner (gradient inspired by the logo's color + shop name).
async function generateAiBannerAI(primaryColor, shopName) {
  try { if (document.fonts && document.fonts.load) await document.fonts.load("700 64px Cairo"); } catch (e) {}
  const w = 1200, h = 360;
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  const light = shadeColor(primaryColor, 18);
  const dark = shadeColor(primaryColor, -28);
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, light);
  grad.addColorStop(1, dark);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath(); ctx.arc(w * 0.86, h * 0.22, 150, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(w * 0.1, h * 0.88, 110, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 1;
  ctx.fillStyle = pickReadableTextColor(primaryColor);
  ctx.font = "700 64px 'Cairo', 'Segoe UI', Tahoma, Arial, sans-serif";
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  try { ctx.direction = 'rtl'; } catch (e) {}
  ctx.fillText(shopName || '', w / 2, h / 2);
  return canvas.toDataURL('image/jpeg', 0.85);
}

// Entry point for the "AI Smart Design" card. If a new logo file is passed it's saved as the
// merchant's logo first (same as the normal logo uploader), then analyzed either way.
async function runAiDesign(id, inputEl) {
  const m = data.merchants.find(x => x.id === id);
  if (!m) return;
  ensureMerchantTheme(m);
  try {
    if (inputEl && inputEl.files && inputEl.files[0]) {
      const dataUrl = await resizeImageFile(inputEl.files[0], 300, 0.85);
      m.theme.logo = dataUrl;
      saveData();
    }
    if (!m.theme.logo) { showToast('ارفع شعار المحل أول عشان الذكاء الاصطناعي يحلله'); return; }
    showToast('جاري تحليل الشعار وتصميم الألوان…');
    const primaryColor = await extractDominantColorAI(m.theme.logo);
    const banner = await generateAiBannerAI(primaryColor, m.shop);
    aiDesignSuggestion = { merchantId: id, primaryColor, banner };
    renderMerchantPanel();
  } catch (e) {
    showToast('صار خطأ بتحليل الشعار، جرب صورة ثانية');
  }
}

function applyAiDesign(id) {
  if (!aiDesignSuggestion || aiDesignSuggestion.merchantId !== id) return;
  const m = data.merchants.find(x => x.id === id);
  ensureMerchantTheme(m).theme.primaryColor = aiDesignSuggestion.primaryColor;
  m.theme.banner = aiDesignSuggestion.banner;
  aiDesignSuggestion = null;
  saveData();
  renderMerchantPanel();
  showToast('تم تطبيق التصميم الذكي على متجرك');
}

function dismissAiDesign() {
  aiDesignSuggestion = null;
  renderMerchantPanel();
}

let editingProductId = null;
// Sizes/colors being built for a brand-new product (not saved yet), keyed by merchant id —
// lets the merchant add as many size/color boxes as they want (shoe sizes, clothing sizes,
// any colors) before hitting "إضافة المنتج". Cleared once the product is actually added.
let draftProductSizes = {};
let draftProductColors = {};

// Shared chip renderer for both the "add product" draft list and the "edit product" live
// list — removeFn(i) returns the onclick JS for that chip's ✕ button, editFn(i) (optional)
// returns the onclick JS for editing that chip's stock number.
function sizeChipsHtml(sizes, removeFn, editFn) {
  if (!sizes || sizes.length === 0) return '<span class="subtitle" style="margin:0;">ما ضفت مقاسات بعد</span>';
  return sizes.map((s, i) => {
    const stockLabel = typeof s.stock === 'number' ? `<span class="size-chip-stock">(${s.stock})</span>` : '';
    return `<span class="size-chip-box"${editFn ? ` onclick="${editFn(i)}" style="cursor:pointer;"` : ''}>${esc(s.value)} ${stockLabel}<span class="x" onclick="event.stopPropagation();${removeFn(i)}">✕</span></span>`;
  }).join('');
}

// Same idea as sizeChipsHtml but for color boxes — each one shows its swatch, name, and stock.

function addSizeChipDraft(merchantId) {
  const input = document.getElementById(`p-size-input-${merchantId}`);
  const stockInput = document.getElementById(`p-size-stock-input-${merchantId}`);
  const val = input.value.trim();
  if (!val) return;
  const stockRaw = stockInput ? stockInput.value.trim() : '';
  const stock = stockRaw === '' ? null : (parseInt(stockRaw) || 0);
  if (!draftProductSizes[merchantId]) draftProductSizes[merchantId] = [];
  if (draftProductSizes[merchantId].some(s => s.value === val)) { input.value = ''; return; }
  draftProductSizes[merchantId].push({ value: val, stock });
  input.value = ''; if (stockInput) stockInput.value = '';
  const row = document.getElementById(`p-sizes-chips-${merchantId}`);
  if (row) row.innerHTML = sizeChipsHtml(draftProductSizes[merchantId], (i) => `removeSizeChipDraft(${merchantId}, ${i})`);
  input.focus();
}
function removeSizeChipDraft(merchantId, index) {
  if (!draftProductSizes[merchantId]) return;
  draftProductSizes[merchantId].splice(index, 1);
  const row = document.getElementById(`p-sizes-chips-${merchantId}`);
  if (row) row.innerHTML = sizeChipsHtml(draftProductSizes[merchantId], (i) => `removeSizeChipDraft(${merchantId}, ${i})`);
}


// ---- Editing an EXISTING product's sizes/colors/photos: these mutate the product directly
// and save immediately (same pattern as addCategory/deleteCategory elsewhere in this file),
// instead of staging changes for a separate "save" click. ----
function addSizeChipToProduct(merchantId, productId) {
  const input = document.getElementById(`edit-size-input-${productId}`);
  const stockInput = document.getElementById(`edit-size-stock-input-${productId}`);
  const val = input.value.trim();
  if (!val) return;
  const m = data.merchants.find(x => x.id === merchantId);
  const p = m && m.products.find(x => x.id === productId);
  if (!p) return;
  if (!Array.isArray(p.sizes)) p.sizes = [];
  if (p.sizes.some(s => s.value === val)) { input.value = ''; return; }
  const stockRaw = stockInput ? stockInput.value.trim() : '';
  const stock = stockRaw === '' ? null : (parseInt(stockRaw) || 0);
  p.sizes.push({ value: val, stock });
  saveData();
  renderMerchantPanel();
}
function removeSizeChipFromProduct(merchantId, productId, index) {
  const m = data.merchants.find(x => x.id === merchantId);
  const p = m && m.products.find(x => x.id === productId);
  if (!p || !Array.isArray(p.sizes)) return;
  p.sizes.splice(index, 1);
  saveData();
  renderMerchantPanel();
}
// Clicking an existing size chip lets the merchant update just its stock number
// (leaves and re-adding it every time would be clunky once a size already has orders against it).
function editSizeStockOnProduct(merchantId, productId, index) {
  const m = data.merchants.find(x => x.id === merchantId);
  const p = m && m.products.find(x => x.id === productId);
  if (!p || !p.sizes || !p.sizes[index]) return;
  const current = p.sizes[index].stock;
  const raw = window.prompt(`الكمية المتوفرة لمقاس "${p.sizes[index].value}" — اتركها فارغة لو غير محدودة`, current === null || current === undefined ? '' : current);
  if (raw === null) return; // cancelled
  const trimmed = raw.trim();
  p.sizes[index].stock = trimmed === '' ? null : (parseInt(trimmed) || 0);
  saveData();
  renderMerchantPanel();
}
async function addProductImages(merchantId, productId) { return oneProductUpload(() => addProductImagesNow(merchantId, productId)); }
async function addProductImagesNow(merchantId, productId) {
  const m = data.merchants.find(x => x.id === merchantId);
  const p = m && m.products.find(x => x.id === productId);
  const input = document.getElementById(`edit-image-add-${productId}`);
  if (!p || !input || !input.files || !input.files.length) return;
  ensureProductImages(p);
  const room = MAX_PRODUCT_IMAGES - p.images.length;
  if (room <= 0) { showToast(`ما تكدر تضيف أكثر من ${MAX_PRODUCT_IMAGES} صور بالمنتج الوحد`); input.value = ''; return; }
  const files = Array.from(input.files).slice(0, room);
  if (input.files.length > room) showToast(`تم اعتماد ${room} صور بس (وصلت للحد الأقصى ${MAX_PRODUCT_IMAGES})`);
  const added = [];
  for (const file of files) {
    try { added.push(await storeImage(await resizeImageFile(file, 500, 0.75))); }
    catch (e) { /* skip this one */ }
  }
  // Data may have been reloaded while we waited; add to the current product object.
  const current = data.merchants.find(x => x.id === merchantId)?.products.find(x => x.id === productId);
  if (!current) return;
  ensureProductImages(current);
  current.images.push(...added.slice(0, MAX_PRODUCT_IMAGES - current.images.length));
  current.image = current.images[0] || null;
  input.value = '';
  saveData();
  renderMerchantPanel();
}
function removeProductImage(merchantId, productId, index) {
  const m = data.merchants.find(x => x.id === merchantId);
  const p = m && m.products.find(x => x.id === productId);
  if (!p || !Array.isArray(p.images)) return;
  p.images.splice(index, 1);
  // Keep each color pointing at the same photo after the indexes shift.
  (p.colors || []).forEach(c => {
    if (c.imageIndex === index) delete c.imageIndex;
    else if (c.imageIndex > index) c.imageIndex--;
  });
  p.image = p.images[0] || null;
  saveData();
  renderMerchantPanel();
}

// ---------- COLOR → SIZES → QUANTITY BUILDER ----------
// One builder used both when creating a product (scope "d:<merchantId>", staged in
// draftProductColors) and when editing an existing one (scope "p:<merchantId>:<productId>",
// mutates the product and saves right away). The merchant adds each color ONCE, then lists the
// sizes that color comes in and the quantity of each — all inside the same product.
function vbColors(scope) {
  const parts = scope.split(':');
  if (parts[0] === 'd') {
    const mid = parseInt(parts[1]);
    if (!Array.isArray(draftProductColors[mid])) draftProductColors[mid] = [];
    return draftProductColors[mid];
  }
  const m = data.merchants.find(x => x.id === parseInt(parts[1]));
  const p = m && m.products.find(x => x.id === parseInt(parts[2]));
  if (!p) return null;
  ensureProductVariants(p);
  return p.colors;
}
function vbCommit(scope) {
  if (scope.startsWith('d:')) {
    const el = document.getElementById(`vb-list-${scope}`);
    if (el) el.innerHTML = vbListHtml(scope);
  } else {
    saveData();
    renderMerchantPanel();
  }
}
function vbParseQty(raw) {
  const t = (raw || '').trim();
  return t === '' ? null : Math.max(0, parseInt(t) || 0);
}
function vbQtyLabel(q) { return typeof q === 'number' ? q : '∞'; }

function vbListHtml(scope) {
  const colors = vbColors(scope) || [];
  if (!colors.length) return '<span class="subtitle" style="margin:0;">ما ضفت ألوان بعد</span>';
  return colors.map((c, i) => {
    const hasSizes = c.sizes && c.sizes.length;
    const total = colorTotalStock(c);
    return `
    <div class="variant-color-card">
      <div class="variant-color-head">
        <span class="swatch" style="background:${esc(c.hex)};"></span>
        <b>${esc(c.name)}</b>
        <span class="size-chip-stock">${total === null ? 'كمية غير محدودة' : 'المجموع: ' + total}</span>
        <button type="button" class="btn danger small" style="margin:0 auto 0 0;" onclick="vbRemoveColor('${scope}', ${i})">حذف اللون</button>
      </div>
      ${vbPhotoPickerHtml(scope, i)}
      <div class="size-chip-add-row">
        <input id="vb-size-${scope}-${i}" placeholder="مقاس: 42 أو L (تكدر تكتب عدة مقاسات بفاصلة: 40,41,42)" onkeydown="if(event.key==='Enter'){event.preventDefault();vbAddSize('${scope}', ${i});}">
        <input type="number" id="vb-sq-${scope}-${i}" placeholder="الكمية" style="max-width:90px;" min="0" onkeydown="if(event.key==='Enter'){event.preventDefault();vbAddSize('${scope}', ${i});}">
        <button type="button" class="btn secondary small" onclick="vbAddSize('${scope}', ${i})">إضافة مقاس</button>
      </div>
      ${hasSizes
        ? `<div class="size-chip-row">${sizeChipsHtml(c.sizes, (j) => `vbRemoveSize('${scope}', ${i}, ${j})`, (j) => `vbEditSizeStock('${scope}', ${i}, ${j})`)}</div>`
        : `<div class="product-sizes-label" style="cursor:pointer;" onclick="vbEditColorStock('${scope}', ${i})">بدون مقاسات — كمية هذا اللون: <b>${vbQtyLabel(c.stock)}</b> (اضغط للتعديل)</div>`}
    </div>`;
  }).join('');
}

// Which photo belongs to this color: a saved product's photos, or (new product) the files picked so far.
function vbPhotoSources(scope) {
  const [kind, mid, pid] = scope.split(':');
  if (kind === 'd') {
    const input = document.getElementById(`p-image-${mid}`);
    return Array.from((input && input.files) || []).slice(0, MAX_PRODUCT_IMAGES).map(f => URL.createObjectURL(f));
  }
  const m = data.merchants.find(x => x.id === Number(mid));
  const p = m && m.products.find(x => x.id === Number(pid));
  return ((p && p.images) || []).map(imgSrc);
}
// A new photo selection invalidates the old links.
function vbDraftPhotosChanged(mid) {
  (draftProductColors[mid] || []).forEach(c => delete c.imageIndex);
  vbCommit(`d:${mid}`);
}
function vbPhotoPickerHtml(scope, i) {
  const photos = vbPhotoSources(scope);
  if (!photos.length) return '';
  const chosen = vbColors(scope)[i].imageIndex;
  return `
    <div class="product-sizes-label">صورة هذا اللون (اضغط على الصورة، واضغط مرة ثانية للإلغاء)</div>
    <div style="display:flex; gap:6px; flex-wrap:wrap;">${photos.map((src, j) => `
      <button type="button" aria-pressed="${j === chosen}" aria-label="الصورة ${j + 1}" onclick="vbSetColorImage('${scope}', ${i}, ${j})"
        style="padding:0; width:48px; height:48px; border-radius:8px; overflow:hidden; cursor:pointer; background:none; border:3px solid ${j === chosen ? '#10B981' : 'transparent'};">
        <img src="${src}" alt="" style="width:100%; height:100%; object-fit:cover;"></button>`).join('')}
    </div>`;
}
function vbSetColorImage(scope, i, j) {
  const c = (vbColors(scope) || [])[i];
  if (!c) return;
  if (c.imageIndex === j) delete c.imageIndex; else c.imageIndex = j;
  vbCommit(scope);
}

function colorVariantBuilderHtml(scope) {
  return `
    <div class="color-chip-add-row">
      <input type="color" id="vb-hex-${scope}" value="#10B981">
      <input type="text" id="vb-name-${scope}" placeholder="اسم اللون: أحمر" onkeydown="if(event.key==='Enter'){event.preventDefault();vbAddColor('${scope}');}">
      <button type="button" class="btn secondary small" onclick="vbAddColor('${scope}')">إضافة لون</button>
    </div>
    <div id="vb-list-${scope}">${vbListHtml(scope)}</div>`;
}

function vbAddColor(scope) {
  const nameInput = document.getElementById(`vb-name-${scope}`);
  const hexInput = document.getElementById(`vb-hex-${scope}`);
  const name = nameInput.value.trim();
  if (!name) { showToast('اكتب اسم اللون (مثلاً: أحمر) قبل الإضافة'); return; }
  const colors = vbColors(scope);
  if (!colors) return;
  if (colors.some(c => c.name === name)) { showToast('هذا اللون مضاف مسبقاً'); return; }
  colors.push({ name, hex: hexInput.value || '#10B981', stock: null, sizes: [] });
  nameInput.value = '';
  vbCommit(scope);
  // Draft mode doesn't re-render the whole panel, so put the cursor in the new color's size box.
  setTimeout(() => { const el = document.getElementById(`vb-size-${scope}-${colors.length - 1}`); if (el) el.focus(); }, 50);
}
function vbRemoveColor(scope, i) {
  const colors = vbColors(scope);
  if (!colors || !colors[i]) return;
  if (!confirm(`حذف اللون "${colors[i].name}" بكل مقاساته؟`)) return;
  colors.splice(i, 1);
  vbCommit(scope);
}
function vbAddSize(scope, i) {
  const colors = vbColors(scope);
  const c = colors && colors[i];
  if (!c) return;
  const input = document.getElementById(`vb-size-${scope}-${i}`);
  const qtyInput = document.getElementById(`vb-sq-${scope}-${i}`);
  const names = input.value.split(/[,،]/).map(x => x.trim()).filter(Boolean);
  if (!names.length) return;
  const stock = vbParseQty(qtyInput.value);
  if (!Array.isArray(c.sizes)) c.sizes = [];
  names.forEach(val => {
    if (!c.sizes.some(s => s.value === val)) c.sizes.push({ value: val, stock });
  });
  c.stock = null; // once a color has sizes, quantities live on the sizes
  vbCommit(scope);
  setTimeout(() => { const el = document.getElementById(`vb-size-${scope}-${i}`); if (el) el.focus(); }, 50);
}
function vbRemoveSize(scope, i, j) {
  const colors = vbColors(scope);
  const c = colors && colors[i];
  if (!c || !c.sizes) return;
  c.sizes.splice(j, 1);
  vbCommit(scope);
}
function vbEditSizeStock(scope, i, j) {
  const colors = vbColors(scope);
  const s = colors && colors[i] && colors[i].sizes && colors[i].sizes[j];
  if (!s) return;
  const raw = window.prompt(`الكمية المتوفرة من اللون "${colors[i].name}" مقاس "${s.value}" — اتركها فارغة لو غير محدودة`, typeof s.stock === 'number' ? s.stock : '');
  if (raw === null) return;
  s.stock = vbParseQty(raw);
  vbCommit(scope);
}
function vbEditColorStock(scope, i) {
  const colors = vbColors(scope);
  const c = colors && colors[i];
  if (!c) return;
  const raw = window.prompt(`الكمية المتوفرة للون "${c.name}" — اتركها فارغة لو غير محدودة`, typeof c.stock === 'number' ? c.stock : '');
  if (raw === null) return;
  c.stock = vbParseQty(raw);
  vbCommit(scope);
}

function renderProductList(m) {
  if (m.products.length === 0) return '<div class="empty">ما فيه منتجات بعد</div>';
  return m.products.map(p => {
    if (editingProductId === p.id) {
      ensureProductImages(p);
      ensureProductVariants(p);
      return `
      <div class="list-item" style="align-items:flex-start; flex-direction:column; gap:6px;">
        <label>اسم المنتج</label><input id="edit-name-${p.id}" value="${esc(p.name)}">
        <label>السعر (دينار)</label><input type="number" id="edit-price-${p.id}" value="${p.price}">
        <label>السعر السابق (اختياري، يطلع مشطوب)</label><input type="number" id="edit-oldprice-${p.id}" value="${p.oldPrice || ''}">
        <label>سعر شراء القطعة (تكلفتك، سرّي: ما يظهر للزبون، يُستخدم لحساب صافي ربحك)</label><input type="number" id="edit-cost-${p.id}" value="${(m.productCosts || {})[p.id] ?? ''}" placeholder="اتركه فارغاً إن ما تبي تحدده">
        <label>وصف القطعة (اختياري)</label><textarea id="edit-desc-${p.id}">${esc(p.description || '')}</textarea>
        <label>الألوان — لكل لون أضف مقاساته وكمية كل مقاس (اضغط على أي مقاس لتعديل كميته)</label>
        ${colorVariantBuilderHtml(`p:${m.id}:${p.id}`)}
        ${p.colors.length ? '' : `
        <label>مقاسات بدون ألوان (للمنتج اللي ما بيه ألوان) — اضغط على أي مقاس لتعديل كميته</label>
        <div class="size-chip-add-row">
          <input id="edit-size-input-${p.id}" placeholder="مثلاً: 42 أو L" onkeydown="if(event.key==='Enter'){event.preventDefault();addSizeChipToProduct(${m.id}, ${p.id});}">
          <input type="number" id="edit-size-stock-input-${p.id}" placeholder="الكمية (اختياري)" style="max-width:120px;">
          <button type="button" class="btn secondary small" onclick="addSizeChipToProduct(${m.id}, ${p.id})">إضافة</button>
        </div>
        <div class="size-chip-row">${sizeChipsHtml(p.sizes, (i) => `removeSizeChipFromProduct(${m.id}, ${p.id}, ${i})`, (i) => `editSizeStockOnProduct(${m.id}, ${p.id}, ${i})`)}</div>`}
        <label>الكمية المتوفرة الإجمالية (تُستخدم فقط لو ما فيه مقاسات أو ألوان، اتركها فارغة لو غير محدودة)</label><input type="number" id="edit-stock-${p.id}" value="${p.stock === null || p.stock === undefined ? '' : p.stock}">
        ${m.categories.length > 0 ? `
        <label>القسم (اختياري)</label>
        <select id="edit-category-${p.id}">
          <option value="">بدون قسم</option>
          ${m.categories.map(c => `<option value="${c.id}" ${p.categoryId === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
        </select>` : ''}
        <label>صور المنتج (${p.images.length}/${MAX_PRODUCT_IMAGES})</label>
        <div class="product-photos-row">
          ${p.images.map((img, i) => `
            <div class="product-photo-box">
              <img src="${esc(img)}">
              <span class="x" onclick="removeProductImage(${m.id}, ${p.id}, ${i})">✕</span>
            </div>`).join('')}
        </div>
        ${p.images.length < MAX_PRODUCT_IMAGES ? `
        <input type="file" accept="image/*" multiple id="edit-image-add-${p.id}" onchange="addProductImages(${m.id}, ${p.id})">
        ` : `<span class="subtitle" style="margin:0;">وصلت للحد الأقصى (${MAX_PRODUCT_IMAGES} صور) — احذف وحدة عشان تضيف غيرها</span>`}
        <div>
          <button class="btn small" onclick="saveProductEdit(${m.id}, ${p.id})">حفظ</button>
          <button class="btn secondary small" onclick="cancelProductEdit()">إلغاء</button>
        </div>
      </div>`;
    }
    ensureProductVariants(p);
    const outOfStock = productOutOfStock(p);
    const cat = m.categories.find(c => c.id === p.categoryId);
    const sizesLabel = p.sizes.length ? p.sizes.map(s => esc(s.value) + (typeof s.stock === 'number' ? ` (${s.stock})` : '')).join('، ') : '';
    const colorsHtml = p.colors.length ? p.colors.map(c => {
      const detail = (c.sizes && c.sizes.length)
        ? c.sizes.map(sz => `${esc(sz.value)}: <b>${vbQtyLabel(sz.stock)}</b>`).join(' ، ')
        : `الكمية: <b>${vbQtyLabel(c.stock)}</b>`;
      return `<div style="margin:3px 0; font-size:12px;"><span class="swatch" style="display:inline-block; vertical-align:middle; background:${esc(c.hex)};"></span> <b>${esc(c.name)}</b> — ${detail}</div>`;
    }).join('') : '';
    return `
    <div class="list-item" style="align-items:flex-start;">
      <span style="display:flex; align-items:flex-start; gap:8px;">
        <span class="thumb-wrap">
          ${p.image ? `<img class="thumb" src="${esc(p.image)}">` : `<div class="thumb-placeholder"><svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><rect x="3" y="4" width="18" height="16" rx="2" stroke="#94A3B8" stroke-width="1.6"/><circle cx="8.5" cy="9.5" r="1.5" fill="#94A3B8"/><path d="M21 16l-5.5-5.5a1.5 1.5 0 0 0-2.12 0L4 19" stroke="#94A3B8" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></div>`}
          ${p.images && p.images.length > 1 ? `<span class="thumb-more-badge">+${p.images.length - 1}</span>` : ''}
        </span>
        <span>
          <div>${esc(p.name)} ${outOfStock ? '<span class="badge rejected">نفدت الكمية</span>' : ''}${cat ? ` <span class="badge active">${esc(cat.name)}</span>` : ''}</div>
          ${p.description ? `<div class="product-desc">${esc(p.description)}</div>` : ''}
          ${sizesLabel ? `<div class="product-sizes-label">مقاسات: ${sizesLabel}</div>` : ''}
          ${colorsHtml ? `<div style="margin:4px 0;">${colorsHtml}</div>` : ''}
          ${(!p.sizes.length && !p.colors.length) ? `<div class="product-sizes-label">${typeof p.stock === 'number' ? 'الكمية المتبقية: ' + p.stock : 'كمية غير محدودة'}</div>` : ''}
          <div style="margin-top:4px;">${productNetProfitHtml(m, p)}</div>
          <div style="margin-top:4px;">${commissionExemptionRowHtml(m, p)}</div>
        </span>
      </span>
      <span>${fmtNum(p.price)} د
        <button class="btn secondary small" style="margin-right:6px;" onclick="copyProductLandingLink(${m.id}, ${p.id})">🔗 صفحة الهبوط</button>
        <button class="btn secondary small" style="margin-right:6px;" onclick="editProduct(${p.id})">تعديل</button>
        <button class="btn danger small" style="margin-right:6px;" onclick="deleteProduct(${m.id},${p.id})">حذف</button>
      </span>
    </div>`;
  }).join('');
}

// ---------- PER-PRODUCT COMMISSION EXEMPTION (merchant requests, admin approves/rejects) ----------
// A merchant can ask the admin to stop taking platform commission on one specific product.
// The request sits pending until the admin approves or rejects it (see the "طلبات إعفاء
// العمولة" card in the admin's requests view) — approved requests make calcFee() return zero
// fee/item-deduction for that product on every future sale; rejected ones change nothing and
// commission keeps being deducted as before.
//
// A merchant's whole product/category/coupon/commission-request list is stored and saved as
// ONE Firestore document (see saveData()), not one doc per product. That means any function
// here that starts from this session's local copy of m.products/m.commissionRequests and then
// calls saveData() will, on save, overwrite the ENTIRE array with that local copy — including
// whatever it's missing. If the same merchant had another tab/device open, or an employee with
// product access was working at the same time, and THAT session added/edited/removed a
// different product in the few seconds since this session's last poll, this session's local
// copy doesn't have it yet — so deleting one product, or responding to one commission request,
// silently reverted or wiped out that other, unrelated product too. This refetches the
// merchant's current product/category/coupon/commission-request lists right before the
// mutation, so the save always builds on top of the latest state instead of a possibly-stale
// local snapshot.
async function refreshMerchantProductLists(m) {
  if (!m || !m.authUid || !window.authApi) return;
  try {
    const fresh = await window.authApi.getPublicDoc('merchants', m.authUid);
    if (!fresh) return;
    if (Array.isArray(fresh.products)) m.products = fresh.products;
    if (Array.isArray(fresh.categories)) m.categories = fresh.categories;
    if (Array.isArray(fresh.coupons)) m.coupons = fresh.coupons;
    sanitizeRecord(m);
  } catch (e) { /* offline or denied — fall back to whatever's already in memory */ }
  await refreshCommissionRequests(m);
}
// [أمان] طلبات/موافقات الإعفاء تعيش بمجموعة commission_exemptions (الأدمن وحده يكتب 'approved')،
// لا داخل وثيقة التاجر. معرّف الوثيقة = {merchantUid}_{productId}.
function commissionDocKey(m, productId) { return `${m.authUid}_${productId}`; }
async function refreshCommissionRequests(m) {
  if (!m || !m.authUid || !window.authApi) return;
  try {
    const all = await window.authApi.listCollection('commission_exemptions');
    m.commissionRequests = all
      .filter(e => e.merchantAuthUid === m.authUid)
      .map(e => { const { _uid, merchantAuthUid, merchantId, ...req } = e; return sanitizeRecord(req); });
  } catch (e) { /* offline — keep what we have */ }
}
function findCommissionRequest(m, productId) {
  return (m.commissionRequests || []).find(r => r.productId === productId);
}
function isProductCommissionExempt(m, productId) {
  if (!m) return false;
  const r = findCommissionRequest(m, productId);
  return !!(r && r.status === 'approved');
}
// Small status line + action button shown under each product in the merchant's product list.
function commissionExemptionRowHtml(m, p) {
  const r = findCommissionRequest(m, p.id);
  if (!r || r.status === 'rejected') {
    const rejectedNote = r && r.status === 'rejected' ? '<span class="badge rejected" style="margin-left:6px;">رفض الأدمن الطلب السابق</span> ' : '';
    return `${rejectedNote}<button class="btn secondary small" onclick="requestCommissionExemption(${m.id}, ${p.id})">اطلب إعفاء هذا المنتج من العمولة</button>`;
  }
  if (r.status === 'pending') return '<span class="badge pending">طلب الإعفاء بانتظار موافقة الأدمن</span>';
  return '<span class="badge active">هذا المنتج معفى من عمولة المنصة</span>';
}
async function requestCommissionExemption(merchantId, productId) {
  const m = data.merchants.find(x => x.id === merchantId);
  let p = m && m.products.find(x => x.id === productId);
  if (!m || !p || !m.authUid) return;
  await refreshMerchantProductLists(m);
  // Re-look-up after the refresh — the array reference above may have just been replaced.
  p = m.products.find(x => x.id === productId);
  if (!p) return;
  const existing = findCommissionRequest(m, productId);
  if (existing && existing.status !== 'rejected') return; // pending أو approved: ما نلمسها
  const now = new Date().toISOString();
  // Re-requesting after a previous rejection reopens the same record (same doc id) instead of
  // piling up duplicates; the rules only let a merchant do rejected -> pending, never approve.
  const payload = {
    id: existing ? existing.id : genId(),
    merchantAuthUid: m.authUid,
    merchantId: m.id,
    productId,
    productName: p.name,
    status: 'pending',
    createdAt: now,
    respondedAt: null
  };
  try {
    await window.authApi.saveDoc('commission_exemptions', commissionDocKey(m, productId), payload);
  } catch (e) {
    console.error('commission request failed', e);
    showToast('ما انرسل طلب الإعفاء — تأكد من الاتصال وحاول مرة ثانية');
    return;
  }
  await refreshCommissionRequests(m);
  renderMerchantPanel();
  showToast('تم إرسال طلب الإعفاء للأدمن ');
}
async function respondToCommissionRequest(merchantId, requestId, approve) {
  const m = data.merchants.find(x => x.id === merchantId);
  if (!m || !m.authUid) return;
  await refreshCommissionRequests(m);
  const r = (m.commissionRequests || []).find(x => x.id === requestId);
  if (!r) return;
  try {
    // الأدمن (أو موظف requests) فقط تقبل القواعد منه status=approved/rejected على هذي المجموعة.
    await window.authApi.saveDoc('commission_exemptions', commissionDocKey(m, r.productId), {
      status: approve ? 'approved' : 'rejected',
      respondedAt: new Date().toISOString()
    });
  } catch (e) {
    console.error('commission response failed', e);
    showToast('ما انحفظ القرار — تأكد من صلاحيتك والاتصال');
    return;
  }
  await refreshCommissionRequests(m);
  logAudit(approve ? 'قبول طلب إعفاء عمولة' : 'رفض طلب إعفاء عمولة', `${m.shop} — ${r.productName || 'منتج #' + r.productId}`);
  renderRequests();
  showToast(approve ? 'تمت الموافقة — هذا المنتج صار معفى من العمولة ' : 'تم رفض الطلب — العمولة مستمرة على هذا المنتج');
}
// All merchants' pending exemption requests, flattened for the admin's queue.
function allPendingCommissionRequests() {
  const out = [];
  data.merchants.forEach(m => {
    (m.commissionRequests || []).forEach(r => {
      if (r.status === 'pending') out.push({ merchant: m, request: r });
    });
  });
  return out.sort((a, b) => new Date(a.request.createdAt) - new Date(b.request.createdAt));
}
function renderCommissionRequests() {
  const box = document.getElementById('commission-requests-list');
  if (!box) return;
  const pending = allPendingCommissionRequests();
  if (!pending.length) { box.innerHTML = '<div class="empty">ما فيه طلبات إعفاء عمولة حالياً</div>'; return; }
  box.innerHTML = pending.map(({ merchant: m, request: r }) => `
    <div class="list-item">
      <span>${esc(m.shop)} — ${esc(r.productName)}</span>
      <span>
        <button class="btn small" onclick="respondToCommissionRequest(${m.id}, ${r.id}, true)">موافقة</button>
        <button class="btn danger small" style="margin-right:6px;" onclick="respondToCommissionRequest(${m.id}, ${r.id}, false)">رفض</button>
      </span>
    </div>`).join('');
}

function editProduct(productId) {
  editingProductId = productId;
  renderMerchantPanel();
}
function cancelProductEdit() {
  editingProductId = null;
  renderMerchantPanel();
}
function saveProductEdit(merchantId, productId) {
  const m = data.merchants.find(x => x.id === merchantId);
  const p = m.products.find(x => x.id === productId);
  const name = document.getElementById(`edit-name-${productId}`).value.trim();
  const price = parseFloat(document.getElementById(`edit-price-${productId}`).value);
  const descInput = document.getElementById(`edit-desc-${productId}`);
  const stockRaw = document.getElementById(`edit-stock-${productId}`).value.trim();
  if (!name || !price || price <= 0) { showToast('عبي اسم المنتج والسعر (لازم يكون رقم أكبر من صفر)'); return; }
  const oldPrice = parseFloat(document.getElementById(`edit-oldprice-${productId}`).value) || null;
  if (oldPrice && oldPrice <= price) { showToast('السعر السابق لازم يكون أكبر من الحالي'); return; }
  p.name = name;
  p.oldPrice = oldPrice;
  p.price = price;
  if (descInput) p.description = descInput.value.trim();
  p.stock = stockRaw === '' ? null : (parseInt(stockRaw) || 0);
  const categorySelect = document.getElementById(`edit-category-${productId}`);
  if (categorySelect) p.categoryId = categorySelect.value ? parseInt(categorySelect.value) : null;
  const costInput = document.getElementById(`edit-cost-${productId}`);
  if (costInput) saveProductCost(m, productId, costInput.value);
  editingProductId = null;
  saveData();
  renderMerchantPanel();
  showToast('تم تحديث المنتج');
}

async function deleteProduct(merchantId, productId) {
  const m = data.merchants.find(x => x.id === merchantId);
  if (!m) return;
  await refreshMerchantProductLists(m);
  m.products = m.products.filter(p => p.id !== productId);
  saveData();
  renderMerchantPanel();
  showToast('تم حذف المنتج');
}

// ---------- STORE SECTIONS (categories) ----------
// ---------- BEST SELLERS (الأكثر مبيعاً) ----------
// Ranks this merchant's own products by total quantity sold across data.orders (excluding
// cancelled lines), and caches the top ones directly on the merchant doc as
// bestSellerProductIds. Cached (not computed live on the storefront) because a public/guest
// storefront visitor has no read access to the orders collection at all — see firestore.rules
// — so this can only ever be computed by someone who DOES (the merchant themselves, or an
// admin/employee viewing on their behalf), same reasoning as order_lookup earlier.
// Called every time the merchant panel renders; only actually writes (saveData()) when the
// ranking changed, so normal re-renders don't spam writes.
// عدد المناطق الأصلية بأول كل قائمة، قبل إضافة المناطق الجديدة
const ORIGINAL_AREA_COUNT = { 'بغداد': 47, 'البصرة': 17, 'نينوى': 10, 'أربيل': 9, 'النجف': 4, 'كربلاء': 3, 'الأنبار': 9, 'ديالى': 8, 'كركوك': 5, 'واسط': 7, 'ذي قار': 8, 'بابل': 6, 'ميسان': 6, 'المثنى': 4, 'القادسية': 5, 'صلاح الدين': 7, 'دهوك': 6, 'السليمانية': 7 };
// إذا كل المناطق الأصلية لمحافظة بنفس السعر (= مسعّرة "لكل محافظة")، المناطق الجديدة تاخذ نفس السعر
function fillNewAreaPrices(m) {
  if (!m.ownDelivery) return;
  let changed = false;
  Object.entries(ORIGINAL_AREA_COUNT).forEach(([gov, n]) => {
    const prices = m.ownDeliveryAreaPrices && m.ownDeliveryAreaPrices[gov];
    if (!prices) return;
    const all = AREAS_BY_GOVERNORATE[gov];
    const [first, ...rest] = all.slice(0, n).map(a => ownDeliveryAreaEntry(m.ownDeliveryAreaPrices, gov, a));
    if (!first || !rest.every(e => e && e.price === first.price && e.days === first.days)) return;
    all.slice(n).forEach(a => {
      if (prices[a] === undefined) { prices[a] = { price: first.price, days: first.days }; changed = true; }
    });
  });
  if (changed) saveData();
}

function recomputeMerchantBestSellers(m) {
  const counts = {};
  data.orders.forEach(o => {
    if (o.merchantId !== m.id || o.cancelled) return;
    counts[o.productId] = (counts[o.productId] || 0) + (o.qty || 1);
  });
  const ranked = Object.keys(counts)
    .map(Number)
    .sort((a, b) => counts[b] - counts[a])
    .slice(0, 8);
  if (JSON.stringify(ranked) !== JSON.stringify(m.bestSellerProductIds || [])) {
    m.bestSellerProductIds = ranked;
    saveData();
  }
}

function addCategory(id) {
  const m = data.merchants.find(x => x.id === id);
  if (!m) return;
  const input = document.getElementById(`new-category-${id}`);
  const name = input.value.trim();
  if (!name) { showToast('اكتب اسم القسم'); return; }
  ensureMerchantTheme(m);
  if (m.categories.some(c => c.name === name)) { showToast('هذا القسم موجود مسبقاً'); return; }
  // image starts empty — an optional per-section picture the merchant can add any time via
  // setCategoryImage() below; totally fine to leave it out, the storefront section header
  // just shows the name alone then (see renderStoreProducts in 12-storefront.js).
  m.categories.push({ id: genId(), name, image: null });
  saveData();
  input.value = '';
  renderMerchantPanel();
  showToast('تمت إضافة القسم');
}

function deleteCategory(id, catId) {
  const m = data.merchants.find(x => x.id === id);
  if (!m) return;
  m.categories = m.categories.filter(c => c.id !== catId);
  // Products that were in this section just fall back to "بدون قسم" — nothing about
  // them is deleted, only the section link.
  m.products.forEach(p => { if (p.categoryId === catId) p.categoryId = null; });
  saveData();
  renderMerchantPanel();
  showToast('تم حذف القسم');
}

// Chip list for the "أقسام متجرك" card — each chip shows the section's image (if it has
// one) as a small round thumbnail, its name, a تصوير/تغيير الصورة button, and the ✕ delete
// that already existed. Split into its own function (instead of being inlined where it's
// used) so setCategoryImage() below can refresh just this list after an upload, without a
// full renderMerchantPanel() re-render resetting anything else on the page mid-upload.
function renderCategoryList(m) {
  if (!m.categories.length) return '<div class="subtitle" style="margin:0 0 8px;">ما ضفت أقسام بعد</div>';
  return `<div style="margin-bottom:8px; display:flex; flex-wrap:wrap; gap:8px;">
    ${m.categories.map(c => `
      <span class="category-chip" style="display:inline-flex; align-items:center; gap:6px;">
        ${c.image ? `<img src="${imgSrc(c.image)}" style="width:22px; height:22px; border-radius:50%; object-fit:cover;">` : ''}
        ${esc(c.name)}
        <label style="cursor:pointer; font-size:11px; color:var(--accent-dark);" title="${c.image ? 'تغيير الصورة' : 'إضافة صورة'}">
          📷<input type="file" accept="image/*" style="display:none;" onchange="setCategoryImage(${m.id}, ${c.id}, this)">
        </label>
        <span class="x" onclick="deleteCategory(${m.id}, ${c.id})">✕</span>
      </span>
    `).join('')}
  </div>`;
}
async function setCategoryImage(merchantId, catId, inputEl) {
  const m = data.merchants.find(x => x.id === merchantId);
  const c = m && m.categories.find(x => x.id === catId);
  if (!m || !c) return;
  const file = inputEl.files[0];
  if (!file) return;
  try {
    c.image = await storeImage(await resizeImageFile(file, 500, 0.75));
    saveData();
    const box = document.getElementById(`merchant-categories-${merchantId}`);
    if (box) box.innerHTML = renderCategoryList(m);
    showToast('تم تحديث صورة القسم');
  } catch (e) {
    showToast('صار خطأ بمعالجة الصورة');
  }
}

// ---------- COUPONS (merchant-created discount codes) ----------
function renderCouponsList(m) {
  if (!m.coupons || m.coupons.length === 0) return '<div class="empty">ما ضفت كوبونات بعد</div>';
  const todayStr = new Date().toISOString().slice(0, 10);
  return m.coupons.map(c => {
    const valueLabel = c.type === 'percent' ? `${c.value}%` : `${fmtNum(c.value)} د`;
    const expired = c.expiryDate && todayStr > c.expiryDate;
    const exhausted = c.maxUses && (c.usedCount || 0) >= c.maxUses;
    let statusBadge;
    if (expired) statusBadge = '<span class="badge disabled">منتهي</span>';
    else if (exhausted) statusBadge = '<span class="badge disabled">اكتمل الاستخدام</span>';
    else statusBadge = `<span class="badge ${c.active ? 'active' : 'disabled'}">${c.active ? 'مفعّل' : 'موقّف'}</span>`;
    const detailBits = [];
    if (c.minOrder) detailBits.push(`لطلب ≥ ${fmtNum(c.minOrder)} د`);
    if (c.expiryDate) detailBits.push(`ينتهي ${esc(c.expiryDate)}`);
    if (c.maxDiscount) detailBits.push(`أقصى خصم ${fmtNum(c.maxDiscount)} د`);
    detailBits.push(`استُخدم ${fmtNum((c.usedCount || 0))}${c.maxUses ? ' / ' + fmtNum(c.maxUses) : ' مرة'}`);
    return `<div class="list-item" style="align-items:flex-start;">
      <span><b>${esc(c.code)}</b> — خصم ${valueLabel}
        ${statusBadge}
        <div style="color:var(--text-mute); font-size:11px; margin-top:2px;">${detailBits.join(' — ')}</div>
      </span>
      <span style="display:flex; gap:6px;">
        <button class="btn secondary small" style="margin-top:0;" onclick="toggleCouponActive(${m.id}, ${c.id})">${c.active ? 'إيقاف' : 'تفعيل'}</button>
        <button class="btn secondary small" style="margin-top:0; color:#DC2626;" onclick="deleteCoupon(${m.id}, ${c.id})">حذف</button>
      </span>
    </div>`;
  }).join('');
}

function addCoupon(merchantId) {
  const m = data.merchants.find(x => x.id === merchantId);
  if (!m) return;
  ensureMerchantTheme(m);
  const codeInput = document.getElementById(`coupon-code-${merchantId}`);
  const typeSelect = document.getElementById(`coupon-type-${merchantId}`);
  const valueInput = document.getElementById(`coupon-value-${merchantId}`);
  const minInput = document.getElementById(`coupon-min-${merchantId}`);
  const expiryInput = document.getElementById(`coupon-expiry-${merchantId}`);
  const maxUsesInput = document.getElementById(`coupon-maxuses-${merchantId}`);
  const maxDiscountInput = document.getElementById(`coupon-maxdiscount-${merchantId}`);
  const code = codeInput.value.trim().toUpperCase();
  const type = typeSelect.value;
  const value = parseFloat(valueInput.value);
  const minOrder = minInput.value.trim() === '' ? 0 : (parseFloat(minInput.value) || 0);
  const expiryDate = expiryInput.value ? expiryInput.value : null;
  const maxUses = maxUsesInput.value.trim() === '' ? null : (parseInt(maxUsesInput.value) || null);
  const maxDiscount = maxDiscountInput.value.trim() === '' ? null : (parseFloat(maxDiscountInput.value) || null);
  if (!code) { showToast('اكتب كود الكوبون'); return; }
  if (!value || value <= 0) { showToast('حط قيمة خصم صحيحة'); return; }
  if (type === 'percent' && value > 100) { showToast('نسبة الخصم ما تكدر تتجاوز 100%'); return; }
  if (minOrder < 0) { showToast('الحد الأدنى للطلب ما يكدر يكون سالب'); return; }
  if (maxUses !== null && maxUses <= 0) { showToast('أقصى عدد استخدام لازم يكون رقم أكبر من صفر'); return; }
  if (maxDiscount !== null && maxDiscount <= 0) { showToast('أقصى مبلغ خصم لازم يكون رقم أكبر من صفر'); return; }
  if (expiryDate && expiryDate < new Date().toISOString().slice(0, 10)) { showToast('تاريخ الانتهاء ما يكدر يكون بالماضي'); return; }
  if (m.coupons.some(c => c.code === code)) { showToast('هذا الكود مستخدم مسبقاً — اختر كود ثاني'); return; }
  m.coupons.push({ id: genId(), code, type, value, minOrder, active: true, expiryDate, maxUses, maxDiscount, usedCount: 0 });
  saveData();
  codeInput.value = ''; valueInput.value = ''; minInput.value = ''; expiryInput.value = ''; maxUsesInput.value = ''; maxDiscountInput.value = '';
  renderMerchantPanel();
  showToast('تمت إضافة الكوبون ');
}

function toggleCouponActive(merchantId, couponId) {
  const m = data.merchants.find(x => x.id === merchantId);
  const c = m && m.coupons.find(x => x.id === couponId);
  if (!c) return;
  c.active = !c.active;
  saveData();
  renderMerchantPanel();
}

function deleteCoupon(merchantId, couponId) {
  const m = data.merchants.find(x => x.id === merchantId);
  if (!m) return;
  m.coupons = m.coupons.filter(c => c.id !== couponId);
  // If the coupon a customer currently has applied in their cart just got deleted, drop it
  // silently — the discount line disappears next time the cart/checkout redraws.
  if (appliedCoupon && appliedCoupon.merchantId === merchantId && appliedCoupon.couponId === couponId) appliedCoupon = null;
  saveData();
  renderMerchantPanel();
  showToast('تم حذف الكوبون');
}

// ---------- WELCOME MESSAGE / BIO ----------
function setWelcomeMessage(id, text) {
  const m = data.merchants.find(x => x.id === id);
  if (!m) return;
  m.welcomeMessage = text.trim();
  saveData();
}

// ---------- شريط الإعلانات المتحرك + زر الدعوة للإجراء ----------
function setTickerText(id, text) {
  const m = data.merchants.find(x => x.id === id);
  if (!m) return;
  ensureMerchantTheme(m);
  m.theme.ticker.text = String(text || '').split('\n').map(s => s.trim().slice(0, 140)).filter(Boolean).slice(0, 6).join('\n');
  saveData();
}
function toggleTickerVisible(id) {
  const m = data.merchants.find(x => x.id === id);
  if (!m) return;
  ensureMerchantTheme(m);
  m.theme.ticker.visible = !m.theme.ticker.visible;
  saveData();
  renderMerchantPanel();
}
function setHeroCtaField(id, field, value) {
  const m = data.merchants.find(x => x.id === id);
  if (!m || (field !== 'label' && field !== 'url')) return;
  ensureMerchantTheme(m);
  m.theme.heroCta[field] = String(value || '').trim().slice(0, field === 'label' ? 30 : 500);
  saveData();
}
function toggleHeroCtaVisible(id) {
  const m = data.merchants.find(x => x.id === id);
  if (!m) return;
  ensureMerchantTheme(m);
  m.theme.heroCta.visible = !m.theme.heroCta.visible;
  saveData();
  renderMerchantPanel();
}

function setBio(id, text) {
  const m = data.merchants.find(x => x.id === id);
  if (!m) return;
  m.bio = text.trim();
  saveData();
}

// ---------- SOCIAL LINKS ----------
function setSocialLink(id, platform, url) {
  const m = data.merchants.find(x => x.id === id);
  if (!m) return;
  ensureMerchantTheme(m);
  m.theme.social[platform].url = url.trim();
  saveData();
}

function toggleSocialVisible(id, platform) {
  const m = data.merchants.find(x => x.id === id);
  if (!m) return;
  ensureMerchantTheme(m);
  m.theme.social[platform].visible = !m.theme.social[platform].visible;
  saveData();
  renderMerchantPanel();
}

// ---------- MERCHANT-SPECIFIC TERMS & CONDITIONS ----------
// Free text the merchant writes themselves (return/exchange policy, store-specific rules...),
// shown to customers via a link on the storefront ONLY if visible=true and text isn't empty
// (see renderStorefrontInto / openMerchantTermsModal). Off by default for every merchant.
function setMerchantCustomTerms(id, text) {
  const m = data.merchants.find(x => x.id === id);
  if (!m) return;
  ensureMerchantTheme(m);
  m.theme.customTerms.text = text.trim();
  saveData();
}

function toggleMerchantCustomTermsVisible(id) {
  const m = data.merchants.find(x => x.id === id);
  if (!m) return;
  ensureMerchantTheme(m);
  m.theme.customTerms.visible = !m.theme.customTerms.visible;
  saveData();
  renderMerchantPanel();
}

// Shared "اليوم + التاريخ + الوقت" label used everywhere an order/invoice is listed,
// so every order shows consistently which day of the week, date, and time it happened.
function orderDateTimeLabel(dateVal) {
  const d = new Date(dateVal);
  const day = d.toLocaleDateString('ar-IQ', { weekday: 'long' });
  const dateStr = d.toLocaleDateString('ar-IQ');
  const timeStr = d.toLocaleTimeString('ar-IQ', { hour: '2-digit', minute: '2-digit' });
  return `${day} ${dateStr} — ${timeStr}`;
}

function orderStatusLabel(status) {
  if (status === 'accepted') return 'مقبول';
  if (status === 'rejected') return 'مرفوض';
  if (status === 'removed') return 'محذوفة من الفاتورة';
  return 'بانتظار ردك';
}

// The single "final status" for a line item, layering cancellation and delivery on top of
// the base order status — this is what should show in lists and Excel exports, since a
// cancelled order matters more than whatever its earlier status was.
function orderFullStatusLabel(o) {
  if (o.cancelled) return 'ملغي';
  const hasAgent = o.deliveryAgentId != null || (typeof isOwnDeliveryOrder === 'function' && isOwnDeliveryOrder(o));
  if (o.deliveryStatus === 'delivered') return hasAgent ? 'تم التوصيل' : 'واصل';
  if (o.deliveryStatus === 'returned') return 'مرجّع';
  if (o.deliveryStatus === 'received_by_shipping') return hasAgent ? 'تم استلام الطلب بواسطة المندوب' : 'مستلم من قبل شركة الشحن';
  if (o.deliveryStatus === 'with_shipping') return hasAgent ? 'بانتظار استلام المندوب' : 'جاهز للتوصيل';
  if (o.cancelStage === 'merchant_approved') return 'إلغاء بانتظار موافقة الإدارة';
  if (o.cancelStage === 'customer_requested') return 'الزبون طلب الإلغاء — بانتظار تأكيد المحل';
  return orderStatusLabel(o.status);
}
function cancelByLabel(role) {
  if (role === 'admin') return 'الأدمن';
  if (role === 'merchant') return 'التاجر';
  if (role === 'customer') return 'الزبون';
  return '—';
}
// Small reason line shown under a cancelled order/group, wherever it appears.
function cancelReasonLine(o) {
  if (!o.cancelled) return '';
  const when = o.cancelAt ? new Date(o.cancelAt).toLocaleString('ar-IQ') : '';
  return `<div style="font-size:11px; color:#B3261E; margin-top:4px; border-top:1px dashed #EEC9C6; padding-top:4px;">
    ملغي بواسطة ${o.cancelByName ? esc(o.cancelByName) + ' (' + cancelByLabel(o.cancelBy) + ')' : cancelByLabel(o.cancelBy)}${when ? ' — ' + when : ''}
    <br>السبب: ${esc(o.cancelReason) || '—'}
    ${o.cancelBy === 'customer' && o.merchantCancelNote ? '<br>ملاحظة المحل: ' + esc(o.merchantCancelNote) : ''}
  </div>`;
}

// Small status line shown wherever a cancel REQUEST is still in progress (not finalized
// yet) — customer_requested (waiting on the merchant) or merchant_approved (waiting on
// the admin). Separate from cancelReasonLine above, which only covers a FINAL cancellation.
function cancelRequestStatusLine(o) {
  if (o.cancelled || o.cancelStage === 'none' || !o.cancelStage) return '';
  const when = o.cancelRequestedAt ? new Date(o.cancelRequestedAt).toLocaleString('ar-IQ') : '';
  if (o.cancelStage === 'customer_requested') {
    return `<div style="font-size:11px; color:#92400E; margin-top:4px; border-top:1px dashed #FDE68A; padding-top:4px; background:#FFFBEB; padding:5px 6px; border-radius:6px;">
      الزبون طلب إلغاء الطلب${when ? ' — ' + when : ''}
      <br>سبب الزبون: ${esc(o.cancelRequestReason) || '—'}
    </div>`;
  }
  return `<div style="font-size:11px; color:#92400E; margin-top:4px; border-top:1px dashed #FDE68A; padding-top:4px; background:#FFFBEB; padding:5px 6px; border-radius:6px;">
    تمت المراجعة والموافقة من قبل المحل — بانتظار موافقة الإدارة
    <br>سبب الزبون: ${esc(o.cancelRequestReason) || '—'}
    <br>ملاحظة المحل: ${esc(o.merchantCancelNote) || '—'}
  </div>`;
}

// Whether a customer can still request cancellation of this order themselves. Blocked once
// the merchant already handed it to the shipping team, once it's out for/near delivery, or
// once it's already cancelled/finished/mid-review.
function customerCancelEligibility(o) {
  if (o.cancelled) return { eligible: false, reason: 'هذا الطلب ملغي أصلاً.' };
  if (o.cancelStage && o.cancelStage !== 'none') return { eligible: false, reason: '' }; // has its own status line instead
  if (o.status === 'rejected' || o.status === 'removed') return { eligible: false, reason: '' };
  if (o.deliveryStatus === 'with_shipping' || o.deliveryStatus === 'received_by_shipping') {
    return { eligible: false, reason: 'ما يمكن إلغاء هذا الطلب — المحل سلّمه لشركة الشحن وهو بالطريق إليك.' };
  }
  if (o.deliveryStatus === 'delivered') {
    return { eligible: false, reason: 'ما يمكن إلغاء هذا الطلب — تم توصيله فعلاً.' };
  }
  return { eligible: true, reason: '' };
}


// Copies this product's own landing-page link (see productLandingLink in 12-storefront.js).
function copyProductLandingLink(merchantId, productId) {
  const m = data.merchants.find(x => x.id === merchantId);
  const p = m && m.products.find(x => x.id === productId);
  if (!m || !p) return;
  const url = productLandingLink(m, p);
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(url).then(
      () => showToast('تم نسخ رابط صفحة الهبوط'),
      () => showToast('تعذر النسخ: ' + url)
    );
  } else {
    showToast('تعذر النسخ: ' + url);
  }
}

// ---------- صافي ربح القطعة (سرّي: للتاجر فقط) ----------
// سعر الشراء يُحفظ بوثيقة product_costs/{uid} منفصلة عن وثيقة التاجر العامة، فلا يصل للزبون أبداً.
// صافي الربح للقطعة = سعر البيع − رسم المنصة المستقطع منك − استقطاع القطعة − سعر الشراء.
// الكوبونات لا تدخل هنا لأنها تُحسب على الفاتورة كلها، وليس على القطعة.
function saveProductCost(m, productId, rawValue) {
  if (!m.productCosts) m.productCosts = {};
  const v = String(rawValue ?? '').trim();
  if (v === '') delete m.productCosts[productId];
  else m.productCosts[productId] = Math.max(0, parseFloat(v) || 0);
  if (!window.authApi || !m.authUid) return;
  window.authApi.saveDoc('product_costs', m.authUid, { costs: m.productCosts })
    .catch(() => showToast('تعذّر حفظ سعر الشراء، حاول مرة ثانية'));
}

function productNetProfitHtml(m, p) {
  const cost = (m.productCosts || {})[p.id];
  if (cost === undefined || cost === null) {
    return `<div class="product-sizes-label" style="color:var(--text-mute);">أضف سعر الشراء لتعرف صافي ربحك من هذي القطعة</div>`;
  }
  const fee = calcFee(m, p.price, p.id).merchant;
  const deduction = calcItemDeduction(m, p.price);
  const net = p.price - fee - deduction - cost;
  const color = net < 0 ? 'var(--danger, #c0392b)' : 'var(--success, #1e8e4f)';
  return `<div class="product-sizes-label">التكلفة: ${fmtNum(cost)} د · صافي الربح: <b style="color:${color};">${fmtNum(net)} د</b> <span style="color:var(--text-mute);">(قبل الكوبونات)</span></div>`;
}
