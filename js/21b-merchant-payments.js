// =====================================================================================
// قسم "تسديد التجار" (للأدمن فقط)
//
// الأدمن يشوف المتاجر، يختار المتجر، ويكتب شكد سدد التاجر من مستحقات المنصة. عند الضغط على
// "تم التسديد" يندفع سجل جديد بـ data.merchantPayments (نفس المصدر اللي يستخدمه زر "تسديد"
// القديم بالداشبورد)، فينقص تلقائياً من:
//   • حساب التاجر: "المتبقي عليّ" بصفحة حساباته (computeMerchantLiveStats → remaining)
//   • حسابات الأدمن: "مستحقات المنصة عند التجار (المتبقي)" بأعلى هذي الصفحة وبالداشبورد
// ما نلمس الطلبات نفسها — التسديدات سجل منفصل، والمتبقي = مستحقات المنصة − مجموع التسديدات.
// =====================================================================================

let mpSubmitting = false; // يمنع تسجيل التسديد مرتين لو انضغط الزر بسرعة

function mpSelectedId() {
  const sel = document.getElementById('mp-merchant');
  return sel && sel.value !== '' ? Number(sel.value) : null;
}

function renderMerchantPaymentsPage() {
  const view = document.getElementById('view-merchant_payments');
  if (!view || currentRole !== 'admin') return;
  const sel = document.getElementById('mp-merchant');
  const prev = sel.value;
  const merchants = data.merchants.filter(m => m.status === 'active');
  const rows = merchants.map(m => ({ m, s: computeMerchantLiveStats(m.id) }));

  // إجماليات حسابات الأدمن (عند كل التجار)
  const totDue = rows.reduce((a, r) => a + r.s.platformDue, 0);
  const totPaid = rows.reduce((a, r) => a + r.s.paid, 0);
  const totRem = totDue - totPaid;
  document.getElementById('mp-totals').innerHTML = `
    <div class="stat"><div class="stat-num">${fmtNum(totDue)}</div><div class="stat-label">مستحقات المنصة عند التجار (د)</div></div>
    <div class="stat"><div class="stat-num">${fmtNum(totPaid)}</div><div class="stat-label">المسدَّد للمنصة (د)</div></div>
    <div class="stat"><div class="stat-num" style="color:${totRem > 0 ? '#DC2626' : '#059669'};">${fmtNum(Math.abs(totRem))}</div><div class="stat-label">${totRem < 0 ? 'زيادة عند المنصة (د)' : 'المتبقي عند التجار (د)'}</div></div>`;

  sel.innerHTML = '<option value="">— اختار المتجر —</option>' + rows.map(({ m, s }) =>
    `<option value="${m.id}">${esc(m.shop)} — ${s.remaining < 0 ? 'زيادة ' + fmtNum(-s.remaining) : 'متبقي ' + fmtNum(s.remaining)} د</option>`).join('');
  if (prev && Array.from(sel.options).some(o => o.value === prev)) sel.value = prev;
  renderMerchantPaymentsSelected();
  renderMerchantStatement();
}

function onMerchantPaymentsPageSelect() {
  document.getElementById('mp-amount').value = '';
  document.getElementById('mp-note').value = '';
  renderMerchantPaymentsSelected();
}

function renderMerchantPaymentsSelected() {
  const id = mpSelectedId();
  const box = document.getElementById('mp-selected');
  const form = document.getElementById('mp-form');
  const histEl = document.getElementById('mp-history');
  const histTitle = document.getElementById('mp-history-title');
  const m = id != null ? data.merchants.find(x => x.id === id) : null;
  if (!m) {
    box.innerHTML = '';
    form.style.display = 'none';
    histTitle.textContent = 'آخر التسديدات (كل المتاجر)';
    const all = (data.merchantPayments || []).slice().sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 30);
    histEl.innerHTML = all.length === 0 ? '<div class="empty">ما فيه تسديدات بعد</div>' : all.map(p => {
      const mm = data.merchants.find(x => x.id === p.merchantId);
      return mpHistoryRow(p, mm ? mm.shop : 'تاجر محذوف', false);
    }).join('');
    return;
  }
  const s = computeMerchantLiveStats(id);
  box.innerHTML = `<div class="grid3" style="gap:6px;">
    <div class="stat" style="padding:8px 4px;"><div class="stat-num" style="font-size:14px;">${fmtNum(s.platformDue)}</div><div class="stat-label">مستحق للمنصة (د)</div></div>
    <div class="stat" style="padding:8px 4px;"><div class="stat-num" style="font-size:14px;">${fmtNum(s.paid)}</div><div class="stat-label">المسدَّد (د)</div></div>
    <div class="stat" style="padding:8px 4px;"><div class="stat-num" style="font-size:14px; color:${s.remaining > 0 ? '#DC2626' : '#059669'};">${fmtNum(Math.abs(s.remaining))}</div><div class="stat-label">${s.remaining < 0 ? 'زيادة عند المنصة (د)' : 'المتبقي عليه (د)'}</div></div>
  </div>`;
  form.style.display = '';
  updateMerchantPaymentsPagePreview();
  histTitle.textContent = `سجل تسديدات ${m.shop}`;
  const list = (data.merchantPayments || []).filter(p => p.merchantId === id).sort((a, b) => new Date(b.at) - new Date(a.at));
  histEl.innerHTML = list.length === 0 ? '<div class="empty">ما فيه تسديدات بعد</div>' : list.map(p => mpHistoryRow(p, m.shop, true)).join('');
}

