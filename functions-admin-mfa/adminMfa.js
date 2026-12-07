// دوال سيرفر: التحقق بخطوتين (TOTP) لحساب الأدمن — تنضاف لمجلد functions/ تبع مشروعك.
//
// داخل functions/index.js:
//   Object.assign(exports, require('./adminMfa'));
// ثم:  firebase deploy --only functions:adminMfaStatus,functions:adminMfaSetupStart,functions:adminMfaSetupConfirm,functions:adminMfaVerify,functions:adminMfaRecover,functions:adminMfaLogout
//
// كيف تشتغل: بعد ما الأدمن يدخل بكلمة المرور، يدخل رمز التطبيق (Google Authenticator / Authy ...).
// السيرفر يتحقق من الرمز ويضيف claim باسم adminMfaUntil لحساب الأدمن (صالح ساعات قليلة).
// قواعد Firestore (firestore.rules) تقدر تطلب هذا الـ claim قبل ما تسمح بأي قراءة/كتابة كأدمن —
// وهذا هو الحماية الحقيقية، لأن الفحص بالمتصفح لوحده يتجاوزه أي أحد يعرف كلمة السر.
//
// السر وأكواد الاسترجاع تنخزن بوثيقة admin_mfa_private/{uid} — مجموعة ما لها أي قاعدة بالـ rules
// (يعني ممنوعة كلياً على المتصفحات) ولا يوصلها غير السيرفر.
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const admin = require('firebase-admin');
const crypto = require('crypto');
if (!admin.apps.length) admin.initializeApp();

const MFA_VALID_MS = 4 * 60 * 60 * 1000;   // صلاحية الـ claim بعد التحقق: 4 ساعات
const MAX_FAILS = 5;                        // محاولات خاطئة قبل القفل
const LOCK_MS = 15 * 60 * 1000;             // مدة القفل: 15 دقيقة
const ISSUER = 'Tajerly Admin';

// ---------- TOTP (RFC 6238) بدون أي مكتبة خارجية ----------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function base32Decode(str) {
  let bits = 0, value = 0; const out = [];
  for (const ch of String(str).replace(/=+$/, '').toUpperCase()) {
    const idx = B32.indexOf(ch); if (idx < 0) continue;
    value = (value << 5) | idx; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
function hotp(secretBuf, counter, digits = 6) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', secretBuf).update(msg).digest();
  const off = h[h.length - 1] & 15;
  const bin = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(bin % (10 ** digits)).padStart(digits, '0');
}
// يرجّع رقم الـ step الصحيح (أو -1). نسمح بخطوة قبل/بعد لفرق الساعة.
function checkTotp(secretB32, code, nowMs = Date.now()) {
  const c = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(c)) return -1;
  const secret = base32Decode(secretB32);
  const step = Math.floor(nowMs / 30000);
  for (const d of [0, -1, 1]) {
    const a = Buffer.from(hotp(secret, step + d)), b = Buffer.from(c);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return step + d;
  }
  return -1;
}
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
function newRecoveryCodes() {
  return Array.from({ length: 8 }, () => {
    const raw = crypto.randomBytes(5).toString('hex'); // 10 حروف
    return raw.slice(0, 5) + '-' + raw.slice(5);
  });
}

// ---------- مساعدات ----------
async function requireAdmin(request) {
  if (!request.auth || !request.auth.uid) throw new HttpsError('unauthenticated', 'سجّل دخول أولاً');
  const snap = await admin.firestore().doc('admins/' + request.auth.uid).get();
  if (!snap.exists) throw new HttpsError('permission-denied', 'مو أدمن');
  return request.auth.uid;
}
const mfaRef = (uid) => admin.firestore().doc('admin_mfa_private/' + uid);

// يتأكد من القفل، ويسجّل المحاولة الخاطئة. يرمي HttpsError لو مقفول.
async function assertNotLocked(ref, doc) {
  const lockUntil = (doc && doc.lockUntil) || 0;
  if (lockUntil > Date.now()) {
    throw new HttpsError('resource-exhausted', 'محاولات كثيرة — انتظر ' + Math.ceil((lockUntil - Date.now()) / 60000) + ' دقيقة');
  }
}
async function registerFail(ref, doc) {
  const fails = ((doc && doc.failCount) || 0) + 1;
  const patch = { failCount: fails };
  if (fails >= MAX_FAILS) { patch.lockUntil = Date.now() + LOCK_MS; patch.failCount = 0; }
  await ref.set(patch, { merge: true });
}
async function grantClaim(uid) {
  const user = await admin.auth().getUser(uid);
  const until = Date.now() + MFA_VALID_MS;
  await admin.auth().setCustomUserClaims(uid, { ...(user.customClaims || {}), adminMfaUntil: until });
  return until;
}

