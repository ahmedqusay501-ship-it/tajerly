// ---------- ORDER CANCELLATION (admin or merchant — with a reason) ----------
let currentCancelTarget = null;
function openCancelReasonModal(groupId, role, roleName) {
  currentCancelTarget = { groupId, role, roleName };
  document.getElementById('cancel-reason-input').value = '';
  document.getElementById('cancel-reason-modal').classList.add('show');
}
function closeCancelReasonModal() {
  currentCancelTarget = null;
  document.getElementById('cancel-reason-modal').classList.remove('show');
}
function confirmCancelOrderGroup() {
  if (!currentCancelTarget) return;
  const reason = document.getElementById('cancel-reason-input').value.trim();
  if (!reason) { showToast('لازم تكتب سبب الإلغاء'); return; }
  const { groupId, role, roleName } = currentCancelTarget;
  const items = data.orders.filter(o => (o.orderGroupId || o.id) === groupId && !o.cancelled);
  if (items.length === 0) { closeCancelReasonModal(); return; }
  const now = new Date().toISOString();
  if (role === 'merchant') { // الإلغاء بعد القبول يحتاج موافقة الإدارة
    items.forEach(o => { o.cancelStage = 'merchant_approved'; o.merchantCancelNote = reason; o.merchantCancelAt = now; });
    saveData();
    closeCancelReasonModal();
    showToast('تم إرسال الإلغاء للإدارة للموافقة النهائية');
    renderAll();
    return;
  }
  items.forEach(o => {
    reverseOrderEffectsOnCancel(o); // restore stock, and refund the merchant's balance if this had already been accepted
    o.cancelled = true;
    o.cancelReason = reason;
    o.cancelBy = role;
    o.cancelByName = roleName;
    o.cancelAt = now;
  });
  saveData();
  closeCancelReasonModal();
  showToast('تم إلغاء الطلب وتسجيل السبب');
  renderAll();
}

// ---------- CUSTOMER CANCELLATION REQUESTS — merchant + admin review queues ----------
// Merchant side: shows every invoice this merchant owns that has a live cancellation
// request on it (either stage). The merchant's job is to actually call the customer,
// confirm they really want to cancel and why, then either approve (writes their own note
// and hands it to the admin for final sign-off) or reject (keeps the order alive as normal).
function renderMerchantCancelRequests(m) {
  const requested = data.orders.filter(o => o.merchantId === m.id && !o.cancelled && (o.cancelStage === 'customer_requested' || o.cancelStage === 'merchant_approved')).slice().reverse();
  if (requested.length === 0) return '<div class="empty">ما فيه طلبات إلغاء من الزبائن حالياً</div>';
  const groups = groupOrders(requested);
  return groups.map(g => {
    const items = g.orders;
    const first = items[0];
    const itemsHtml = items.map(o => `<div class="invoice-line"><span>${esc(o.productName)}${o.size ? ' — مقاس ' + esc(o.size) : ''}${o.color ? ' — ' + esc(o.color) : ''} — ${fmtNum(o.price)} د</span></div>`).join('');
    const stageNote = first.cancelStage === 'merchant_approved'
      ? `<div style="font-size:11px; color:#92400E; margin-top:6px; background:#FFFBEB; border:1px solid #FDE68A; border-radius:6px; padding:5px 6px;">
           وافقت وأرسلته للإدارة — بانتظار موافقتها النهائية
           <br>ملاحظتك: ${esc(first.merchantCancelNote) || '—'}
         </div>`
      : '';
    return `
    <div class="list-item" style="align-items:flex-start; flex-direction:column; gap:8px;">
      <div style="width:100%;">
        <b>فاتورة الزبون${items.length > 1 ? ' — ' + items.length + ' قطع' : ''}</b>
        <div style="color:var(--text-mute); font-size:11px; margin-top:2px;">${orderDateTimeLabel(first.date)}</div>
        ${orderCustomerLine(first)}
        <div style="margin-top:6px;">${itemsHtml}</div>
        <div style="font-size:11px; color:#B3261E; margin-top:6px; border-top:1px dashed #EEC9C6; padding-top:6px;">
          سبب الزبون: ${esc(first.cancelRequestReason) || '—'}
        </div>
        ${stageNote}
      </div>
      <div style="display:flex; align-items:center; gap:8px; width:100%; justify-content:flex-end; flex-wrap:wrap;">
        ${first.cancelStage === 'customer_requested' ? `
          <button class="btn secondary small" onclick="rejectCustomerCancelRequest(${g.groupId}, 'merchant')">رفض — إبقاء الطلب</button>
          <button class="btn danger small" onclick="openMerchantApproveCancelModal(${g.groupId})">تأكيد الإلغاء</button>
        ` : `
          <button class="btn secondary small" onclick="rejectCustomerCancelRequest(${g.groupId}, 'merchant')">تراجع — إرجاع الطلب للزبون</button>
        `}
      </div>
    </div>`;
  }).join('');
}

// Resets a cancellation request back to normal (cancelStage -> 'none') — used both when the
// merchant rejects a still-fresh customer request, and when the merchant or admin undoes an
// already-merchant-approved one "بالغلط". Either way the order goes right back to whatever
// state it was already in (its status/deliveryStatus were never touched by the request), so
// it simply reappears as a normal active order to the customer, merchant, and admin alike.
function resetCancelRequest(groupId, byRole) {
  const items = data.orders.filter(o => (o.orderGroupId || o.id) === groupId && !o.cancelled && o.cancelStage && o.cancelStage !== 'none');
  if (items.length === 0) return;
  items.forEach(o => {
    o.cancelStage = 'none';
    o.cancelRequestReason = '';
    o.cancelRequestedAt = null;
    o.merchantCancelNote = '';
    o.merchantCancelAt = null;
  });
  saveData();
  showToast(byRole === 'admin' ? 'تم إلغاء طلب الإلغاء — رجع الطلب متل ما كان' : 'تم التراجع — رجع الطلب للزبون متل ما كان');
  renderAll();
}
function rejectCustomerCancelRequest(groupId, byRole) {
  openConfirmModal('إرجاع الطلب', 'راح يرجع هذا الطلب يشتغل عادي وما ينلغي. متأكد؟', () => resetCancelRequest(groupId, byRole));
}

// Merchant approval step: merchant must write their OWN note (e.g. confirming they actually
// called the customer) before this moves to the admin's queue for final sign-off — the
// customer's original reason stays attached separately (cancelRequestReason).
let currentMerchantApproveCancelGroupId = null;
function openMerchantApproveCancelModal(groupId) {
  currentMerchantApproveCancelGroupId = groupId;
  const input = document.getElementById('merchant-approve-cancel-note');
  if (input) input.value = '';
  document.getElementById('merchant-approve-cancel-modal').classList.add('show');
}
function closeMerchantApproveCancelModal() {
  currentMerchantApproveCancelGroupId = null;
  document.getElementById('merchant-approve-cancel-modal').classList.remove('show');
}
function confirmMerchantApproveCancel() {
  const groupId = currentMerchantApproveCancelGroupId;
  if (!groupId) return;
  const note = document.getElementById('merchant-approve-cancel-note').value.trim();
  if (!note) { showToast('لازم تكتب ملاحظة تأكيد الإلغاء (مثلاً: اتصلت بالزبون وأكد الإلغاء)'); return; }
  const items = data.orders.filter(o => (o.orderGroupId || o.id) === groupId && o.cancelStage === 'customer_requested');
  if (items.length === 0) { closeMerchantApproveCancelModal(); return; }
  const now = new Date().toISOString();
  items.forEach(o => {
    o.cancelStage = 'merchant_approved';
    o.merchantCancelNote = note;
    o.merchantCancelAt = now;
  });
  saveData();
  closeMerchantApproveCancelModal();
  showToast('تم إرسال الإلغاء للإدارة للموافقة النهائية');
  renderAll();
}

// Admin-only: sends a prepared invoice back to the merchant to prepare/hand over again
// (e.g. the delivery attempt didn't go through this round) — without cancelling it.
function returnOrderGroupToMerchant(groupId) {
  const items = data.orders.filter(o => (o.orderGroupId || o.id) === groupId && !o.cancelled);
  if (items.length === 0) return;
  openConfirmModal('إرجاع للتاجر', 'راح ترجع هذي الفاتورة كاملة للتاجر عشان يجهزها ويسلمها للتوصيل من جديد. متأكد؟', () => {
    items.forEach(o => { o.deliveryStatus = 'none'; });
    saveData();
    showToast('تم إرجاع الفاتورة للتاجر ليجهزها من جديد');
    renderAll();
  });
}

function orderCustomerLine(o) {
  if (!o.customerName) return '';
  const speedLabel = o.shippingSpeed === 'fast' ? 'سوبر' : (o.shippingSpeed === 'slow' ? 'عادي' : '');
  return `<div style="font-size:11px; color:#64748B; margin-top:2px;">
    ${esc(o.customerName)} — ${esc(o.customerPhone)} — ${esc(o.customerAddress)}${o.governorate ? ' — ' + esc(o.governorate) : ''}${speedLabel ? ' — شحن ' + speedLabel : ''}
  </div>`;
}

// Mini invoice shown to the merchant for a single order: exactly what the customer paid for
// (item + service fee + delivery), and — separately — what the platform deducts from the
// merchant and what the merchant nets from this specific sale.
function orderFinanceLine(o) {
  const customerTotal = o.price + (o.feeFromCustomer || 0) + (o.shippingFee || 0);
  const net = o.price - (o.feeFromMerchant || 0) - (o.itemDeduction || 0);
  let breakdown = `القطعة ${fmtNum(o.price)} د`;
  if (o.feeFromCustomer) breakdown += ` + رسوم خدمة ${fmtNum(o.feeFromCustomer)} د`;
  if (o.shippingFee) breakdown += ` + توصيل ${fmtNum(o.shippingFee)} د`;
  let deducted = `رسم المنصة المستقطع مني: ${fmtNum((o.feeFromMerchant || 0))} د`;
  if (o.itemDeduction) deducted += ` + استقطاع القطعة: ${fmtNum(o.itemDeduction)} د`;
  return `<div style="font-size:11px; color:#64748B; margin-top:3px; border-top:1px dashed #EEE; padding-top:3px;">
    فاتورة الزبون: ${breakdown} = <b>${fmtNum(customerTotal)} د</b>
    <br>${deducted}${o.status === 'accepted' && !o.cancelled ? ' — صافيّ من هذا الطلب: ' + fmtNum(net) + ' د' : ''}
  </div>`;
}

// طلب تاجر عنده "توصيل خاص بالمحل" (ownDelivery) وما إله مندوب منصة — مندوبه هو مندوب المحل نفسه.
function isOwnDeliveryOrder(o) {
  if (!o || o.deliveryAgentId != null) return false;
  const m = data.merchants.find(x => x.id === o.merchantId);
  return !!(m && m.ownDelivery);
}
function deliveryStatusLabel(status, o) {
  const hasAgent = !!(o && (o.deliveryAgentId != null || isOwnDeliveryOrder(o)));
  if (status === 'with_shipping') return hasAgent ? 'بانتظار استلام المندوب' : 'جاهز للتوصيل';
  if (status === 'received_by_shipping') return hasAgent ? 'تم استلام الطلب بواسطة المندوب' : 'مستلم من قبل شركة الشحن';
  if (status === 'delivered') return hasAgent ? 'تم التوصيل' : 'تم التسليم';
  if (status === 'returned') return 'مرجّع';
  return '';
}
function deliveryStatusBadgeClass(status) {
  if (status === 'delivered') return 'active';
  if (status === 'returned') return 'rejected';
  return 'pending';
}

// ---------- ADMIN-CONTROLLED PER-AREA DELIVERY PRICING ----------
// Only the admin sets these — from inside the "own delivery" modal (openOwnDeliveryModal) —
// for any merchant they've flagged with ownDelivery. A merchant with ownDelivery enabled can
// ALSO write their own prices afterwards (see renderMerchantDeliveryPricingCard below — a
// unified price, per-governorate or per-area); the admin still controls whether ownDelivery
// is on at all and which governorates are served. See registerCustomArea() for area
// management, which stays admin-only.
function renderOwnDeliveryAreaPricing() {
  const box = document.getElementById('own-delivery-area-pricing');
  if (!box) return;
  if (ownDeliveryState.source !== 'merchant') { box.innerHTML = ''; return; }
  const allowedGovs = ownDeliveryState.governorates.length ? ownDeliveryState.governorates : IRAQ_GOVERNORATES;
  box.innerHTML = `
    <label style="margin-top:12px;">أسعار التوصيل حسب المنطقة (اختياري)</label>
    <div class="subtitle" style="margin-bottom:6px;">أي منطقة ما تحددلها سعر هنا تاخذ السعر الافتراضي أعلاه تلقائياً</div>
    ${allowedGovs.map(gov => `
      <div class="card" style="padding:10px; margin-bottom:8px;">
        <div class="card-title" style="font-size:12.5px;">${esc(gov)}</div>
        <div id="own-delivery-areas-${esc(gov)}">${renderOwnDeliveryAreaRows(gov)}</div>
      </div>
    `).join('')}
  `;
}
function renderOwnDeliveryAreaRows(governorate) {
  const areas = allAreasForGovernorate(governorate);
  if (!areas.length) return '<div class="empty">ما فيه مناطق مسجلة لهذي المحافظة بعد — ضيفها من "إدارة المناطق" بالإعدادات</div>';
  return areas.map(area => {
    const entry = ownDeliveryAreaEntry(ownDeliveryState.areaPrices, governorate, area);
    const price = entry ? entry.price : '';
    const days = entry ? entry.days : '';
    const defaultPrice = document.getElementById('own-delivery-price-input').value || 0;
    const defaultDays = document.getElementById('own-delivery-days-input').value || 'وقت المحل الافتراضي';
    return `
      <div style="display:flex; align-items:center; gap:8px; margin-bottom:6px; flex-wrap:wrap;">
        <span style="flex:1; min-width:90px; font-size:12.5px;">${esc(area)}</span>
        <input type="number" style="width:100px;" placeholder="${defaultPrice}" value="${price}"
          onchange="setOwnDeliveryAreaPrice('${esc(governorate)}', '${esc(area)}', this.value)">
        <input style="width:110px;" placeholder="${esc(defaultDays)}" value="${esc(days)}"
          onchange="setOwnDeliveryAreaDays('${esc(governorate)}', '${esc(area)}', this.value)">
      </div>`;
  }).join('');
}
function setOwnDeliveryAreaPrice(governorate, area, value) {
  if (!ownDeliveryState.areaPrices[governorate]) ownDeliveryState.areaPrices[governorate] = {};
  const existing = ownDeliveryAreaEntry(ownDeliveryState.areaPrices, governorate, area);
  const price = value === '' ? null : Math.max(0, parseFloat(value) || 0);
  const days = existing ? existing.days : '';
  if (price === null && !days) delete ownDeliveryState.areaPrices[governorate][area];
  else ownDeliveryState.areaPrices[governorate][area] = { price: price === null ? 0 : price, days };
}
function setOwnDeliveryAreaDays(governorate, area, value) {
  if (!ownDeliveryState.areaPrices[governorate]) ownDeliveryState.areaPrices[governorate] = {};
  const existing = ownDeliveryAreaEntry(ownDeliveryState.areaPrices, governorate, area);
  const days = value.trim();
  const price = existing ? existing.price : 0;
  const hadPrice = existing && existing.price;
  if (!days && !hadPrice) delete ownDeliveryState.areaPrices[governorate][area];
  else ownDeliveryState.areaPrices[governorate][area] = { price, days };
}

