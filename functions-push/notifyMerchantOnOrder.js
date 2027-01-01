// دوال السيرفر: إشعارات Push للتاجر وموظفيه، الأدمن، والمندوب وموظفيه.
// الاستخدام داخل functions/index.js:
//   Object.assign(exports, require('./notifyMerchantOnOrder'));
// ثم:  firebase deploy --only functions:notifyMerchantOnOrder,functions:notifyOnOrderUpdate,functions:notifyAdminOnJoin
const { onDocumentCreated, onDocumentUpdated } = require('firebase-functions/v2/firestore');
const admin = require('firebase-admin');
if (!admin.apps.length) admin.initializeApp();
const db = () => admin.firestore();

const uidsOf = (snap) => snap.docs.map((d) => d.id);
const employees = () => db().collection('employees');

const adminUids = async () => uidsOf(await db().collection('admins').get());

async function merchantUids(order) {
  const emps = await employees().where('ownerType', '==', 'merchant').where('merchantId', '==', order.merchantId).get();
  const allowed = emps.docs.filter((d) => d.data().status === 'active' && (d.data().permissions || []).includes('orders'));
  return [String(order.merchantAuthUid), ...allowed.map((d) => d.id)];
}

async function agentUids(agentId) {
  const own = await employees().where('ownerType', '==', 'delivery_agent').where('id', '==', agentId).get();
  const staff = await employees().where('ownerType', '==', 'agent_employee').where('agentId', '==', agentId).get();
  const allowed = staff.docs.filter((d) => (d.data().permissions || []).includes('orders'));
  return [...own.docs, ...allowed].filter((d) => d.data().status === 'active').map((d) => d.id);
}

// key يمنع تكرار الإشعار لفاتورة من عدة قطع (كل قطعة وثيقة لحالها)
async function send(uids, key, title, body) {
  try {
    await db().collection('push_sent').doc(key).create({ at: Date.now() });
  } catch (e) {
    return; // أُرسل مسبقاً
  }
  await Promise.all(uids.map(async (uid) => {
    const snap = await db().collection('push_tokens').doc(uid).get();
    const tokens = snap.exists && Array.isArray(snap.data().tokens) ? snap.data().tokens : [];
    if (!tokens.length) return;
    const res = await admin.messaging().sendEachForMulticast({
      tokens,
      // data فقط حتى يعرضه sw.js بنفسه بنفس الشكل بكل المتصفحات
      data: { title, body, url: '/', tag: key },
      webpush: { headers: { Urgency: 'high', TTL: '3600' } }
    });
    const dead = tokens.filter((t, i) => {
      const code = res.responses[i].error && res.responses[i].error.code;
      return code === 'messaging/registration-token-not-registered' || code === 'messaging/invalid-registration-token';
    });
    if (dead.length) await snap.ref.update({ tokens: tokens.filter((t) => !dead.includes(t)) });
  }));
}

exports.notifyMerchantOnOrder = onDocumentCreated('orders/{id}', async (event) => {
  const order = event.data && event.data.data();
  if (!order || !order.merchantAuthUid) return;
  const group = String(order.orderGroupId || event.params.id);
  await send(await merchantUids(order), 'new_' + group, 'طلب جديد 🛍️', 'وصلك طلب جديد، افتح لوحة التاجر لمراجعته');
});

exports.notifyOnOrderUpdate = onDocumentUpdated('orders/{id}', async (event) => {
  const a = event.data.before.data();
  const b = event.data.after.data();
  const group = String(b.orderGroupId || event.params.id);
  const minute = Math.floor(Date.now() / 60000);
  const key = (kind) => `${kind}_${group}_${minute}`;
  const became = (field, value) => a[field] !== value && b[field] === value;
  const jobs = [];
  const toAdmin = (kind, title) => jobs.push(adminUids().then((u) => send(u, key(kind), title, 'افتح لوحة الإدارة')));

  if (became('removalStatus', 'requested')) toAdmin('removal', 'طلب حذف قطعة من فاتورة');
  if (became('cancelStage', 'customer_requested') || became('cancelStage', 'merchant_approved')) toAdmin('cancel', 'طلب إلغاء');
  if (became('cancelStage', 'customer_requested')) {
    jobs.push(merchantUids(b).then((u) => send(u, key('mcancel'), 'زبون طلب إلغاء', 'افتح لوحة التاجر')));
  }
  if (became('deliveryStatus', 'with_shipping')) toAdmin('delivery', 'طلب جاهز للتوصيل');
  if (became('returnStage', 'requested')) toAdmin('return', 'الزبون رفض الاستلام — طلب إرجاع');
  const toMerchant = (kind, title) => jobs.push(merchantUids(b).then((u) => send(u, key(kind), title, 'افتح لوحة التاجر')));
  if (became('returnStage', 'approved')) toMerchant('rok', 'تمت الموافقة على الإرجاع ورجع العدد للمخزون');
  if (became('returnStage', 'denied')) toMerchant('rno', 'الإدارة رفضت طلب الإرجاع');
  // «غير واصل» من المندوب أو الأدمن (بدون طلب إرجاع)
  if (became('deliveryStatus', 'returned') && b.returnStage !== 'approved') {
    toAdmin('ret', 'طلب مرجّع (غير واصل)');
    toMerchant('mret', 'طلبك رجع (غير واصل)');
  }
  if (b.deliveryAgentId != null && b.deliveryAgentId !== a.deliveryAgentId) {
    jobs.push(agentUids(b.deliveryAgentId).then((u) => send(u, key('agent'), 'فاتورة توصيل جديدة', 'توكلت لك فاتورة، افتح طلباتك')));
  }
  await Promise.all(jobs);
});

exports.notifyAdminOnJoin = onDocumentCreated('join_requests/{id}', async (event) => {
  await send(await adminUids(), 'join_' + event.params.id, 'طلب انضمام تاجر جديد', 'افتح لوحة الإدارة');
});