// ---------- الدوال ----------
exports.adminMfaStatus = onCall(async (request) => {
  const uid = await requireAdmin(request);
  const doc = (await mfaRef(uid).get()).data() || {};
  return { enabled: !!doc.enabled };
});

// بداية التفعيل: يولّد سر جديد (غير مفعّل لحد ما الأدمن يثبت إنه ضافه بالتطبيق).
exports.adminMfaSetupStart = onCall(async (request) => {
  const uid = await requireAdmin(request);
  const ref = mfaRef(uid);
  const doc = (await ref.get()).data() || {};
  if (doc.enabled) throw new HttpsError('failed-precondition', 'التحقق بخطوتين مفعّل أصلاً');
  const secret = base32Encode(crypto.randomBytes(20));
  await ref.set({ pendingSecret: secret, enabled: false }, { merge: true });
  const label = encodeURIComponent(ISSUER + ':admin');
  const uri = 'otpauth://totp/' + label + '?secret=' + secret + '&issuer=' + encodeURIComponent(ISSUER) + '&algorithm=SHA1&digits=6&period=30';
  return { secret, uri };
});

// تثبيت التفعيل: لازم رمز صحيح من التطبيق. يرجّع أكواد الاسترجاع (تنعرض مرة وحدة بس).
exports.adminMfaSetupConfirm = onCall(async (request) => {
  const uid = await requireAdmin(request);
  const ref = mfaRef(uid);
  const doc = (await ref.get()).data() || {};
  await assertNotLocked(ref, doc);
  if (!doc.pendingSecret) throw new HttpsError('failed-precondition', 'ابدأ التفعيل أولاً');
  const step = checkTotp(doc.pendingSecret, request.data && request.data.code);
  if (step < 0) { await registerFail(ref, doc); throw new HttpsError('invalid-argument', 'الرمز غير صحيح'); }
  const codes = newRecoveryCodes();
  await ref.set({
    secret: doc.pendingSecret, pendingSecret: admin.firestore.FieldValue.delete(), enabled: true,
    lastStep: step, failCount: 0, lockUntil: 0, recovery: codes.map(sha), enabledAt: Date.now(),
  }, { merge: true });
  const until = await grantClaim(uid);
  return { recoveryCodes: codes, until };
});

// بعد تسجيل الدخول: يتحقق من الرمز ويمنح الـ claim.
exports.adminMfaVerify = onCall(async (request) => {
  const uid = await requireAdmin(request);
  const ref = mfaRef(uid);
  const doc = (await ref.get()).data() || {};
  if (!doc.enabled) throw new HttpsError('failed-precondition', 'التحقق بخطوتين مو مفعّل');
  await assertNotLocked(ref, doc);
  const step = checkTotp(doc.secret, request.data && request.data.code);
  // نمنع إعادة استخدام نفس الرمز (replay): لازم step أكبر من آخر step مقبول.
  if (step < 0 || step <= (doc.lastStep || 0)) { await registerFail(ref, doc); throw new HttpsError('invalid-argument', 'الرمز غير صحيح أو مستخدم'); }
  await ref.set({ lastStep: step, failCount: 0, lockUntil: 0 }, { merge: true });
  return { until: await grantClaim(uid) };
});

// لو ضاع الموبايل: كود استرجاع واحد يدخّلك مرة وحدة (ويُحرق).
exports.adminMfaRecover = onCall(async (request) => {
  const uid = await requireAdmin(request);
  const ref = mfaRef(uid);
  const doc = (await ref.get()).data() || {};
  if (!doc.enabled) throw new HttpsError('failed-precondition', 'التحقق بخطوتين مو مفعّل');
  await assertNotLocked(ref, doc);
  const h = sha(String((request.data && request.data.code) || '').trim().toLowerCase());
  const list = doc.recovery || [];
  if (!list.includes(h)) { await registerFail(ref, doc); throw new HttpsError('invalid-argument', 'كود الاسترجاع غير صحيح'); }
  await ref.set({ recovery: list.filter(x => x !== h), failCount: 0, lockUntil: 0 }, { merge: true });
  return { until: await grantClaim(uid), remaining: list.length - 1 };
});

// عند تسجيل الخروج: نلغي الـ claim فلا يبقى مفتوح لو أحد دخل بنفس الحساب بعدها.
exports.adminMfaLogout = onCall(async (request) => {
  const uid = await requireAdmin(request);
  const user = await admin.auth().getUser(uid);
  const claims = { ...(user.customClaims || {}) }; delete claims.adminMfaUntil;
  await admin.auth().setCustomUserClaims(uid, claims);
  return { ok: true };
});

exports._test = { base32Encode, base32Decode, hotp, checkTotp };