function mpHistoryRow(p, shop, withDelete) {
  return `<div class="list-item" style="align-items:flex-start;">
    <span><b>${fmtNum(p.amount)} د</b>${withDelete ? '' : ' — ' + esc(shop)}${p.note ? ' — ' + esc(p.note) : ''}<br><span style="color:var(--text-mute); font-size:11px;">${orderDateTimeLabel(p.at)}${p.by ? ' — ' + esc(p.by) : ''}</span></span>
    ${withDelete ? `<button class="btn danger small" style="padding:4px 10px; font-size:11px;" onclick="deleteMerchantPaymentFromPage('${esc(String(p.id))}')">حذف</button>` : ''}
  </div>`;
}

function updateMerchantPaymentsPagePreview() {
  const id = mpSelectedId();
  const el = document.getElementById('mp-preview');
  if (id == null || !el) return;
  const amt = parseFloat(document.getElementById('mp-amount').value);
  if (!(amt > 0)) { el.textContent = ''; return; }
  const after = computeMerchantLiveStats(id).remaining - amt;
  el.textContent = after >= 0 ? `بعد التسديد يبقى عليه: ${fmtNum(after)} د` : `بعد التسديد تصير زيادة عند المنصة: ${fmtNum(-after)} د`;
}

function submitMerchantPaymentsPage() {
  if (currentRole !== 'admin' || mpSubmitting) return;
  const id = mpSelectedId();
  const m = data.merchants.find(x => x.id === id);
  if (!m) { showToast('اختار المتجر أول'); return; }
  const amount = parseFloat(document.getElementById('mp-amount').value);
  if (!(amount > 0)) { showToast('اكتب مبلغ التسديد'); return; }
  const note = document.getElementById('mp-note').value.trim();
  const after = computeMerchantLiveStats(id).remaining - amount;
  const msg = `تسجيل تسديد ${fmtNum(amount)} د من ${m.shop}؟ ` + (after >= 0 ? `يبقى عليه ${fmtNum(after)} د.` : `تصير زيادة عند المنصة ${fmtNum(-after)} د.`);
  openConfirmModal('تأكيد التسديد', msg, async () => {
    if (mpSubmitting) return;
    mpSubmitting = true;
    try {
      data.merchantPayments.push({
        id: Date.now() + '-' + Math.random().toString(36).slice(2, 6),
        merchantId: id, amount, note,
        at: new Date().toISOString(),
        by: currentActorLabel()
      });
      await saveData();
      await logAudit('تسديد تاجر', `${m.shop} — ${fmtNum(amount)} د${note ? ' — ' + note : ''}`);
      showToast('تم التسديد وانخصم المبلغ من حساب التاجر وحسابات الأدمن');
      document.getElementById('mp-amount').value = '';
      document.getElementById('mp-note').value = '';
      renderAll();
    } finally { mpSubmitting = false; }
  });
}

function deleteMerchantPaymentFromPage(paymentId) {
  if (currentRole !== 'admin') return;
  const p = (data.merchantPayments || []).find(x => String(x.id) === String(paymentId));
  if (!p) return;
  openConfirmModal('حذف تسديد', `متأكد تريد تحذف تسديد ${fmtNum(p.amount)} د؟ راح يرجع المبلغ للمتبقي على التاجر.`, async () => {
    data.merchantPayments = data.merchantPayments.filter(x => String(x.id) !== String(paymentId));
    await saveData();
    const m = data.merchants.find(x => x.id === p.merchantId);
    await logAudit('حذف تسديد تاجر', `${m ? m.shop : p.merchantId} — ${fmtNum(p.amount)} د`);
    showToast('تم حذف التسديد');
    renderAll();
  });
}
