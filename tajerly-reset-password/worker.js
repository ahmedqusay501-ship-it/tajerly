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

export default {
  async fetch(request, env) {
    const origin = request.headers.get('origin') || '';
    const cors = { 'access-control-allow-origin': ORIGINS.includes(origin) ? origin : SITE,
      'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'POST', vary: 'origin' };
    const reply = (status, data) => new Response(JSON.stringify(data), { status, headers: { ...cors, 'content-type': 'application/json' } });
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (request.method !== 'POST') return reply(405, { error: 'method' });

    try {
      // 1) منو الطالب؟ Google تتحقق من توكن الدخول
      const idToken = (request.headers.get('authorization') || '').replace(/^Bearer /, '');
      if (!idToken) return reply(401, { error: 'login' });
      const who = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + API_KEY, {
        method: 'POST', headers: { 'content-type': 'application/json', referer: SITE + '/' }, body: JSON.stringify({ idToken }) });
      if (!who.ok) return reply(401, { error: 'login' });
      const callerUid = (await who.json()).users[0].localId;

      const { targetUid, newPassword } = await request.json();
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
