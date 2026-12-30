// ---------- حماية دخول الأدمن: قفل المحاولات الفاشلة + التحقق بخطوتين (TOTP) ----------
// الرمز يتحقق منه Firebase Authentication نفسه (Identity Platform)، بدون دوال سيرفر.
// قفل المحاولات بالمتصفح فقط.

// ===== 1) قفل المحاولات الفاشلة (لكل اسم مستخدم، على هذا المتصفح) =====
const LOGIN_THROTTLE_KEY = 'tajerly-login-throttle';
const LOGIN_MAX_FAILS = 5;                 // بعد 5 محاولات خاطئة يبدأ القفل
const LOGIN_LOCK_BASE_MS = 60 * 1000;      // أول قفل: دقيقة، وبعدها يتضاعف (2، 4، 8 ...)
const LOGIN_LOCK_MAX_MS = 30 * 60 * 1000;  // أقصى قفل: 30 دقيقة
function _throttleLoad() {
  try { return JSON.parse(localStorage.getItem(LOGIN_THROTTLE_KEY) || '{}') || {}; } catch (e) { return {}; }
}
function _throttleSave(o) { try { localStorage.setItem(LOGIN_THROTTLE_KEY, JSON.stringify(o)); } catch (e) {} }
function loginThrottleRemaining(username) {
  const rec = _throttleLoad()[String(username || '').toLowerCase()];
  return rec && rec.lockUntil > Date.now() ? rec.lockUntil - Date.now() : 0;
}
function loginThrottleFail(username) {
  const key = String(username || '').toLowerCase();
  const all = _throttleLoad();
  const rec = all[key] || { fails: 0, level: 0, lockUntil: 0 };
  rec.fails += 1;
  if (rec.fails >= LOGIN_MAX_FAILS) {
    rec.lockUntil = Date.now() + Math.min(LOGIN_LOCK_BASE_MS * Math.pow(2, rec.level), LOGIN_LOCK_MAX_MS);
    rec.level += 1; rec.fails = 0;
  }
  all[key] = rec; _throttleSave(all);
}
function loginThrottleClear(username) {
  const key = String(username || '').toLowerCase();
  const all = _throttleLoad();
  if (all[key]) { delete all[key]; _throttleSave(all); }
}

// ===== 2) نافذة إدخال رمز التحقق عند الدخول =====
// ترجع الرمز أو null إذا ألغى الأدمن.
function _mfaPrompt(message) {
  return new Promise((resolve) => {
    const ov = document.createElement('div');
    ov.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,.6);z-index:100000;display:flex;align-items:center;justify-content:center;padding:16px;';
    const box = document.createElement('div');
    box.style.cssText = 'background:var(--surface,#fff);color:var(--ink,#0F172A);border:1px solid var(--border,#E2E8F0);border-radius:14px;max-width:360px;width:100%;padding:18px;direction:rtl;text-align:right;';
    const h = document.createElement('div'); h.style.cssText = 'font-weight:800;font-size:16px;margin-bottom:6px;'; h.textContent = 'التحقق بخطوتين';
    const p = document.createElement('div'); p.style.cssText = 'font-size:13px;color:var(--text-mute,#64748B);margin-bottom:10px;'; p.textContent = message || 'اكتب الرمز المكوّن من 6 أرقام من تطبيق المصادقة.';
    const inp = document.createElement('input'); inp.inputMode = 'numeric'; inp.autocomplete = 'one-time-code'; inp.maxLength = 6; inp.placeholder = '000000'; inp.style.cssText = 'width:100%;text-align:center;font-size:20px;letter-spacing:4px;';
    const row = document.createElement('div'); row.style.cssText = 'display:flex;gap:8px;margin-top:12px;';
    const ok = document.createElement('button'); ok.className = 'btn'; ok.textContent = 'تأكيد'; ok.style.flex = '1';
    const cancel = document.createElement('button'); cancel.className = 'btn secondary'; cancel.textContent = 'إلغاء';
    const done = (v) => { ov.remove(); resolve(v); };
    ok.onclick = () => { const c = inp.value.trim(); if (c) done(c); };
    cancel.onclick = () => done(null);
    inp.onkeydown = (e) => { if (e.key === 'Enter') ok.click(); };
    row.append(ok, cancel); box.append(h, p, inp, row); ov.appendChild(box); document.body.appendChild(ov); inp.focus();
  });
}

