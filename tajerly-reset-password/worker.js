// تصفير كلمة مرور تاجر/موظف من قبل الأدمن (بدل Cloud Function، يشتغل على خطة Spark المجانية).
const API_KEY = 'AIzaSyA-yka-khM2bHXEJULXp2jG9A6jXuQ8510'; // مفتاح الموقع العلني
const SITE = 'https://tajerly.shop';
const ORIGINS = [SITE, SITE.replace('https://', 'https://www.')];

const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const enc = o => b64(new TextEncoder().encode(JSON.stringify(o)));

async function token(sa) {
  const now = Math.floor(Date.now() / 1000);
  const body = enc({ alg: 'RS256', typ: 'JWT' }) + '.' + enc({
    iss: sa.client_email, scope: 'https://www.googleapis.com/auth/identitytoolkit https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 });
  const der = Uint8Array.from(atob(sa.private_key.replace(/-----[^-]+-----|\s/g, '')), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(body));
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: body + '.' + b64(sig) }) });
  if (!r.ok) throw new Error('auth ' + r.status);
  return (await r.json()).access_token;
}

// ---------- طلبات الزبون (بدون تسجيل دخول): تأكيد رمز التسليم وطلب الإلغاء ----------
// السيرفر يعدّ المحاولات (10 لكل فاتورة)، والقواعد ما تسمح للمتصفح يكتب هاي الحقول مباشرة.
const MAX_TRIES = 10;
const val = v => !v ? undefined : 'integerValue' in v ? Number(v.integerValue) : 'nullValue' in v ? null : Object.values(v)[0];
const digits = s => String(s || '').replace(/[٠-٩۰-۹]/g, d => d.charCodeAt(0) & 15).replace(/\D/g, '');
const normName = s => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
const str = s => ({ stringValue: s });

