// ---------- كود المروّج (إحالة التجار) ----------
// الموقع يسجّل فقط «من جلب كل محل» (referrerCode). حسابات المروّجين وعمولاتهم وتسديداتهم
// تُدار بملف Excel خارج الموقع (tajerly-promoters.xlsx) — تصدّر منه المحلات من هنا بملف CSV.

function normalizeReferrerCode(v) {
  return String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
}

// رابط الإحالة يفتح صفحة انضمام التجار مع الكود: ?join=1&ref=CODE — نملأ الخانة تلقائياً.
(function () {
  const _show = window.showJoinScreen;
  if (typeof _show !== 'function') return;
  window.showJoinScreen = function () {
    const r = _show.apply(this, arguments);
    try {
      const input = document.getElementById('req-ref');
      if (input && !input.value) {
        const fromUrl = normalizeReferrerCode(new URLSearchParams(location.search).get('ref'));
        if (fromUrl) input.value = fromUrl;
      }
    } catch (e) { /* خانة اختيارية — لا نوقف الصفحة */ }
    return r;
  };
})();

// ===== أدمن: نسخ رابط إحالة لمروّج =====
function copyReferralLink() {
  const code = normalizeReferrerCode((document.getElementById('ref-link-code') || {}).value);
  if (!code) { showToast('اكتب كود المروّج أولاً (حروف إنكليزية وأرقام)'); return; }
  const url = joinLinkUrl() + '&ref=' + code;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(url).then(() => showToast('تم نسخ رابط المروّج ' + code), () => showToast('تعذر النسخ: ' + url));
  } else { showToast(url); }
}

// ===== أدمن: تصدير المحلات (مع كود المروّج) إلى CSV يفتح بـ Excel =====
// الأعمدة A–E تطابق ورقة «المحلات» بالإكسل (انسخها كما هي)، وآخر عمود = عدد دفعات الاشتراك المسجلة بالموقع.
function _csvCell(v) {
  let s = String(v == null ? '' : v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // يمنع تنفيذ المعادلات لو كان النص يبدأ برمز خطر (CSV injection)
  return '"' + s.replace(/"/g, '""') + '"';
}
function exportReferralsCsv() {
  if (currentRole !== 'admin') return;
  const onlyRef = !!(document.getElementById('ref-export-only') || {}).checked;
  const paidCount = {};
  (data.subscriptionPayments || []).forEach(p => { paidCount[p.merchantId] = (paidCount[p.merchantId] || 0) + 1; });
  const rows = [['تاريخ التسجيل', 'اسم المحل', 'اسم صاحب المحل', 'الهاتف', 'كود المروّج', 'الحالة', 'عدد دفعات الاشتراك المسجلة بالموقع']];
  data.merchants
    .filter(m => !onlyRef || m.referrerCode)
    .forEach(m => {
      // التجار الجدد: id = وقت الإنشاء × 1000؛ القدامى ما عندهم تاريخ محفوظ فنتركه فارغاً
      const ms = Number(m.id) > 1e14 ? Math.floor(Number(m.id) / 1000) : 0;
      const d = ms ? new Date(ms).toISOString().slice(0, 10) : '';
      rows.push([d, m.shop, m.name, m.phone, m.referrerCode || '', m.status, paidCount[m.id] || 0]);
    });
  const csv = '\uFEFF' + rows.map(r => r.map(_csvCell).join(',')).join('\r\n'); // BOM لعرض العربي صحيحاً بالإكسل
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = 'tajerly-merchants-' + new Date().toISOString().slice(0, 10) + '.csv';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  showToast('تم تصدير ' + (rows.length - 1) + ' محل');
}
