// Cloudflare Worker يشتغل كل 5 دقائق: يفحص الطلبات المعلّقة ويعلّم المشبوه منها. ما يغيّر أي مبلغ.
import { checkGroup } from './check.js';

const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const enc = o => b64(new TextEncoder().encode(JSON.stringify(o)));

async function token(sa) {
  const now = Math.floor(Date.now() / 1000);
  const body = enc({ alg: 'RS256', typ: 'JWT' }) + '.' + enc({
    iss: sa.client_email, scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 });
  const der = Uint8Array.from(atob(sa.private_key.replace(/-----[^-]+-----|\s/g, '')), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(body));
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: body + '.' + b64(sig) }) });
  if (!r.ok) throw new Error('auth ' + r.status);
  return (await r.json()).access_token;
}

const val = v => 'mapValue' in v ? obj(v.mapValue.fields)
  : 'arrayValue' in v ? (v.arrayValue.values || []).map(val)
  : 'integerValue' in v ? Number(v.integerValue)
  : 'nullValue' in v ? null : Object.values(v)[0];
const obj = f => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, val(v)]));

export default {
  async scheduled(event, env) {
    const sa = JSON.parse(env.FIREBASE_SA);
    const headers = { authorization: 'Bearer ' + await token(sa), 'content-type': 'application/json' };
    const base = `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents`;
    const call = async (url, init = {}) => {
      const r = await fetch(url, { ...init, headers });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`firestore ${r.status}`);
      return r.json();
    };
    const query = async (collectionId, field, value) => (await call(base + ':runQuery', { method: 'POST', body: JSON.stringify({
      structuredQuery: { from: [{ collectionId }], where: { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value } } } }) }))
      .filter(x => x.document).map(x => ({ ...obj(x.document.fields), _name: x.document.name }));

    const pending = await query('orders', 'status', { stringValue: 'pending' });
    if (!pending.length) return;
    const doc = await call(base + '/storage/platform-settings');
    const settings = doc ? JSON.parse(obj(doc.fields).value).settings || {} : {};

    const groups = Map.groupBy(pending, o => `${o.merchantAuthUid}/${o.orderGroupId || o.id}`);
    const merchants = new Map();
    for (const orders of groups.values()) {
      const uid = orders[0].merchantAuthUid;
      if (!merchants.has(uid)) {
        const d = uid ? await call(`${base}/merchants/${encodeURIComponent(uid)}`) : null;
        const ex = d ? await query('commission_exemptions', 'merchantAuthUid', { stringValue: uid }) : [];
        merchants.set(uid, { m: d && obj(d.fields), exempt: new Set(ex.filter(e => e.status === 'approved').map(e => e.productId)) });
      }
      const { m, exempt } = merchants.get(uid);
      const flags = checkGroup(orders, m, exempt, settings);
      for (const o of orders) {
        const f = flags.get(o.id);
        if (JSON.stringify(f) === JSON.stringify(o.integrityFlags || [])) continue;
        await call(`https://firestore.googleapis.com/v1/${o._name}?updateMask.fieldPaths=integrityFlags&currentDocument.exists=true`, {
          method: 'PATCH', body: JSON.stringify({ fields: { integrityFlags: { arrayValue: { values: f.map(s => ({ stringValue: s })) } } } }) });
      }
    }
  }
};
