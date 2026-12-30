// ---------- CART (customer can add multiple products/quantities before checking out) ----------
let cart = loadCart();
function loadCart() {
  try {
    const c = JSON.parse(localStorage.getItem('tajerly-cart'));
    return Array.isArray(c) ? c.filter(i => i && i.merchantId && i.productId && i.qty > 0) : [];
  } catch (e) { return []; }
}
function saveCart() {
  try { localStorage.setItem('tajerly-cart', JSON.stringify(cart)); } catch (e) {}
}
// السلة المحفوظة ممكن تكون قديمة: نحدّث الأسعار ونشيل المحذوف (بس إذا البيانات محمّلة فعلاً)
function syncCart() {
  if (!cart.length || !data.merchants.length) return;
  const m = data.merchants.find(x => x.id === cart[0].merchantId);
  if (!m) cart = [];
  else if (m.products.length) {
    cart = cart.filter(i => m.products.some(p => p.id === i.productId));
    cart.forEach(i => { const p = m.products.find(x => x.id === i.productId); i.price = p.price; i.productName = p.name; });
  }
  saveCart();
}
// Coupon currently applied to the cart: { merchantId, couponId, code, type, value, minOrder }
let appliedCoupon = null;

function cartCount() { return cart.reduce((s, i) => s + i.qty, 0); }
function cartSubtotal() { return cart.reduce((s, i) => s + i.price * i.qty, 0); }

// Floating cart button (see .cart-fab in styles.css) — lives outside all three customer
// screens in the DOM, so it just auto-detects which one (if any) is currently visible rather
// than being wired into every navigation function individually. Shown only while the cart
// actually has something in it, same idea as the support-chat badge only showing on unread.
function updateCartFab() {
  const fab = document.getElementById('cart-fab');
  const badge = document.getElementById('cart-fab-badge');
  if (!fab || !badge) return;
  const onCustomerScreen =
    document.getElementById('public-store-screen').style.display === 'block' ||
    document.getElementById('general-market-screen').style.display === 'block' ||
    document.getElementById('restaurants-screen').style.display === 'block';
  const count = cartCount();
  fab.classList.toggle('show', onCustomerScreen && count > 0);
  badge.textContent = count > 99 ? '99+' : count;
  if (typeof updateStoreHeaderCart === 'function') updateStoreHeaderCart();
}

// Computes the discount a coupon gives on a given subtotal — 0 if the subtotal hasn't hit
// the coupon's minimum order yet, so the discount silently switches on once it does.
// For 'percent' coupons, the result is capped at coupon.maxDiscount (if set) so a big order
// can't turn "20% off" into an unbounded discount.
function couponDiscountAmount(coupon, subtotal) {
  if (!coupon) return 0;
  if (coupon.minOrder && subtotal < coupon.minOrder) return 0;
  let discount = coupon.type === 'percent' ? Math.round((subtotal * coupon.value) / 100) : coupon.value;
  if (coupon.type === 'percent' && coupon.maxDiscount) discount = Math.min(discount, coupon.maxDiscount);
  return Math.min(discount, subtotal);
}

// Checks whether a coupon can still actually be used right now — active toggle, expiry date,
// and usage limit. Returns { ok, reason } so callers can show a specific message instead of
// a generic "invalid code". Used both when the customer first applies the code and again,
// defensively, right before the order is actually placed (see checkout submit handler) —
// time can pass between the two, or the merchant could deactivate/exhaust it in between.
function couponUsabilityCheck(coupon) {
  if (!coupon || !coupon.active) return { ok: false, reason: 'كود الكوبون غير صحيح أو غير مفعّل' };
  if (coupon.expiryDate) {
    // Compare by calendar date (not exact time) so a coupon stays valid through its whole
    // expiry day — expiryDate is a plain 'YYYY-MM-DD' from a <input type="date">.
    const today = new Date().toISOString().slice(0, 10);
    if (today > coupon.expiryDate) return { ok: false, reason: 'هذا الكوبون منتهي الصلاحية' };
  }
  if (coupon.maxUses && (coupon.usedCount || 0) >= coupon.maxUses) {
    return { ok: false, reason: 'هذا الكوبون وصل الحد الأقصى لعدد مرات الاستخدام' };
  }
  return { ok: true, reason: '' };
}

function applyCouponCode(merchantId) {
  const m = data.merchants.find(x => x.id === merchantId);
  if (!m) return;
  ensureMerchantTheme(m);
  const input = document.getElementById('cart-coupon-input');
  const code = (input.value || '').trim().toUpperCase();
  if (!code) { showToast('اكتب كود الكوبون'); return; }
  const coupon = m.coupons.find(c => c.code === code);
  const check = couponUsabilityCheck(coupon);
  if (!check.ok) { showToast(check.reason); return; }
  appliedCoupon = { merchantId, couponId: coupon.id, code: coupon.code, type: coupon.type, value: coupon.value, minOrder: coupon.minOrder || 0, maxDiscount: coupon.maxDiscount || null };
  renderCartModal();
  showToast('تم تطبيق الكوبون ');
}
function removeAppliedCoupon() {
  appliedCoupon = null;
  renderCartModal();
}

function addToCart(merchantId, productId) {
  const m = data.merchants.find(x => x.id === merchantId);
  const p = m && m.products.find(x => x.id === productId);
  if (!p) return;
  ensureProductVariants(p);
  if (!isMerchantOpenNow(m)) { showToast('المطعم مغلق حالياً — جرب أوقات دوامه'); return; }
  const { size, color: colorVal } = currentSelection(p);

  // The cart holds items from one store at a time — switching stores starts a fresh cart
  if (cart.length && cart[0].merchantId !== merchantId) { cart = []; appliedCoupon = null; }

  const existing = cart.find(i => i.productId === productId && i.size === size && i.color === colorVal);
  const currentQty = existing ? existing.qty : 0;
  const limit = variantStock(p, size, colorVal);
  if (typeof limit === 'number' && currentQty + 1 > limit) {
    showToast('عذراً، الكمية المتوفرة من هذي القطعة غير كافية');
    return;
  }

  if (existing) existing.qty += 1;
  else cart.push({ merchantId, productId, productName: p.name, price: p.price, size, color: colorVal, qty: 1 });
  saveCart();
  if (typeof trackEvent === 'function') trackEvent('addToCart', { id: productId, name: p.name, price: p.price, qty: 1, shop: m.shop });

  showToast('تمت الإضافة للسلة ');
  refreshStorefrontView();
}

function changeCartQty(index, delta) {
  const item = cart[index];
  if (!item) return;
  const m = data.merchants.find(x => x.id === item.merchantId);
  const p = m && m.products.find(x => x.id === item.productId);
  const newQty = item.qty + delta;
  if (newQty <= 0) {
    cart.splice(index, 1);
  } else if (p) {
    const limit = variantStock(p, item.size, item.color);
    if (typeof limit === 'number' && newQty > limit) {
      showToast('ما فيه هذا القدر بالمخزون');
      return;
    }
    item.qty = newQty;
  } else {
    item.qty = newQty;
  }
  saveCart();
  renderCartModal();
  refreshStorefrontView();
}

function removeCartItem(index) {
  cart.splice(index, 1);
  saveCart();
  renderCartModal();
  refreshStorefrontView();
}

function openCartModal() {
  renderCartModal();
  document.getElementById('cart-modal').classList.add('show');
}

function closeCartModal() {
  document.getElementById('cart-modal').classList.remove('show');
}

function renderCartModal() {
  syncCart();
  const itemsEl = document.getElementById('cart-items');
  const emptyEl = document.getElementById('cart-empty');
  const couponBox = document.getElementById('cart-coupon-box');
  const totalEl = document.getElementById('cart-total-line');
  const btn = document.getElementById('cart-checkout-btn');
  if (cart.length === 0) {
    itemsEl.innerHTML = '';
    emptyEl.style.display = 'block';
    if (couponBox) couponBox.innerHTML = '';
    totalEl.innerHTML = '';
    btn.disabled = true;
    btn.style.opacity = '0.5';
    return;
  }
  emptyEl.style.display = 'none';
  btn.disabled = false;
  btn.style.opacity = '1';
  itemsEl.innerHTML = cart.map((item, idx) => `
    <div class="cart-item">
      <div class="cart-item-info">
        <span class="cart-item-name">${esc(item.productName)}${item.size ? ' (مقاس ' + esc(item.size) + ')' : ''}${item.color ? ' — ' + esc(item.color) : ''}</span>
        <span class="cart-item-price">${fmtNum(item.price)} د × ${item.qty}</span>
      </div>
      <div class="cart-item-controls">
        <button class="qty-btn" onclick="changeCartQty(${idx}, -1)">−</button>
        <span class="qty-num">${item.qty}</span>
        <button class="qty-btn" onclick="changeCartQty(${idx}, 1)">+</button>
        <button class="cart-remove" onclick="removeCartItem(${idx})"></button>
      </div>
    </div>
  `).join('');

  const merchantId = cart[0].merchantId;
  const subtotal = cartSubtotal();
  const couponForThisStore = (appliedCoupon && appliedCoupon.merchantId === merchantId) ? appliedCoupon : null;
  const discount = couponDiscountAmount(couponForThisStore, subtotal);
  const belowMin = couponForThisStore && couponForThisStore.minOrder && subtotal < couponForThisStore.minOrder;

  if (couponBox) {
    couponBox.innerHTML = couponForThisStore ? `
      <div class="coupon-applied-box">
        <span>${esc(couponForThisStore.code)} ${belowMin ? `— يفعّل عند طلب ≥ ${fmtNum(couponForThisStore.minOrder)} د` : `— خصم ${fmtNum(discount)} د`}</span>
        <span class="link-chip" style="padding:2px 8px;" onclick="removeAppliedCoupon()">إزالة</span>
      </div>
    ` : `
      <div class="coupon-row">
        <input id="cart-coupon-input" placeholder="عندك كود خصم؟">
        <button class="btn secondary small" style="margin-top:0;" onclick="applyCouponCode(${merchantId})">تطبيق</button>
      </div>
    `;
  }

  totalEl.innerHTML = `
    ${discount > 0 ? `<div class="checkout-line"><span>خصم الكوبون </span><span>-${fmtNum(discount)} د</span></div>` : ''}
    <div class="checkout-line total"><span>مجموع القطع (${cartCount()})</span><span>${fmtNum((subtotal - discount))} د</span></div>
  `;
}