async function customerAction(body, env) {
  const { action, groupId, ids, code, reason, phone, name } = body;
  const okId = x => Number.isSafeInteger(x) && x > 0;
  if (!okId(groupId) || !Array.isArray(ids) || !ids.length || ids.length > 30 || !ids.every(okId)) return [400, 'input'];
  if (action === 'confirm' && !/^\d{6}$/.test(code)) return [400, 'input'];
  if (action === 'cancel' && !(typeof reason === 'string' && reason.trim() && reason.length <= 500)) return [400, 'input'];

  const sa = JSON.parse(env.FIREBASE_SA);
  const headers = { authorization: 'Bearer ' + await token(sa), 'content-type': 'application/json' };
  const root = `projects/${sa.project_id}/databases/(default)/documents`;
  const api = 'https://firestore.googleapis.com/v1/';
  const get = async path => {
    const r = await fetch(api + root + '/' + path, { headers });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('firestore ' + r.status);
    const f = (await r.json()).fields || {};
    return Object.fromEntries(Object.entries(f).map(([k, v]) => [k, val(v)]));
  };
  const commit = async writes => {
    const r = await fetch(api + root + ':commit', { method: 'POST', headers, body: JSON.stringify({ writes }) });
    if (!r.ok) throw new Error('commit ' + r.status);
    return r.json();
  };
  const patch = (path, fields) => ({ update: { name: `${root}/${path}`, fields },
    updateMask: { fieldPaths: Object.keys(fields) }, currentDocument: { exists: true } });

  const orders = [];
  for (const id of ids) {
    const o = await get('orders/' + id);
    if (!o || (o.orderGroupId ?? o.id) !== groupId) return [404, 'not-found'];
    orders.push({ id, ...o });
  }

  // العدّاد يزيد قبل الفحص وبعملية ذرية، فالطلبات المتوازية ما تتجاوز الحد
  const res = await commit([{ transform: { document: `${root}/attempts/${action}_${groupId}`,
    fieldTransforms: [{ fieldPath: 'n', increment: { integerValue: '1' } }] } }]);
  if (Number(res.writeResults[0].transformResults[0].integerValue) > MAX_TRIES) return [429, 'too-many'];

  const now = new Date().toISOString();
  if (action === 'confirm') {
    const secret = await get('delivery_codes/' + groupId);
    if (!secret || secret.code !== code) return [403, 'wrong'];
    const ready = orders.filter(o => o.status === 'accepted' && o.cancelled !== true && o.deliveryAgentId != null && o.deliveryStatus === 'received_by_shipping');
    if (!ready.length) return [409, 'state'];
    const writes = ready.map(o => patch('orders/' + o.id, { deliveryStatus: str('delivered'), deliveredVia: str('customer_code'), deliveryCodeEntered: str(code) }));
    if (await get('delivery_confirm/' + groupId)) writes.push(patch('delivery_confirm/' + groupId, { confirmed: { booleanValue: true }, confirmedAt: str(now) }));
    await commit(writes);
    return [200, ready.map(o => o.id)];
  }

  // الإلغاء: لازم رقم الهاتف أو الاسم المكتوبين بالطلب نفسه
  const mine = o => (digits(phone) && digits(o.customerPhone) === digits(phone)) || (normName(name) && normName(o.customerName) === normName(name));
  if (!orders.every(mine)) return [403, 'wrong'];
  const open = o => (o.cancelStage || 'none') === 'none' && o.cancelled !== true && !['rejected', 'removed'].includes(o.status)
    && !['with_shipping', 'received_by_shipping', 'delivered'].includes(o.deliveryStatus);
  if (!orders.every(open)) return [409, 'state'];
  await commit(orders.map(o => patch('orders/' + o.id, { cancelStage: str('customer_requested'), cancelRequestReason: str(reason.trim()), cancelRequestedAt: str(now) })));
  return [200, ids];
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('origin') || '';
    const cors = { 'access-control-allow-origin': ORIGINS.includes(origin) ? origin : SITE,
      'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'POST', vary: 'origin' };
    const reply = (status, data) => new Response(JSON.stringify(data), { status, headers: { ...cors, 'content-type': 'application/json' } });
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (request.method !== 'POST') return reply(405, { error: 'method' });

    try {
      const body = await request.json();
      if (body.action === 'confirm' || body.action === 'cancel') {
        // بلا كوكيز ولا توكن، ومتاحة لدومينات المتاجر الخاصة
        cors['access-control-allow-origin'] = '*';
        const [status, out] = await customerAction(body, env);
        return reply(status, status === 200 ? { done: out } : { error: out });
      }

      // 1) منو الطالب؟ Google تتحقق من توكن الدخول
      const idToken = (request.headers.get('authorization') || '').replace(/^Bearer /, '');
      if (!idToken) return reply(401, { error: 'login' });
      const who = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + API_KEY, {
        method: 'POST', headers: { 'content-type': 'application/json', referer: SITE + '/' }, body: JSON.stringify({ idToken }) });
      if (!who.ok) return reply(401, { error: 'login' });
      const callerUid = (await who.json()).users[0].localId;

      const { targetUid, newPassword } = body;
      if (typeof targetUid !== 'string' || !/^[A-Za-z0-9]{1,128}$/.test(targetUid)) return reply(400, { error: 'target' });
      if (typeof newPassword !== 'string' || newPassword.length < 6) return reply(400, { error: 'password' });

      const sa = JSON.parse(env.FIREBASE_SA);
      const headers = { authorization: 'Bearer ' + await token(sa), 'content-type': 'application/json' };
      const exists = async path => {
        const r = await fetch(`https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents/${path}`, { headers });
        if (r.status === 404) return false;
        if (!r.ok) throw new Error('firestore ' + r.status);
        return true;
      };

      // 2) الطالب أدمن، والهدف تاجر أو موظف وليس أدمن
      if (!(await exists('admins/' + callerUid))) return reply(403, { error: 'admin-only' });
      if (await exists('admins/' + targetUid)) return reply(403, { error: 'target' });
      if (!(await exists('merchants/' + targetUid)) && !(await exists('employees/' + targetUid))) return reply(403, { error: 'target' });

      // 3) تغيير كلمة المرور، وvalidSince تلغي الجلسات القديمة
      const r = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${sa.project_id}/accounts:update`, {
        method: 'POST', headers, body: JSON.stringify({ localId: targetUid, password: newPassword, validSince: String(Math.floor(Date.now() / 1000)) }) });
      if (!r.ok) {
        const msg = (await r.json().catch(() => ({}))).error?.message || '';
        if (msg.includes('USER_NOT_FOUND')) return reply(200, { updatedAuth: false });
        throw new Error('update ' + r.status + ' ' + msg);
      }
      return reply(200, { updatedAuth: true, uid: targetUid });
    } catch (e) {
      console.error(e.message);
      return reply(500, { error: 'server' });
    }
  }
};