// Ready-for-delivery orders are grouped into invoices (same orderGroupId = one customer
// checkout) so the merchant marks the whole invoice as prepared/handed to delivery as a
// single unit, instead of handling each piece separately. The admin then confirms the
// final delivery outcome (واصل / غير واصل) from the admin delivery-control screen.
function renderReadyForShipping(m) {
  // Orders with a live cancellation request (cancelStage !== 'none') are excluded here —
  // they show in the "طلبات إلغاء من الزبائن" card instead, so the merchant can't
  // accidentally hand an order to shipping while its cancellation is still under review.
  const ready = data.orders.filter(o => o.merchantId === m.id && o.status === 'accepted' && !o.cancelled && o.deliveryStatus === 'none' && (!o.cancelStage || o.cancelStage === 'none')).slice().reverse();
  if (ready.length === 0) return '<div class="empty">ما فيه طلبات جاهزة للتجهيز حالياً</div>';
  const groups = groupOrders(ready);
  return groups.map(g => {
    const items = g.orders;
    const first = items[0];
    const itemsHtml = items.map(o => `
      <div class="invoice-line">
        <span>${esc(o.productName)}${o.size ? ' — مقاس ' + esc(o.size) : ''}${o.color ? ' — ' + esc(o.color) : ''} — ${fmtNum(o.price)} د</span>
      </div>
    `).join('');
    return `
    <div class="list-item" style="align-items:flex-start; flex-direction:column; gap:8px;">
      <div style="width:100%;">
        <b>فاتورة الزبون${items.length > 1 ? ' — ' + items.length + ' قطع' : ''}</b>
        <div style="color:var(--text-mute); font-size:11px; margin-top:2px;">${orderDateTimeLabel(first.date)}</div>
        ${orderCustomerLine(first)}
        <div style="margin-top:6px;">${itemsHtml}</div>
        ${items.map(o => orderFinanceLine(o)).join('')}
      </div>
      <div style="display:flex; align-items:center; gap:8px; width:100%; justify-content:flex-end; flex-wrap:wrap;">
        <button class="btn small" onclick="handOverInvoiceToShipping(${g.groupId}, this)">تم التجهيز — تسليم للتوصيل</button>
        <button class="btn danger small" onclick="openCancelReasonModal(${g.groupId}, 'merchant', ${jsAttr(m.shop || '')})">إلغاء الطلب</button>
      </div>
    </div>`;
  }).join('');
}

// ---------- توصيل المحل الخاص (ownDelivery): نفس تسلسل أزرار المندوب ----------
// الطلب المقبول → "تم استلام الطلب بواسطة المندوب" (received_by_shipping) → "تم التوصيل" (delivered).
// التاجر/موظفه يضغطهم بنفسه (مسموح بقواعد Firestore لتاجر ownDelivery فقط وبدون مندوب منصة).
function renderOwnDeliveryOrders(m) {
  const mine = data.orders.filter(o => o.merchantId === m.id && o.status === 'accepted' && !o.cancelled && o.deliveryAgentId == null && (!o.cancelStage || o.cancelStage === 'none'));
  const toReceive = mine.filter(o => o.deliveryStatus === 'none').slice().reverse();
  const toDeliver = mine.filter(o => o.deliveryStatus === 'received_by_shipping').slice().reverse();
  if (toReceive.length === 0 && toDeliver.length === 0) return '<div class="empty">ما فيه طلبات مقبولة بانتظار التوصيل حالياً</div>';
  const card = (g, step) => {
    const items = g.orders;
    const first = items[0];
    const itemsHtml = items.map(o => `
      <div class="invoice-line">
        <span>${esc(o.productName)}${o.size ? ' — مقاس ' + esc(o.size) : ''}${o.color ? ' — ' + esc(o.color) : ''} — ${fmtNum(o.price)} د</span>
      </div>`).join('');
    const btn = step === 'receive'
      ? `<button class="btn small" onclick="markOwnDeliveryStep(${g.groupId}, 'none', 'received_by_shipping', this)">تم استلام الطلب بواسطة المندوب</button>`
      : `<button class="btn small" onclick="markOwnDeliveryStep(${g.groupId}, 'received_by_shipping', 'delivered', this)">تم التوصيل</button>`;
    const waiting = first.returnStage === 'requested';
    return `
    <div class="list-item" style="align-items:flex-start; flex-direction:column; gap:8px;">
      <div style="width:100%;">
        <b>فاتورة الزبون${items.length > 1 ? ' — ' + items.length + ' قطع' : ''}</b>
        <span class="badge pending" style="margin-right:6px;">${step === 'receive' ? 'بانتظار استلام المندوب' : 'تم استلام الطلب بواسطة المندوب'}</span>
        <div style="color:var(--text-mute); font-size:11px; margin-top:2px;">${orderDateTimeLabel(first.date)}</div>
        ${orderCustomerLine(first)}
        <div style="margin-top:6px;">${itemsHtml}</div>
        ${items.map(o => orderFinanceLine(o)).join('')}
      </div>
      <div style="display:flex; align-items:center; gap:8px; width:100%; justify-content:flex-end; flex-wrap:wrap;">
        ${waiting ? '<span class="badge pending">الزبون رفض الاستلام — بانتظار موافقة الإدارة على الإرجاع</span>' : btn}
        ${step === 'deliver' && !waiting ? `<button class="btn danger small" onclick="requestRefusedReturn(${g.groupId})">الزبون رفض الاستلام</button>` : ''}
        ${step === 'receive' ? `<button class="btn danger small" onclick="openCancelReasonModal(${g.groupId}, 'merchant', ${jsAttr(m.shop || '')})">إلغاء الطلب</button>` : ''}
      </div>
    </div>`;
  };
  let html = '';
  if (toReceive.length) html += `<div class="subtitle" style="margin:4px 0;">بانتظار استلام المندوب</div>` + groupOrders(toReceive).map(g => card(g, 'receive')).join('');
  if (toDeliver.length) html += `<div class="subtitle" style="margin:10px 0 4px;">مع المندوب — بانتظار التوصيل</div>` + groupOrders(toDeliver).map(g => card(g, 'deliver')).join('');
  return html;
}

async function markOwnDeliveryStep(groupId, fromStatus, toStatus, btn) {
  const items = data.orders.filter(o => (o.orderGroupId || o.id) === groupId && o.status === 'accepted' && !o.cancelled && o.deliveryAgentId == null && o.deliveryStatus === fromStatus && o.returnStage !== 'requested');
  if (items.length === 0) { showToast('هذي الفاتورة تغيّرت حالتها — جاري تحديث الشاشة'); renderAll(); return; }
  const m = data.merchants.find(x => x.id === items[0].merchantId);
  if (!m || !m.ownDelivery) { showToast('هذا الإجراء لتوصيل المحل الخاص فقط'); return; }
  const oldLabel = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = 'جاري الحفظ…'; }
  items.forEach(o => { o.deliveryStatus = toStatus; });
  saveData();
  let ok = true;
  if (window.authApi) {
    try { await Promise.all(items.map(o => window.authApi.saveDoc('orders', String(o.id), orderPayloadForWrite(o)))); }
    catch (e) { console.error('markOwnDeliveryStep: order write failed', e); ok = false; }
  }
  if (!ok) {
    items.forEach(o => { o.deliveryStatus = fromStatus; });
    showToast('فشل حفظ الحالة — تأكد من الاتصال بالإنترنت وحاول مرة ثانية');
    if (btn) { btn.disabled = false; btn.textContent = oldLabel; }
    renderAll();
    return;
  }
  logAudit(toStatus === 'delivered' ? 'توصيل خاص — تم التوصيل' : 'توصيل خاص — استلام المندوب', `${m.shop || ''} — ${items.length} قطعة`);
  showToast(toStatus === 'delivered' ? 'تم تسجيل الفاتورة كمُوصّلة' : 'تم تسجيل استلام الطلب بواسطة المندوب');
  renderAll();
}

// توصيل المحل: الزبون رفض الاستلام. التاجر يطلب الإرجاع فقط، والأدمن يوافق (وقتها يصير
// الطلب مرجّع ويرجع المخزون). الحالة تبقى received_by_shipping لحد قرار الأدمن.
function refusedReturnItems(groupId, stageOk) {
  return data.orders.filter(o => (o.orderGroupId || o.id) === groupId && o.status === 'accepted' && !o.cancelled
    && o.deliveryStatus === 'received_by_shipping' && stageOk(o.returnStage));
}
async function saveReturnChange(items, changes, doneMsg) {
  const before = items.map(o => ({ returnStage: o.returnStage, returnReason: o.returnReason, deliveryStatus: o.deliveryStatus }));
  items.forEach(o => Object.assign(o, changes));
  try {
    if (window.authApi) await Promise.all(items.map(o => window.authApi.saveDoc('orders', String(o.id), orderPayloadForWrite(o))));
  } catch (e) {
    console.error('saveReturnChange: order write failed', e);
    items.forEach((o, i) => { Object.assign(o, before[i]); if (before[i].returnStage === undefined) delete o.returnStage; });
    showToast('فشل الحفظ — تأكد من الاتصال بالإنترنت وحاول مرة ثانية');
    renderAll();
    return false;
  }
  showToast(doneMsg);
  renderAll();
  return true;
}
function requestRefusedReturn(groupId) {
  openConfirmModal('الزبون رفض الاستلام', 'راح ينرسل طلب إرجاع للإدارة ويا بيانات الزبون. متأكد؟', () => {
    const items = refusedReturnItems(groupId, s => s !== 'requested');
    if (items.length) saveReturnChange(items, { returnStage: 'requested', returnReason: 'الزبون رفض الاستلام' }, 'تم إرسال طلب الإرجاع للإدارة');
  });
}
function approveRefusedReturn(groupId) {
  if (currentRole !== 'admin') return;
  openConfirmModal('الموافقة على الإرجاع', 'راح يصير الطلب مرجّع ويرجع العدد لمخزون التاجر. متأكد؟', async () => {
    const items = refusedReturnItems(groupId, s => s === 'requested');
    if (!items.length) return;
    if (!await saveReturnChange(items, { returnStage: 'approved', deliveryStatus: 'returned' }, 'تم تسجيل الطلب مرجّع ورجع للمخزون')) return;
    items.forEach(o => {
      const m = data.merchants.find(x => x.id === o.merchantId);
      const p = m && m.products.find(x => x.id === o.productId);
      if (p) restoreVariantStock(p, o.size, o.color);
    });
    saveData();
    logAudit('موافقة على إرجاع (الزبون رفض الاستلام)', `${items.length} قطعة`);
    renderAll();
  });
}
function rejectRefusedReturn(groupId) {
  const items = refusedReturnItems(groupId, s => s === 'requested');
  if (items.length) saveReturnChange(items, { returnStage: 'denied', returnReason: '' }, 'تم رفض طلب الإرجاع — الطلب رجع للتاجر');
}

// Finds which delivery agent (an 'employees' record with ownerType 'delivery_agent') is
// responsible for a given merchant, if any. A merchant can only ever be assigned to ONE
// active agent at a time (see submitAgentModal — assigning a merchant to a new agent
// silently un-assigns it from any other agent first, to avoid a shop's orders splitting
// between two people). Returns null if the merchant has no agent yet — in that case the
// order simply falls into the admin's own generic shipping queue, exactly like before this
// feature existed, so nothing breaks for platforms that don't use agents at all.
function deliveryAgentForMerchant(merchantId) {
  return data.employees.find(e => e.ownerType === 'delivery_agent' && e.status === 'active' && e.merchantIds.includes(merchantId)) || null;
}