// ---------- CHECKOUT (customer fills their info once, picks governorate + fast/slow shipping,
// and confirms the whole cart together — one combined delivery for every item in it) ----------
let currentCheckout = null;
let checkoutSpeed = 'fast';
// Anti-spam state for the checkout form — see the honeypot field (#co-website) and the
// timing/cooldown checks in the checkout-confirm-btn handler below.
let checkoutModalOpenedAt = null;
const CHECKOUT_MIN_FILL_MS = 2500; // a real person can't read + fill this form faster than this
const CHECKOUT_COOLDOWN_MS = 20000; // minimum gap between two orders from the same browser
// هل هذا التاجر يوفر نوع التوصيل هذا أصلاً (سريع/بطيء)؟ — مستقل تماماً عن zoneOffersSpeed
// اللي تتحكم بيها المحافظة/المنطقة؛ هذا قرار خاص بالتاجر نفسه يحدده الأدمن وقت القبول.
// تاجر قديم ما انحدد له شي (deliverySpeeds غير موجودة) يبقى متاح للسرعتين تلقائياً — توافق للخلف.
function merchantOffersSpeed(m, speed) {
  if (!m || !Array.isArray(m.deliverySpeeds) || m.deliverySpeeds.length === 0) return true;
  return m.deliverySpeeds.includes(speed);
}
function deliverySpeedLabel(m) {
  const fast = merchantOffersSpeed(m, 'fast');
  const slow = merchantOffersSpeed(m, 'slow');
  if (fast && slow) return 'سوبر وعادي';
  if (fast) return 'سوبر فقط';
  if (slow) return 'عادي فقط';
  return 'غير محدد';
}
function isValidIraqiPhone(phone) {
  const digits = normalizePhoneDigits(phone);
  // Iraqi mobile numbers: 07XXXXXXXXX (11 digits) or with the country code, 9647XXXXXXXXX
  // (12 digits, with or without a leading +). Deliberately lenient about the exact carrier
  // prefix (077/078/079/075...) since new ranges get added over time — just the shape.
  return /^07\d{9}$/.test(digits) || /^9647\d{9}$/.test(digits);
}

// Finds the admin-configured zone for a governorate; falls back to "باقي المحافظات" if that governorate has no specific zone
function findShippingZone(governorateName) {
  const zones = data.settings.shippingZones || [];
  return zones.find(z => z.name === governorateName) || zones.find(z => z.name === 'باقي المحافظات') || null;
}

function openCheckoutFromCart() {
  syncCart();
  if (cart.length === 0) return;
  const merchantId = cart[0].merchantId;
  const m = data.merchants.find(x => x.id === merchantId);
  if (m && m.isDemo) { showToast('هذا متجر تجريبي — الطلبات غير مفعّلة هنا'); return; }

  // Re-check the restaurant's working hours right before checkout — same idea as the stock
  // re-validation right below: the customer might have sat in the product list past closing
  // time, or the merchant closed early after adding items to the cart.
  if (m && !isMerchantOpenNow(m)) {
    showToast('المطعم مغلق حالياً — تقدر تكمل طلبك لما يفتح');
    renderCartModal();
    return;
  }

  // Re-validate stock right before checkout in case it changed while browsing
  for (const item of cart) {
    const p = m.products.find(x => x.id === item.productId);
    const limit = p ? variantStock(p, item.size, item.color) : null;
    if (p && typeof limit === 'number' && item.qty > limit) {
      showToast(`عذراً، الكمية المتوفرة من "${item.productName}" ما تكفي`);
      renderCartModal();
      return;
    }
  }

  currentCheckout = {
    merchantId,
    items: cart.map(i => ({ productId: i.productId, productName: i.productName, price: i.price, size: i.size, color: i.color, qty: i.qty }))
  };
  checkoutSpeed = 'fast';
  if (typeof trackEvent === 'function') trackEvent('checkout', { ids: cart.map(i => i.productId), value: cartSubtotal(), numItems: cartCount() });

  document.getElementById('co-name').value = '';
  document.getElementById('co-phone').value = '';
  document.getElementById('co-address').value = '';
  document.getElementById('co-website').value = ''; // honeypot — always starts empty
  document.getElementById('checkout-error').textContent = '';
  checkoutModalOpenedAt = Date.now(); // anti-spam: a real person needs at least a couple
  // seconds to read the modal and fill it in — see the check in checkout-confirm-btn below.

  const govSelect = document.getElementById('co-governorate');
  const govOptions = (m.ownDelivery && m.ownDeliveryGovernorates && m.ownDeliveryGovernorates.length) ? m.ownDeliveryGovernorates : IRAQ_GOVERNORATES;
  govSelect.innerHTML = govOptions.map(g => `<option value="${esc(g)}">${esc(g)}</option>`).join('');
  populateAreaSelect('co-area', govSelect.value);

  updateCheckoutDelivery();
  closeCartModal();
  document.getElementById('checkout-modal').classList.add('show');
}

function setCheckoutSpeed(speed) {
  checkoutSpeed = speed;
  updateCheckoutDelivery();
}

