// =====================================================================================
// "كشف التسديد" (للأدمن فقط) — منو مسدد، منو ما مسدد، وشكد باقي برصيد كل تاجر للمنصة.
//
// "تصفير الكشف" يبدي فترة جديدة: عمود "المسدَّد" يحسب من لحظة التصفير. ما يمسح أي تسديد،
// و"المتبقي" يضل محسوب من كل الحساب (مستحقات المنصة − كل التسديدات)، فالديون ما تضيع.
// =====================================================================================

const MS_STATUS = {
  unpaid:  { label: 'ما مسدد',     color: '#DC2626' },
  partial: { label: 'مسدد جزئياً', color: '#EA580C' },
  paid:    { label: 'مسدد',        color: '#059669' },
  none:    { label: 'ما عليه شي',  color: '#6B7280' }
};

function merchantStatementRows() {
  const time = iso => iso ? new Date(iso).getTime() : 0;
  return data.merchants.map(m => {
    const s = computeMerchantLiveStats(m.id);
    const payments = (data.merchantPayments || []).filter(p => p.merchantId === m.id);
    // بداية فترة التاجر = الأحدث بين تصفير الكل وتصفيره هو
    const ownReset = (data.merchantSheetResets || {})[m.id] || '';
    const since = Math.max(time(data.merchantSheetResetAt), time(ownReset));
    const periodPaid = payments.filter(p => new Date(p.at).getTime() > since)
      .reduce((a, p) => a + (Number(p.amount) || 0), 0);
    const lastAt = payments.reduce((a, p) => (!a || new Date(p.at) > new Date(a) ? p.at : a), '');
    let status;
    if (s.remaining > 0) status = periodPaid > 0 ? 'partial' : 'unpaid';
    else status = (s.platformDue > 0 || s.paid > 0) ? 'paid' : 'none';
    return { m, due: s.platformDue, periodPaid, remaining: s.remaining, lastAt, status, ownReset };
  })
    // المتجر المعطَّل يبقى بالكشف إذا عنده رصيد (دين أو زيادة)
    .filter(r => r.m.status === 'active' || r.remaining !== 0)
    .sort((a, b) => b.remaining - a.remaining);
}

function filteredMerchantStatementRows() {
  const el = document.getElementById('ms-filter');
  const f = el ? el.value : 'all';
  return merchantStatementRows().filter(r => f === 'all' || r.status === f);
}

function msDate(iso) { return iso ? new Date(iso).toLocaleDateString('en-GB') : '—'; }

function renderMerchantStatement() {
  const list = document.getElementById('ms-list');
  if (!list || currentRole !== 'admin') return;
  const reset = data.merchantSheetResetAt;
  document.getElementById('ms-period').textContent = reset
    ? `المسدَّد محسوب من تاريخ التصفير ${msDate(reset)}، والمتبقي من كل الحساب.`
    : 'المسدَّد والمتبقي محسوبين من كل الحساب.';
  const hasOwn = Object.keys(data.merchantSheetResets || {}).length > 0;
  document.getElementById('ms-undo').style.display = reset || hasOwn ? '' : 'none';
  const rows = filteredMerchantStatementRows();
  list.innerHTML = rows.length === 0 ? '<div class="empty">ما فيه تجار بهذا التصنيف</div>' : `
    <table style="width:100%; font-size:12px;">
      <thead><tr><th>المتجر</th><th>الحالة</th><th>المسدَّد (د)</th><th>المتبقي (د)</th><th>آخر تسديد</th><th></th></tr></thead>
      <tbody>${rows.map(r => `<tr>
        <td>${esc(r.m.shop)}</td>
        <td style="color:${MS_STATUS[r.status].color}; font-weight:700;">${MS_STATUS[r.status].label}</td>
        <td>${fmtNum(r.periodPaid)}</td>
        <td>${r.remaining < 0 ? 'زيادة ' + fmtNum(-r.remaining) : fmtNum(r.remaining)}</td>
        <td>${msDate(r.lastAt)}</td>
        <td style="white-space:nowrap;">
          <button class="btn danger small" style="margin:0; padding:2px 8px;" onclick="resetOneMerchantStatement(${r.m.id})">تصفير</button>
          ${r.ownReset ? `<button class="btn secondary small" style="margin:0; padding:2px 8px;" onclick="undoOneMerchantStatementReset(${r.m.id})">إرجاع</button>` : ''}
        </td>
      </tr>`).join('')}</tbody>
    </table>`;
}