async function handOverInvoiceToShipping(groupId, btn) {
  const items = data.orders.filter(o => (o.orderGroupId || o.id) === groupId && o.status === 'accepted' && !o.cancelled && o.deliveryStatus === 'none');
  if (items.length === 0) {
    // هذا سابقاً كان يرجع بصمت بدون أي رسالة، فيبين إن الزر "ما يشتغل". لو صار هذا،
    // فعلياً يعني إن حالة الطلب تغيّرت (من مكان ثاني) بين ما انعرضت الفاتورة وبين وقت
    // الضغط على الزر — نطلب تحديث بدل ما نسكت.
    console.warn('handOverInvoiceToShipping: no matching items for groupId', groupId);
    showToast('هذي الفاتورة تغيّرت حالتها — جاري تحديث الشاشة');
    renderAll();
    return;
  }
  // يمنع دبل-كليك أو ضغطة ثانية أثناء ما الحفظ الأول لسا شغال.
  if (btn) { btn.disabled = true; btn.textContent = 'جاري التسليم…'; }
  // توجيه تلقائي لمندوب التوصيل المسؤول عن هذا المحل (لو موجود). نأخذ لقطة (snapshot) من
  // أجرة المندوب ونوع/قيمة عمولة المنصة وقت التسليم بالضبط — عشان لو الأدمن غيّر أجرة
  // المندوب أو عمولته بعدين، ما ينقلب حساب فواتير قديمة انسلمت أصلاً بسعر مختلف.
  const agent = items[0] ? deliveryAgentForMerchant(items[0].merchantId) : null;
  items.forEach(o => {
    o.deliveryStatus = 'with_shipping';
    o.deliveryAgentId = agent ? agent.id : null;
    o.deliveryAssignedAt = new Date().toISOString(); // متى انسلمت الفاتورة فعلياً — يُستخدم لتنبيه "تأخر بعهدة المندوب"
    // أجرة المندوب هنا مش رقم ثابت دايماً — تعتمد على محافظة/منطقة الزبون والسرعة المختارة
    // (شوف agentDeliveryQuote بـ 03-storage-firebase.js وقائمة deliveryZones تاع المندوب).
    o.agentFeeSnapshot = agent ? agentDeliveryQuote(agent, o.governorate, o.area, o.shippingSpeed).fee : 0;
    o.agentCommissionTypeSnapshot = agent ? agent.commissionType : 'fixed';
    o.agentCommissionValueSnapshot = agent ? agent.commissionValue : 0;
    o.returnReason = o.returnReason || '';
  });
  saveData(); // يتكفل بمزامنة باقي البيانات (best-effort زي دايماً)
  // نتأكد فعلياً من نجاح حفظ هالفاتورة بالذات — saveData() لحالها تكتب الطلبات
  // "fire-and-forget" وترجع true حتى لو الكتابة فشلت، فما تصلح للتحقق من هذا الإجراء.
  let ok = true;
  if (window.authApi) {
    try {
      await Promise.all(items.map(o => window.authApi.saveDoc('orders', String(o.id), orderPayloadForWrite(o))));
    } catch (e) {
      console.error('handOverInvoiceToShipping: order write failed', e);
      ok = false;
    }
  }
  if (!ok) {
    // نرجّع الحالة المحلية زي ما كانت عشان الشاشة تطابق الحقيقة، ونعطي رسالة واضحة
    // بدل ما نخلي المستخدم يظن إن الزر "توقف" بدون أي سبب.
    items.forEach(o => { o.deliveryStatus = 'none'; o.deliveryAgentId = null; });
    showToast('فشل حفظ التسليم — تأكد من الاتصال بالإنترنت وحاول مرة ثانية');
    if (btn) { btn.disabled = false; btn.textContent = 'تم التجهيز — تسليم للتوصيل'; }
    renderAll();
    return;
  }
  // تنبيه بصري بس (ما يوقف التسليم) لو منطقة/محافظة أول قطعة بالفاتورة غير مسعّرة أصلاً عند
  // هذا المندوب — يعني الأدمن ما حدد له سعر توصيل لهذا المكان، فالأجرة المحفوظة راحت 0.
  const notCovered = agent && items[0] && !agentCoversLocation(agent, items[0].governorate, items[0].area);
  showToast(agent
    ? `تم تسليم الفاتورة كاملة (${items.length} قطعة) لمندوب التوصيل: ${agent.name}${notCovered ? ' — تنبيه: هذا المندوب ما عنده سعر محدد لمنطقة الزبون، الأجرة انحفظت 0' : ''}`
    : `تم تسليم الفاتورة كاملة (${items.length} قطعة) للتوصيل — بانتظار تأكيد الأدمن`);
  renderAll();
}

// Groups orders into "invoices" — every order created together from one cart checkout
// shares an orderGroupId and should be shown/actioned as a single invoice; legacy/older
// single-item orders (no orderGroupId) fall back to being their own one-item invoice.
function groupOrders(orders) {
  const groups = {};
  const list = [];
  orders.forEach(o => {
    const key = o.orderGroupId || o.id;
    if (!groups[key]) { groups[key] = { groupId: key, orders: [] }; list.push(groups[key]); }
    groups[key].orders.push(o);
  });
  return list;
}

function renderPendingOrders(m) {
  // Same exclusion as renderReadyForShipping — an order mid-cancellation-review is
  // handled from the "طلبات إلغاء من الزبائن" card, not accepted/rejected here.
  const pending = data.orders.filter(o => o.merchantId === m.id && o.status === 'pending' && !o.cancelled && (!o.cancelStage || o.cancelStage === 'none')).slice().reverse();
  if (pending.length === 0) return '<div class="empty">ما فيه طلبات جديدة حالياً</div>';
  const groups = groupOrders(pending);
  return groups.map(g => {
    const items = g.orders;
    const first = items[0];
    const subtotal = items.reduce((s, o) => s + o.price, 0);
    const serviceFee = items.reduce((s, o) => s + (o.feeFromCustomer || 0), 0);
    const shipping = items.reduce((s, o) => s + (o.shippingFee || 0), 0);
    const customerTotal = subtotal + serviceFee + shipping;
    const feeFromMerchant = items.reduce((s, o) => s + (o.feeFromMerchant || 0), 0);
    const itemDeduction = items.reduce((s, o) => s + (o.itemDeduction || 0), 0);
    const platformCommission = feeFromMerchant + itemDeduction;
    const netPayout = subtotal - platformCommission;
    const hasPendingRemoval = items.some(o => o.removalStatus === 'requested');

    const itemsHtml = items.map(o => `
      <div class="invoice-line">
        <span>${esc(o.productName)}${o.size ? ' — مقاس ' + esc(o.size) : ''}${o.color ? ' — ' + esc(o.color) : ''} — ${fmtNum(o.price)} د
          ${o.removalStatus === 'requested' ? ' <span class="badge pending">بانتظار موافقة الأدمن على الحذف</span>' : ''}
          ${o.removalStatus === 'denied' ? ' <span class="badge rejected">الأدمن رفض حذفها</span>' : ''}
        </span>
        ${(!o.removalStatus || o.removalStatus === 'denied') ? `<button class="btn secondary small" onclick="requestOrderRemoval(${o.id})">غير متوفرة</button>` : ''}
      </div>
    `).join('');

    return `
    <div class="list-item" style="align-items:flex-start; flex-direction:column; gap:8px;">
      <div style="width:100%;">
        <b>فاتورة الزبون${items.length > 1 ? ' — ' + items.length + ' قطع' : ''}</b>
        <div style="color:var(--text-mute); font-size:11px; margin-top:2px;">${orderDateTimeLabel(first.date)}</div>
        ${orderCustomerLine(first)}
        ${items.some(o => (o.integrityFlags || []).length) ? `<div style="font-size:12px; color:#B91C1C; background:#FEF2F2; padding:8px; border-radius:8px; margin-top:6px;"><b>⚠️ راجع هذا الطلب قبل القبول:</b><br>${[...new Set(items.flatMap(o => o.integrityFlags || []))].map(esc).join('<br>')}</div>` : ''}
        <div style="margin-top:6px;">${itemsHtml}</div>
        <div style="font-size:11px; color:#64748B; margin-top:6px; border-top:1px dashed #EEE; padding-top:6px;">
          إجمالي الفاتورة: ${fmtNum(subtotal)} د قطع${serviceFee ? ' + ' + fmtNum(serviceFee) + ' د رسوم خدمة' : ''}${shipping ? ' + ' + fmtNum(shipping) + ' د توصيل' : ''} = <b>${fmtNum(customerTotal)} د</b>
        </div>
        <div style="font-size:11px; color:var(--accent-dark); margin-top:3px; border-top:1px dashed #EEE; padding-top:6px;">
          عمولة المنصة المستقطعة منك بهذي الفاتورة: <b>${fmtNum(platformCommission)} د</b>${feeFromMerchant ? ' (رسم منصة ' + fmtNum(feeFromMerchant) + ' د' : ''}${itemDeduction ? (feeFromMerchant ? ' + ' : ' (') + 'استقطاع قطع ' + fmtNum(itemDeduction) + ' د' : ''}${(feeFromMerchant || itemDeduction) ? ')' : ''}
          — صافيك المتوقع لو انقبلت الفاتورة: <b>${fmtNum(netPayout)} د</b>
        </div>
      </div>
      <div style="display:flex; align-items:center; gap:8px; width:100%; justify-content:flex-end; flex-wrap:wrap;">
        ${hasPendingRemoval ? `<span style="font-size:11px; color:var(--warn);">بانتظار رد الأدمن على طلب حذف قطعة قبل ما تكدر تقبل الفاتورة</span>` : ''}
        <button class="btn small" ${hasPendingRemoval ? 'disabled style="opacity:.5;"' : ''} onclick="acceptInvoice(${g.groupId})">قبول الفاتورة</button>
        <button class="btn danger small" onclick="rejectInvoice(${g.groupId})">رفض الفاتورة</button>
      </div>
    </div>`;
  }).join('');
}

function acceptInvoice(groupId) {
  const items = data.orders.filter(o => (o.orderGroupId || o.id) === groupId && o.status === 'pending' && !o.cancelled);
  if (items.length === 0) return;
  if (items.some(o => o.removalStatus === 'requested')) {
    showToast('لازم تنتظر رد الأدمن على طلب حذف القطعة قبل قبول الفاتورة');
    return;
  }
  const m = data.merchants.find(x => x.id === items[0].merchantId);
  items.forEach(o => {
    o.status = 'accepted';
    // [أمان] لا يُحتسب رصيد ولا عدد مبيعات عند القبول. الاحتساب يصير سيرفرياً (syncMerchantBalance)
    // فقط عند التسليم الفعلي (deliveryStatus == 'delivered')، بعد ما يسجّله الأدمن أو المندوب.
    // السبب: سعر الطلب يُكتب من متصفح الزائر، فلو انحسب الرصيد عند القبول كان يكفي تاجر ينشئ
    // طلباً وهمياً بسعر كبير ويقبله.
    // This is the real, authoritative stock deduction — deliberately placed here instead of at
    // guest checkout time (see the comment in submitCheckout/newOrders.push above). This code
    // runs inside the merchant's own logged-in session, which does have permission to write to
    // their own document, so this write actually reaches Firestore (unlike a guest's attempt).
    const p = o.productId ? m.products.find(x => x.id === o.productId) : null;
    if (p) deductVariantStock(p, o.size, o.color);
  });
  // The coupon was used once per checkout (this whole invoice), not once per unit sold, so this
  // increments usedCount a single time here — outside the items.forEach above — even though the
  // invoice may bundle several units that each repeat the same couponCode field.
  const couponCode = items[0].couponCode;
  if (couponCode) {
    const coupon = m.coupons.find(c => c.code === couponCode);
    if (coupon) coupon.usedCount = (coupon.usedCount || 0) + 1;
  }
  saveData();
  showToast('تم قبول الفاتورة');
  renderAll();
}

function rejectInvoice(groupId) {
  const items = data.orders.filter(o => (o.orderGroupId || o.id) === groupId && o.status === 'pending' && !o.cancelled);
  if (items.length === 0) return;
  items.forEach(o => {
    o.status = 'rejected';
    // No restoreVariantStock() call here — a 'pending' invoice never had its stock deducted
    // in the first place (that only happens in acceptInvoice() now), so there's nothing to
    // give back. Restoring here would have incorrectly added stock that was never removed.
  });
  saveData();
  showToast('تم رفض الفاتورة');
  renderAll();
}

// Undoes the stock/balance side-effects of a single order when it's cancelled, no matter
// which of the (several) cancellation paths triggered it — admin/merchant instant cancel
// with a reason (confirmCancelOrderGroup) or a customer-initiated cancellation once it's
// fully approved (finalizeCustomerCancel). Both things this undoes were only ever applied in
// acceptInvoice() (stock deduction, balance credit, salesCount bump) — a still-'pending' order
// never had any of them applied yet (deduction now happens at acceptance, not at checkout —
// see the comment where newOrders are built), so there's nothing to reverse for those; only
// an order that had actually reached 'accepted' needs undoing here.
// Must be called BEFORE the caller flips o.cancelled — it doesn't check o.cancelled itself,
// so calling it twice on the same order would double-refund/double-restock.
function reverseOrderEffectsOnCancel(o) {
  const m = data.merchants.find(x => x.id === o.merchantId);
  if (!m) return;
  if (o.status === 'accepted' && o.returnStage !== 'approved') {
    const p = o.productId ? m.products.find(x => x.id === o.productId) : null;
    if (p) restoreVariantStock(p, o.size, o.color);
    // الرصيد وعدد المبيعات لا يُعدَّلان هنا: syncMerchantBalance (سيرفر) يعكسهما تلقائياً لو كان
    // الطلب مُسلَّماً وصار ملغياً — وتعديله محلياً كان سيُظهر رقماً مختلفاً عن الحقيقي.
  }
}

// Merchant flags a single piece inside a pending invoice as unavailable — it doesn't get removed
// right away, it just waits in the admin's queue until the admin approves or denies the removal.
function requestOrderRemoval(orderId) {
  const o = data.orders.find(x => x.id === orderId);
  if (!o || o.status !== 'pending') return;
  o.removalStatus = 'requested';
  saveData();
  showToast('تم إرسال طلب حذف القطعة للأدمن — بانتظار موافقته');
  renderAll();
}

// Admin approves removing a flagged piece from its invoice: the order itself is marked "removed"
// (so it drops out of the merchant's pending invoice) and its stock is restored.
function approveOrderRemoval(orderId) {
  const o = data.orders.find(x => x.id === orderId);
  if (!o || o.removalStatus !== 'requested') return;
  o.status = 'removed';
  o.removalStatus = 'approved';
  // No restoreVariantStock() call here — requestOrderRemoval() only allows flagging a still-
  // 'pending' order (checked there), and pending orders never had stock deducted (that now
  // only happens in acceptInvoice()), so there's nothing to give back.
  saveData();
  showToast('تمت الموافقة على حذف القطعة من فاتورة الزبون');
  renderAll();
}