function updateCheckoutDelivery() {
  if (!currentCheckout) return;
  const m = data.merchants.find(x => x.id === currentCheckout.merchantId);
  const governorate = document.getElementById('co-governorate').value;
  const area = document.getElementById('co-area').value;

  // Three possible delivery-price sources, chosen by the admin per merchant (see
  // openOwnDeliveryModal in js/15-admin-tools.js): 'merchant' (m.ownDelivery — unchanged,
  // handled below), 'platform' (data.settings.shippingZones — the old default) or 'agent'
  // (the merchant's currently assigned delivery agent's own zone pricing). Only 'platform'
  // vs 'agent' is new here; m.ownDelivery keeps meaning exactly what it always did.
  const useAgentPricing = !m.ownDelivery && m.deliveryPriceSource === 'agent';
  const agent = useAgentPricing ? deliveryAgentForMerchant(m.id) : null;
  // Case 1 (no agent assigned at all) and case 2 (agent assigned but not priced for this
  // exact governorate/area) both mean "no delivery available" for the customer — see
  // agentDeliveryQuote's covered:false in js/03-storage-firebase.js. Case 1 additionally
  // surfaces as an ongoing admin alert (see merchantsMissingAssignedAgent in
  // js/18-admin-alerts.js) since it's a merchant-wide misconfiguration, not just one area.
  const noAgentAssigned = useAgentPricing && !agent;
  const agentQuote = (useAgentPricing && agent) ? {
    fast: agentDeliveryQuote(agent, governorate, area, 'fast'),
    slow: agentDeliveryQuote(agent, governorate, area, 'slow')
  } : null;

  // Merchant handles their own delivery — the platform's shipping zones / fast-slow pricing
  // never applied to them, so skip straight to their own flat/area price below.
  const zone = (!m.ownDelivery && !useAgentPricing && data.settings.shippingEnabled) ? findShippingZone(governorate) : null;

  // السرعة الفعلية المتاحة = تتوفر بالمنطقة وتتوفر عند هذا التاجر تحديداً (merchantOffersSpeed،
  // اللي يحددها الأدمن وقت القبول). لو ما فيه تقاطع أصلاً (سوء إعداد نادر)، نرجع لسلوك المنطقة
  // القديم حتى ما ينكسر الشراء.
  let canFast, canSlow;
  if (useAgentPricing) {
    canFast = !noAgentAssigned && agentQuote.fast.covered && merchantOffersSpeed(m, 'fast');
    canSlow = !noAgentAssigned && agentQuote.slow.covered && merchantOffersSpeed(m, 'slow');
  } else {
    canFast = !m.ownDelivery && zoneOffersSpeed(zone, 'fast') && merchantOffersSpeed(m, 'fast');
    canSlow = !m.ownDelivery && zoneOffersSpeed(zone, 'slow') && merchantOffersSpeed(m, 'slow');
  }
  if (checkoutSpeed === 'fast' && !canFast && canSlow) checkoutSpeed = 'slow';
  else if (checkoutSpeed === 'slow' && !canSlow && canFast) checkoutSpeed = 'fast';
  else if (!canFast && !canSlow && !useAgentPricing) checkoutSpeed = zoneOffersSpeed(zone, 'fast') ? 'fast' : 'slow';

  // "التوصيل غير متوفر" — لا مندوب معيّن لهذا المحل، أو المندوب معيّن بس ما مسعّر منطقة/محافظة
  // الزبون بالضبط. بالحالتين نمنع إتمام الطلب بدل ما نعرض سعر افتراضي غلط (شوف الحارس بـ
  // checkout-confirm-btn تحت).
  const deliveryUnavailable = useAgentPricing && (noAgentAssigned || !canFast && !canSlow);
  const deliveryUnavailableReason = noAgentAssigned
    ? 'التوصيل غير متوفر لهذا المتجر حالياً — تواصل معنا'
    : 'التوصيل غير متوفر لمنطقتك المحددة حالياً — جرب منطقة ثانية أو تواصل معنا';

  let deliveryFee = 0;
  let ownDeliveryDaysText = '';
  if (m.ownDelivery) {
    const areaEntry = ownDeliveryAreaEntry(m.ownDeliveryAreaPrices, governorate, area);
    deliveryFee = areaEntry ? areaEntry.price : (m.ownDeliveryPrice || 0);
    ownDeliveryDaysText = (areaEntry && areaEntry.days) ? areaEntry.days : (m.ownDeliveryDays || '');
  } else if (useAgentPricing) {
    if (!deliveryUnavailable) deliveryFee = checkoutSpeed === 'fast' ? agentQuote.fast.fee : agentQuote.slow.fee;
  } else if (zone) {
    deliveryFee = checkoutSpeed === 'fast' ? zone.fastPrice : zone.slowPrice;
  } else {
    // no zones configured at all — fall back to the merchant's flat delivery price
    deliveryFee = data.settings.shippingEnabled ? (m.shippingAmount || 0) : 0;
  }

  // One combined delivery for the whole cart — service fee still applies per piece
  const subtotal = currentCheckout.items.reduce((s, i) => s + i.price * i.qty, 0);
  const serviceFee = currentCheckout.items.reduce((s, i) => s + calcFee(m, i.price, i.productId).customer * i.qty, 0);
  const couponForThisStore = (appliedCoupon && appliedCoupon.merchantId === currentCheckout.merchantId) ? appliedCoupon : null;
  const couponDiscount = couponDiscountAmount(couponForThisStore, subtotal);
  const total = subtotal - couponDiscount + serviceFee + deliveryFee;

  currentCheckout.deliveryFee = deliveryFee;
  currentCheckout.serviceFee = serviceFee;
  currentCheckout.subtotal = subtotal;
  currentCheckout.couponCode = couponForThisStore ? couponForThisStore.code : null;
  currentCheckout.couponDiscount = couponDiscount;
  currentCheckout.total = total;
  currentCheckout.governorate = governorate;
  currentCheckout.area = area;
  currentCheckout.shippingSpeed = checkoutSpeed;
  currentCheckout.deliveryUnavailable = deliveryUnavailable;
  currentCheckout.deliveryUnavailableReason = deliveryUnavailableReason;

  let speedToggles = '';
  if (!m.ownDelivery && !deliveryUnavailable) {
    if (canFast) {
      const fastPrice = useAgentPricing ? agentQuote.fast.fee : (zone ? zone.fastPrice : null);
      const fastDays = useAgentPricing ? agentQuote.fast.days : (zone ? zone.fastDays : '');
      speedToggles += `<span class="toggle ${checkoutSpeed==='fast'?'selected':''}" onclick="setCheckoutSpeed('fast')">سوبر${fastPrice != null ? ' — ' + fmtNum(fastPrice) + ' د' : ''}${fastDays ? ' (' + esc(fastDays) + ')' : ''}</span>`;
    }
    if (canSlow) {
      const slowPrice = useAgentPricing ? agentQuote.slow.fee : (zone ? zone.slowPrice : null);
      const slowDays = useAgentPricing ? agentQuote.slow.days : (zone ? zone.slowDays : '');
      speedToggles += `<span class="toggle ${checkoutSpeed==='slow'?'selected':''}" onclick="setCheckoutSpeed('slow')">عادي${slowPrice != null ? ' — ' + fmtNum(slowPrice) + ' د' : ''}${slowDays ? ' (' + esc(slowDays) + ')' : ''}</span>`;
    }
  }
  document.getElementById('co-speed-toggles').innerHTML = speedToggles;
  document.getElementById('co-speed-label').style.display = (m.ownDelivery || deliveryUnavailable) ? 'none' : '';
  const speedDaysText = useAgentPricing
    ? (checkoutSpeed === 'fast' ? agentQuote.fast.days : agentQuote.slow.days)
    : ((!m.ownDelivery && zone) ? (checkoutSpeed === 'fast' ? zone.fastDays : zone.slowDays) : '');

  const confirmBtn = document.getElementById('checkout-confirm-btn');
  if (confirmBtn) confirmBtn.disabled = deliveryUnavailable;

  document.getElementById('checkout-summary').innerHTML = `
    ${currentCheckout.items.map(i => `<div class="checkout-line"><span>${esc(i.productName)}${i.size ? ' (مقاس ' + esc(i.size) + ')' : ''}${i.color ? ' — ' + esc(i.color) : ''} × ${i.qty}</span><span>${fmtNum((i.price * i.qty))} د</span></div>`).join('')}
    ${couponDiscount > 0 ? `<div class="checkout-line"><span>خصم الكوبون ${esc(currentCheckout.couponCode || '')}</span><span>-${fmtNum(couponDiscount)} د</span></div>` : ''}
    ${serviceFee > 0 ? `<div class="checkout-line"><span>رسوم خدمة</span><span>${fmtNum(serviceFee)} د</span></div>` : ''}
    ${deliveryUnavailable
      ? `<div class="checkout-line"><span>التوصيل</span><span style="color:var(--danger, #DC2626);">غير متوفر</span></div>
         <div style="font-size:12px; color:var(--danger, #DC2626); background:#FEF2F2; padding:8px 10px; border-radius:8px; margin-top:4px;">${esc(deliveryUnavailableReason)}</div>`
      : !(m.ownDelivery || deliveryFee > 0) ? '' : `<div class="checkout-line"><span>${m.ownDelivery ? 'التوصيل (يتكفّل بيه المحل مباشرة)' + (ownDeliveryDaysText ? ' — ' + esc(ownDeliveryDaysText) : '') : 'التوصيل (' + (checkoutSpeed === 'fast' ? 'سوبر' : 'عادي') + (speedDaysText ? ' — ' + esc(speedDaysText) : '') + ')'}</span>${deliveryFee > 0 ? `<span>${fmtNum(deliveryFee)} د</span>` : ''}</div>`}
    <div class="checkout-line total"><span>الإجمالي</span><span>${fmtNum(total)} د</span></div>
    <div style="font-size:12px; color:var(--accent-dark); background:#F1F5F9; padding:8px 10px; border-radius:8px; margin-top:8px;">
      <b>الدفع عند الاستلام</b> — تدفع المبلغ نقداً لمندوب التوصيل عند وصول طلبك، ما فيه دفع إلكتروني حالياً
    </div>
  `;
}

function closeCheckoutModal() {
  currentCheckout = null;
  document.getElementById('checkout-modal').classList.remove('show');
}