function exportMerchantStatementExcel() {
  if (currentRole !== 'admin') return;
  if (typeof XLSX === 'undefined') { showToast('تعذر تحميل مكتبة تصدير الإكسل — تأكد من اتصالك بالإنترنت'); return; }
  const rows = filteredMerchantStatementRows();
  if (rows.length === 0) { showToast('ما فيه تجار بهذا التصنيف'); return; }
  const sheet = rows.map(r => ({
    'المتجر': r.m.shop,
    'رقم الهاتف': r.m.phone || '',
    'الحالة': MS_STATUS[r.status].label,
    'مستحقات المنصة الكلية (د)': r.due,
    'المسدَّد بالفترة (د)': r.periodPaid,
    'المتبقي (د) — السالب يعني زيادة': r.remaining,
    'آخر تسديد': msDate(r.lastAt)
  }));
  sheet.push({
    'المتجر': 'المجموع',
    'مستحقات المنصة الكلية (د)': rows.reduce((a, r) => a + r.due, 0),
    'المسدَّد بالفترة (د)': rows.reduce((a, r) => a + r.periodPaid, 0),
    'المتبقي (د) — السالب يعني زيادة': rows.reduce((a, r) => a + r.remaining, 0)
  });
  const ws = XLSX.utils.json_to_sheet(sheet);
  ws['!cols'] = [24, 16, 14, 22, 20, 30, 14].map(wch => ({ wch }));
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, 'كشف التسديد');
  XLSX.writeFile(wb, `tajerly-payments-${new Date().toISOString().slice(0, 10)}.xlsx`);
}

function setMerchantStatementReset(apply, auditLabel, toast, detail) {
  return async () => {
    apply();
    if (await saveData() === false) return;
    await logAudit(auditLabel, detail || '');
    showToast(toast);
    renderAll();
  };
}

function resetMerchantStatement() {
  if (currentRole !== 'admin') return;
  openConfirmModal('تصفير كل التجار', 'يبدي فترة جديدة وعمود المسدَّد يرجع صفر. سجل التسديدات والديون المتبقية ما تنمسح. نزّل Excel قبلها إذا تريد تحتفظ بالكشف الحالي.',
    setMerchantStatementReset(() => { data.merchantSheetResetAt = new Date().toISOString(); data.merchantSheetResets = {}; }, 'تصفير كشف التسديد', 'تم تصفير الكشف'));
}

function undoMerchantStatementReset() {
  if (currentRole !== 'admin') return;
  openConfirmModal('عرض كل الفترات', 'عمود المسدَّد يرجع يحسب كل التسديدات من أول الحساب.',
    setMerchantStatementReset(() => { data.merchantSheetResetAt = ''; data.merchantSheetResets = {}; }, 'إلغاء تصفير كشف التسديد', 'رجع الكشف لكل الفترات'));
}

function resetOneMerchantStatement(id) {
  if (currentRole !== 'admin') return;
  const m = data.merchants.find(x => x.id === id);
  if (!m) return;
  openConfirmModal('تصفير تاجر', `تصفير المسدَّد بالكشف لـ ${m.shop} فقط؟ سجل تسديداته ودينه المتبقي ما ينمسحون.`,
    setMerchantStatementReset(() => { data.merchantSheetResets = { ...data.merchantSheetResets, [id]: new Date().toISOString() }; },
      'تصفير كشف تاجر', 'تم تصفير ' + m.shop, m.shop));
}

// يلغي تصفير التاجر الخاص فقط — إذا أكو "تصفير الكل" يبقى ساري عليه
function undoOneMerchantStatementReset(id) {
  if (currentRole !== 'admin') return;
  const m = data.merchants.find(x => x.id === id);
  if (!m) return;
  openConfirmModal('إرجاع تاجر', `ترجيع المسدَّد بالكشف لـ ${m.shop} مثل ما كان قبل تصفيره؟`,
    setMerchantStatementReset(() => { const next = { ...data.merchantSheetResets }; delete next[id]; data.merchantSheetResets = next; },
      'إرجاع كشف تاجر', 'رجع كشف ' + m.shop, m.shop));
}