// Admin denies the removal: the piece goes back into its invoice, unchanged, for the merchant to
// accept or reject along with the rest.
function denyOrderRemoval(orderId) {
  const o = data.orders.find(x => x.id === orderId);
  if (!o || o.removalStatus !== 'requested') return;
  o.removalStatus = 'denied';
  saveData();
  showToast('تم رفض طلب الحذف — القطعة رجعت للفاتورة');
  renderAll();
}

// Was hard-capped at the latest 15 orders with no way to see anything older — a merchant
// with more history than that could simply never look further back. Now paginated (15 per
// page, newest first) with a page state kept per-merchant so switching tabs/re-rendering
// elsewhere doesn't reset which page they were on.
let merchantOrdersPage = {};
const MERCHANT_ORDERS_PAGE_SIZE = 15;
// Free-text filter for the merchant's own "سجل الطلبات (الكل)" list — matches on order
// number (groupId), product name, or customer phone/name. Purely client-side: myOrders is
// already this merchant's own data (scoped by firestore.rules), so no extra read is needed.
let merchantOrdersSearch = {};
function onMerchantOrdersSearchInput(merchantId) {
  const input = document.getElementById(`merchant-orders-search-${merchantId}`);
  merchantOrdersSearch[merchantId] = input ? input.value : '';
  merchantOrdersPage[merchantId] = 1; // a new search always starts back on page 1
  const el = document.getElementById(`merchant-orders-${merchantId}`);
  const m = data.merchants.find(x => x.id === merchantId);
  if (el && m) el.innerHTML = renderMerchantOrders(m);
}
function changeMerchantOrdersPage(merchantId, page) {
  merchantOrdersPage[merchantId] = page;
  const el = document.getElementById(`merchant-orders-${merchantId}`);
  const m = data.merchants.find(x => x.id === merchantId);
  if (el && m) el.innerHTML = renderMerchantOrders(m);
}
function renderMerchantOrders(m) {
  let myOrders = data.orders.filter(o => o.merchantId === m.id).slice().reverse();
  if (myOrders.length === 0) return '<div class="empty">ما فيه طلبات بعد</div>';

  const q = (merchantOrdersSearch[m.id] || '').trim();
  if (q) {
    const qDigits = q.replace(/[^0-9]/g, '');
    const qLower = q.toLowerCase();
    myOrders = myOrders.filter(o =>
      (qDigits && String(o.orderGroupId || o.id).includes(qDigits)) ||
      (o.productName || '').toLowerCase().includes(qLower) ||
      (o.customerName || '').toLowerCase().includes(qLower) ||
      (o.customerPhone || '').includes(qDigits || qLower)
    );
    if (myOrders.length === 0) return '<div class="empty">ما فيه طلبات مطابقة لبحثك</div>';
  }

  const totalPages = Math.max(1, Math.ceil(myOrders.length / MERCHANT_ORDERS_PAGE_SIZE));
  let page = merchantOrdersPage[m.id] || 1;
  if (page > totalPages) page = totalPages;
  if (page < 1) page = 1;
  merchantOrdersPage[m.id] = page;

  const start = (page - 1) * MERCHANT_ORDERS_PAGE_SIZE;
  const pageOrders = myOrders.slice(start, start + MERCHANT_ORDERS_PAGE_SIZE);

  const rows = pageOrders.map(o => {
    const dateLabel = orderDateTimeLabel(o.date);
    return `<div class="list-item" style="align-items:flex-start;">
      <span>${esc(o.productName)}${o.size ? ' — مقاس ' + esc(o.size) : ''}${o.color ? ' — ' + esc(o.color) : ''} — ${fmtNum(o.price)} د${orderCustomerLine(o)}${orderFinanceLine(o)}${cancelReasonLine(o)}${returnReasonLine(o)}<br>
      <span style="color:var(--text-mute); font-size:11px;">${dateLabel} — رقم الطلب #${o.orderGroupId || o.id}</span></span>
      <span>${o.cancelled ? '<span class="badge rejected">ملغي</span>' : `<span class="badge ${o.status}">${orderStatusLabel(o.status)}</span> ${o.deliveryStatus && o.deliveryStatus !== 'none' ? `<span class="badge ${deliveryStatusBadgeClass(o.deliveryStatus)}">${deliveryStatusLabel(o.deliveryStatus, o)}</span>` : ''}`}</span>
    </div>`;
  }).join('');

  const pager = totalPages > 1 ? `
    <div style="display:flex; align-items:center; justify-content:center; gap:10px; margin-top:12px;">
      <button class="btn secondary small" ${page <= 1 ? 'disabled' : ''} onclick="changeMerchantOrdersPage(${m.id}, ${page - 1})">‹ السابق</button>
      <span style="font-size:11.5px; color:var(--text-mute);">صفحة ${page} من ${totalPages} (${myOrders.length} طلب)</span>
      <button class="btn secondary small" ${page >= totalPages ? 'disabled' : ''} onclick="changeMerchantOrdersPage(${m.id}, ${page + 1})">التالي ›</button>
    </div>` : `<div style="text-align:center; font-size:11px; color:var(--text-mute); margin-top:8px;">${myOrders.length} طلب</div>`;

  return rows + pager;
}

async function addProduct(merchantId) { return oneProductUpload(() => addProductNow(merchantId)); }
async function addProductNow(merchantId) {
  let m = data.merchants.find(x => x.id === merchantId);
  const nameInput = document.getElementById(`p-name-${merchantId}`);
  const priceInput = document.getElementById(`p-price-${merchantId}`);
  const descInput = document.getElementById(`p-desc-${merchantId}`);
  const stockInput = document.getElementById(`p-stock-${merchantId}`);
  const categorySelect = document.getElementById(`p-category-${merchantId}`);
  const imageInput = document.getElementById(`p-image-${merchantId}`);
  const name = nameInput.value.trim();
  const price = parseFloat(priceInput.value);
  const description = descInput.value.trim();
  const oldPriceInput = document.getElementById(`p-oldprice-${merchantId}`);
  const oldPrice = parseFloat(oldPriceInput.value) || null;
  const colors = JSON.parse(JSON.stringify(draftProductColors[merchantId] || []));
  // Sizes live inside each color; the top-level size list is only for products with no colors.
  const sizes = colors.length ? [] : (draftProductSizes[merchantId] || []).slice();
  const stockRaw = stockInput.value.trim();
  const stock = stockRaw === '' ? null : (parseInt(stockRaw) || 0);
  const categoryId = categorySelect && categorySelect.value ? parseInt(categorySelect.value) : null;
  if (!name || !price || price <= 0) { showToast('عبي اسم المنتج والسعر (لازم يكون رقم أكبر من صفر)'); return; }

  if (oldPrice && oldPrice <= price) { showToast('السعر السابق لازم يكون أكبر من الحالي'); return; }

  // Multiple photos per product — capped at MAX_PRODUCT_IMAGES so one product can't blow up
  // the merchant's whole document (all of a merchant's products live in one Firestore doc,
  // which has a hard 1MB size limit shared across everything else on their storefront).
  const images = [];
  if (imageInput.files && imageInput.files.length) {
    const files = Array.from(imageInput.files).slice(0, MAX_PRODUCT_IMAGES);
    if (imageInput.files.length > MAX_PRODUCT_IMAGES) showToast(`تم اعتماد أول ${MAX_PRODUCT_IMAGES} صور بس`);
    const kept = [];
    for (const [i, file] of files.entries()) {
      try { images.push(await storeImage(await resizeImageFile(file, 500, 0.75))); kept.push(i); }
      catch (e) { /* skip this one, keep the rest */ }
    }
    // A skipped photo shifts the ones after it.
    colors.forEach(c => {
      const k = kept.indexOf(c.imageIndex);
      if (k < 0) delete c.imageIndex; else c.imageIndex = k;
    });
  }

  // Data may have been reloaded while we waited; add to the current merchant object.
  m = data.merchants.find(x => x.id === merchantId);
  if (!m) return;
  m.products.push({id: genId(), name, price, oldPrice, image: images[0] || null, images, description, sizes, colors, stock, categoryId});
  const saved = await saveData();
  nameInput.value = ''; priceInput.value = ''; oldPriceInput.value = ''; descInput.value = ''; stockInput.value = ''; imageInput.value = '';
  draftProductSizes[merchantId] = [];
  draftProductColors[merchantId] = [];
  if (categorySelect) categorySelect.value = '';
  renderMerchantPanel();
  if (saved) showToast('تمت إضافة المنتج');
}