document.getElementById('checkout-confirm-btn').addEventListener('click', async () => {
  if (!currentCheckout) return;
  const c = currentCheckout;

  // ---- Anti-spam checks (silent — never explained to whoever/whatever triggered them,
  // so a bot can't just adjust its script to dodge the exact wording of the message) ----
  // 1) Honeypot: a real person never sees or fills #co-website (see the markup — it's
  //    positioned off-screen and skipped by tab order). Only something blindly filling
  //    every input on the page fills it. Bail out as if it worked so the bot doesn't learn
  //    to leave this field alone next time.
  const honeypot = document.getElementById('co-website').value.trim();
  if (honeypot) {
    closeCheckoutModal();
    cart = [];
    saveCart();
    renderCartModal();
    updateCartFab();
    showToast('تم إرسال الطلب ');
    return;
  }
  // 2) Minimum fill time: nobody reads this form and types their name/phone/address in
  //    under ~2.5 seconds — a script that opens the modal and submits immediately does.
  if (checkoutModalOpenedAt && (Date.now() - checkoutModalOpenedAt) < CHECKOUT_MIN_FILL_MS) {
    document.getElementById('checkout-error').textContent = 'لحظة… تأكد من معلوماتك وجرب تأكيد الطلب مرة ثانية';
    return;
  }
  // 3) Per-browser cooldown between orders — sessionStorage so it survives a page
  //    reload within the same tab but resets in a fresh tab, same trust level as the
  //    rest of this client-side checkout flow.
  const lastOrderAt = parseInt((() => { try { return sessionStorage.getItem('tajerly-last-order-ts'); } catch (e) { return null; } })() || '0', 10);
  if (lastOrderAt && (Date.now() - lastOrderAt) < CHECKOUT_COOLDOWN_MS) {
    document.getElementById('checkout-error').textContent = 'أرسلت طلب للتو — خلي شوية وجرب مرة ثانية';
    return;
  }

  const name = document.getElementById('co-name').value.trim();
  const phone = document.getElementById('co-phone').value.trim();
  const area = document.getElementById('co-area').value.trim();
  const addressDetail = document.getElementById('co-address').value.trim();
  const address = area ? `${area} — ${addressDetail}` : addressDetail;
  const errorBox = document.getElementById('checkout-error');
  if (!name || !phone || !area || !addressDetail) {
    errorBox.textContent = 'عبي اسمك، رقم هاتفك، منطقتك، وعنوانك قبل تأكيد الطلب';
    return;
  }
  if (!isValidIraqiPhone(phone)) {
    errorBox.textContent = 'رقم الهاتف غير صحيح — لازم يكون رقم عراقي صحيح (مثلاً 07XXXXXXXXX)';
    return;
  }
  errorBox.textContent = '';

  const m = data.merchants.find(x => x.id === c.merchantId);

  // Delivery marked unavailable (no agent assigned to this merchant, or the assigned agent
  // doesn't price this exact governorate/area) — see updateCheckoutDelivery. Block the order
  // instead of placing it with a zero/undefined delivery fee.
  if (c.deliveryUnavailable) {
    errorBox.textContent = c.deliveryUnavailableReason || 'التوصيل غير متوفر حالياً لهذا الطلب — تواصل معنا';
    return;
  }

  // Re-check stock right before placing the order, in case something changed
  for (const item of c.items) {
    const p = m.products.find(x => x.id === item.productId);
    const limit = p ? variantStock(p, item.size, item.color) : null;
    if (p && typeof limit === 'number' && item.qty > limit) {
      errorBox.textContent = `عذراً، الكمية المتوفرة من "${item.productName}" نفدت أو تغيرت`;
      refreshStorefrontView();
      return;
    }
  }

  // Re-check the applied coupon too — time passed since it was applied (could now be
  // expired, deactivated, or have hit its usage limit in the meantime). If it's no longer
  // usable, drop it and stop so the customer sees the real total before confirming, instead
  // of silently placing the order at the discounted price.
  let couponForOrder = null;
  if (c.couponCode) {
    couponForOrder = m.coupons.find(cp => cp.code === c.couponCode);
    const check = couponUsabilityCheck(couponForOrder);
    if (!check.ok) {
      appliedCoupon = null;
      errorBox.textContent = `${check.reason} — تم إزالته، تأكد من الإجمالي وأكد الطلب مرة ثانية`;
      updateCheckoutDelivery();
      return;
    }
  }

  const confirmBtn = document.getElementById('checkout-confirm-btn');
  confirmBtn.disabled = true;
  confirmBtn.textContent = 'جاري الإرسال…';

  // Every item in the cart becomes its own order (so the merchant can accept/ship each piece),
  // but they all share the same customer info, delivery choice, and a single delivery fee —
  // charged once, on the very first order of the batch — plus a shared group id.
  // IDs come from the shared genId() (timestamp + random, defined near the top of the file)
  // instead of the old shared nextId counter, since the customer placing this order isn't
  // logged in and has no write access to the admin-only settings document that used to hold
  // that counter.
  const groupId = genId();
  const newOrders = [];
  // A coupon discount is applied once, to the whole cart — but each cart line becomes one
  // order record per unit (see comment below), so the total discount has to be spread across
  // all of those unit-records here. Each item gets a share proportional to its contribution
  // to the subtotal, then that share is split evenly across its own units (remainder dinars
  // land on the first unit of each item so the sum always matches exactly, penny-rounding aside).
  const totalDiscount = c.couponDiscount || 0;
  const couponCode = c.couponCode || null;
  c.items.forEach((item, idx) => {
    const fee = calcFee(m, item.price, item.productId);
    const itemLineTotal = item.price * item.qty;
    const itemShare = (totalDiscount > 0 && c.subtotal > 0) ? Math.round((totalDiscount * itemLineTotal) / c.subtotal) : 0;
    const perUnit = item.qty > 0 ? Math.floor(itemShare / item.qty) : 0;
    let remainder = itemShare - perUnit * item.qty;
    for (let n = 0; n < item.qty; n++) {
      const unitDiscount = perUnit + (remainder > 0 ? 1 : 0);
      if (remainder > 0) remainder--;
      // NOTE: stock is intentionally NOT deducted here. This checkout is running in the
      // customer's own browser, not logged in, and Firestore's security rules correctly
      // refuse to let an unauthenticated visitor write to the merchant's document (see
      // firestore.rules) — otherwise any visitor could edit any merchant's stock directly.
      // So the actual, authoritative deduction happens later, inside acceptInvoice() below,
      // which runs in the *merchant's own* logged-in session and therefore has real write
      // access to their own document. Same reasoning for the coupon's usedCount — see there.
      newOrders.push({
        id: genId(), merchantId: c.merchantId, merchantAuthUid: m.authUid || null, productId: item.productId, productName: item.productName, price: item.price, size: item.size, color: item.color,
        customerName: name, customerPhone: phone, customerAddress: address,
        governorate: c.governorate, area: c.area || '', shippingSpeed: c.shippingSpeed,
        feeFromCustomer: fee.customer, feeFromMerchant: fee.merchant, itemDeduction: fee.exempt ? 0 : calcItemDeduction(m, item.price),
        shippingFee: (idx === 0 && n === 0) ? c.deliveryFee : 0,
        couponCode: couponCode, couponDiscount: unitDiscount,
        status: 'pending',
        deliveryStatus: 'none',
        orderGroupId: groupId, removalStatus: null,
        cancelStage: 'none', cancelRequestReason: '', cancelRequestedAt: null,
        merchantCancelNote: '', merchantCancelAt: null,
        date: new Date().toISOString()
      });
    }
  });

  // IMPORTANT: written directly here (not through the generic saveData() sweep) and
  // actually awaited, for the same reason submitRequest() does this for join requests —
  // saveData()'s per-order sync is fire-and-forget (see the .catch() in saveData() that
  // only logs to console), so it always returned instantly regardless of whether the
  // write really landed. That meant a failed write on a spotty phone connection still
  // showed the customer a green "sent successfully" toast while the order silently never
  // reached the shared database — so it could never show up on the admin's screen, live
  // refresh or not, because there was nothing there to refresh.
  let ok = false;
  if (window.authApi) {
    try {
      await window.authApi.saveDocsAtomic('orders', newOrders);
      newOrders.forEach(o => lastSyncedOrderSnapshots.set(o.id, JSON.stringify(o)));
      ok = true;
    } catch (e) { console.error('Order save failed:', e); }
  } else {
    data.orders.push(...newOrders);
    ok = await saveData();
    if (!ok) newOrders.forEach(o => { data.orders = data.orders.filter(x => x.id !== o.id); });
  }

  confirmBtn.disabled = false;
  confirmBtn.textContent = 'تأكيد الطلب';

  if (!ok) {
    errorBox.textContent = 'صار خطأ ولم يتم إرسال طلبك — تأكد من الاتصال بالإنترنت وحاول مرة ثانية';
    return;
  }

  if (window.authApi) data.orders.push(...newOrders); // already confirmed saved above

  // Best-effort — see upsertOrderTrackingGroup below: creates (first-ever order from this
  // phone at this store) or appends (every order after that) the public order_tracking
  // "view" copy that the guest تتبع طلبي page actually reads (it has no access to the real
  // orders collection — see firestore.rules). Deliberately NOT awaited before the success
  // toast: the real orders are already confirmed saved above, which is what matters most —
  // a slow/flaky tracking write should never delay or block checkout itself.
  if (window.authApi) {
    upsertOrderTrackingGroup(m.authUid, phone, groupId, newOrders[0].date, newOrders, m.shop);
  }

  // Local-only optimistic bump so THIS browser's own UI (e.g. re-applying the same coupon
  // again later in the same session) reflects the use immediately. This never gets persisted
  // from here — a guest's browser has no write access to the merchant's own document per
  // firestore.rules. The real, authoritative increment happens later in acceptInvoice(),
  // once per checkout, the moment the merchant actually approves this invoice.
  if (couponForOrder) couponForOrder.usedCount = (couponForOrder.usedCount || 0) + 1;

  if (typeof trackEvent === 'function') trackEvent('purchase', { orderId: groupId, ids: c.items.map(i => i.productId), numItems: c.items.reduce((s, i) => s + i.qty, 0), value: Math.max(0, (c.subtotal || 0) - (c.couponDiscount || 0) + (c.deliveryFee || 0)) });
  cart = [];
  saveCart();
  appliedCoupon = null;
  updateCartFab();
  try { sessionStorage.setItem('tajerly-last-order-ts', String(Date.now())); } catch (e) {} // anti-spam cooldown, see checks above
  saveData(); // best-effort sync of anything else (nextId, etc.) — orders themselves are already confirmed saved
  closeCheckoutModal();
  showToast(`تم إرسال طلبك بنجاح — رقم طلبك #${groupId} (احتفظ فيه لتتبع طلبك لاحقاً)`, 6000);
  if (publicStoreMerchantId) { refreshStorefrontView(); } else { renderAll(); }
});