// ===== 3) بطاقة التفعيل داخل إعدادات الأدمن =====
function renderAdminMfaCard() {
  const card = document.getElementById('admin-mfa-card');
  if (!card) return;
  card.replaceChildren();
  const title = document.createElement('div'); title.className = 'card-title'; title.textContent = 'التحقق بخطوتين';
  const body = document.createElement('div'); card.append(title, body);
  const say = (t, color) => { const d = document.createElement('div'); d.className = 'subtitle'; if (color) d.style.color = color; d.textContent = t; body.appendChild(d); return d; };
  if (!window.authApi || !window.authApi.mfaStart) { say('غير متاح حالياً.'); return; }
  if (window.authApi.mfaEnabled()) { say('✅ مفعّل — يُطلب منك رمز من التطبيق عند كل تسجيل دخول.', '#059669'); return; }
  say('غير مفعّل. فعّله لحماية حساب الأدمن حتى لو انسرقت كلمة المرور.', '#B45309');
  const btn = document.createElement('button'); btn.className = 'btn small'; btn.style.marginTop = '8px'; btn.textContent = 'تفعيل التحقق بخطوتين';
  const err = document.createElement('div'); err.className = 'auth-error';
  body.append(btn, err);
  const explain = (e) => ({
    'auth/requires-recent-login': 'سجّل خروج وادخل من جديد، وبعدها فعّل.',
    'auth/unverified-email': 'حساب الأدمن مو «موثّق». نفّذ خطوة emailVerified بملف ADMIN-2FA-SETUP.md.',
    'auth/operation-not-allowed': 'TOTP مو مفعّل بالمشروع. نفّذ خطوة التشغيل بملف ADMIN-2FA-SETUP.md.',
    'auth/invalid-verification-code': 'الرمز غير صحيح'
  })[e && e.code] || ('تعذّر التفعيل: ' + ((e && e.code) || ''));
  btn.onclick = async () => {
    btn.disabled = true; err.textContent = '';
    try {
      const { key: secret, uri, confirm } = await window.authApi.mfaStart();
      body.replaceChildren();
      say('1) افتح Google Authenticator أو Authy ← إضافة حساب ← إدخال مفتاح يدوياً، وأدخل هذا المفتاح:');
      const key = document.createElement('div'); key.style.cssText = 'font-family:monospace;font-size:15px;direction:ltr;text-align:center;padding:8px;background:var(--surface-2,#F8FAFC);border:1px dashed var(--border,#E2E8F0);border-radius:8px;margin:6px 0;user-select:all;word-break:break-all;'; key.textContent = secret; body.appendChild(key);
      const a = document.createElement('a'); a.href = uri; a.textContent = 'أو افتحه مباشرة بتطبيق المصادقة (من الموبايل)'; a.style.fontSize = '12px'; body.appendChild(a);
      say('2) اكتب الرمز اللي يظهر بالتطبيق للتأكيد:').style.marginTop = '10px';
      const inp = document.createElement('input'); inp.inputMode = 'numeric'; inp.maxLength = 6; inp.placeholder = '000000';
      const go = document.createElement('button'); go.className = 'btn small'; go.textContent = 'تأكيد وتفعيل';
      body.append(inp, err, go);
      go.onclick = async () => {
        go.disabled = true; err.textContent = '';
        try { await confirm(inp.value.trim()); renderAdminMfaCard(); }
        catch (e) { err.textContent = explain(e); go.disabled = false; }
      };
    } catch (e) { err.textContent = explain(e); btn.disabled = false; }
  };
}
// يرسم البطاقة تلقائياً عند دخول الأدمن، ويذكّره مرة وحدة بالجلسة إذا ما فعّلها.
(function () {
  const _enter = window.enterApp;
  if (typeof _enter !== 'function') return;
  window.enterApp = function (role) {
    const r = _enter.apply(this, arguments);
    if (role === 'admin') setTimeout(() => {
      renderAdminMfaCard();
      if (window.authApi && window.authApi.mfaEnabled && !window.authApi.mfaEnabled() && typeof showToast === 'function') showToast('نصيحة أمنية: فعّل التحقق بخطوتين من الإعدادات لحماية حساب الأدمن', 8000);
    }, 400);
    return r;
  };
})();