// ---------- BULK PRODUCT IMPORT (Excel/CSV) ----------
// Downloads a ready-made template so the merchant fills in a familiar spreadsheet instead of
// guessing column names — one example row shows the expected format for sizes/colors.
function downloadProductImportTemplate() {
  if (typeof XLSX === 'undefined') { showToast('تعذر تحميل مكتبة الإكسل — تأكد من اتصالك بالإنترنت'); return; }
  const headers = ['اسم المنتج', 'السعر', 'الوصف', 'الكمية', 'القسم', 'المقاسات', 'الألوان'];
  const example = [
    'قميص قطن أبيض', 15000, 'قماش قطن 100%، صناعة تركية', '', 'ملابس', 'M:5, L:3, XL:2', 'أبيض:6, أسود:4'
  ];
  const note = ['', '', '', '', '', '', ''];
  const ws = XLSX.utils.aoa_to_sheet([headers, example, note]);
  ws['!cols'] = [{ wch: 22 }, { wch: 10 }, { wch: 30 }, { wch: 10 }, { wch: 14 }, { wch: 24 }, { wch: 24 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'منتجات');
  XLSX.writeFile(wb, 'قالب-استيراد-منتجات.xlsx');
}

// Parses a comma-separated "label:qty, label:qty" cell (used for both المقاسات and الألوان)
// into the same {value/name, stock} shape the manual add-product chips already use elsewhere.
function parseImportVariantList(str, kind) {
  if (!str || typeof str !== 'string') return [];
  return str.split(',').map(part => part.trim()).filter(Boolean).map(part => {
    const [label, qty] = part.split(':').map(s => (s || '').trim());
    const stock = (qty !== undefined && qty !== '') ? (parseInt(qty) || 0) : null;
    return kind === 'size' ? { value: label, stock } : { name: label, hex: '#10B981', stock };
  }).filter(v => (kind === 'size' ? v.value : v.name));
}

// Normalizes a product name for duplicate comparison: trims edge whitespace, collapses
// repeated internal spaces to one, and lowercases (matters for Latin-script names —
// Arabic has no case, so this is a no-op there, but it's harmless either way).
function normalizeProductNameForDupeCheck(name) {
  return String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

// Last import's per-row report, kept keyed by merchant id (not just a local variable) so it
// survives the renderMerchantPanel() re-render that importProductsFromFile() triggers right
// after a successful import — that re-render rebuilds this whole card's HTML from scratch,
// which would otherwise wipe out a results box filled in directly via .innerHTML.
const lastImportReports = {};
function renderImportResultsBox(merchantId) {
  const report = lastImportReports[merchantId];
  if (!report) return `<div id="p-import-results-${merchantId}"></div>`;
  const skippedList = report.skippedDetails.length ? `
    <div style="margin-top:10px; max-height:220px; overflow-y:auto; border:1px solid var(--border); border-radius:8px; padding:8px;">
      ${report.skippedDetails.map(d => `
        <div style="font-size:12px; padding:4px 0; border-bottom:1px solid var(--border);">
          <b>صف ${d.row}</b> — ${esc(d.name)} — <span style="color:var(--warn);">${esc(d.reason)}</span>
        </div>
      `).join('')}
    </div>` : '';
  return `
    <div id="p-import-results-${merchantId}">
      <div class="subtitle" style="margin-top:10px;">
        آخر استيراد — انضاف: ${report.added} منتج${report.skippedDetails.length ? ` &nbsp;|&nbsp; تم تجاوز: ${report.skippedDetails.length} صف` : ''}
      </div>
      ${skippedList}
    </div>
  `;
}

async function importProductsFromFile(merchantId) {
  const m = data.merchants.find(x => x.id === merchantId);
  if (!m) return;
  const input = document.getElementById(`p-import-file-${merchantId}`);
  if (!input || !input.files || !input.files[0]) { showToast('اختر ملف Excel أو CSV أولاً'); return; }
  if (typeof XLSX === 'undefined') { showToast('تعذر تحميل مكتبة قراءة الإكسل — تأكد من اتصالك بالإنترنت'); return; }

  let rows;
  try {
    const buf = await input.files[0].arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
  } catch (e) {
    console.error('Product import parse failed:', e);
    showToast('تعذر قراءة الملف — تأكد إنه ملف Excel أو CSV صحيح وبنفس شكل القالب');
    return;
  }
  if (!rows || rows.length === 0) { showToast('الملف فاضي، ما فيه صفوف بيانات'); return; }

  // Names already in the merchant's catalog before this import started, plus every name
  // accepted so far *during* this same import — both checked so a row can be rejected either
  // for duplicating an existing product or for duplicating an earlier row in the same file
  // (e.g. the merchant pasted the same product twice by mistake).
  const existingNames = new Set(m.products.map(p => normalizeProductNameForDupeCheck(p.name)));

  let added = 0;
  // One entry per skipped row, each with the spreadsheet row number (header = row 1, so the
  // first data row is row 2 — matches what the merchant sees if they open the file) and the
  // specific reason, instead of a single opaque total count.
  const skippedDetails = [];
  rows.forEach((row, idx) => {
    const sheetRow = idx + 2;
    const name = String(row['اسم المنتج'] || '').trim();
    const price = parseFloat(row['السعر']);
    if (!name) { skippedDetails.push({ row: sheetRow, name: name || '(بدون اسم)', reason: 'اسم المنتج فاضي' }); return; }
    // price <= 0 catches negatives too — a plain `!price` check lets negative numbers through
    // silently (they're JS-truthy), which would have let a bad/garbled spreadsheet cell
    // create a product with a negative price nobody would notice until a customer bought it.
    if (!price || isNaN(price) || price <= 0) { skippedDetails.push({ row: sheetRow, name, reason: 'السعر فاضي أو غير صحيح' }); return; }
    const normalized = normalizeProductNameForDupeCheck(name);
    if (existingNames.has(normalized)) { skippedDetails.push({ row: sheetRow, name, reason: 'اسم مكرر — موجود مسبقاً بمنتجاتك أو بصف سابق بنفس الملف' }); return; }
    const description = String(row['الوصف'] || '').trim();
    const stockRaw = row['الكمية'];
    const stock = (stockRaw === '' || stockRaw === undefined || stockRaw === null) ? null : (parseInt(stockRaw) || 0);
    const categoryName = String(row['القسم'] || '').trim();
    const category = categoryName ? m.categories.find(c => c.name.trim() === categoryName) : null;
    const sizes = parseImportVariantList(row['المقاسات'], 'size');
    const colors = parseImportVariantList(row['الألوان'], 'color');
    m.products.push({
      id: genId(), name, price, image: null, images: [],
      description, sizes, colors,
      stock: (sizes.length === 0 && colors.length === 0) ? stock : null,
      categoryId: category ? category.id : null
    });
    existingNames.add(normalized);
    added++;
  });

  // Stored (not written straight to the DOM) because renderMerchantPanel() below rebuilds
  // this whole card's markup from scratch right after — see renderImportResultsBox().
  lastImportReports[merchantId] = { added, skippedDetails };

  if (added === 0) {
    saveData();
    renderMerchantPanel();
    showToast('ما انضاف أي منتج — راجع تفاصيل الصفوف المتجاوزة بالأسفل');
    return;
  }
  saveData();
  input.value = '';
  renderMerchantPanel();
  showToast(`تم استيراد ${added} منتج${skippedDetails.length > 0 ? ` (تم تجاوز ${skippedDetails.length} صف — التفاصيل بالأسفل)` : ''} — تكدر تضيف الصور لكل واحد من "منتجاتي"`);
}

// ---------- ADMIN: mark prepared invoices as delivered (واصل) or not delivered (غير واصل) ----------
// Split into two tabs (توصيل سريع / توصيل بطيء) since a fast-delivery driver and a
// slow-delivery driver work off two completely separate lists in practice.
let currentShippingSpeedTab = 'fast';
function showShippingSpeedTab(id) {
  currentShippingSpeedTab = id;
  document.querySelectorAll('#shipping-speed-subnav .toggle').forEach(b => b.classList.toggle('selected', b.dataset.speedtab === id));
  renderAdminShippingControl();
}

// Whether the person looking at this screen right now is allowed to see the platform's
// commission breakdown (not just the customer's full paid amount). True admin: always.
// An admin-team employee: only if they were specifically given the 'accounting' permission
// on top of 'shipping' — someone just handed the delivery list shouldn't see the platform's
// margin on every order, only the total they need to collect/hand over.
function canSeeShippingAccounting() {
  if (currentRole === 'admin') return true;
  if (currentRole === 'employee') {
    const emp = currentEmployee();
    return !!(emp && emp.ownerType === 'admin' && emp.permissions.includes('accounting'));
  }
  return false;
}

function renderAdminShippingControl() {
  const el = document.getElementById('admin-shipping-control-list');
  if (!el) return;
  document.querySelectorAll('#shipping-speed-subnav .toggle').forEach(b => b.classList.toggle('selected', b.dataset.speedtab === currentShippingSpeedTab));

  // Includes 'returned' invoices too, not just the ones still actively out for delivery.
  // BUG FIX: marking an invoice "غير واصل" (markInvoiceReturned) used to drop it out of this
  // list entirely — with no button left anywhere to do anything with it — while o.status
  // stayed 'accepted' and o.cancelled stayed false, so every accounting report kept counting
  // it as a normal successful sale forever, even though the customer never received or paid
  // for it (COD). It's kept in this same screen (rather than a separate one) so the admin
  // doesn't have to hunt for a second list to close these out.
  const readyForDelivery = data.orders
    .filter(o => (o.deliveryStatus === 'with_shipping' || o.deliveryStatus === 'received_by_shipping' || o.deliveryStatus === 'returned') && o.returnStage !== 'approved' && !o.cancelled && (o.shippingSpeed || 'fast') === currentShippingSpeedTab)
    .slice().reverse();
  if (readyForDelivery.length === 0) {
    el.innerHTML = `<div class="empty">ما فيه طلبات ${currentShippingSpeedTab === 'fast' ? 'توصيل سوبر' : 'توصيل عادي'} مجهّزة بانتظار التوصيل أو راجعة من التوصيل حالياً</div>`;
    return;
  }
  const showAccounting = canSeeShippingAccounting();
  const groups = groupOrders(readyForDelivery);
  el.innerHTML = groups.map(g => {
    const items = g.orders;
    const first = items[0];
    const m = data.merchants.find(x => x.id === first.merchantId);

    const subtotal = items.reduce((s, o) => s + o.price, 0);
    const serviceFee = items.reduce((s, o) => s + (o.feeFromCustomer || 0), 0);
    const shipping = items.reduce((s, o) => s + (o.shippingFee || 0), 0);
    const customerTotal = subtotal + serviceFee + shipping;
    const feeFromMerchant = items.reduce((s, o) => s + (o.feeFromMerchant || 0), 0);
    const itemDeduction = items.reduce((s, o) => s + (o.itemDeduction || 0), 0);
    const platformCommission = feeFromMerchant + itemDeduction;
    const netPayout = subtotal - platformCommission;

    const itemsHtml = items.map(o => `<div class="invoice-line"><span>${esc(o.productName)}${o.size ? ' — مقاس ' + esc(o.size) : ''}${o.color ? ' — ' + esc(o.color) : ''}</span></div>`).join('');

    const merchantArea = m ? [m.governorate, m.area].filter(Boolean).join(' / ') : '';
    const merchantLine = m ? `
      <div style="font-size:11.5px; color:var(--ink-2); margin-top:4px; background:#F8FAFC; border:1px solid var(--border); border-radius:8px; padding:6px 8px;">
        عنوان المحل: ${esc(merchantArea) || '—'}${m.phone ? ' — صاحب المحل: ' + esc(m.phone) : ''}
      </div>` : '';

    const isReturned = first.deliveryStatus === 'returned';

    return `
    <div class="list-item" style="align-items:flex-start; flex-direction:column; gap:8px;">
      <div style="width:100%;">
        <b>${m ? esc(m.shop) : '—'}${items.length > 1 ? ' (' + items.length + ' قطع)' : ''}</b>
        <span class="badge ${deliveryStatusBadgeClass(first.deliveryStatus)}" style="margin-right:6px;">${deliveryStatusLabel(first.deliveryStatus, first)}</span>
        ${(() => { const ag = first.deliveryAgentId != null ? data.employees.find(e => e.id === first.deliveryAgentId) : null; return ag ? `<span class="badge" style="margin-right:4px; background:#EEF2FF; color:#3730A3;">مندوب: ${esc(ag.name)}</span>` : ''; })()}
        ${isReturned ? `<div style="font-size:11px; color:#B3261E; margin-top:4px;">الشحنة رجعت — لازم تسويلها "إرجاع للتاجر" يجهزها من جديد، أو "إلغاء" لو ما راح يعاد إرسالها (يرجّع رصيد التاجر والمخزون تلقائياً).</div>${returnReasonLine(first)}` : ''}
        ${merchantLine}
        ${orderCustomerLine(first)}
        <div style="margin-top:6px;">${itemsHtml}</div>
        ${deliveryCodeBoxHtml(first, g.groupId, 'admin')}
        <div style="font-size:11px; color:#64748B; margin-top:6px; border-top:1px dashed #EEE; padding-top:6px;">
          المبلغ الكامل من الزبون: <b>${fmtNum(customerTotal)} د</b>
        </div>
        ${showAccounting ? `
        <div style="font-size:11px; color:var(--accent-dark); margin-top:3px; border-top:1px dashed #EEE; padding-top:6px;">
          عمولة المنصة: <b>${fmtNum(platformCommission)} د</b> — صافي التاجر: <b>${fmtNum(netPayout)} د</b>
        </div>` : ''}
      </div>
      <div style="display:flex; align-items:center; gap:8px; width:100%; justify-content:flex-end; flex-wrap:wrap;">
        ${(!isReturned && first.deliveryStatus === 'with_shipping') ? `<button class="btn secondary small" onclick="markInvoiceReceivedByShipping(${g.groupId})">${first.deliveryAgentId != null ? 'تم استلام الطلب بواسطة المندوب' : 'مستلم من قبل شركة الشحن'}</button>` : ''}
        ${(!isReturned && !(first.deliveryAgentId != null && first.deliveryStatus === 'with_shipping')) ? `<button class="btn small" onclick="markInvoiceDelivered(${g.groupId})">${first.deliveryAgentId != null ? 'تم التوصيل (يدوي)' : 'واصل'}</button>` : ''}
        ${!isReturned ? `<button class="btn secondary small" onclick="openReturnReasonModal(${g.groupId})">غير واصل</button>` : ''}
        <button class="btn secondary small" onclick="returnOrderGroupToMerchant(${g.groupId})">إرجاع للتاجر يجهزها من جديد</button>
        <button class="btn danger small" onclick="openCancelReasonModal(${g.groupId}, 'admin', 'الأدمن')">إلغاء</button>
      </div>
    </div>`;
  }).join('');
}

// ---------- DELIVERY CODE (كود المستلم) ----------
// For orders handled by a platform delivery agent, a 6-digit code is issued the moment the order
// is marked "تم استلام الطلب بواسطة المندوب". Only the admin and the assigned agent (and the
// agent's own staff) can see it — never the merchant. The agent/admin gives it to the driver,
// the driver gives it to the customer at handover, and the customer types it in "تتبع طلبي";
// that is what registers the order as delivered. The agent can NOT mark "delivered" by hand any
// more — only the admin can change it manually. Orders of a shop that delivers by itself
// (ownDelivery) never get a code; the shop confirms everything manually as before.
// Storage (see firestore.rules): delivery_codes/{groupId} is private (the secret itself);
// delivery_confirm/{groupId} is a public flag so the customer's page knows a code is pending.
const deliveryCodeCache = {}; // groupId -> code string, or null when no code exists yet

function genDeliveryCode() {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(100000 + (buf[0] % 900000));
}

function isAgentSideViewer() {
  if (currentRole !== 'employee') return false;
  const emp = currentEmployee();
  return !!(emp && (emp.ownerType === 'delivery_agent' || emp.ownerType === 'agent_employee'));
}

// Creates the code for an invoice if it doesn't have one yet (or fixes the stored agent if the
// admin re-routed the order). Returns the code, or null if it couldn't be created.
async function ensureDeliveryCode(groupId) {
  const items = data.orders.filter(o => (o.orderGroupId || o.id) === groupId);
  const first = items[0];
  if (!first || first.deliveryAgentId == null) return null;
  const agentId = first.deliveryAgentId;
  if (!window.authApi) { // local-fallback mode: keep it on the orders themselves
    if (!first.deliveryCode) { const c = genDeliveryCode(); items.forEach(o => { o.deliveryCode = c; }); saveData(); }
    deliveryCodeCache[groupId] = first.deliveryCode;
    return first.deliveryCode;
  }
  try {
    let doc = null;
    try { doc = await window.authApi.getPrivateDoc('delivery_codes', String(groupId)); } catch (e) { doc = null; }
    let code = doc && doc.code;
    if (!code) {
      code = genDeliveryCode();
      await window.authApi.saveDoc('delivery_codes', String(groupId), { groupId, merchantAuthUid: first.merchantAuthUid || null, agentId, code, createdAt: new Date().toISOString() });
    } else if (doc.agentId !== agentId && !isAgentSideViewer()) {
      await window.authApi.saveDoc('delivery_codes', String(groupId), { agentId });
    }
    // Public flag the customer's tracking page looks at to know a code is waiting.
    try {
      const flag = await window.authApi.getPublicDoc('delivery_confirm', String(groupId));
      if (!flag) await window.authApi.saveDoc('delivery_confirm', String(groupId), { groupId, merchantAuthUid: first.merchantAuthUid || null, agentId, required: true, confirmed: false });
    } catch (e) { console.error('delivery_confirm flag failed', e); }
    deliveryCodeCache[groupId] = code;
    return code;
  } catch (e) {
    console.error('ensureDeliveryCode failed for', groupId, e);
    return null;
  }
}

async function loadDeliveryCode(groupId) {
  if (!window.authApi) {
    const o = data.orders.find(x => (x.orderGroupId || x.id) === groupId && x.deliveryCode);
    deliveryCodeCache[groupId] = o ? o.deliveryCode : null;
    return;
  }
  try {
    const doc = await window.authApi.getPrivateDoc('delivery_codes', String(groupId));
    deliveryCodeCache[groupId] = doc && doc.code ? doc.code : null;
  } catch (e) { deliveryCodeCache[groupId] = null; }
  if (typeof renderAdminShippingControl === 'function') renderAdminShippingControl();
  if (isAgentSideViewer() && typeof renderAgentOrders === 'function') renderAgentOrders();
}

async function createDeliveryCodeClick(groupId) {
  const code = await ensureDeliveryCode(groupId);
  if (!code) showToast('ما انعمل الكود — تأكد من الاتصال وحاول مرة ثانية');
  if (typeof renderAdminShippingControl === 'function') renderAdminShippingControl();
  if (isAgentSideViewer() && typeof renderAgentOrders === 'function') renderAgentOrders();
}

function copyDeliveryCode(code) {
  try { navigator.clipboard.writeText(code); showToast('تم نسخ الكود'); } catch (e) { showToast(code); }
}

// The box shown to the admin and to the agent under an order that is with the driver.
function deliveryCodeBoxHtml(first, groupId, viewer) {
  if (!first || first.deliveryAgentId == null || first.deliveryStatus !== 'received_by_shipping') return '';
  if (!(groupId in deliveryCodeCache)) { loadDeliveryCode(groupId); return `<div class="delivery-code-box">كود التسليم: جاري التحميل…</div>`; }
  const code = deliveryCodeCache[groupId];
  if (!code) return `<div class="delivery-code-box"><span>ما فيه كود لهذا الطلب بعد</span> <button class="btn small" onclick="createDeliveryCodeClick(${groupId})">إنشاء كود التسليم</button></div>`;
  return `<div class="delivery-code-box">
    <span>كود التسليم — أعطه لسائق التوصيل:</span>
    <b dir="ltr" class="delivery-code-value">${esc(code)}</b>
    <button class="btn secondary small" onclick="copyDeliveryCode('${esc(code)}')">نسخ</button>
    <div class="delivery-code-hint">${viewer === 'agent' ? 'الطلب ينسجّل واصل لما الزبون يكتب هذا الكود بصفحة "تتبع طلبي". التغيير اليدوي للحالة من الأدمن فقط.' : 'الطلب ينسجّل واصل تلقائياً لما الزبون يكتب الكود، أو تكدر تسجله يدوياً من زر "تم التوصيل".'}</div>
  </div>`;
}

// New intermediate step: the order has been physically handed over to the (external)
// shipping company, but hasn't been confirmed delivered to the customer yet. Shows to
// admin, merchant, and the customer's own tracking page via orderFullStatusLabel/
// deliveryStatusLabel — no separate rendering path needed since both already read
// deliveryStatus directly.
function markInvoiceReceivedByShipping(groupId) {
  const items = data.orders.filter(o => (o.orderGroupId || o.id) === groupId && o.deliveryStatus === 'with_shipping');
  if (items.length === 0) return;
  items.forEach(o => { o.deliveryStatus = 'received_by_shipping'; });
  saveData();
  // Orders with a platform agent get a delivery code right now (own-delivery shops don't).
  if (items[0].deliveryAgentId != null) ensureDeliveryCode(groupId).then(() => { renderAdminShippingControl(); if (isAgentSideViewer()) renderAgentOrders(); });
  const m = data.merchants.find(x => x.id === items[0].merchantId);
  logAudit('استلام فاتورة من شركة الشحن', `${m ? m.shop : ''} — ${items.length} قطعة`);
  showToast('تم تسجيل الفاتورة كمستلمة من قبل شركة الشحن');
  renderAll();
}

function markInvoiceDelivered(groupId) {
  const items = data.orders.filter(o => (o.orderGroupId || o.id) === groupId && (o.deliveryStatus === 'with_shipping' || o.deliveryStatus === 'received_by_shipping'));
  if (items.length === 0) return;
  // التغيير اليدوي إلى "واصل" للأدمن فقط. المندوب وموظفوه يعتمدون على كود المستلم من الزبون.
  if (isAgentSideViewer() && items.some(o => o.deliveryAgentId != null)) {
    showToast('تسجيل التوصيل يتم بكود المستلم من الزبون — أو يدوياً من الأدمن فقط');
    return;
  }
  // طلب مربوط بمندوب: لازم أول شي يتسجّل "تم استلام الطلب بواسطة المندوب" وبعدها "تم التوصيل".
  if (items.some(o => o.deliveryAgentId != null && o.deliveryStatus === 'with_shipping')) {
    showToast('سجّل أولاً "تم استلام الطلب بواسطة المندوب" وبعدها "تم التوصيل"');
    return;
  }
  items.forEach(o => { o.deliveryStatus = 'delivered'; });
  saveData();
  const m = data.merchants.find(x => x.id === items[0].merchantId);
  logAudit('تسليم فاتورة (واصل)', `${m ? m.shop : ''} — ${items.length} قطعة`);
  showToast('تم تسجيل الفاتورة كاملة كواصلة');
  renderAll();
}

// ---------- "غير واصل" (return) — always requires a written reason ----------
// One shared modal used by both the admin's generic shipping screen AND a delivery agent's
// own dashboard (see renderAgentOrders in the DELIVERY AGENT section below). The reason is
// stored on every order in the invoice and shown to both the merchant (renderMerchantOrders)
// and the admin (renderAdminShippingControl / agent accounts screen) via returnReasonLine().
let currentReturnTarget = null;
function openReturnReasonModal(groupId) {
  currentReturnTarget = groupId;
  document.getElementById('return-reason-input').value = '';
  document.getElementById('return-reason-modal').classList.add('show');
}
function closeReturnReasonModal() {
  currentReturnTarget = null;
  document.getElementById('return-reason-modal').classList.remove('show');
}
function confirmReturnOrderGroup() {
  if (currentReturnTarget == null) return;
  const reason = document.getElementById('return-reason-input').value.trim();
  if (!reason) { showToast('لازم تكتب سبب الإرجاع'); return; }
  const groupId = currentReturnTarget;
  const items = data.orders.filter(o => (o.orderGroupId || o.id) === groupId && (o.deliveryStatus === 'with_shipping' || o.deliveryStatus === 'received_by_shipping'));
  if (items.length === 0) { closeReturnReasonModal(); return; }
  items.forEach(o => { o.deliveryStatus = 'returned'; o.returnReason = reason; });
  saveData();
  const m = data.merchants.find(x => x.id === items[0].merchantId);
  logAudit('إرجاع فاتورة (غير واصل)', `${m ? m.shop : ''} — ${items.length} قطعة — السبب: ${reason}`);
  closeReturnReasonModal();
  showToast('تم تسجيل الفاتورة كاملة كغير واصلة وسبب الإرجاع');
  renderAll();
}

// Small reason line shown wherever a returned ("غير واصل") order appears — mirrors
// cancelReasonLine's style exactly (see 09-merchant-store-products.js) so it's visible to
// both the merchant and the admin without them having to open the agent-accounts screen.
function returnReasonLine(o) {
  if (o.deliveryStatus !== 'returned' || !o.returnReason) return '';
  const agent = o.deliveryAgentId != null ? data.employees.find(e => e.id === o.deliveryAgentId) : null;
  return `<div style="font-size:11px; color:#92400E; margin-top:4px; border-top:1px dashed #FDE68A; padding-top:4px; background:#FFFBEB; padding:5px 6px; border-radius:6px;">
    الشحنة رجعت${agent ? ' — مندوب التوصيل: ' + esc(agent.name) : ''}
    <br>سبب الإرجاع: ${esc(o.returnReason)}
  </div>`;
}

// ---------- DELIVERY AGENT — own dashboard ----------
// An agent only ever sees invoices assigned specifically to them (deliveryAgentId ==
// their own employee id) — see isAssignedAgentForOrder() in firestore.rules for the
// server-side enforcement of the exact same restriction.
let agentDashboardTab = 'active'; // 'active' (بعهدته حالياً) | 'history' (آخر 30 يوم) | 'accounts' | 'employees'
function showAgentDashboardTab(tab) {
  agentDashboardTab = tab;
  renderAgentOrders();
}

// Which real delivery-agent record ('employees' doc, ownerType 'delivery_agent') should
// scope the orders/history/accounts shown right now: the signed-in agent themself, or — if
// this is one of the agent's OWN employees (ownerType 'agent_employee') — the agent they work
// under (matched via agentId, the same local-numeric-id scheme merchantId uses for a
// merchant's employees). Returns null if that owning agent's account was ever deleted.
function agentScopeRecord(emp) {
  if (!emp) return null;
  if (emp.ownerType === 'delivery_agent') return emp;
  if (emp.ownerType === 'agent_employee') {
    return data.employees.find(a => a.id === emp.agentId && a.ownerType === 'delivery_agent') || null;
  }
  return null;
}

// Maps an agent-employee permission to the dashboard sub-tab it unlocks. 'employees' (adding/
// managing the agent's own team) is deliberately absent — never delegable, same principle as
// MERCHANT_EMPLOYEE_PERMS not delegating 'employees' — so it's excluded here even if an
// employee's permissions array were ever tampered with to include it.
const AGENT_PERM_TO_TAB = { orders: 'active', history: 'history', accounts: 'accounts' };

// Returns null for the real agent (sees every tab, including "موظفيني"), or the array of
// sub-tab ids their own employee is allowed to use, per the permissions the agent granted them.
function agentPanelAllowedTabs(emp) {
  if (!emp || emp.ownerType !== 'agent_employee') return null;
  return emp.permissions.map(p => AGENT_PERM_TO_TAB[p]).filter(Boolean);
}

function applyAgentEmployeeGating() {
  const emp = currentEmployee();
  const tabsEl = document.getElementById('agent-dashboard-tabs');
  if (!tabsEl) return;
  const isRealAgent = !!(emp && emp.ownerType === 'delivery_agent');
  const allowed = agentPanelAllowedTabs(emp);
  tabsEl.querySelectorAll('.toggle').forEach(btn => {
    const tab = btn.dataset.agenttab;
    // 'employees' (managing the agent's own team) stays owner-only, same as the merchant
    // panel's applyEmployeeGating() above.
    const visible = tab === 'employees' ? isRealAgent : (allowed === null || allowed.includes(tab));
    btn.style.display = visible ? '' : 'none';
  });
  // If the tab that would open by default isn't one this viewer is allowed to see
  // (permissions changed, or this is their first visit), fall back to the first tab they do
  // have access to.
  if (allowed !== null && !allowed.includes(agentDashboardTab)) {
    agentDashboardTab = allowed[0] || 'active';
  }
}

// "متأخرة" — بعهدة المندوب أكثر من 24 ساعة وما انسجلت واصلة ولا راجعة بعد. تنبيه بصري
// خفيف داخل بطاقة الفاتورة نفسها، مو نظام إنذار منفصل — يذكّر المندوب بس ما يزعجه.
function isAgentOrderOverdue(o) {
  if (!o.deliveryAssignedAt) return false;
  return (Date.now() - new Date(o.deliveryAssignedAt).getTime()) > 24 * 3600 * 1000;
}

// ---------- DELIVERY AGENT — nav badge + new-assignment sound alert ----------
// Mirrors the merchant new-order alarm (toggleNewOrderSound in 05-alerts-inbox.js) and the
// admin alert center (18-admin-alerts.js): same "seed a snapshot the moment this agent's
// session starts, then alarm on anything genuinely NEW after that" pattern — so the agent
// is never alarmed for invoices that were already sitting in their custody before they
// opened the app this session. Also drives a live numbered badge on their single nav tab
// (data-view="delivery_agent") using the same setNavBadgeCount() the admin badges use, so
// they notice a fresh assignment even before opening "طلباتي للتوصيل".
let agentAlertSoundEnabled = (localStorage.getItem('agentAlertSoundEnabled') === '1');
let agentAlertTrackedEmpId = null; // which agent's assignments we're currently watching
let seenAgentOrderGroupIds = null; // Set of group ids already known about
let agentAlertAutoStopHandle = null;

// Takes the SCOPE record (see agentScopeRecord) — the real agent whose invoices these are,
// whether the viewer is that agent themself or one of their own employees.
function agentActiveOrderGroupIds(agent) {
  const items = data.orders.filter(o => o.deliveryAgentId === agent.id && (o.deliveryStatus === 'with_shipping' || o.deliveryStatus === 'received_by_shipping') && !o.cancelled);
  return groupOrders(items).map(g => g.groupId);
}

// emp = the real signed-in identity (tracking key — a fresh session, even a different
// employee of the same agent, should seed fresh rather than reuse another session's "seen"
// state); agent = the scope record whose invoices are actually being watched.
function seedAgentAlertTracking(emp, agent) {
  seenAgentOrderGroupIds = new Set(agentActiveOrderGroupIds(agent));
  agentAlertTrackedEmpId = emp.id;
}

// Called on every renderAgentOrders() (i.e. every 5s poll tick — see renderAll). Cheap: just
// an array filter + set lookup over data already in memory, same as the admin/merchant checks.
function checkAgentAlertsAndNotify(emp, agent) {
  const activeIds = agentActiveOrderGroupIds(agent);
  setNavBadgeCount('delivery_agent', activeIds.length);

  if (agentAlertTrackedEmpId !== emp.id) { seedAgentAlertTracking(emp, agent); return; } // جلسة جديدة — ما ننذر على شغل قديم أصلاً موجود
  const newIds = activeIds.filter(id => !seenAgentOrderGroupIds.has(id));
  seenAgentOrderGroupIds = new Set(activeIds);
  if (newIds.length > 0 && agentAlertSoundEnabled) playAgentAlertAlarm(newIds.length);
}

function playAgentAlertAlarm(count) {
  const subtitleEl = document.getElementById('agent-alarm-subtitle');
  if (subtitleEl) subtitleEl.textContent = count > 1 ? `توكلت لك ${count} فواتير جديدة` : 'توكلت لك فاتورة جديدة';
  const modal = document.getElementById('agent-alarm-modal');
  if (modal) modal.classList.add('show');
  const audio = document.getElementById('agent-alarm-audio');
  if (audio) { audio.loop = true; audio.currentTime = 0; audio.play().catch(() => {}); } // لو المتصفح رفض التشغيل التلقائي، البانر المرئي يبقى كافي للتنبيه
  // شبكة أمان: نفس مبدأ إنذار الطلبات — نوقف الرنين تلقائياً بعد دقيقتين حتى لو المندوب
  // ترك الجهاز ولم يضغط "استلمت".
  clearTimeout(agentAlertAutoStopHandle);
  agentAlertAutoStopHandle = setTimeout(stopAgentAlertAlarm, 120000);
}
function stopAgentAlertAlarm() {
  const audio = document.getElementById('agent-alarm-audio');
  if (audio) { audio.pause(); audio.currentTime = 0; audio.loop = false; }
  const modal = document.getElementById('agent-alarm-modal');
  if (modal) modal.classList.remove('show');
  clearTimeout(agentAlertAutoStopHandle);
}
function acknowledgeAgentAlarm() { stopAgentAlertAlarm(); }

// Called on logout (see platformLogout) so the NEXT agent session — even a different agent
// logging into the same browser — seeds fresh instead of silently reusing this one's "seen"
// state, and doesn't leave a stale badge number showing on the login/nav screen.
function resetAgentAlertTracking() {
  agentAlertTrackedEmpId = null;
  seenAgentOrderGroupIds = null;
  stopAgentAlertAlarm();
  setNavBadgeCount('delivery_agent', 0);
}

function toggleAgentAlertSound() {
  agentAlertSoundEnabled = !agentAlertSoundEnabled;
  localStorage.setItem('agentAlertSoundEnabled', agentAlertSoundEnabled ? '1' : '0');
  if (agentAlertSoundEnabled) {
    // تشغيل وإيقاف فوري بنفس لحظة ضغطة الزر — هذا "يفتح" صلاحية تشغيل الصوت بالمتصفح
    // لاحقاً تلقائياً من غير تفاعل جديد من المستخدم (نفس فكرة toggleNewOrderSound).
    const audio = document.getElementById('agent-alarm-audio');
    if (audio) { audio.play().then(() => { audio.pause(); audio.currentTime = 0; }).catch(() => {}); }
    showToast('تفعّل — رح تسمع صوت إنذار فور ما توكل لك فاتورة جديدة');
  } else {
    stopAgentAlertAlarm();
    showToast('تم إيقاف الإنذار الصوتي لفواتيرك الجديدة');
  }
  if (typeof renderAgentOrders === 'function') renderAgentOrders();
}

// emp = the real signed-in identity (for the alert-sound toggle, a per-browser-session
// preference); agent = the scope record whose invoices/fees these numbers describe. For the
// agent themself these are the same record; for one of the agent's own employees, "you" in
// the labels below still means the agent's business (their fees, their merchants) — the
// employee is just viewing it, not earning it personally.
function renderAgentPersonalSummary(emp, agent) {
  const box = document.getElementById('agent-personal-summary');
  if (!box) return;
  const finished = data.orders.filter(o => o.deliveryAgentId === agent.id && (o.deliveryStatus === 'delivered' || o.deliveryStatus === 'returned'));
  const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
  const sevenDaysAgo = new Date(startOfToday.getTime() - 6 * 86400000);
  const todayDelivered = finished.filter(o => o.deliveryStatus === 'delivered' && new Date(o.date) >= startOfToday).length;
  const todayReturned = finished.filter(o => o.deliveryStatus === 'returned' && new Date(o.date) >= startOfToday).length;
  const weekDelivered = finished.filter(o => o.deliveryStatus === 'delivered' && new Date(o.date) >= sevenDaysAgo).length;
  const weekReturned = finished.filter(o => o.deliveryStatus === 'returned' && new Date(o.date) >= sevenDaysAgo).length;
  const totalShippingEarned = finished.filter(o => o.deliveryStatus === 'delivered').reduce((s, o) => s + (o.agentFeeSnapshot || 0), 0);
  const overdueCount = agentPendingCustodyOrders(agent.id).filter(isAgentOrderOverdue).length;
  const commissionLabel = agent.commissionType === 'percentage' ? `${agent.commissionValue}% لكل طلب` : `${fmtNum(agent.commissionValue)} د لكل طلب`;
  box.innerHTML = `
    ${agentRequestsBannerHtml(agent)}
    <div style="display:flex; justify-content:flex-end; margin-bottom:8px;">
      <button class="btn small ${agentAlertSoundEnabled ? '' : 'secondary'}" onclick="toggleAgentAlertSound()">${agentAlertSoundEnabled ? '🔔 التنبيه الصوتي مفعّل' : '🔕 فعّل تنبيه الفواتير الجديدة'}</button>
    </div>
    <div class="grid3">
      <div class="stat"><div class="stat-num">${agent.merchantIds.length}</div><div class="stat-label">عدد التجار المسؤول عنهم</div></div>
      <div class="stat"><div class="stat-num">${todayDelivered}</div><div class="stat-label">واصلة اليوم</div></div>
      <div class="stat"><div class="stat-num">${todayReturned}</div><div class="stat-label">راجعة اليوم</div></div>
      <div class="stat"><div class="stat-num">${weekDelivered}</div><div class="stat-label">واصلة آخر 7 أيام</div></div>
      <div class="stat"><div class="stat-num">${weekReturned}</div><div class="stat-label">راجعة آخر 7 أيام</div></div>
      <div class="stat"><div class="stat-num">${fmtNum(totalShippingEarned)}</div><div class="stat-label">مجموع أجور التوصيل (د)</div></div>
      <div class="stat"><div class="stat-num" style="color:${overdueCount > 0 ? '#B3261E' : 'inherit'};">${overdueCount}</div><div class="stat-label">طلبات متأخرة (+24 ساعة)</div></div>
    </div>
    <div style="font-size:12px; color:var(--text-mute); margin-top:8px; border-top:1px dashed #EEE; padding-top:8px;">
      أجرة التوصيل الأساسية: <b>${fmtNum(agent.deliveryFee)} د</b> لكل طلب — عمولة المنصة: <b>${commissionLabel}</b>
    </div>
  `;
}

function renderAgentActiveOrders(agent) {
  const el = document.getElementById('agent-orders-list');
  if (!el) return;
  const mine = data.orders
    .filter(o => o.deliveryAgentId === agent.id && (o.deliveryStatus === 'with_shipping' || o.deliveryStatus === 'received_by_shipping') && !o.cancelled)
    .slice().reverse();
  if (mine.length === 0) {
    el.innerHTML = '<div class="empty">ما فيه طلبات موكلة لك حالياً</div>';
    return;
  }
  const groups = groupOrders(mine);
  el.innerHTML = groups.map(g => {
    const items = g.orders;
    const first = items[0];
    const m = data.merchants.find(x => x.id === first.merchantId);
    const subtotal = items.reduce((s, o) => s + o.price, 0);
    const shipping = items.reduce((s, o) => s + (o.shippingFee || 0), 0);
    const overdue = isAgentOrderOverdue(first);
    const itemsHtml = items.map(o => `<div class="invoice-line"><span>${esc(o.productName)}${o.size ? ' — مقاس ' + esc(o.size) : ''}${o.color ? ' — ' + esc(o.color) : ''}</span></div>`).join('');
    return `
    <div class="list-item" style="align-items:flex-start; flex-direction:column; gap:8px; ${overdue ? 'border-right:3px solid #B3261E;' : ''}">
      <div style="width:100%;">
        <b>${m ? esc(m.shop) : '—'}${items.length > 1 ? ' (' + items.length + ' قطع)' : ''}</b>
        <span class="badge ${deliveryStatusBadgeClass(first.deliveryStatus)}" style="margin-right:6px;">${deliveryStatusLabel(first.deliveryStatus, first)}</span>
        ${overdue ? '<span class="badge rejected" style="margin-right:6px;">متأخرة — أكثر من 24 ساعة بعهدتك</span>' : ''}
        ${orderCustomerLine(first)}
        <div style="margin-top:6px;">${itemsHtml}</div>
        ${deliveryCodeBoxHtml(first, g.groupId, 'agent')}
        <div style="font-size:11px; color:#64748B; margin-top:6px; border-top:1px dashed #EEE; padding-top:6px;">
          مبلغ التاجر (المنتجات): <b>${fmtNum(subtotal)} د</b> — أجرة التوصيل: <b>${fmtNum(shipping)} د</b>
        </div>
      </div>
      <div style="display:flex; align-items:center; gap:8px; width:100%; justify-content:flex-end; flex-wrap:wrap;">
        ${first.deliveryStatus === 'with_shipping' ? `<button class="btn secondary small" onclick="markInvoiceReceivedByShipping(${g.groupId}); renderAgentOrders();">تم استلام الطلب بواسطة المندوب</button>` : ''}
        <button class="btn secondary small" onclick="openReturnReasonModal(${g.groupId})">غير واصل</button>
      </div>
    </div>`;
  }).join('');
}

// آخر 30 يوم من طلبات المندوب المنتهية (واصلة/راجعة) — نفس فكرة buildAgentLedgerDays
// بملف المحاسبة، بس هذي نسخة للقراءة بس (بدون أي أزرار تسديد/حذف — تلك خاصة بالأدمن) حتى
// يراجع المندوب شغله القديم ويعرف هل الأدمن سجّل تسديد يومه ولا لسا.
function renderAgentHistory(agent) {
  const el = document.getElementById('agent-orders-list');
  if (!el) return;
  const thirtyDaysAgo = Date.now() - 30 * 86400000;
  const finished = data.orders.filter(o => o.deliveryAgentId === agent.id && (o.deliveryStatus === 'delivered' || o.deliveryStatus === 'returned') && new Date(o.date).getTime() >= thirtyDaysAgo);
  if (finished.length === 0) { el.innerHTML = '<div class="empty">ما فيه طلبات منتهية بآخر 30 يوم</div>'; return; }
  const byDay = new Map();
  finished.forEach(o => {
    const dateKey = ledgerDayKey(o.date);
    if (!byDay.has(dateKey)) byDay.set(dateKey, { delivered: [], returned: [] });
    byDay.get(dateKey)[o.deliveryStatus === 'returned' ? 'returned' : 'delivered'].push(o);
  });
  const days = Array.from(byDay.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  el.innerHTML = days.map(([dateKey, bucket]) => {
    const settled = isAgentDaySettled(agent.id, dateKey);
    const shippingTotal = bucket.delivered.reduce((s, o) => s + (o.agentFeeSnapshot || 0), 0);
    return `<div class="card" style="margin-top:10px;">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
        <b style="font-size:13px;">${ledgerPageLabel(dateKey)}</b>
        <span class="badge ${settled ? 'active' : 'pending'}">${settled ? 'مسدَّد' : 'غير مسدَّد بعد'}</span>
      </div>
      <div style="font-size:12px; color:var(--text-mute); margin-top:6px;">
        واصلة: ${bucket.delivered.length} — راجعة: ${bucket.returned.length} — أجور توصيلك: ${fmtNum(shippingTotal)} د
      </div>
      ${bucket.returned.map(o => `<div style="font-size:11.5px; color:#92400E; padding:4px 0; border-top:1px dashed #FDE68A;">${esc(o.productName)} — سبب الإرجاع: ${esc(o.returnReason || '—')}</div>`).join('')}
    </div>`;
  }).join('');
}

// ---------- DELIVERY AGENT — own read-only "accounts with merchants" view ----------
// Read-only mirror of the admin's per-merchant numbers inside renderAgentAccounts()
// (10-accounting-ledger.js), but grouped by merchant across the agent's WHOLE history
// instead of day-by-day, and with none of the admin-only actions (settle/adjust/close/reset).
// Reuses orderAgentDueSplit() so the numbers always match the admin's screen exactly, and
// honors isAgentLedgerDayHiddenFor() so an admin "تصفير حسابات المندوب" also clears this
// view for the agent — same underlying orders, just a different, friendlier presentation.
function buildAgentSelfMerchantTotals(agentId) {
  const orders = data.orders.filter(o => o.deliveryAgentId === agentId && o.deliveryStatus === 'delivered');
  const byMerchant = {};
  orders.forEach(o => {
    const dateKey = ledgerDayKey(o.date);
    if (isAgentLedgerDayHiddenFor(agentId, dateKey)) return;
    const split = orderAgentDueSplit(o);
    if (!byMerchant[o.merchantId]) byMerchant[o.merchantId] = { merchantId: o.merchantId, count: 0, shippingDue: 0, merchantDue: 0, platformCommission: 0, merchantNetDue: 0 };
    const b = byMerchant[o.merchantId];
    b.count += 1;
    b.shippingDue += split.shippingDue;
    b.merchantDue += split.merchantDue;
    b.platformCommission += split.platformCommission;
    b.merchantNetDue += split.merchantNetDue;
  });
  return Object.values(byMerchant).sort((a, b) => b.platformCommission - a.platformCommission);
}

function renderAgentSelfAccounts(agent) {
  const el = document.getElementById('agent-orders-list');
  if (!el) return;
  const rows = buildAgentSelfMerchantTotals(agent.id);
  const totalCount = rows.reduce((s, r) => s + r.count, 0);
  const totalShipping = rows.reduce((s, r) => s + r.shippingDue, 0);
  const totalCommission = rows.reduce((s, r) => s + r.platformCommission, 0);
  const totalNetDue = rows.reduce((s, r) => s + r.merchantNetDue, 0);
  const commissionLabel = agent.commissionType === 'percentage' ? `${agent.commissionValue}% من كل طلب` : `${fmtNum(agent.commissionValue)} د لكل طلب`;

  let html = `
    <div class="subtitle" style="margin-bottom:8px;">حسابك مع كل تاجر تسلّم منه فواتير — عمولة المنصة منك محسوبة حسب: <b>${commissionLabel}</b>. هذا عرض للقراءة بس؛ التسديد والتعديلات يديرها الأدمن.</div>
    <div class="grid3">
      <div class="stat"><div class="stat-num">${totalCount}</div><div class="stat-label">إجمالي الطلبات الموصلة</div></div>
      <div class="stat"><div class="stat-num">${fmtNum(totalShipping)}</div><div class="stat-label">مجموع مستحقات التوصيل لك (د)</div></div>
      <div class="stat"><div class="stat-num">${fmtNum(totalCommission)}</div><div class="stat-label">مجموع مستحقات المنصة منك (د)</div></div>
      <div class="stat"><div class="stat-num">${fmtNum(totalNetDue)}</div><div class="stat-label">صافي مستحقات التجار (د)</div></div>
    </div>`;

  html += agentRequestsBannerHtml(agent) + agentSettlementCardsHtml(agent, 'agent') + agentPaymentsSectionHtml(agent);

  if (rows.length === 0) {
    html += '<div class="empty" style="margin-top:10px;">ما فيه طلبات موصلة مسجلة بحسابك بعد</div>';
    el.innerHTML = html;
    return;
  }

  html += rows.map(r => {
    const m = data.merchants.find(x => x.id === r.merchantId);
    return `<div class="card" style="margin-top:10px;">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px;">
        <b style="font-size:13px;">${esc(m ? m.shop : 'تاجر محذوف')}</b>
        <span style="font-size:11px; color:var(--text-mute);">عدد الطلبات: ${r.count}</span>
      </div>
      <div style="font-size:12px; color:var(--text-mute); margin-top:6px;">
        مستحقات التوصيل: <b>${fmtNum(r.shippingDue)} د</b> —
        مستحقات المنصة منك: <b>${fmtNum(r.platformCommission)} د</b> —
        صافي مستحق هذا التاجر: <b>${fmtNum(r.merchantNetDue)} د</b>
      </div>
    </div>`;
  }).join('');
  el.innerHTML = html;
}

function renderAgentOrders() {
  const emp = currentEmployee();
  if (!emp) return;
  applyAgentEmployeeGating(); // may fall back agentDashboardTab if the current one isn't allowed
  const tabsEl = document.getElementById('agent-dashboard-tabs');
  if (tabsEl) {
    tabsEl.querySelectorAll('.toggle').forEach(t => t.classList.toggle('selected', t.dataset.agenttab === agentDashboardTab));
  }
  const agent = agentScopeRecord(emp);
  if (!agent) {
    // نادر: المندوب الأصلي انحذف — ما فيه بيانات نعرضها لموظفه
    const el = document.getElementById('agent-orders-list');
    if (el) el.innerHTML = '<div class="empty">حساب المندوب المسؤول عنك محذوف — تواصل مع الإدارة</div>';
    const box = document.getElementById('agent-personal-summary');
    if (box) box.innerHTML = '';
    return;
  }
  renderAgentPersonalSummary(emp, agent);
  checkAgentAlertsAndNotify(emp, agent);
  if (agentDashboardTab === 'employees') renderAgentOwnEmployeesPanel(agent);
  else if (agentDashboardTab === 'history') renderAgentHistory(agent);
  else if (agentDashboardTab === 'accounts') renderAgentSelfAccounts(agent);
  else renderAgentActiveOrders(agent);
}

// The "موظفيني" sub-tab, real-agent-only (see applyAgentEmployeeGating) — same shape as the
// merchant's own "الموظفين" sub-tab (renderMerchantEmployeesList in
// 08-admin-requests-employees-creds.js), just scoped to this agent's own team instead.
function renderAgentOwnEmployeesPanel(agent) {
  const el = document.getElementById('agent-orders-list');
  if (!el) return;
  el.innerHTML = `
    <div class="subtitle" style="margin-bottom:8px;">ضيف موظف يساعدك بالتوصيل وحدد الصلاحيات اللي تريده يشتغل بيها بس (الطلبات بعهدتك، السجل، حساباتك مع التجار) — طلبك يروح للأدمن يجهز للموظف يوزر نيم وباسورد دخول</div>
    <button class="btn" onclick="openAddAgentEmployeeModal()">إضافة موظف</button>
    <div style="margin-top:10px;">${renderAgentOwnEmployeesList(agent.id)}</div>
  `;
}


// ---------- تسعير توصيل المحل الخاص: التاجر يكتب أسعاره بنفسه ----------
// يظهر فقط لتاجر فعّلت له الإدارة "التوصيل الخاص بالمحل" (m.ownDelivery). ثلاث طرق:
//  • unified: سعر واحد لكل المناطق والمحافظات (m.ownDeliveryPrice).
//  • governorate: سعر لكل محافظة — ينكتب كسعر لكل مناطق المحافظة.
//  • area: سعر لكل منطقة على حدة.
// كلها تنخزن بنفس حقول التسعير القديمة (ownDeliveryPrice + ownDeliveryAreaPrices) حتى يبقى
// الزبون عند الدفع والتحقق السيرفري يقرؤون نفس الشي بدون أي تغيير بالـ checkout.
// أي منطقة بدون سعر خاص تاخذ السعر الافتراضي، وخيار "أخرى" كذلك.
const merchantDeliveryMode = {};
function merchantDeliveryGovs(m) {
  return (m.ownDeliveryGovernorates && m.ownDeliveryGovernorates.length) ? m.ownDeliveryGovernorates : IRAQ_GOVERNORATES;
}
// 'none' = ما فيه أي سعر للمحافظة، 'mixed' = أسعار مناطقها مختلفة، أو { price, days } موحد
function merchantGovUniformEntry(m, gov) {
  const areas = allAreasForGovernorate(gov);
  const entries = areas.map(a => ownDeliveryAreaEntry(m.ownDeliveryAreaPrices, gov, a));
  if (!entries.length || entries.every(e => !e)) return 'none';
  const first = entries[0];
  if (!first || !entries.every(e => e && e.price === first.price && e.days === first.days)) return 'mixed';
  return first;
}
function merchantDeliveryModeOf(m) {
  if (merchantDeliveryMode[m.id]) return merchantDeliveryMode[m.id];
  const ap = m.ownDeliveryAreaPrices || {};
  const hasAny = Object.keys(ap).some(g => ap[g] && Object.keys(ap[g]).length);
  if (!hasAny) return 'unified';
  const uniform = Object.keys(ap).every(g => !ap[g] || !Object.keys(ap[g]).length || merchantGovUniformEntry(m, g) !== 'mixed');
  return uniform ? 'governorate' : 'area';
}
function renderMerchantDeliveryPricingCard(m) {
  if (!m || !m.ownDelivery) return '';
  const mode = merchantDeliveryModeOf(m);
  const tog = (k, label) => `<span class="toggle ${mode === k ? 'selected' : ''}" onclick="setMerchantDeliveryMode(${m.id}, '${k}')">${label}</span>`;
  return `<div class="card" id="mdp-card-${m.id}">
    <div class="card-title">أسعار التوصيل الخاصة بمحلي</div>
    <div class="subtitle" style="margin-bottom:8px;">انت المسؤول عن توصيل طلباتك، فاكتب هنا شكد تاخذ من الزبون على التوصيل. تكدر تحط سعر واحد لكل المناطق والمحافظات، أو سعر لكل محافظة، أو سعر لكل منطقة. أي مكان ما تحدد له سعر ياخذ السعر الافتراضي.</div>
    <div class="toggle-group" style="margin-bottom:10px;">
      ${tog('unified', 'سعر موحد لكل المناطق')}
      ${tog('governorate', 'سعر لكل محافظة')}
      ${tog('area', 'سعر لكل منطقة')}
    </div>
    <div id="mdp-body-${m.id}">${renderMerchantDeliveryPricingBody(m, mode)}</div>
  </div>`;
}
function renderMerchantDeliveryPricingBody(m, mode) {
  const defLabel = mode === 'unified' ? 'سعر التوصيل الموحد (د)' : 'السعر الافتراضي للأماكن اللي ما حددت لها سعر (د)';
  const priceInput = (cls, attrs, value, ph) => `<input type="number" min="0" step="any" class="${cls}" ${attrs} style="width:100px;" placeholder="${esc(String(ph))}" value="${value === '' ? '' : esc(String(value))}">`;
  const daysInput = (cls, attrs, value, ph) => `<input class="${cls}" ${attrs} style="width:110px;" maxlength="60" placeholder="${esc(ph)}" value="${esc(value)}">`;
  let rows = '';
  if (mode === 'governorate') {
    rows = `<div class="subtitle" style="margin:10px 0 6px;">اتركه فارغ لأي محافظة تريدها بالسعر الافتراضي. الحفظ بهذا الوضع يوحّد سعر كل مناطق المحافظة.</div>` +
      merchantDeliveryGovs(m).map(gov => {
        const u = merchantGovUniformEntry(m, gov);
        const price = (u && typeof u === 'object') ? u.price : '';
        const days = (u && typeof u === 'object') ? u.days : '';
        return `<div class="mdp-gov-row" data-gov="${esc(gov)}" style="display:flex; align-items:center; gap:8px; margin-bottom:6px; flex-wrap:wrap;">
          <span style="flex:1; min-width:90px; font-size:12.5px;">${esc(gov)}${u === 'mixed' ? ' <span style="font-size:10.5px; color:var(--text-mute);">(مناطقها بأسعار مختلفة)</span>' : ''}</span>
          ${priceInput('mdp-gov-price', '', price, m.ownDeliveryPrice || 0)}
          ${daysInput('mdp-gov-days', '', days, 'وقت التوصيل')}
        </div>`;
      }).join('');
  } else if (mode === 'area') {
    rows = `<div class="subtitle" style="margin:10px 0 6px;">افتح المحافظة واكتب سعر كل منطقة. المنطقة الفارغة تاخذ السعر الافتراضي.</div>` +
      merchantDeliveryGovs(m).map(gov => {
        const areas = allAreasForGovernorate(gov);
        if (!areas.length) return '';
        const hasPrices = areas.some(a => ownDeliveryAreaEntry(m.ownDeliveryAreaPrices, gov, a));
        return `<details class="card" style="padding:8px 10px; margin-bottom:6px;" ${hasPrices ? 'open' : ''}>
          <summary style="cursor:pointer; font-size:12.5px; font-weight:700;">${esc(gov)}</summary>
          <div style="margin-top:8px;">${areas.map(area => {
            const e = ownDeliveryAreaEntry(m.ownDeliveryAreaPrices, gov, area);
            return `<div class="mdp-area-row" data-gov="${esc(gov)}" data-area="${esc(area)}" style="display:flex; align-items:center; gap:8px; margin-bottom:6px; flex-wrap:wrap;">
              <span style="flex:1; min-width:90px; font-size:12.5px;">${esc(area)}</span>
              ${priceInput('mdp-area-price', '', e ? e.price : '', m.ownDeliveryPrice || 0)}
              ${daysInput('mdp-area-days', '', e ? e.days : '', 'وقت التوصيل')}
            </div>`;
          }).join('')}</div>
        </details>`;
      }).join('');
  }
  return `
    <label>${defLabel}</label>
    <input type="number" min="0" step="any" class="mdp-default-price" value="${esc(String(m.ownDeliveryPrice || 0))}" placeholder="مثلاً: 3000">
    <label style="margin-top:8px;">وقت التوصيل الافتراضي (اختياري)</label>
    <input class="mdp-default-days" maxlength="60" value="${esc(m.ownDeliveryDays || '')}" placeholder="مثلاً: نفس اليوم">
    ${rows}
    <button class="btn small" style="margin-top:10px;" onclick="saveMerchantDeliveryPricing(${m.id})">حفظ أسعار التوصيل</button>`;
}
function setMerchantDeliveryMode(merchantId, mode) {
  const m = data.merchants.find(x => x.id === merchantId);
  if (!m || !m.ownDelivery) return;
  merchantDeliveryMode[merchantId] = mode;
  const card = document.getElementById(`mdp-card-${merchantId}`);
  if (card) card.outerHTML = renderMerchantDeliveryPricingCard(m);
}
function saveMerchantDeliveryPricing(merchantId) {
  const m = data.merchants.find(x => x.id === merchantId);
  if (!m || !m.ownDelivery) { showToast('هذا الإجراء لتوصيل المحل الخاص فقط'); return; }
  const root = document.getElementById(`mdp-body-${merchantId}`);
  if (!root) return;
  const mode = merchantDeliveryModeOf(m);
  const clampPrice = v => Math.min(1000000, Math.max(0, Math.round(parseFloat(v) || 0)));
  const cleanDays = v => String(v || '').trim().slice(0, 60);
  const defPrice = clampPrice(root.querySelector('.mdp-default-price').value);
  const defDays = cleanDays(root.querySelector('.mdp-default-days').value);

  const shown = new Set(merchantDeliveryGovs(m));
  // أسعار محافظات ما تنعرض هنا (خارج المحافظات المسموحة) تبقى كما هي
  const areaPrices = {};
  Object.keys(m.ownDeliveryAreaPrices || {}).forEach(g => { if (!shown.has(g)) areaPrices[g] = m.ownDeliveryAreaPrices[g]; });

  if (mode === 'governorate') {
    root.querySelectorAll('.mdp-gov-row').forEach(row => {
      const gov = row.dataset.gov;
      const priceVal = row.querySelector('.mdp-gov-price').value;
      if (priceVal === '') return; // فارغ = السعر الافتراضي
      const entry = { price: clampPrice(priceVal), days: cleanDays(row.querySelector('.mdp-gov-days').value) };
      areaPrices[gov] = {};
      allAreasForGovernorate(gov).forEach(a => { areaPrices[gov][a] = { price: entry.price, days: entry.days }; });
    });
  } else if (mode === 'area') {
    root.querySelectorAll('.mdp-area-row').forEach(row => {
      const gov = row.dataset.gov, area = row.dataset.area;
      const priceVal = row.querySelector('.mdp-area-price').value;
      const days = cleanDays(row.querySelector('.mdp-area-days').value);
      if (priceVal === '' && !days) return;
      if (!areaPrices[gov]) areaPrices[gov] = {};
      // وقت بدون سعر → ياخذ السعر الافتراضي (مو صفر) حتى ما يصير التوصيل مجاني بالغلط
      areaPrices[gov][area] = { price: priceVal === '' ? defPrice : clampPrice(priceVal), days };
    });
  } // unified: areaPrices تبقى فاضية = سعر واحد لكل مكان

  m.ownDeliveryPrice = defPrice;
  m.ownDeliveryDays = defDays;
  m.ownDeliveryAreaPrices = areaPrices;
  saveData();
  showToast(mode === 'unified' ? `تم حفظ سعر توصيل موحد: ${fmtNum(defPrice)} د لكل المناطق` : 'تم حفظ أسعار التوصيل');
  renderMerchantPanel();
}