// ---------- CUSTOMER ORDER TRACKING (by phone, OR by order number) ----------
// A customer on a merchant's public store link can look up their own orders by phone
// number, scoped to just that one store — same "hard isolation" rule used everywhere else
// in this file (a merchant only ever sees their own orders). trackOrderMerchantId (the
// merchantId of the store currently open in the browser) is what every search is filtered
// against in that mode.
//
// From the السوق العام (general market) or restaurants page there's no single store open, so
// orderTrackMarketMode instead searches every active merchant's own order_tracking "view"
// doc for a match on this phone number (see searchMyOrders below) — still one get() per
// merchant, still no cross-customer listing, just no longer scoped to a single merchantId.
//
// A THIRD, independent way to search — by رقم الطلب (order number) alone, no phone needed —
// is also offered (see searchOrderByNumber below): it reads the order_lookup/{groupId} public
// doc directly by its exact key, same "get-only, no list" isolation principle as
// order_tracking. This is purely additive; the phone-based search above is untouched and
// still the default/first tab.
let trackOrderMerchantId = null;
let orderTrackMarketMode = false;
// Which of the two search modes the modal's UI is currently showing — 'phone' (default,
// unchanged behavior) or 'number' (new, order-number-only search). Purely a UI concern;
// searchMyOrders() (phone) and searchOrderByNumber() (order number) each still work no
// matter which tab is visible, so nothing about the phone flow is removed or weakened.
let orderTrackMode = 'phone';

function openOrderTrackModal(merchantId) {
  orderTrackMarketMode = false;
  trackOrderMerchantId = merchantId;
  openOrderTrackModalShared('اكتب رقم الهاتف اللي طلبت فيه من هذا المتجر، وراح نعرضلك حالة كل طلباتك هنا');
}
// Opened from the general market / restaurants page's "تتبع طلبي" button — same modal, but
// searches across every store on the platform instead of one.
function openOrderTrackModalMarket() {
  orderTrackMarketMode = true;
  trackOrderMerchantId = null;
  openOrderTrackModalShared('اكتب رقم الهاتف اللي طلبت فيه، وراح نعرضلك حالة طلباتك بكل المتاجر اللي طلبت منها');
}
// Switches the modal between "بحث برقم الهاتف" (default) and "بحث برقم الطلب" — just shows/
// hides the matching input row and clears previous results; doesn't touch either search
// function itself.
function setOrderTrackMode(mode) {
  orderTrackMode = mode === 'number' ? 'number' : 'phone';
  const phoneRow = document.getElementById('order-track-phone-row');
  const numberRow = document.getElementById('order-track-number-row');
  const results = document.getElementById('order-track-results');
  if (phoneRow) phoneRow.style.display = orderTrackMode === 'phone' ? 'block' : 'none';
  if (numberRow) numberRow.style.display = orderTrackMode === 'number' ? 'block' : 'none';
  document.querySelectorAll('.order-track-mode-tab').forEach(b => b.classList.toggle('selected', b.dataset.mode === orderTrackMode));
  const nameInput = document.getElementById('order-track-name');
  if (nameInput) nameInput.value = '';
  if (results) results.innerHTML = '';
  lastTrackedGroups = [];
}
function openOrderTrackModalShared(subtitle) {
  setOrderTrackMode('phone');
  const phoneInput = document.getElementById('order-track-phone');
  const numberInput = document.getElementById('order-track-number');
  const nameInputShared = document.getElementById('order-track-name');
  const results = document.getElementById('order-track-results');
  const subtitleEl = document.getElementById('order-track-subtitle');
  if (phoneInput) phoneInput.value = '';
  if (numberInput) numberInput.value = '';
  if (nameInputShared) nameInputShared.value = '';
  if (results) results.innerHTML = '';
  if (subtitleEl) subtitleEl.textContent = subtitle;
  document.getElementById('order-track-modal').classList.add('show');
  setTimeout(() => phoneInput && phoneInput.focus(), 50);
}
function closeOrderTrackModal() {
  document.getElementById('order-track-modal').classList.remove('show');
}

// Keeps only digits so "0790 123 4567", "0790-123-4567" and "07901234567" all match each other.
function normalizePhoneDigits(s) {
  return String(s || '').replace(/[^0-9]/g, '');
}

// Deterministic order_tracking doc id: merchant + normalized phone digits — this has to
// match firestore.rules EXACTLY (trackingKey == merchantAuthUid + '_' + phone), since the
// document key itself is the only "filter" a guest's get() is allowed to use.
function trackingKeyFor(merchantAuthUid, phone) {
  return merchantAuthUid + '_' + normalizePhoneDigits(phone);
}

// Only the fields the public tracking page (searchMyOrders below) actually displays —
// deliberately a subset of the real order object, not the whole thing, so this "view" copy
// doesn't carry more than it needs to. customerName/customerAddress/merchantId etc. stay
// out on purpose; the guest already knows their own name/address, and doesn't need ours.
function orderTrackingItemSummary(o) {
  return {
    id: o.id,
    productName: o.productName,
    size: o.size || null,
    color: o.color || null,
    price: o.price,
    shippingFee: o.shippingFee || 0,
    status: o.status,
    deliveryStatus: o.deliveryStatus || 'none',
    cancelled: !!o.cancelled,
    cancelReason: o.cancelReason || null,
    cancelBy: o.cancelBy || null,
    cancelByName: o.cancelByName || null,
    cancelAt: o.cancelAt || null,
    // Cancellation-REQUEST pipeline (separate from the final cancelled/cancelReason above,
    // which only gets set once the admin gives final approval) — lets the guest's own
    // tracking page show "we're reviewing your cancellation" while it's still in progress.
    cancelStage: o.cancelStage || 'none',
    cancelRequestReason: o.cancelRequestReason || null,
    cancelRequestedAt: o.cancelRequestedAt || null,
    merchantCancelNote: o.merchantCancelNote || null
  };
}

// Called once, right after checkout confirms the real orders were actually saved — creates
// the order_tracking doc on a customer's very first order at this store (orders.size()==1,
// matching firestore.rules' create condition exactly), or appends one new "group" entry
// (one checkout = one group, however many line items/products it has) on every order after
// that (orders.size() growing by exactly one group, matching the rules' unauthenticated
// update condition). NOTE: read-then-write, not a transaction — two checkouts from the same
// phone at the exact same store in the same instant could race and one could overwrite the
// other's group. Accepted as the same "no Cloud Functions" trust tradeoff already used for
// creating orders themselves from an untrusted browser (see firestore.rules comment on
// order_tracking's update rule) — an edge case, and the next status-change sync (see
// syncOrderTrackingUpdates) does not depend on this having gone perfectly.
// Collapses whitespace differences and casing so "احمد", " احمد ", and "Ahmed"/"ahmed" all
// compare equal, without needing exact-character-for-character matching from the customer.
function normalizeCustomerName(s) {
  return String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
}
// Same SHA-256 approach as hashPassword() in 03-storage-firebase.js, reused here so the
// order_lookup/{groupId} doc (public, get-by-id, see firestore.rules) never has to store the
// customer's actual name in plain text — just enough to verify a typed name matches without
// making that name itself readable to someone raw-reading the doc by guessing/iterating
// groupIds. This is the check searchOrderByNumber() below uses before showing any details.
async function customerNameMatchHash(name) {
  const bytes = new TextEncoder().encode(normalizeCustomerName(name));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
}

async function upsertOrderTrackingGroup(merchantAuthUid, phone, groupId, date, items, shopName) {
  if (!window.authApi || !merchantAuthUid) return;
  const key = trackingKeyFor(merchantAuthUid, phone);
  const summaries = items.map(orderTrackingItemSummary);
  try {
    const existing = await window.authApi.getPublicDoc('order_tracking', key);
    const orders = existing && Array.isArray(existing.orders) ? existing.orders.slice() : [];
    orders.push({ groupId, date, items: summaries });
    await window.authApi.saveDoc('order_tracking', key, {
      merchantAuthUid, phone: normalizePhoneDigits(phone), orders
    });
  } catch (e) {
    console.error('order_tracking create/append failed for', key, e);
  }
  // ADDITIVE, separate write — see order_lookup/{groupId} in firestore.rules: lets a
  // customer search by رقم الطلب alone (no phone needed) via searchOrderByNumber() below.
  // Best-effort like the write above; a failure here never blocks checkout or the
  // phone-based tracking, which is completely independent of this.
  try {
    const customerNameHash = await customerNameMatchHash(items[0] && items[0].customerName);
    await window.authApi.saveDoc('order_lookup', String(groupId), {
      groupId, merchantAuthUid, shopName: shopName || '', date, items: summaries, customerNameHash
    });
  } catch (e) {
    console.error('order_lookup create failed for', groupId, e);
  }
}

// Called from saveData() for every order whose status actually changed (merchant accept/
// reject, shipping delivered/returned, admin cancel, removal approve/deny...) — patches
// just that one line item inside whichever group it already landed in, wherever
// upsertOrderTrackingGroup put it. Batches by tracking key first so N changed orders for
// the same customer/store cost one read+write, not N. Orders whose tracking doc/group
// doesn't exist yet are silently skipped — see the comment where this is called.
async function syncOrderTrackingUpdates(changedOrders) {
  if (!window.authApi || !changedOrders.length) return;
  const byKey = {};
  changedOrders.forEach(o => {
    if (!o.merchantAuthUid || !o.customerPhone) return;
    const key = trackingKeyFor(o.merchantAuthUid, o.customerPhone);
    (byKey[key] = byKey[key] || []).push(o);
  });
  for (const key of Object.keys(byKey)) {
    try {
      const existing = await window.authApi.getPublicDoc('order_tracking', key);
      if (!existing || !Array.isArray(existing.orders)) continue;
      const orders = existing.orders.map(g => ({ ...g, items: Array.isArray(g.items) ? g.items.slice() : [] }));
      byKey[key].forEach(o => {
        const gid = o.orderGroupId || o.id;
        const group = orders.find(g => g.groupId === gid);
        if (!group) return; // predates tracking, or its own create/append hasn't landed yet
        const idx = group.items.findIndex(it => it.id === o.id);
        const summary = orderTrackingItemSummary(o);
        if (idx >= 0) group.items[idx] = summary; else group.items.push(summary);
      });
      await window.authApi.saveDoc('order_tracking', key, {
        merchantAuthUid: existing.merchantAuthUid, phone: existing.phone, orders
      });
    } catch (e) {
      console.error('order_tracking status sync failed for', key, e);
    }
  }

  // ADDITIVE mirror into order_lookup/{groupId} — same changed orders, just grouped by
  // groupId instead of by phone key, since that's how order_lookup is keyed. Independent
  // try/catch per group so one failure here never affects the order_tracking sync above
  // (already committed) or vice versa.
  const byGroup = {};
  changedOrders.forEach(o => {
    const gid = o.orderGroupId || o.id;
    (byGroup[gid] = byGroup[gid] || []).push(o);
  });
  for (const gid of Object.keys(byGroup)) {
    try {
      const existing = await window.authApi.getPublicDoc('order_lookup', gid);
      if (!existing || !Array.isArray(existing.items)) continue;
      const items = existing.items.slice();
      byGroup[gid].forEach(o => {
        const idx = items.findIndex(it => it.id === o.id);
        const summary = orderTrackingItemSummary(o);
        if (idx >= 0) items[idx] = summary; else items.push(summary);
      });
      await window.authApi.saveDoc('order_lookup', gid, { items });
    } catch (e) {
      console.error('order_lookup status sync failed for', gid, e);
    }
  }
}

// Same badge coloring rule as everywhere else (see orderFullStatusLabel): cancellation and
// delivery status override the base pending/accepted/rejected status for display purposes.
function orderTrackBadgeClass(o) {
  if (o.cancelled) return 'rejected';
  if (o.deliveryStatus === 'delivered') return 'accepted';
  if (o.deliveryStatus === 'returned') return 'rejected';
  if (o.deliveryStatus === 'received_by_shipping') return 'pending';
  if (o.deliveryStatus === 'with_shipping') return 'pending';
  if (o.cancelStage === 'merchant_approved' || o.cancelStage === 'customer_requested') return 'pending';
  // [أمان] status يجي من وثيقة تتبع يكتبها أي زائر — قيم معروفة فقط داخل class.
  return ['pending', 'accepted', 'rejected', 'removed'].includes(o.status) ? o.status : 'pending';
}

// `silent` is true for the 5-second background re-check (see pollForUpdates) so it never
// flashes "جاري البحث…" over results the customer is already looking at, and never
// stomps an error/empty message with a loading flicker for something that isn't a real
// user-initiated search.
async function searchMyOrders(silent) {
  const results = document.getElementById('order-track-results');
  const phoneRaw = document.getElementById('order-track-phone').value;
  const phone = normalizePhoneDigits(phoneRaw);
  if (!phone) { if (!silent) results.innerHTML = `<div class="empty">اكتب رقم الهاتف اللي طلبت فيه أول شي</div>`; return; }

  let groups = [];

  if (orderTrackMarketMode) {
    // No single store scoping here — try every active merchant's own order_tracking key
    // for this phone number. Each is still just one public get() by a fully-known,
    // deterministic key (see trackingKeyFor / firestore.rules), never a listing/query
    // across customers, so this doesn't weaken the isolation the single-store path relies
    // on — it just repeats it once per store instead of once.
    if (!silent) results.innerHTML = `<div class="empty">جاري البحث…</div>`;
    const candidates = data.merchants.filter(mm => mm.status === 'active' && mm.authUid);
    if (window.authApi) {
      try {
        const perMerchant = await Promise.all(candidates.map(async mm => {
          try {
            const key = trackingKeyFor(mm.authUid, phone);
            const trackDoc = await window.authApi.getPublicDoc('order_tracking', key);
            const gs = (trackDoc && Array.isArray(trackDoc.orders)) ? trackDoc.orders : [];
            return gs.map(g => ({ ...g, merchantAuthUid: mm.authUid, merchantId: mm.id, shopName: mm.shop }));
          } catch (e) {
            return []; // this one store's lookup failed — never block the others
          }
        }));
        groups = perMerchant.flat();
      } catch (e) {
        console.error('order_tracking market-wide lookup failed:', e);
        if (!silent) results.innerHTML = `<div class="empty">صار خطأ بالبحث — تأكد من الاتصال بالإنترنت وحاول مرة ثانية</div>`;
        return;
      }
    } else {
      const myOrders = data.orders.filter(o => normalizePhoneDigits(o.customerPhone) === phone);
      const byGroup = {};
      myOrders.forEach(o => {
        const gid = o.orderGroupId || o.id;
        const mm = data.merchants.find(x => x.id === o.merchantId);
        const key = o.merchantId + '_' + gid;
        (byGroup[key] = byGroup[key] || { groupId: gid, date: o.date, items: [], merchantAuthUid: mm && mm.authUid, merchantId: o.merchantId, shopName: mm ? mm.shop : '' }).items.push(o);
      });
      groups = Object.values(byGroup);
    }
    if (!groups.length) {
      if (!silent) results.innerHTML = `<div class="empty">ما لكينا أي طلب بهذا الرقم بأي متجر</div>`;
      return;
    }
  } else {
    if (!trackOrderMerchantId) { if (!silent) results.innerHTML = `<div class="empty">تعذر تحديد المتجر</div>`; return; }
    const m = data.merchants.find(x => x.id === trackOrderMerchantId);
    if (!m || !m.authUid) { if (!silent) results.innerHTML = `<div class="empty">تعذر تحديد المتجر</div>`; return; }

    if (!silent) results.innerHTML = `<div class="empty">جاري البحث…</div>`;

    // Hard isolation: keyed by this store's merchantAuthUid + the phone number — a phone
    // number that ordered from ten other stores on the platform will never surface those
    // orders here. A guest browser has no read access to the real orders collection at all
    // (see firestore.rules) — this reads the small order_tracking "view" copy instead, kept
    // in sync by upsertOrderTrackingGroup (checkout) and syncOrderTrackingUpdates (saveData()).
    // Local-fallback mode (Firebase failed to load, window.authApi missing) has no real
    // backend to begin with, so it keeps reading data.orders directly like before — there's
    // nothing else to read in that mode anyway.
    if (window.authApi) {
      try {
        const key = trackingKeyFor(m.authUid, phone);
        const trackDoc = await window.authApi.getPublicDoc('order_tracking', key);
        groups = (trackDoc && Array.isArray(trackDoc.orders)) ? trackDoc.orders : [];
      } catch (e) {
        console.error('order_tracking lookup failed:', e);
        if (!silent) results.innerHTML = `<div class="empty">صار خطأ بالبحث — تأكد من الاتصال بالإنترنت وحاول مرة ثانية</div>`;
        return;
      }
    } else {
      const myOrders = data.orders.filter(o => o.merchantId === trackOrderMerchantId && normalizePhoneDigits(o.customerPhone) === phone);
      const byGroup = {};
      myOrders.forEach(o => {
        const gid = o.orderGroupId || o.id;
        (byGroup[gid] = byGroup[gid] || { groupId: gid, date: o.date, items: [] }).items.push(o);
      });
      groups = Object.values(byGroup);
    }
    // Tag with this store's identity too, same shape as the market-mode branch above, so
    // renderTrackedGroups/submitCustomerCancelRequest don't need to know which mode ran.
    groups = groups.map(g => ({ ...g, merchantAuthUid: m.authUid, merchantId: m.id, shopName: m.shop }));

    if (!groups.length) {
      if (!silent) results.innerHTML = `<div class="empty">ما لكينا أي طلب بهذا الرقم بهذا المتجر</div>`;
      return;
    }
  }

  // Group line items back into the single checkout ("order") they were placed as part of.
  // Kept in a module-level variable (not just this function's local scope) so the
  // cancel-request modal can look the group's item ids back up without a second round-trip.
  await attachDeliveryConfirm(groups);
  lastTrackedGroups = groups.slice().sort((a, b) => new Date(b.date) - new Date(a.date));
  renderTrackedGroups();
}

// ---------- CUSTOMER ORDER TRACKING (by order number alone — no phone needed) ----------
// Purely additive alternative to searchMyOrders() above: reads order_lookup/{groupId}
// directly by its exact key (see firestore.rules — get-only on a known id, same isolation
// principle as order_tracking), so a customer who only remembers their order number can
// still find it without typing their phone at all. Feeds the exact same lastTrackedGroups /
// renderTrackedGroups() the phone search uses, so results look identical either way.
async function searchOrderByNumber(silent) {
  const results = document.getElementById('order-track-results');
  const numberInput = document.getElementById('order-track-number');
  const nameInput = document.getElementById('order-track-name');
  const raw = (numberInput && numberInput.value || '').trim();
  const groupId = raw.replace(/[^0-9]/g, ''); // groupIds are pure digits (genId()); strips any stray #/spaces the customer pasted in
  const typedName = (nameInput && nameInput.value || '').trim();
  if (!groupId) { if (!silent) results.innerHTML = `<div class="empty">اكتب رقم الطلب اللي وصلك وقت الطلب</div>`; return; }
  if (!typedName) { if (!silent) results.innerHTML = `<div class="empty">اكتب نفس الاسم اللي طلبت بيه</div>`; return; }

  let group = null;
  let nameHashOk = false;

  if (window.authApi) {
    if (!silent) results.innerHTML = `<div class="empty">جاري البحث…</div>`;
    try {
      const doc = await window.authApi.getPublicDoc('order_lookup', groupId);
      if (doc) {
        // Verify the typed name against the STORED HASH, not a plain name (see
        // customerNameMatchHash / upsertOrderTrackingGroup) — this is what actually stops
        // anyone who only guessed/knows the order number from seeing its details; the order
        // number alone (groupId) is not enough on its own anymore.
        const typedHash = await customerNameMatchHash(typedName);
        nameHashOk = !!doc.customerNameHash && typedHash === doc.customerNameHash;
        if (nameHashOk) group = { groupId: doc.groupId || groupId, date: doc.date, items: doc.items || [], shopName: doc.shopName || '' };
      }
    } catch (e) {
      console.error('order_lookup lookup failed:', e);
      if (!silent) results.innerHTML = `<div class="empty">صار خطأ بالبحث — تأكد من الاتصال بالإنترنت وحاول مرة ثانية</div>`;
      return;
    }
  } else {
    // Local-fallback mode (no Firebase) — nothing else to read but data.orders directly,
    // same as searchMyOrders' own local-fallback branch above.
    const numericId = Number(groupId);
    const items = data.orders.filter(o => (o.orderGroupId || o.id) === numericId);
    if (items.length && normalizeCustomerName(items[0].customerName) === normalizeCustomerName(typedName)) {
      const mm = data.merchants.find(x => x.id === items[0].merchantId);
      group = { groupId: numericId, date: items[0].date, items, shopName: mm ? mm.shop : '' };
    }
  }

  // Deliberately the SAME generic message whether the number doesn't exist or the name just
  // didn't match — telling the two apart would let someone brute-force names against a
  // known-real order number faster (confirm the number is real first, then guess names).
  if (!group) {
    if (!silent) results.innerHTML = `<div class="empty">ما لكينا أي طلب — تأكد من رقم الطلب والاسم وكتبهم متل ما طلبت بيهم بالضبط</div>`;
    return;
  }

  await attachDeliveryConfirm([group]);
  lastTrackedGroups = [group];
  renderTrackedGroups();
}

// Renders whatever is currently in lastTrackedGroups into the tracking results box —
// split out of searchMyOrders so a local cancel-request update can re-render instantly
// without re-searching over the network.
function renderTrackedGroups() {
  const results = document.getElementById('order-track-results');
  if (!results) return;
  // The 5-second silent refresh redraws this box — keep whatever the customer already typed in
  // the delivery-code fields (and which one has focus) so it never vanishes while they type.
  const keptCodes = {}; let focusedId = null;
  results.querySelectorAll('input[id^="delivery-code-input-"]').forEach(inp => { keptCodes[inp.id] = inp.value; if (document.activeElement === inp) focusedId = inp.id; });
  results.innerHTML = lastTrackedGroups.filter(g => Number.isSafeInteger(g.groupId)).map(g => {
    const items = g.items || [];
    const total = items.reduce((s, o) => s + (o.price || 0) + (o.shippingFee || 0), 0);
    const itemsHtml = items.map(o => `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; font-size:12px; padding:5px 0; border-bottom:1px dashed var(--border);">
        <span>${esc(o.productName)}${o.size ? ' — مقاس ' + esc(o.size) : ''}${o.color ? ' — ' + esc(o.color) : ''}</span>
        <span class="badge ${orderTrackBadgeClass(o)}">${orderFullStatusLabel(o)}</span>
      </div>
    `).join('');
    return `
      <div class="card" style="margin-bottom:10px; padding:12px;">
        <div style="font-size:11.5px; color:var(--text-mute); margin-bottom:6px; display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap;">
          <span>${orderDateTimeLabel(g.date)} — <span style="color:var(--text); font-weight:600;">رقم الطلب #${g.groupId}</span></span>
          ${(orderTrackMarketMode || orderTrackMode === 'number') && g.shopName ? `<span style="font-weight:700; color:var(--text);">🏬 ${esc(g.shopName)}</span>` : ''}
        </div>
        ${itemsHtml}
        <div style="display:flex; justify-content:space-between; margin-top:7px; font-weight:700; font-size:12.5px;">
          <span>الإجمالي</span><span>${fmtNum(total)} د</span>
        </div>
        ${deliveryCodeSectionHtml(g)}
        ${customerCancelSectionHtml(g.groupId, items[0])}
      </div>
    `;
  }).join('');
  Object.keys(keptCodes).forEach(id => { const el = document.getElementById(id); if (el) el.value = keptCodes[id]; });
  if (focusedId) { const el = document.getElementById(focusedId); if (el) el.focus(); }
}

// ---------- DELIVERY CODE CONFIRMATION (ضع كود المستلم من مندوب التوصيل) ----------
// When a platform delivery agent has picked the order up, a code is issued (see
// ensureDeliveryCode in 11-order-management.js). The driver gives it to the customer, and the
// customer types it here — that registers the order as delivered. A public flag document
// (delivery_confirm/{groupId}) tells this page a code is pending without revealing it; the
// real check happens in firestore.rules against the private delivery_codes doc.
let deliveryConfirmState = {}; // groupId -> { required, confirmed } | null

async function attachDeliveryConfirm(groups) {
  const outForDelivery = it => !it.cancelled && (it.deliveryStatus === 'with_shipping' || it.deliveryStatus === 'received_by_shipping');
  const targets = groups.filter(g => (g.items || []).some(outForDelivery));
  if (!targets.length) return;
  if (!window.authApi) { // local-fallback mode: the real orders are right here
    targets.forEach(g => {
      const f = (g.items || [])[0];
      deliveryConfirmState[g.groupId] = (f && f.deliveryAgentId != null && f.deliveryCode && f.deliveryStatus === 'received_by_shipping') ? { required: true, confirmed: false } : null;
    });
    return;
  }
  await Promise.all(targets.map(async g => {
    try {
      const flag = await window.authApi.getPublicDoc('delivery_confirm', String(g.groupId));
      deliveryConfirmState[g.groupId] = flag ? { required: !!flag.required, confirmed: !!flag.confirmed } : null;
      // The customer already confirmed with the code — the shared tracking copy may not have
      // caught up yet, so show it as delivered right away.
      if (flag && flag.confirmed) (g.items || []).forEach(it => { if (!it.cancelled) it.deliveryStatus = 'delivered'; });
    } catch (e) { deliveryConfirmState[g.groupId] = null; }
  }));
}

function deliveryCodeSectionHtml(g) {
  const st = deliveryConfirmState[g.groupId];
  if (!st || !st.required || st.confirmed) return '';
  const items = (g.items || []).filter(it => !it.cancelled);
  if (!items.length || !items.every(it => it.deliveryStatus === 'with_shipping' || it.deliveryStatus === 'received_by_shipping')) return '';
  return `
    <div class="delivery-code-card">
      <label for="delivery-code-input-${g.groupId}">ضع كود المستلم من مندوب التوصيل</label>
      <div class="delivery-code-row">
        <input type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" dir="ltr" id="delivery-code-input-${g.groupId}" placeholder="------" onkeydown="if(event.key==='Enter'){event.preventDefault();submitDeliveryCode(${g.groupId});}">
        <button class="btn small" id="delivery-code-btn-${g.groupId}" onclick="submitDeliveryCode(${g.groupId})">تأكيد الاستلام</button>
      </div>
      <div class="delivery-code-error" id="delivery-code-error-${g.groupId}"></div>
    </div>`;
}

async function submitDeliveryCode(groupId) {
  const input = document.getElementById(`delivery-code-input-${groupId}`);
  const errEl = document.getElementById(`delivery-code-error-${groupId}`);
  const btn = document.getElementById(`delivery-code-btn-${groupId}`);
  const setErr = (t) => { if (errEl) errEl.textContent = t || ''; };
  const code = normalizePhoneDigits(input ? input.value : '');
  if (code.length !== 6) { setErr('اكتب الكود المكوّن من 6 أرقام'); return; }
  const group = lastTrackedGroups.find(g => g.groupId === groupId);
  const items = group ? (group.items || []).filter(it => !it.cancelled) : [];
  if (!items.length) return;
  setErr('');
  if (btn) { btn.disabled = true; btn.textContent = 'جاري التأكيد…'; }
  let okCount = 0;
  if (window.authApi) {
    const patch = { deliveryStatus: 'delivered', deliveryCodeEntered: code, deliveredVia: 'customer_code' };
    const res = await Promise.allSettled(items.map(it => window.authApi.saveDoc('orders', String(it.id), patch)));
    okCount = res.filter(r => r.status === 'fulfilled').length;
    if (okCount > 0) {
      // Public "confirmed" flag so the tracking page shows delivered even before the shared copy syncs.
      try { await window.authApi.saveDoc('delivery_confirm', String(groupId), { confirmed: true, confirmedAt: new Date().toISOString(), confirmCode: code }); }
      catch (e) { console.error('delivery_confirm update failed', e); }
    }
  } else {
    const real = data.orders.filter(o => (o.orderGroupId || o.id) === groupId && !o.cancelled);
    if (real.length && real.every(o => o.deliveryCode === code)) {
      real.forEach(o => { o.deliveryStatus = 'delivered'; o.deliveredVia = 'customer_code'; });
      await saveData();
      okCount = real.length;
    }
  }
  if (btn) { btn.disabled = false; btn.textContent = 'تأكيد الاستلام'; }
  if (okCount === 0) { setErr('الكود غير صحيح — اطلبه من مندوب التوصيل وتأكد منه'); return; }
  items.forEach(it => { it.deliveryStatus = 'delivered'; });
  if (deliveryConfirmState[groupId]) deliveryConfirmState[groupId].confirmed = true;
  showToast(okCount === items.length ? 'تم تأكيد استلام طلبك — شكراً لك' : 'تم تأكيد جزء من الطلب — حدّث الصفحة وتأكد من الباقي');
  renderTrackedGroups();
}

// Decides what to show under a tracked order for cancellation purposes: the finalized
// cancellation reason, the in-progress request status, an eligible "cancel" button, or a
// short note explaining why cancellation isn't available anymore (already shipped/delivered).
function customerCancelSectionHtml(groupId, o) {
  if (!o) return '';
  if (o.cancelled) return cancelReasonLine(o);
  if (o.cancelStage && o.cancelStage !== 'none') return cancelRequestStatusLine(o);
  const elig = customerCancelEligibility(o);
  if (elig.eligible) {
    return `<div style="margin-top:8px; text-align:left;"><button class="btn danger small" onclick="openCustomerCancelModal(${groupId})">إلغاء الطلب</button></div>`;
  }
  if (elig.reason) return `<div style="font-size:11px; color:#92400E; margin-top:6px; background:#FFFBEB; border:1px solid #FDE68A; border-radius:6px; padding:5px 6px;">${esc(elig.reason)}</div>`;
  return '';
}

// ---------- CUSTOMER-INITIATED ORDER CANCELLATION ----------
let lastTrackedGroups = [];
let currentCustomerCancelGroupId = null;

function openCustomerCancelModal(groupId) {
  currentCustomerCancelGroupId = groupId;
  const input = document.getElementById('customer-cancel-reason-input');
  if (input) input.value = '';
  document.getElementById('customer-cancel-modal').classList.add('show');
}
function closeCustomerCancelModal() {
  currentCustomerCancelGroupId = null;
  document.getElementById('customer-cancel-modal').classList.remove('show');
}

async function submitCustomerCancelRequest() {
  const reasonInput = document.getElementById('customer-cancel-reason-input');
  const reason = reasonInput ? reasonInput.value.trim() : '';
  if (!reason) { showToast('لازم تكتب سبب الإلغاء'); return; }
  const groupId = currentCustomerCancelGroupId;
  const group = lastTrackedGroups.find(g => g.groupId === groupId);
  const items = group ? (group.items || []) : [];
  if (!items.length) { closeCustomerCancelModal(); return; }

  // Re-check eligibility against the freshest data we're holding, in case the merchant/
  // admin changed something (e.g. already handed it to shipping) right before this click.
  const elig = customerCancelEligibility(items[0]);
  if (!elig.eligible) {
    showToast(elig.reason || 'ما يمكن إلغاء هذا الطلب حالياً');
    closeCustomerCancelModal();
    renderTrackedGroups();
    return;
  }

  const now = new Date().toISOString();
  const patch = { cancelStage: 'customer_requested', cancelRequestReason: reason, cancelRequestedAt: now };
  const submitBtn = document.getElementById('customer-cancel-submit-btn');
  if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'جاري الإرسال…'; }

  let ok = false;
  if (window.authApi) {
    // Guest write: patches ONLY these three fields on each order doc (see saveDoc's
    // merge:true) — never overwrites the full order, which this browser never had a
    // complete copy of to begin with. NOTE: firestore.rules needs a matching rule that
    // lets an unauthenticated caller update just these cancel-request fields on an
    // 'orders' doc (e.g. validated against the phone number), the same way it already
    // has a narrow rule for order_tracking's append-only update.
    const results = await Promise.allSettled(items.map(it => window.authApi.saveDoc('orders', String(it.id), patch)));
    ok = results.every(r => r.status === 'fulfilled');
  } else {
    // Local-fallback mode: data.orders IS the real (only) copy in this browser, same as
    // every other action in the file — mutate it directly.
    const realItems = data.orders.filter(o => (o.orderGroupId || o.id) === groupId);
    if (realItems.length) { realItems.forEach(o => Object.assign(o, patch)); ok = await saveData(); }
  }

  if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'تأكيد الإلغاء'; }

  if (!ok) {
    showToast('صار خطأ ولم يتم إرسال طلب الإلغاء — تأكد من الاتصال بالإنترنت وحاول مرة ثانية');
    return;
  }

  items.forEach(it => Object.assign(it, patch));

  // Best-effort: also patch the small order_tracking "view" copy right away so this same
  // page reflects the pending stage even before the merchant/admin's next save cycle
  // catches it up via syncOrderTrackingUpdates. Reads the merchantAuthUid off the group
  // itself (tagged in searchMyOrders) rather than trackOrderMerchantId, since that global is
  // null in market mode — the group already knows which store it belongs to either way.
  const groupAuthUid = group && group.merchantAuthUid;
  if (window.authApi && groupAuthUid) {
    const phoneInput = document.getElementById('order-track-phone');
    if (phoneInput) {
      const key = trackingKeyFor(groupAuthUid, normalizePhoneDigits(phoneInput.value));
      window.authApi.getPublicDoc('order_tracking', key).then(existing => {
        if (!existing || !Array.isArray(existing.orders)) return;
        const orders = existing.orders.map(g2 => {
          if (g2.groupId !== groupId) return g2;
          const idSet = new Set(items.map(it => it.id));
          return { ...g2, items: (g2.items || []).map(it => idSet.has(it.id) ? { ...it, ...patch } : it) };
        });
        return window.authApi.saveDoc('order_tracking', key, { merchantAuthUid: existing.merchantAuthUid, phone: existing.phone, orders });
      }).catch(() => {});
    }
  }

  // ADDITIVE: same idea, but against order_lookup/{groupId} — this one only needs the
  // groupId itself (no phone), so it runs regardless of which search mode found this group.
  if (window.authApi) {
    window.authApi.getPublicDoc('order_lookup', String(groupId)).then(existing => {
      if (!existing || !Array.isArray(existing.items)) return;
      const idSet = new Set(items.map(it => it.id));
      const patchedItems = existing.items.map(it => idSet.has(it.id) ? { ...it, ...patch } : it);
      return window.authApi.saveDoc('order_lookup', String(groupId), { items: patchedItems });
    }).catch(() => {});
  }

  closeCustomerCancelModal();
  showToast('تم إرسال طلب الإلغاء — بانتظار تأكيد المحل');
  renderTrackedGroups();
}

// Refreshes whichever storefront view is currently on screen — the public
// customer-facing link, or the admin's internal preview tool.
// The storefront list is rebuilt with innerHTML on every refresh (including the 15s live-refresh
// poll), which collapses the page and snaps the customer back to the top while they are browsing.
// Remember every scroll position before the rebuild and restore it right after.
function refreshStorefrontView() {
  const scrollers = [document.getElementById('public-store-screen'), document.getElementById('public-storefront-content')].filter(Boolean);
  const saved = { x: window.scrollX, y: window.scrollY, els: scrollers.map(el => [el, el.scrollTop]) };
  refreshStorefrontViewInner();
  window.scrollTo(saved.x, saved.y);
  saved.els.forEach(([el, top]) => { el.scrollTop = top; });
}

function refreshStorefrontViewInner() {
  if (generalMarketActive) {
    renderGeneralMarket();
  } else if (restaurantsMarketActive) {
    renderRestaurantsMarket();
  } else if (publicStoreMerchantId) {
    // لو التفاصيل بملء الصفحة مفتوحة حالياً، ما نعيد رسم قائمة المتجر فوقها — refreshOpenProductDetail()
    // تحت هي اللي تحدّث المحتوى المعروض فعلياً (جسم التفاصيل بس، مو كل الصفحة، فزر الرجوع يضل مكانه)
    if (!productDetailFullPageActive) renderStorefrontInto(publicStoreMerchantId, document.getElementById('public-storefront-content'));
  } else {
    renderStorefront();
  }
  refreshOpenProductDetail();
  updateCartFab();
  updateStoreViewToggleFab();
}


