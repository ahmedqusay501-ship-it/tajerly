// ---------- REAL BACKEND STORAGE (Firebase Firestore) ----------
// All merchants, customers, and the admin read/write the SAME data, from any device,
// any browser, anywhere — because it's stored centrally on Firebase, not in the local browser.
//
// IMPORTANT: Firebase is loaded below with a *dynamic* import() inside a try/catch —
// not a static "import ... from ..." at the top of the file. A static import that fails
// to load (blocked CDN, dropped connection, ad-blocker, etc.) stops this ENTIRE module
// script from ever running — meaning every button on the whole page, including the
// login button, would silently do nothing, with no visible error. A dynamic import lets
// us catch that failure here and keep the app usable (with a clear warning) instead of
// the whole page going dead.
const firebaseConfig = {
  apiKey: "AIzaSyA-yka-khM2bHXEJULXp2jG9A6jXuQ8510",
  authDomain: "billionaire-e8b22.firebaseapp.com",
  projectId: "billionaire-e8b22",
  storageBucket: "billionaire-e8b22.firebasestorage.app",
  messagingSenderId: "505538118485",
  appId: "1:505538118485:web:b18514aa14d9c87632a5dc",
  measurementId: "G-9T6RZW451P"
};

window.__usingLocalFallback = false;

async function initStorage() {
  try {
    // [أداء] الأربع مكتبات تُحمَّل بالتوازي (قبل كانت وحدة بعد الثانية = شلال بطيء)
    const [_fbApp, _fbStore, _fbAuth, _fbFns] = await Promise.all([
      import("https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js"),
      import("https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js"),
      import("https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js"),
      import("https://www.gstatic.com/firebasejs/10.12.2/firebase-functions.js")
    ]);
    const { initializeApp } = _fbApp;
    const { initializeFirestore, doc, getDoc, setDoc, deleteDoc, collection, getDocs, query, where, increment, writeBatch } = _fbStore;
    const { getAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut: authSignOut, updatePassword, multiFactor, getMultiFactorResolver, TotpMultiFactorGenerator } = _fbAuth;
    const { getFunctions, httpsCallable } = _fbFns;
    const firebaseApp = initializeApp(firebaseConfig);
    // [أمان] Firebase App Check — يربط طلبات Firestore/Functions بموقعك الحقيقي فقط، فيصعّب إساءة استخدام
    // المفتاح العلني (طلبات وهمية/سبام من سكربتات خارجية). يبقى معطّلاً (لا يغيّر أي سلوك) لحين وضع مفتاح
    // reCAPTCHA v3 هنا بعد تفعيل App Check من Firebase Console — الخطوات بملف SECURITY-DEPLOY.md.
    const APP_CHECK_SITE_KEY = ''; // مثال: '6Lc...'  (reCAPTCHA v3 site key — علني بطبيعته)
    if (APP_CHECK_SITE_KEY) {
      try {
        const { initializeAppCheck, ReCaptchaV3Provider } = await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-app-check.js");
        initializeAppCheck(firebaseApp, { provider: new ReCaptchaV3Provider(APP_CHECK_SITE_KEY), isTokenAutoRefreshEnabled: true });
      } catch (e) { console.warn('App Check init failed:', e); }
    }
    // Auto-detect long-polling: some Iraqi ISPs/networks stall Firestore's WebChannel streams,
    // leaving dozens of "pending" channel requests. This falls back to long-polling when needed.
    const db = initializeFirestore(firebaseApp, { experimentalAutoDetectLongPolling: true });
    const auth = getAuth(firebaseApp);
    const functionsApi = getFunctions(firebaseApp);

    // Secondary, fully isolated Auth instance used ONLY when the admin creates a new
    // merchant account. Firebase's client SDK auto-signs-in as whatever account you just
    // created — without this second instance, approving a merchant would silently log the
    // admin out of their own session and into the new merchant's account instead.
    const secondaryApp = initializeApp(firebaseConfig, "account-creation");
    const secondaryAuth = getAuth(secondaryApp);

    // Firebase Authentication only understands emails, not usernames — so every username
    // in this app maps deterministically to a fake, never-emailed address on a fixed domain.
    // The person never sees this; they keep typing a plain username everywhere in the UI.
    const emailFor = (username) => username.trim().toLowerCase().replace(/\s+/g, '') + '@billionaire.local';

    // The admin's real Firebase Auth identity uses ONE fixed internal email, separate from
    // their visible username (which the admin can rename anytime in Settings). If it were
    // derived from the username like merchants/employees, renaming the admin username would
    // orphan the old Firebase Auth account and break write access until manually fixed. This
    // fixed identity never changes; only its password is kept in sync with whatever password
    // the admin currently uses to log in.
    const ADMIN_AUTH_EMAIL = 'platform-admin@billionaire.local';

    // دخول الأدمن: إذا الحساب مفعّل عليه TOTP، Firebase يرفض كلمة السر وحدها ويطلب الرمز.
    async function adminSignIn(password) {
      try { return await signInWithEmailAndPassword(auth, ADMIN_AUTH_EMAIL, password); }
      catch (e) {
        if (!e || e.code !== 'auth/multi-factor-auth-required') throw e;
        const resolver = getMultiFactorResolver(auth, e);
        const hint = resolver.hints.find(h => h.factorId === TotpMultiFactorGenerator.FACTOR_ID);
        let msg = '';
        while (hint) {
          const code = await _mfaPrompt(msg);
          if (!code) break;
          try { return await resolver.resolveSignIn(TotpMultiFactorGenerator.assertionForSignIn(hint.uid, code)); }
          catch (err) {
            if (err.code !== 'auth/invalid-verification-code') break;
            msg = 'الرمز غير صحيح، حاول مرة ثانية.';
          }
        }
        throw Object.assign(new Error('admin-mfa-failed'), { code: 'admin-mfa-failed' });
      }
    }

    window.authApi = {
      // طلبات الزبون تمر على السيرفر (يعدّ المحاولات ويتحقق) بدل الكتابة المباشرة
      async customerAction(body) {
        const res = await fetch('https://tajerly-reset-password.ahmedqusay501.workers.dev/', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
        const out = await res.json().catch(() => ({}));
        return { status: res.status, done: out.done || [] };
      },
      mfaEnabled() { return !!auth.currentUser && multiFactor(auth.currentUser).enrolledFactors.length > 0; },
      async mfaStart() {
        const user = auth.currentUser;
        const secret = await TotpMultiFactorGenerator.generateSecret(await multiFactor(user).getSession());
        return {
          key: secret.secretKey,
          uri: secret.generateQrCodeUrl('admin', 'Tajerly'),
          confirm: code => multiFactor(user).enroll(TotpMultiFactorGenerator.assertionForEnrollment(secret, code), 'admin')
        };
      },
      emailFor,
      async signIn(username, password) {
        const cred = await signInWithEmailAndPassword(auth, emailFor(username), password);
        return cred.user.uid;
      },
      async signOutMain() { await authSignOut(auth); },
      // استدعاء دالة سيرفر (callable) بتوكن المستخدم الحالي.
      async callFunction(name, payload) { return httpsCallable(functionsApi, name)(payload || {}); },
      async createAccount(username, password) {
        const cred = await createUserWithEmailAndPassword(secondaryAuth, emailFor(username), password);
        await authSignOut(secondaryAuth); // clean up the isolated session — admin's own login is untouched
        return cred.user.uid;
      },
      // Establishes a REAL Firebase Auth session for the admin — required for isAdmin() in
      // firestore.rules to grant write access at all. Tries signing in with whatever password
      // the admin just typed on the login screen; if no such Firebase account exists yet
      // (very first login after this feature was added) or the stored Auth password has
      // drifted out of sync, it (re)creates/repairs it in place using that same password so
      // the two stay identical going forward. Returns the UID so the caller can tell the
      // admin, on first run, to register it once in the 'admins' collection (Console-only —
      // firestore.rules deliberately blocks writing that collection from the app itself).
      async ensureAdminAuth(password) {
        try {
          const cred = await adminSignIn(password);
          return { uid: cred.user.uid, justCreated: false };
        } catch (e) {
          if (e && e.code === 'auth/user-not-found') {
            const cred = await createUserWithEmailAndPassword(auth, ADMIN_AUTH_EMAIL, password);
            return { uid: cred.user.uid, justCreated: true };
          }
          // Newer Firebase projects have Email Enumeration Protection enabled by default,
          // which makes the sign-in API return the generic 'auth/invalid-credential' for
          // BOTH "no such account" and "wrong password" instead of distinguishing them like
          // older projects did with 'auth/user-not-found' / 'auth/wrong-password'. So on
          // 'auth/invalid-credential' we first try to create the account (covers the "no
          // such account yet" case); if an account already exists, creation itself will fail
          // with 'auth/email-already-in-use', which tells us it was really a wrong-password
          // situation.
          if (e && e.code === 'auth/invalid-credential') {
            try {
              const cred = await createUserWithEmailAndPassword(auth, ADMIN_AUTH_EMAIL, password);
              return { uid: cred.user.uid, justCreated: true };
            } catch (createErr) {
              if (createErr && createErr.code === 'auth/email-already-in-use') {
                const err = new Error('admin-auth-password-mismatch');
                err.code = 'admin-auth-password-mismatch';
                throw err;
              }
              throw createErr;
            }
          }
          if (e && e.code === 'auth/wrong-password') {
            // A Firebase account exists but with an older password (e.g. it was changed
            // locally before this sync existed). Only fixable while already signed in as
            // that same account, which we're not — surface this so the caller can tell the
            // admin plainly instead of failing every write silently forever.
            const err = new Error('admin-auth-password-mismatch');
            err.code = 'admin-auth-password-mismatch';
            throw err;
          }
          throw e;
        }
      },
      // Keeps the admin's real Firebase Auth password identical to whatever password they
      // just set locally (Settings → admin credentials). Uses the client SDK's own
      // "change my own password" call — no Cloud Function needed here, unlike resetting
      // someone ELSE's password, because the admin IS currently signed in as this account.
      // Preferred admin login: the password is verified by Firebase Authentication itself, so no
      // password (or hash) has to exist in any readable document. Throws on a wrong password.
      async signInAdmin(password) {
        const cred = await adminSignIn(password);
        return cred.user.uid;
      },
      // True only if this uid has a document in the `admins` collection (console-only to create,
      // see firestore.rules). A signed-in account that isn't registered there is NOT an admin.
      async isRegisteredAdmin(uid) {
        try { const snap = await getDoc(doc(db, 'admins', uid)); return snap.exists(); }
        catch (e) { return false; }
      },
      // Re-checks the admin's CURRENT password with Firebase (used by "change admin credentials").
      async verifyAdminPassword(password) {
        try { await signInWithEmailAndPassword(auth, ADMIN_AUTH_EMAIL, password); return true; }
        // طلب الرمز الثاني يعني إن كلمة المرور نفسها صحيحة
        catch (e) { return e.code === 'auth/multi-factor-auth-required'; }
      },
      async syncAdminAuthPassword(newPassword) {
        if (!auth.currentUser) return false;
        await updatePassword(auth.currentUser, newPassword);
        return true;
      },
      // تغيير كلمة مرور حساب آخر لازم يصير من سيرفر موثوق: Cloudflare Worker بمجلد tajerly-reset-password.
      async resetAuthPassword(targetUid, newPassword) {
        const RESET_URL = 'https://tajerly-reset-password.ahmedqusay501.workers.dev/'; // رابط الـ Worker بعد النشر
        const res = await fetch(RESET_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: 'Bearer ' + await auth.currentUser.getIdToken() },
          body: JSON.stringify({ targetUid, newPassword })
        });
        if (!res.ok) throw new Error('reset-password ' + res.status + ' ' + await res.text());
        return res.json();
      },
      async getPublicDoc(collectionName, uid) {
        const snap = await getDoc(doc(db, collectionName, uid));
        return snap.exists() ? snap.data() : null;
      },
      async getPrivateDoc(collectionName, uid) {
        const snap = await getDoc(doc(db, collectionName, uid));
        return snap.exists() ? snap.data() : null;
      },
      // كل الوثائق تنحفظ سوا أو ولا وحدة (حد Firestore: 500 بالدفعة)
      async saveDocsAtomic(collectionName, docs) {
        const batch = writeBatch(db);
        docs.forEach(d => batch.set(doc(db, collectionName, String(d.id)), d, { merge: true }));
        await batch.commit();
      },
      async saveDoc(collectionName, uid, payload) {
        // [أمان] حساب عنده Firebase Auth ما يحتاج هاش بالوثيقة (التاجر/المندوب يقراها).
        if (collectionName === 'employees' && payload.authUid) payload = { ...payload, password: '' };
        // merge:true so a partial payload (e.g. a guest customer patching just their
        // cancellation-request fields on an order they don't have full read access to)
        // only touches the fields it actually sends, instead of silently wiping out every
        // other field on the document. Every other caller in this file always sends its
        // full known object anyway, so this is a no-op change for them.
        await setDoc(doc(db, collectionName, uid), payload, { merge: true });
      },
      // عدّاد زيارات المتاجر: زائر غير مسجّل يزيد حقول رقمية (visits/uniques) بمقدار 1 كحد أقصى —
      // القاعدة بـ firestore.rules (store_visits) تفرض ذلك، فما يقدر يكتب أي قيمة ثانية.
      async bumpCounter(collectionName, docId, base, incs) {
        const payload = Object.assign({}, base);
        Object.keys(incs).forEach(k => { payload[k] = increment(incs[k]); });
        await setDoc(doc(db, collectionName, docId), payload, { merge: true });
      },
      async deleteDoc(collectionName, uid) {
        await deleteDoc(doc(db, collectionName, uid));
      },
      async listCollection(collectionName) {
        const snap = await getDocs(collection(db, collectionName));
        return snap.docs.map(d => ({ _uid: d.id, ...d.data() }));
      },
      // [أداء] جلب تاجر واحد فقط بدل كل التجار (زائر رابط متجر ما يحتاج غير متجره).
      // الرابط ?s=CODE هو shortSlug (أو linkSlug عند بعض التجار القدام).
      async listMerchantBySlug(slug) {
        const [a, b] = await Promise.all([
          getDocs(query(collection(db, 'merchants'), where('shortSlug', '==', slug))),
          getDocs(query(collection(db, 'merchants'), where('linkSlug', '==', slug)))
        ]);
        const seen = new Set(); const out = [];
        [...a.docs, ...b.docs].forEach(d => { if (!seen.has(d.id)) { seen.add(d.id); out.push({ _uid: d.id, ...d.data() }); } });
        return out;
      },
      async listReviewsByMerchant(merchantAuthUid) {
        const snap = await getDocs(query(collection(db, 'product_reviews'), where('merchantAuthUid', '==', merchantAuthUid)));
        return snap.docs.map(d => ({ _uid: d.id, ...d.data() }));
      },
      // The Firebase Auth uid of whoever is signed in right now, or null if nobody is
      // (public storefront visitor). Needed outside this closure to decide which query to
      // run for 'orders' — see listOrdersByMerchant below and fetchRemoteData().
      currentUid() {
        return auth.currentUser ? auth.currentUser.uid : null;
      },
      // Firestore's own rule (see firestore.rules: "queries are all-or-nothing") means an
      // UNFILTERED getDocs(collection('orders')) can only ever succeed for a caller whose
      // access doesn't depend on each document's data — i.e. the real admin or an admin
      // employee. A merchant/merchant-employee's access rule (isMerchantSelf /
      // isMerchantEmployeeWithAny) DOES depend on each order's merchantAuthUid field, so an
      // unfiltered query is denied for the WHOLE collection even though plenty of the
      // documents in it are theirs. The fix is a query that already carries the same
      // where('merchantAuthUid','==', ...) the rule expects, so Firestore can verify every
      // possible matching document passes before running it.
      async listOrdersByMerchant(merchantAuthUid) {
        const snap = await getDocs(query(collection(db, 'orders'), where('merchantAuthUid', '==', merchantAuthUid)));
        return snap.docs.map(d => ({ _uid: d.id, ...d.data() }));
      },
      // Same "all-or-nothing" problem as listOrdersByMerchant above, but for 'employees':
      // firestore.rules' isOwningMerchantOfEmployee() depends on each employee doc's
      // merchantId field, so an unfiltered getDocs(collection('employees')) is denied for
      // the WHOLE collection for a merchant (or their employee) even though some of those
      // documents are theirs to see. Filtering by the same merchantId the rule checks lets
      // Firestore verify every possible matching document passes before running the query.
      async listEmployeesByMerchant(merchantId) {
        const snap = await getDocs(query(collection(db, 'employees'), where('merchantId', '==', merchantId)));
        return snap.docs.map(d => ({ _uid: d.id, ...d.data() }));
      },
      // Same all-or-nothing problem, for a DELIVERY AGENT (ownerType 'delivery_agent') and
      // the staff working under them ('agent_employee'). firestore.rules' isAssignedAgentForOrder()
      // depends on each order's deliveryAgentId, and isOwningAgentOfEmployee() depends on each
      // employee doc's ownerType + agentId — so an unfiltered getDocs() on either collection is
      // denied for the whole collection. Without this, an agent's own login (platformLogin ->
      // fetchRemoteData) never gets their own employee doc back and fails with the generic
      // "wrong username or password" error even though Firebase Auth accepted the password.
      async listOrdersByAgent(agentLocalId) {
        const snap = await getDocs(query(collection(db, 'orders'), where('deliveryAgentId', '==', agentLocalId)));
        return snap.docs.map(d => ({ _uid: d.id, ...d.data() }));
      },
      // دفعات المندوب (بانتظار موافقة الأدمن) — نفس مشكلة all-or-nothing: المندوب لازم
      // يفلتر بـ agentId اللي تتحقق منه القاعدة حتى يقدر يقرا دفعاته هو بس.
      async listPaymentsByAgent(agentLocalId) {
        const snap = await getDocs(query(collection(db, 'agent_payments'), where('agentId', '==', agentLocalId)));
        return snap.docs.map(d => ({ _uid: d.id, ...d.data() }));
      },
      // التاجر يقرا فقط دفعات المندوب المخصصة له (type=merchant + merchantAuthUid=uid) — الاستعلام لازم
      // يحمل نفس الشرطين حتى تقبله القواعد. دفعات عمولة المنصة/التوصيل سرية وما تنقرا منه.
      async listPaymentsByMerchant(merchantAuthUid) {
        const snap = await getDocs(query(collection(db, 'agent_payments'),
          where('type', '==', 'merchant'), where('merchantAuthUid', '==', merchantAuthUid)));
        return snap.docs.map(d => ({ _uid: d.id, ...d.data() }));
      },
      async listPaymentRequestsByAgent(agentLocalId) {
        const snap = await getDocs(query(collection(db, 'agent_payment_requests'), where('agentId', '==', agentLocalId)));
        return snap.docs.map(d => ({ _uid: d.id, ...d.data() }));
      },
      async listEmployeesByAgent(agentLocalId) {
        const snap = await getDocs(query(collection(db, 'employees'),
          where('ownerType', '==', 'agent_employee'),
          where('agentId', '==', agentLocalId)));
        return snap.docs.map(d => ({ _uid: d.id, ...d.data() }));
      }
    };

    // Same get/set(key, value, shared) shape the rest of this file already expects,
    // so nothing else in the app needs to change — just what's underneath it.
    window.imageStore = {
      async put(data) {
        const ref = doc(collection(db, 'product_images'));
        await setDoc(ref, { data, owner: auth.currentUser.uid, at: Date.now() });
        return ref.id;
      },
      async get(id) {
        const snap = await getDoc(doc(db, 'product_images', id));
        if (!snap.exists()) throw new Error('image not found');
        return snap.data().data;
      }
    };

    window.storage = {
      async get(key) {
        const ref = doc(db, "storage", key);
        const snap = await getDoc(ref);
        if (!snap.exists()) throw new Error('key not found');
        return { key, value: snap.data().value };
      },
      async set(key, value) {
        const ref = doc(db, "storage", key);
        await setDoc(ref, { value });
        return { key, value };
      }
    };
  } catch (e) {
    // Firebase failed to load or connect (blocked CDN, no internet, ad-blocker, temporary
    // outage, etc). Fall back to this browser's own local storage so the app still works
    // instead of freezing completely — but flag it so we can warn whoever is using it that
    // their data is NOT syncing with other devices/browsers right now.
    console.error('Firebase failed to load — falling back to local-only storage on this browser:', e);
    window.__usingLocalFallback = true;
    window.storage = {
      async get(key) {
        const raw = localStorage.getItem('local-fallback:' + key);
        if (raw === null) throw new Error('key not found');
        return { key, value: raw };
      },
      async set(key, value) {
        localStorage.setItem('local-fallback:' + key, value);
        return { key, value };
      }
    };
  }
}

const STORAGE_KEY = 'platform-data-v1';
// Fixed set of store-level categories — same list offered on the "طلب انضمام" form. Used to
// tag each merchant's whole store (not individual products) so the general market page
// (السوق العام) can filter products by category across every merchant at once. See
// STORE_CATEGORIES usages in js/08 (join form) and js/12/js/19 (general market page).
const STORE_CATEGORIES = [
  'ملابس وأزياء','إكسسوارات','إلكترونيات وموبايلات','مواد منزلية',
  'مستحضرات تجميل','ألعاب أطفال','أحذية','أخرى'
];
const IRAQ_GOVERNORATES = [
  'بغداد','البصرة','نينوى','أربيل','النجف','كربلاء','الأنبار','ديالى','كركوك',
  'واسط','ذي قار','بابل','ميسان','المثنى','القادسية','صلاح الدين','دهوك','السليمانية','حلبجة'
];
// Districts/areas per governorate (أقضية ونواحي وأهم المناطق) — used to populate the
// "المنطقة" dropdown once a customer/merchant picks a governorate. Baghdad gets a longer,
// neighborhood-level list since almost all traffic on the platform is from there; the rest
// use their main administrative districts (أقضية), which is the practical level of detail
// people actually address deliveries to.
// Districts/sub-districts: UN OCHA COD-AB Iraq + 2024 census, via github.com/AKAAmmarKamil/IraqAdminDivisions (CC BY-IGO 3.0).
const AREAS_BY_GOVERNORATE = {
  'بغداد': [
    'الكرادة','الجادرية','زيونة','المنصور','اليرموك','الحارثية','العلاوي','الكاظمية',
    'الأعظمية','الوزيرية','الشعب','حي أور','البياع','الدورة','الغزالية','الجهاد',
    'الرشيد','المشتل','النهروان','الزعفرانية','المدائن','أبو غريب','الطارمية','التاجي',
    'الحرية','الشعلة','سبع البور','مدينة الصدر','الأمين','بغداد الجديدة','السيدية','العامل',
    'الخضراء','الوشاش','حي الجامعة','الكرخ','الرصافة','باب المعظم','الفضل','الصالحية',
    'المسبح','المحمودية','اليوسفية','الكاظمية القديمة','الرياض','الإعلام','الفحامة','الربيع',
    'ذات السلاسل','المأمون','الوحدة','اللطيفية','الكرادة الشرقية','الثورة','النصر والسلام','الراشدية',
    'العبايجي','المشاهدة','الحرية البغدادية','العرصات','القادسية','الإسكان','العدل','العامرية',
    'البنوك','حي تونس','الصليخ','راغبة خاتون','القاهرة','الطالبية','الحبيبية','البلديات',
    'الغدير','شارع فلسطين','المستنصرية','الكمالية','العبيدي','حي النصر','المعامل','الفضيلية',
    'الأمين الثانية','الكرادة خارج','الكرادة داخل','أبو نؤاس','الباب الشرقي','الشورجة','الميدان','السعدون',
    'البتاوين','النضال','العطيفية','الشالجية','الرحمانية','الدولعي','حي السلام','الطوبجي',
    'العبيدي الجديدة','الحسينية','بوب الشام','سبع أبكار','الكريعات','الدهاليك','الشرطة الرابعة','الشرطة الخامسة',
    'الرسالة','المواصلات','حي الصحة','أبو دشير','الميكانيك','السويب','عرب جبور','جسر ديالى',
    'البساتين','حي الفرات','المطار'
  ],
  'البصرة': [
    'مركز البصرة','أبو الخصيب','الزبير','شط العرب','القرنة','المدينة','الفاو','الدير',
    'العشار','الجزائر','الأندلس','الجمهورية','التنومة','الحيانية','الكويت (منطقة)','الهارثة',
    'النشوة','ابي الخصيب','السيبة','البحار','الهوير','طلحة','عز الدين سليم','الثغر',
    'ام قصر','خور الزبير','عتبة','سفوان'
  ],
  'نينوى': [
    'الموصل','تلعفر','سنجار','الحضر','البعاج','الشيخان','تلكيف','الحمدانية (قره قوش)',
    'مخمور','بعشيقة','عقرة','بردرش','بجيل','كردسين','دينارتة','القحطانية',
    'نمرود','برطلة','بغديدا','التل','القيارة','حمام العليل','المحمداث','المحلبية',
    'الشورة','قسروك','أتروش','زيلكان','القيروان','الشمال','العياضية','زمار',
    'ربيعة','القوش','وانة'
  ],
  'أربيل': [
    'أربيل','عنكاوة','شقلاوة','كويسنجق','سوران','رواندوز','خبات','حرير',
    'مخمور','الزيبار','مزوري بالا','بحركة','شمامك','طق طق','سورش','آشتي',
    'سيكردكان','سكتان','القرج','ديبكة','الكوير','راوندوز','بالك','برادوست',
    'ورتي','خوشناو','باليسان','هيران','سهل أربيل','بيستانة','دارتوو','دشتى هولير',
    'كسنزان','هرير','ديرة حرير','باسرمة','جومان','الحج عمران','كلالة','قسري',
    'سميلان','خليفان','سريشمة','ميركسور','بارزان','ميركة سور','بيران','كورتو',
    'مزني','شيروان مزن','بيرمام','صلاح الدين','بستورة','دارشكران','كورى','قوشتبة',
    'سيدكان','كانيرش','ديانا'
  ],
  'النجف': [
    'النجف','الكوفة','المناذرة','المشخاب','الحرية','العباسية','الحيرة','الحيدرية',
    'الشبكة','النور(بانيقيا)','الرضوية','القادسية'
  ],
  'كربلاء': [
    'كربلاء','عين التمر','الهندية (طويريج)','الخيرات','الحسينية','الجدول الغربي'
  ],
  'الأنبار': [
    'الرمادي','الفلوجة','هيت','حديثة','عنه','القائم','الرطبة','الحبانية',
    'الكرمة','الصقلاوية','الكرابلة','العبيدي','الرحالية','الوفاء','النخيب','الوليد',
    'الحقلانية','بروانه','البغدادي','الفرات','كبيسة','المحمدي','العامرية','العبور',
    'الرمانة','راوة'
  ],
  'ديالى': [
    'بعقوبة','المقدادية','الخالص','بلدروز','خانقين','بني سعد','الوجيهية','خالص',
    'العظيم','هبهب','قلعة انصاب','السد العظيم','السلام','جديدة الشط','جيزاني الجول','أبي صيدا',
    'بهرز','كنعان','العبارة','محمد سكران','السعدية','ميدان','جلولاء','قرة تو',
    'كفري','جبارة','قرة تبة','المنصورية','مندلي','قزانية'
  ],
  'كركوك': [
    'مركز كركوك','الحويجة','داقوق','دبس','الرياض','الزاب','العباسية','الرشاد',
    'سركران','تازة خورماتو','ليلان','الملتقى','يايجي','شوان','قرة هنجير','التون كوبري'
  ],
  'واسط': [
    'الكوت','الحي','النعمانية','الصويرة','بدرة','العزيزية','الشحيمية','البشائر',
    'واسط','شيخ سعد','واسط القديمة','الحفرية','جصان','زرباطيه','الاحرار','الدبوني',
    'سيد الشهداء','تاج الدين','الموفقية','الزبيدية'
  ],
  'ذي قار': [
    'الناصرية','سوق الشيوخ','الرفاعي','الشطرة','الجبايش','قلعة سكر','الفجر','الإصلاح',
    'الحمار','امارجي (بني زيد)','أور','الفضلية','عكيكة','الدواية','البطحاء','ميسلون',
    'الفهود','الغراف','القراف','البو سعد','النصر','كرمة بني سعيد','الطار','كرمة بني سعد',
    'سيد دخيل'
  ],
  'بابل': [
    'الحلة','المحاويل','المسيب','الهاشمية','القاسم','المدحتية','الشوملي','ابي غرق',
    'الامام','المشروع','النيل','جرف الصخر','الاسكندرية','سدة الهندية','سوراء','الكفل',
    'الطليعة','ابراهيمية','كوثى','الباقر'
  ],
  'ميسان': [
    'العمارة','المجر الكبير','الكحلاء','قلعة صالح','علي الغربي','الميمونة','الطيب','علي الشرقي',
    'بني هاشم','المشرح','السلام','السيد أحمد الرفاعي','العدل','الخير','العزير','كميت'
  ],
  'المثنى': [
    'السماوة','الرميثة','الخضر','السلمان','الدراجي','البصية','الهلال','المجد',
    'الوركاء','الكرامة','النجمي','السوير'
  ],
  'القادسية': [
    'الديوانية','عفك','الشامية','الحمزة','غماس','الفوار','نفر','الصلاحية',
    'اكد','الدغارة','البدير','المهناوية','الشافعية','الشناقية','الشنافية','السنية',
    'السدير','سومر'
  ],
  'صلاح الدين': [
    'تكريت','سامراء','بيجي','الدور','بلد','الشرقاط','الضلوعية','حمرين',
    'ابو دلف','اشور','السهل اخضر','تلول الباج','الصينية','مكحول','الحجاج','الزوية',
    'يثرب','الاسحاقي','الحاتمية','المعتصم','الثرثار','دجلة','ام القرى','طوز خورماتو',
    'سليمان بيك','الدجيل','العلم','آمرلي'
  ],
  'دهوك': [
    'دهوك','زاخو','عقرة','سميل','آميدي','بردرش','العمادية','برواري بالا',
    'نروة ريكان','سرسنك','بامرني','ديرلوك','جامانكي','كاني ماسي','شێﻼدزێ','الدوسكي',
    'زاويتة','مانكيشك','فايدة','سندي','خانكى','دركار','باتيل','رزكاري',
    'باتيفا','بێگوڤا'
  ],
  'السليمانية': [
    'السليمانية','حلبجة','رانية','دوكان','پنجوين','چمچمال','دربندیخان','سرجنار',
    'بكرة جو','تانجرو','جمجمال','آغجلر','قادر كرم','سنكاو','تة كية','تكية جبارى',
    'دربندخان','باو خوشين','جنارين','سورداش','بنكرد','بيرة مكرون','خلكان','خدران',
    'كلار','بيباز','تيلاكو','رزكاري','شيخ طويل','بنجوين','كرمك','نلباريز',
    'بشدر','هيرو','ناودشت','عيسوي','هلشو','قلدز','زاراوة','ميركه',
    'بتوانه','بيتواتة','جوار قورنة','سركبكان','شهربازار','سويل','جوارتة','كابيلون',
    'سيتك','زة لان','بازيان','حاجياوة','ماوت','قرة داغ','سيه سيتان','سيد صادق',
    'سروجك','شارة زوور','حلبجة تازة','وارماوا'
  ],
  'حلبجة': [
    'حلبجة','شهرزور','بيارا','بيارة','خورمال','سيروان'
  ]
};
// Fills an area <select> based on the chosen governorate, keeping the current value if it's
// still valid (e.g. re-rendering after a save) and always adding "أخرى" as a fallback since
// this list can't cover every neighborhood.
function populateAreaSelect(selectId, governorate, currentValue) {
  const sel = document.getElementById(selectId);
  if (!sel) return;
  const areas = allAreasForGovernorate(governorate);
  const options = areas.map(a => `<option value="${esc(a)}">${esc(a)}</option>`).join('');
  sel.innerHTML = `<option value="">اختر المنطقة</option>${options}<option value="أخرى">أخرى</option>`;
  if (currentValue && areas.includes(currentValue)) sel.value = currentValue;
}
// Built-in areas for a governorate plus any custom ones a merchant or the admin has added
// (data.settings.customAreas) — merged so a newly-registered area shows up for every store,
// not just the one that added it. See registerCustomArea().
function allAreasForGovernorate(governorate) {
  const builtIn = AREAS_BY_GOVERNORATE[governorate] || [];
  const custom = (data.settings.customAreas && data.settings.customAreas[governorate]) || [];
  const seen = new Set();
  const merged = [];
  [...builtIn, ...custom].forEach(a => { if (a && !seen.has(a)) { seen.add(a); merged.push(a); } });
  return merged;
}
// Adds a brand-new area name to the shared, platform-wide list for a governorate (idempotent).
// Used both by the admin's general shipping-zone settings and by a merchant with own-delivery
// enabled who wants to price a neighborhood that isn't in the built-in list yet.
// Normalizes one merchant's own-delivery area price entry into { price, days }.
// Old saved data stored a bare number (just the price); newer data stores an object with an
// optional suggested-arrival-time string too. Reading through this everywhere (checkout +
// the admin editor) means both shapes keep working without a data migration.
function ownDeliveryAreaEntry(areaPrices, governorate, area) {
  const raw = areaPrices && areaPrices[governorate] && areaPrices[governorate][area];
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'number') return { price: raw, days: '' };
  return { price: typeof raw.price === 'number' ? raw.price : 0, days: raw.days || '' };
}
// ---------- DELIVERY AGENT ZONE PRICING (allowed governorates/areas + fast/slow price + ETA) ----------
// Finds the most specific configured zone for a location on a delivery agent: an exact
// governorate+area match wins, otherwise a "whole governorate" entry (area === '') covers it.
// Returns null if this agent has zones configured but this location isn't one of them.
function findAgentZone(agent, governorate, area) {
  const zones = (agent && Array.isArray(agent.deliveryZones)) ? agent.deliveryZones : [];
  if (zones.length === 0) return null;
  if (area) {
    const specific = zones.find(z => z.governorate === governorate && z.area === area);
    if (specific) return specific;
  }
  return zones.find(z => z.governorate === governorate && !z.area) || null;
}
// What this agent charges to deliver one order, given the order's governorate/area and the
// speed the customer picked ('fast' | 'slow'). An agent with NO zones configured yet is
// treated as unrestricted (legacy behavior): same flat deliveryFee everywhere. Once the admin
// adds at least one zone, the agent becomes restricted — anywhere not listed, or listed but
// not offering the requested speed, comes back with covered:false and a zero fee instead of
// silently charging the old flat rate for a place the admin never actually priced.
function agentDeliveryQuote(agent, governorate, area, speed) {
  if (!agent) return { fee: 0, days: '', covered: false };
  const zones = Array.isArray(agent.deliveryZones) ? agent.deliveryZones : [];
  if (zones.length === 0) return { fee: agent.deliveryFee || 0, days: '', covered: true };
  const zone = findAgentZone(agent, governorate, area);
  if (!zone) return { fee: 0, days: '', covered: false };
  const enabled = speed === 'fast' ? zone.fastEnabled !== false : zone.slowEnabled !== false;
  if (!enabled) return { fee: 0, days: '', covered: false };
  return {
    fee: (speed === 'fast' ? zone.fastPrice : zone.slowPrice) || 0,
    days: (speed === 'fast' ? zone.fastDays : zone.slowDays) || '',
    covered: true
  };
}
// Does this agent deliver AT ALL to this governorate/area (any speed)? Used to warn the admin
// when assigning a merchant/order to an agent who isn't priced for where it's actually going.
function agentCoversLocation(agent, governorate, area) {
  if (!agent) return false;
  const zones = Array.isArray(agent.deliveryZones) ? agent.deliveryZones : [];
  if (zones.length === 0) return true; // unrestricted legacy agent
  const zone = findAgentZone(agent, governorate, area);
  return !!zone && (zone.fastEnabled !== false || zone.slowEnabled !== false);
}
// استقطاع القطعة الواحدة = مبلغ ثابت + نسبة مئوية من سعر القطعة (الاثنين اختياريين ويجتمعون).
// يُحسب مرة وحدة وقت إنشاء الطلب ويُخزَّن برقم itemDeduction، فكل الحسابات والدفاتر تبقى تشتغل بدون تغيير.
function calcItemDeduction(m, price) {
  const fixed = Math.max(0, (m && m.itemDeduction) || 0);
  const pct = Math.min(100, Math.max(0, (m && m.itemDeductionPercent) || 0));
  return Math.round(fixed + (parseFloat(price) || 0) * pct / 100);
}
function registerCustomArea(governorate, areaName) {
  const name = (areaName || '').trim();
  if (!governorate || !name) return false;
  if (!data.settings.customAreas) data.settings.customAreas = {};
  if (!Array.isArray(data.settings.customAreas[governorate])) data.settings.customAreas[governorate] = [];
  if (allAreasForGovernorate(governorate).includes(name)) return false; // already exists, built-in or custom
  data.settings.customAreas[governorate].push(name);
  return true;
}
// The 4 social platforms a merchant can add to their storefront — each has a URL field and
// its own visibility toggle (see ensureMerchantTheme). label/icon used in both the merchant's
// edit form and the public storefront buttons, so they always match.
const SOCIAL_PLATFORMS = [
  { key: 'facebook', label: 'فيسبوك' },
  { key: 'instagram', label: 'انستغرام' },
  { key: 'twitter', label: 'تويتر (X)' },
  { key: 'tiktok', label: 'تيكتوك' }
];
const now = new Date();
const daysAgo = (n) => new Date(now.getTime() - n * 24 * 60 * 60 * 1000).toISOString();

// Every product/category/coupon/review/etc. below used to get its id from `data.nextId++` —
// a single counter synced across sessions only by the ~5s live-refresh poll. Two sessions
// (the merchant on their phone and their own employee on a desktop, say — or even the same
// merchant with two tabs open) that each created something in that same window both read the
// same stale nextId and produced the exact same id for two DIFFERENT products in the same
// merchant's own product list. Since every lookup here is `m.products.find(x => x.id ===
// productId)`, which always returns the first match, tapping the second (colliding) product's
// card silently opened the first one instead — "أضغط على منتج يطلعلي منتج غير". This generates
// an id from the current millisecond plus a random component instead, so two sessions can't
// collide without literally creating a record in the exact same millisecond AND rolling the
// same random number — no cross-session coordination needed at all.
function genId() { return Date.now() * 1000 + Math.floor(Math.random() * 1000); }

let data = {
  version: 0,
  merchants: [],
  orders: [],
  employees: [],
  // Admin -> merchants broadcast messages (see ANNOUNCEMENTS section). Lives inside the same
  // 'platform-settings' doc as settings/nextId/version, so it inherits the exact same
  // admin-only write protection firestore.rules already enforces there — no new collection
  // or rule needed. { id, text, createdAt, target: 'all' | number[] (merchant ids), readBy: number[] }
  announcements: [],
  // Daily ledger closures ("تسوية/إغلاق يومية"). Each entry closes ONE (merchant, day) page of
  // the daily settlements ledger for one or both sides, after that day's dues were paid out.
  // Only the admin can create these (see closeLedgerDay()) — a merchant never gets a delete
  // control on their own ledger. { id, dateKey:'YYYY-MM-DD', merchantId, scope: 'both'|'admin'|'merchant',
  // closedAt, closedBy }. scope 'both' actually deletes the underlying orders for that
  // merchant+day (so no lingering record is needed); 'admin' / 'merchant' just hide that page
  // from the matching side while leaving the real order data untouched. Lives inside the same
  // 'platform-settings' doc as settings/nextId/version/announcements — no new collection or
  // rule needed.
  ledgerClosures: [],
  // Daily ledger closures for DELIVERY AGENTS — exact same idea as ledgerClosures above but
  // keyed by agentId instead of merchantId. Only the admin can create these (see
  // closeAgentLedgerDay() in 10-accounting-ledger.js) — an agent never gets a delete control
  // on their own daily page. { id, dateKey:'YYYY-MM-DD', agentId, closedAt, closedBy }.
  // Unlike ledgerClosures' scope:'both' (which deletes the underlying orders), closing an
  // agent's day only ever HIDES that day's page from the admin's agent-accounts screen —
  // the real order records (and the merchant's own accounting/ledger) are never touched, so
  // a mistaken "تصفير" here can't silently wipe a merchant's sales history. Lives inside the
  // same 'platform-settings' doc as settings/nextId/version/ledgerClosures — no new
  // collection or rule needed.
  agentLedgerClosures: [],
  // ---- Settlement tracking: has this agent's (agentId, day) already been physically paid?
  // Separate from agentLedgerClosures (which just HIDES a day from the report) — a day can be
  // visible AND settled at the same time, or hidden without ever being settled (e.g. an old
  // test entry the admin just wants gone). { id, agentId, dateKey, settledAt, settledBy }.
  agentSettlements: [],
  // ---- Manual cash-handover log: a free-text record of "استلمت نقداً من المندوب X مبلغ Y
  // بتاريخ Z" that the admin types in by hand after actually counting the cash. This is
  // deliberately NOT computed from orders — it exists so the admin can compare what the
  // system SAYS an agent owes against what physically changed hands, and catch a mismatch.
  // { id, agentId, amount, note, at, by }.
  agentCashLogs: [],
  // ---- دفعات يرسلها المندوب بنفسه وتنتظر قبول/رفض الأدمن (مجموعة agent_payments).
  // عند القبول تنضاف تلقائياً لـ agentCashLogs فتنحسب بالمسدَّد؛ الرفض ما يأثر على الرصيد.
  // { id, agentId, agentName, amount, note, at, status: 'pending'|'confirmed'|'rejected',
  //   decidedAt, decidedBy, rejectReason }.
  agentPayments: [],
  // ---- طلبات الأدمن من المندوب بتسديد مبلغ (مجموعة agent_payment_requests): { id, agentId, type, amount, note, at, by, status: 'open'|'done' }
  agentPaymentRequests: [],
  // ---- Manual per-day adjustment: a +/- correction to what an agent owes the platform for
  // one specific day, with a mandatory reason — for the rare case where the admin and agent
  // (or admin and merchant) agree on a manual discount/extra charge that isn't just "another
  // order". Never touches the underlying orders — shown as its own line in the day's report
  // and folded into the unsettled/threshold totals. { id, agentId, dateKey, amount, reason,
  // at, by } — amount can be negative (discount) or positive (extra charge).
  agentAdjustments: [],
  // سجل دفعات الاشتراكات الشهرية (نموذج الربح الثالث) — شوف js/22-subscriptions.js. يعيش بنفس
  // وثيقة platform-settings فما يحتاج collection/rule جديد. { id, merchantId, shop, amount, days, kind:'activate'|'renew', at }
  subscriptionPayments: [],
  // تسديدات التجار للمنصة (زر "تسديد" بالداشبورد): كل ما يسدد التاجر مبلغ من مستحقات المنصة عليه
  // يسجله الأدمن هنا فينقص من "المتبقي عليه". { id, merchantId, amount, note, at, by }.
  // يعيش بنفس وثيقة platform-settings فما يحتاج collection/rule جديد.
  merchantPayments: [],
  // لحظة آخر "تصفير" لكشف التسديد (ISO أو فاضي) — يأثر على عمود المسدَّد بالكشف فقط، ما يمسح أي تسديد.
  merchantSheetResetAt: '',
  // تصفير كشف التسديد لتاجر واحد: { merchantId: ISO }
  merchantSheetResets: {},
  // Audit trail of sensitive admin-level actions (approve/reject/delete a merchant, reset a
  // password, change admin credentials, ...). See logAudit() below. Lives in its own doc
  // ('audit-log', shared/admin-write) so it never competes with the version-conflict logic
  // that guards 'platform-settings'.
  auditLog: [],
  // Merchant/delivery-agent <-> admin support chat threads. Each merchant or agent has at
  // most one thread, keyed by their Firebase Auth uid (see SUPPORT CHAT section below) —
  // one Firestore doc per merchant/agent in the 'support_chats' collection, fetched/merged
  // the same way as 'employees'/'orders'.
  // Merchant doc:  { authUid, ownerType:'merchant', merchantId, merchantShop,
  //                  messages:[{id, from:'merchant'|'admin', text, ts}],
  //                  unreadForAdmin, unreadForMerchant, updatedAt }
  // Agent doc:     { authUid, ownerType:'agent', agentId, agentName,
  //                  messages:[{id, from:'agent'|'admin', text, ts}],
  //                  unreadForAdmin, unreadForAgent, updatedAt }
  // Ending the session (admin action) deletes the doc entirely, wiping the conversation for
  // both sides — see endSupportSession().
  supportChats: [],
  // إدارة "عروض" السوق العام — كل عرض قسم إعلاني يجمع تحته مجموعة محلات تختارها الإدارة،
  // بعنوان وصورة وفترة زمنية اختيارية. مجموعة Firestore مستقلة (offers/{id}) عام بالقراءة،
  // أدمن/موظف settings بس بالكتابة (شوف firestore.rules وقسم "OFFERS" بـ 15-admin-tools.js).
  // { id, name, image, merchantIds:[عدد صحيح,...], startDate: ISO|null, endDate: ISO|null,
  //   active: bool, createdAt }
  offers: [],
  settings: {
    feeSource: 'customer',
    feeType: 'fixed',
    feeAmount: 500,
    feeCustomer: 500,
    feeMerchant: 500,
    itemDeduction: 0,
    shippingEnabled: true,
    shippingAmount: 1000,
    shippingZones: [
      { id: 'z1', name: 'بغداد', fastPrice: 4000, slowPrice: 2000 },
      { id: 'z2', name: 'باقي المحافظات', fastPrice: 7000, slowPrice: 4000 }
    ],
    adminUsername: 'admin',
    adminPassword: '', // never ship a default password — credentials come only from the protected admin-credentials doc
    customAreas: {},
    // "الأكثر مبيعاً" بالسوق العام — [{merchantId, productId}, ...] معاد ترتيبها حسب الأكثر
    // طلباً، محسوبة من الأدمن بس (شوف recomputeMarketBestSellers بـ 15-admin-tools.js) لأن
    // زائر عادي ما عنده صلاحية قراءة orders أصلاً ليحسبها بنفسه بمتصفحه.
    marketBestSellers: [],
    // تفعيل/تعطيل كامل لصفحة "السوق العام" أو "صفحة المطاعم" ككل (مو تاجر وحد — كل
    // الصفحة). لما تكون false، الصفحة تعرض رسالة "غير متوفرة حالياً" بدل قائمة المنتجات —
    // شوف renderGeneralMarket/renderRestaurantsMarket. الزيارات (marketVisits/
    // restaurantsVisits) تُزاد لحظة فتح الصفحة (openGeneralMarket/openRestaurantsMarket
    // بالكود)، بغض النظر إذا كانت مفعّلة أو لا — عشان الأدمن يعرف كم شخص حاول يزورها حتى
    // وهي معطّلة.
    marketPageEnabled: true,
    restaurantsPageEnabled: true,
    // إخفاء رابط "سوق تاجرلي" من تذييل صفحات كل المتاجر دفعة وحدة (الأدمن) — صفحة السوق نفسها تبقى شغالة
    hideMarketLinkInStores: false,
    // إخفاء زر "تصفح كل المنتجات" (السوق العام) من الصفحة الأولى/تسجيل الدخول (الأدمن)
    hideMarketBtnOnHome: false,
    // نفس الشي لصفحة المطاعم: رابط تذييل المتاجر + زر الصفحة الأولى
    hideRestaurantsLinkInStores: false,
    hideRestaurantsBtnOnHome: false,
    marketVisits: 0,
    restaurantsVisits: 0
  },
  nextId: 1
};

// Passwords are never stored or compared in plain text — only their SHA-256 hash is kept.
// This means once a password is set, nobody (including the admin) can "see" it again —
// only reset it to a new value. That's the correct, secure pattern for handling credentials.
async function hashPassword(plain) {
  const bytes = new TextEncoder().encode(String(plain));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
}
function looksHashed(str) {
  return typeof str === 'string' && (/^[0-9a-f]{64}$/.test(str) || /^pbkdf2\$\d+\$[A-Za-z0-9+\/=]+\$[A-Za-z0-9+\/=]+$/.test(str));
}
// ---- Strong (salted + slow) password hashing, used for the ADMIN credential ----
// The admin's hash lives in a document the login screen must read before anyone is signed
// in, so it is world-readable. A plain unsalted SHA-256 there can be cracked offline in
// seconds if the password is guessable. PBKDF2-SHA256 with a random per-password salt and
// 210,000 iterations makes every guess ~200,000x more expensive. Format:
//   pbkdf2$<iterations>$<salt base64>$<hash base64>
// Old 64-hex SHA-256 values still verify (verifyPassword) and are upgraded on next login.
const PBKDF2_ITERATIONS = 210000;
function _b64FromBytes(bytes) { let s = ''; bytes.forEach(b => { s += String.fromCharCode(b); }); return btoa(s); }
function _bytesFromB64(b64) { const s = atob(b64); const out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out; }
async function _pbkdf2(plain, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(plain)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return new Uint8Array(bits);
}
async function hashPasswordStrong(plain) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await _pbkdf2(plain, salt, PBKDF2_ITERATIONS);
  return 'pbkdf2$' + PBKDF2_ITERATIONS + '$' + _b64FromBytes(salt) + '$' + _b64FromBytes(hash);
}
async function verifyPassword(plain, stored) {
  if (typeof stored !== 'string' || !stored) return false;
  if (stored.indexOf('pbkdf2$') === 0) {
    const parts = stored.split('$');
    if (parts.length !== 4) return false;
    try {
      const iters = parseInt(parts[1], 10);
      if (!(iters >= 1000 && iters <= 5000000)) return false;
      const expected = _bytesFromB64(parts[3]);
      const actual = await _pbkdf2(plain, _bytesFromB64(parts[2]), iters);
      if (expected.length !== actual.length) return false;
      let diff = 0; for (let i = 0; i < expected.length; i++) diff |= expected[i] ^ actual[i]; // constant-time compare
      return diff === 0;
    } catch (e) { return false; }
  }
  return (await hashPassword(plain)) === stored; // legacy SHA-256
}
// Persists the admin's username/password hash to their own protected doc — separate from
// saveData()/platform-settings so that no delegable employee permission (settings, shipping,
// or anything else) can ever write these fields; firestore.rules only allows the real admin
// (isAdmin()) to write storage/admin-credentials. Best-effort like the rest of saveData()'s
// per-collection writes — a permission-denied here (e.g. called before the admin's real
// Firebase Auth session exists) is expected and silently ignored rather than surfaced.
async function saveAdminCredentials() {
  try {
    await window.storage.set('admin-credentials', JSON.stringify({
      adminUsername: data.settings.adminUsername,
      adminPassword: data.settings.adminPassword
    }), true);
    return true;
  } catch (e) {
    if (!(e && (e.code === 'permission-denied' || /permission/i.test(e.message || '')))) {
      console.error('Failed to save admin credentials:', e);
    }
    return false;
  }
}
// Removes the admin password hash from the world-readable admin-credentials doc once the admin has
// proven their identity through real Firebase Auth (see platformLogin). After this, the doc holds
// only the (harmless) display username — there is nothing left to crack offline.
async function scrubAdminCredentialHash() {
  if (!data.settings.adminPassword) return true;
  const prev = data.settings.adminPassword;
  data.settings.adminPassword = '';
  const ok = await saveAdminCredentials();
  if (!ok) data.settings.adminPassword = prev;
  return ok;
}
// One-time migration: any credential still stored as plain text (old demo data, or data
// saved before hashing existed) gets hashed in place the first time it's loaded.
async function migratePlainTextPasswords() {
  let changed = false;
  if (data.settings.adminPassword && !looksHashed(data.settings.adminPassword)) {
    data.settings.adminPassword = await hashPasswordStrong(data.settings.adminPassword);
    changed = true;
    saveAdminCredentials(); // separate doc/permission from the rest of saveData() below
  }
  for (const m of data.merchants) {
    if (m.password && !looksHashed(m.password)) { m.password = await hashPasswordStrong(m.password); changed = true; }
  }
  for (const e of data.employees) {
    if (e.password && !looksHashed(e.password)) { e.password = await hashPasswordStrong(e.password); changed = true; }
  }
  if (changed) await saveData();
}

// Backfills any fields older/incoming employee records might be missing so the rest of the
// app never has to null-check them.
function ensureEmployeeDefaults(e) {
  sanitizeRecord(e);
  if (!Array.isArray(e.permissions)) e.permissions = [];
  if (!e.status) e.status = 'pending';
  if (!e.ownerType) e.ownerType = 'merchant';
  if (typeof e.name !== 'string') e.name = '';
  if (typeof e.phone !== 'string') e.phone = '';
  if (typeof e.username !== 'string') e.username = '';
  if (typeof e.password !== 'string') e.password = '';
  // ---- Delivery-agent-only fields (ownerType === 'delivery_agent') ----
  // A delivery agent is stored in the exact same 'employees' collection/array as merchant
  // and admin-team employees (same login, same Firestore doc shape, same firestore.rules
  // protection) — it just carries a few extra fields nobody else needs. See
  // js/08-admin-requests-employees-creds.js "DELIVERY AGENTS" section for how these are set.
  if (typeof e.companyName !== 'string') e.companyName = ''; // اسم شركة/فريق التوصيل تاع المندوب
  if (!Array.isArray(e.merchantIds)) e.merchantIds = []; // المحلات (م.merchants[].id) المسؤول عنها هذا المندوب
  if (typeof e.deliveryFee !== 'number') e.deliveryFee = 0; // أجرة التوصيل الثابتة لهذا المندوب — تُستخدم فقط إذا ما عنده أي مناطق مسعّرة أدناه (deliveryZones فاضية = وضع قديم/غير مقيّد، توصيل بأي مكان بنفس السعر)
  if (e.commissionType !== 'fixed' && e.commissionType !== 'percentage') e.commissionType = 'fixed'; // نوع عمولة المنصة من كل طلب توصلّه هذا المندوب
  if (typeof e.commissionValue !== 'number') e.commissionValue = 0; // قيمة العمولة (مبلغ ثابت أو نسبة %)
  // أسعار التوصيل لهذا المندوب حسب المحافظة/المنطقة — الأدمن فقط يضيف/يعدّل/يحذف (شوف
  // "DELIVERY AGENT ZONES" بملف js/08). كل عنصر: { id, governorate, area (فاضي = كل
  // مناطق المحافظة), fastEnabled, slowEnabled, fastPrice, slowPrice, fastDays, slowDays }.
  // وجود منطقة بهذي القائمة هو نفسه تصريح التوصيل لها — أي محافظة/منطقة غير مضافة هنا تعتبر
  // غير مسموحة لهذا المندوب (ما عدا لو القائمة فاضية بالكامل، شوف agentDeliveryQuote أدناه).
  if (!Array.isArray(e.deliveryZones)) e.deliveryZones = [];
  // ---- Agent-employee-only field (ownerType === 'agent_employee') ----
  // موظف تابع لمندوب توصيل معيّن (مو موظف تاجر ولا موظف إدارة) — agentId = الحقل المحلي
  // "id" تاع وثيقة المندوب (employees مع ownerType: 'delivery_agent')، نفس مبدأ merchantId
  // فوق (يطابق مع merchants[].id، مو authUid). صلاحياته تُحدد من نفس المندوب (AGENT_EMPLOYEE_PERMS).
  if (typeof e.agentId !== 'number' && e.agentId !== null) e.agentId = null;
  return e;
}

// Merchants/orders now live in their own protected Firestore documents
// (see initStorage) instead of one shared blob. This map remembers the last-synced JSON of
// every order so saveData() only re-writes orders that actually changed, instead of
// re-uploading the entire order history on every single save.
let lastSyncedOrderSnapshots = new Map();
// Counts order writes currently in flight to Firestore. The 5s live-refresh poll
// (see pollForUpdates in 17-live-refresh-boot.js) checks this before overwriting local
// `data` with a fresh fetch — otherwise a poll tick landing between "we changed an order
// locally" and "that write actually reached Firestore" would fetch the still-old remote
// copy and stomp the local change right back, making an action (cancel, accept, reject...)
// look like it silently failed until the person repeats it or reloads a few times.
let pendingOrderWrites = 0;
// Same idea, but for merchants — and much more important here than it was for orders.
// saveData() used to unconditionally re-write EVERY merchant's full document on every single
// save, no matter which merchant the action was actually about. For a regular merchant/
// employee session that's harmless (firestore.rules rejects the writes to every OTHER
// merchant's doc, so only their own goes through) — but the admin CAN write every merchant's
// doc. So an admin deleting one product, or approving/rejecting one commission-exemption
// request, resaved every merchant in the admin's local (possibly stale) in-memory cache —
// silently overwriting any product another merchant had added/edited/deleted moments earlier
// on their own device, before the admin's next 5-second poll caught up. That looked exactly
// like "deleting a product / responding to a commission request affects every merchant's
// products". This map lets saveData() skip any merchant whose data hasn't actually changed
// locally since it was last synced, the same way lastSyncedOrderSnapshots already does for
// orders — so only the merchant that was genuinely just edited gets written.
let lastSyncedMerchantSnapshots = new Map();
// Same idea again, for offers (see OFFERS section in 15-admin-tools.js). Also doubles as the
// "did this offer exist last sync" set — an id present here but no longer in data.offers means
// the admin deleted it locally, which is how saveData() below knows to call deleteDoc for it
// (unlike merchants/orders, an offer really can disappear entirely, not just change status).
let lastSyncedOfferSnapshots = new Map();
// [أمان] البيانات المالية ورسائل الإدارة بوثيقة storage/platform-private (ما يقراها الزبون).
// true = قرينا الوثيقة (أو تأكدنا إنها بعد ما انشأت)؛ بدونها ما نكتب حتى ما نمسح السجلات.
let privateDataLoaded = false;
// Set inside fetchRemoteData() when 'orders' comes back permission-denied while someone is
// actually signed into the app (see the comment there) — checked right after login and on
// every live-refresh tick so the person gets told plainly instead of just seeing an
// inexplicably empty orders list forever.
let ordersLoadDenied = false;
let ordersLoadWarningShown = false;
function warnIfOrdersLoadDenied() {
  if (!ordersLoadDenied || ordersLoadWarningShown) return;
  ordersLoadWarningShown = true;
  showToast('تعذر تحميل الطلبات — جلستك مو متصلة بشكل صحيح، سجّل خروج وادخل مرة ثانية. إذا استمرت المشكلة تواصل مع الإدارة', 8000);
}

// Fetches settings + merchants + orders from storage and normalizes them, without touching
// which screen is currently showing. Split out from loadData() so the live-refresh poller
// (which must never re-route someone away from the screen they're already on) can call this
// part alone, while the initial page-boot loadData() below still also routes afterward.
// True for a Firestore "permission-denied" rejection specifically — the EXPECTED result
// when a signed-out visitor (or a merchant/employee without the right role) tries to list
// a collection that firestore.rules now restricts (orders, employees, employee_requests).
// Used below to keep the console clean for that expected case while still surfacing any
// OTHER failure (network drop, misconfigured rules deploy, quota, ...) loudly as before.
function isPermissionDeniedError(e) {
  return !!(e && (e.code === 'permission-denied' || /missing or insufficient permissions/i.test(e.message || '')));
}

// [أداء] وضع "متجر واحد": زائر عادي (بدون تسجيل دخول) فتح رابط متجر على الدومين الرئيسي.
// نجيب تاجره فقط (+ تقييماته) بدل تحميل كل التجار بكل صورهم. أي شاشة تحتاج كل البيانات
// (تسجيل دخول، السوق العام، المطاعم) تستدعي ensureFullData() أول وتنتقل للتحميل الكامل.
function storeFastSlug() {
  try {
    if (window.__fastStoreMode === false) return null;
    const p = new URLSearchParams(location.search);
    const slug = (p.get('s') || '').trim().toLowerCase();
    if (!/^[a-z0-9]{3,12}$/.test(slug)) return null;
    if (p.get('market') || p.get('restaurants') || p.get('join')) return null;
    if (!/^(www\.)?tajerly\.shop$/i.test(location.hostname)) return null; // الدومينات المخصصة تحتاج قائمة كل التجار
    if (localStorage.getItem('platform-session')) return null;
    return slug;
  } catch (e) { return null; }
}
async function ensureFullData() {
  if (window.__fastStoreMode !== true) return;
  window.__fastStoreMode = false;
  if (typeof window.loadHeavyLibs === 'function') window.loadHeavyLibs();
  await fetchRemoteData();
}

async function fetchRemoteData() {
  // [أداء] الطلبات تنطلق سوا بدل وحد ورا وحد، وزبون المتجر ما يطلب سجل الإدارة (مرفوض له أصلاً).
  // زبون المتجر: طلب التاجر والإعفاءات ينطلق مع الإعدادات، وما يطلب وثائق الإدارة.
  const fastSlug = window.authApi && !window.authApi.currentUid() ? storeFastSlug() : null;
  const early = req => { req.catch(() => {}); return req; }; // الخطأ يتعالج عند الـ await تحت
  const [settingsReq, credsReq, auditReq, privateReq] = ['platform-settings', 'admin-credentials', 'audit-log', 'platform-private']
    .map(key => (fastSlug && key !== 'platform-settings') ? Promise.resolve(null) : early(window.storage.get(key, true)));
  const fastMerchantReq = fastSlug && early(window.authApi.listMerchantBySlug(fastSlug));
  const fastExemptionsReq = fastSlug && early(window.authApi.listCollection('commission_exemptions'));
  // أول ظهور للمتجر ما ينتظر التقييمات (إلا صفحة الهبوط ?lp لأنها ما تُعاد رسمها).
  const deferReviews = !!fastSlug && !data.merchants.length && !new URLSearchParams(location.search).get('lp');
  let publicSettingsOk = false;
  let loaded = {};
  try {
    // Pricing/shipping settings + the shared id counter live in one small doc — writable by
    // 'settings'-permission employees too, publicly readable (customers need fee/shipping-zone
    // info to price their own orders). Admin login credentials are NOT in here anymore — see
    // 'admin-credentials' below — so an employee with 'settings' access can never touch them.
    const result = await settingsReq;
    if (result && result.value) {
      loaded = JSON.parse(result.value);
      publicSettingsOk = true;
    }
  } catch (e) {
    if (e && e.message !== 'key not found') console.error('Storage error while loading settings:', e);
  }
  privateDataLoaded = false;
  if (!fastSlug && !storeFastSlug()) {
    try {
      Object.assign(loaded, JSON.parse((await privateReq).value));
      privateDataLoaded = true;
    } catch (e) {
      // ما انشأت بعد = البيانات لسا بالوثيقة العامة، وأول حفظ للأدمن ينقلها
      if (e && e.message === 'key not found') privateDataLoaded = publicSettingsOk;
      else if (!isPermissionDeniedError(e)) console.error('Storage error while loading private data:', e);
    }
  }
    if (publicSettingsOk) {
      data.settings = { ...data.settings, ...(loaded.settings || {}) };
      data.nextId = loaded.nextId || data.nextId;
      data.version = loaded.version || 0;
      data.announcements = Array.isArray(loaded.announcements) ? loaded.announcements : (data.announcements || []);
      data.ledgerClosures = Array.isArray(loaded.ledgerClosures) ? loaded.ledgerClosures : (data.ledgerClosures || []);
      data.agentLedgerClosures = Array.isArray(loaded.agentLedgerClosures) ? loaded.agentLedgerClosures : (data.agentLedgerClosures || []);
      data.agentSettlements = Array.isArray(loaded.agentSettlements) ? loaded.agentSettlements : (data.agentSettlements || []);
      data.agentCashLogs = Array.isArray(loaded.agentCashLogs) ? loaded.agentCashLogs : (data.agentCashLogs || []);
      data.subscriptionPayments = Array.isArray(loaded.subscriptionPayments) ? loaded.subscriptionPayments : (data.subscriptionPayments || []);
      data.merchantPayments = Array.isArray(loaded.merchantPayments) ? loaded.merchantPayments : (data.merchantPayments || []);
      if (privateDataLoaded || loaded.merchantSheetResetAt !== undefined) {
        data.merchantSheetResetAt = typeof loaded.merchantSheetResetAt === 'string' ? loaded.merchantSheetResetAt : '';
        data.merchantSheetResets = loaded.merchantSheetResets || {};
      }
      data.agentAdjustments = Array.isArray(loaded.agentAdjustments) ? loaded.agentAdjustments : (data.agentAdjustments || []);
    }
  loadedVersion = data.version || 0;

  try {
    // Admin login credentials (username + password hash) — kept in their own doc, writable
    // only by the real admin (see firestore.rules), so no delegable employee permission can
    // ever reach them even with direct SDK access. Publicly readable because the login screen
    // has to compare against them locally before any Firebase Auth session exists.
    const credResult = await credsReq;
    if (credResult && credResult.value) {
      const loadedCreds = JSON.parse(credResult.value);
      if (loadedCreds.adminUsername) data.settings.adminUsername = loadedCreds.adminUsername;
      if (loadedCreds.adminPassword) data.settings.adminPassword = loadedCreds.adminPassword;
    }
  } catch (e) {
    if (e && e.message !== 'key not found') console.error('Storage error while loading admin credentials:', e);
  }

  try {
    // Audit trail — same publicly-readable/admin-writable shape as admin-credentials, so
    // everyone's live-refresh can display it but only a real admin session can ever append
    // to it (see logAudit below and the matching firestore.rules entry it needs).
    const auditResult = await auditReq;
    if (auditResult && auditResult.value) {
      const loadedAudit = JSON.parse(auditResult.value);
      if (Array.isArray(loadedAudit)) data.auditLog = loadedAudit;
    }
  } catch (e) {
    if (e && e.message !== 'key not found' && e.code !== 'permission-denied' && !/permission/i.test(e.message || '')) console.error('Storage error while loading audit log:', e); // permission-denied is expected for visitors (audit log is admin-only)
  }
    // إجراءات المندوبين بمجموعة منفصلة (إضافة فقط) — تندمج مع السجل. للإدارة فقط (غيرها يترفض بصمت).
    // shortcut: المجموعة تكبر بلا حد، ضيف استعلام limit إذا صارت بالآلاف.
    if (window.authApi && window.authApi.currentUid()) {
      try {
        const events = (await window.authApi.listCollection('audit_events')).map(({ _uid, ...e }) => e);
        data.auditLog = mergeAuditLog(data.auditLog, events);
      } catch (e) { /* permission-denied لغير الإدارة */ }
    }

  if (window.authApi) {
    // 'orders' needs special handling before the batch below fires. An UNFILTERED
    // getDocs(collection('orders')) can only ever succeed for the real admin or an admin
    // employee — Firestore denies a "list" query for the WHOLE collection if the rule's
    // answer can vary per document and the query itself doesn't already carry a matching
    // where() clause (see listOrdersByMerchant's comment, and firestore.rules' own
    // "queries are all-or-nothing" note on order_tracking, for why). A merchant's rule
    // (isMerchantSelf) and a merchant-employee's rule (isMerchantEmployeeWithAny) both
    // depend on each order's merchantAuthUid field, so the old unfiltered call here was
    // being denied for the ENTIRE collection for those two roles — even for their own
    // orders. That's the exact bug where a merchant's page never shows any customer order.
    // Figure out, before firing the batch, whether the signed-in identity is a merchant or
    // a merchant's employee, and if so which merchant's orders to filter by.
    const _guestNow = !window.authApi.currentUid();
    const _fastSlug = _guestNow ? storeFastSlug() : null;
    const _denied = () => Promise.reject({ code: 'permission-denied' });
    const _listOrDeny = n => (_guestNow ? _denied() : window.authApi.listCollection(n));
    let ordersPromise;
    // 'employees' has the EXACT same all-or-nothing problem as 'orders' (see below) —
    // isOwningMerchantOfEmployee() in firestore.rules depends on each employee doc's
    // merchantId, so an unfiltered listCollection('employees') is denied for the WHOLE
    // collection for a merchant or their employee, even for their own records. This is
    // the actual bug behind "a newly-added employee disappears from the employees list"
    // (the merchant's fetchRemoteData() never got their employees back at all — it was
    // silently swallowed as an expected permission-denied) AND "an employee's login
    // throws an error even though their username/password is correct in Firebase" (that
    // employee's own fetchRemoteData(), called right after Firebase Auth sign-in inside
    // platformLogin(), also got denied, so their own record wasn't in `data.employees`
    // yet for platformLogin()'s lookup to find). Fixed the same way orders was fixed:
    // figure out the right merchantId to filter by BEFORE firing the batch below.
    let employeesPromise;
    try {
      const uid = window.authApi.currentUid();
      let filterAuthUid = null;
      let employeeFilterMerchantId = null;
      let ownEmployeeDocOnly = null;
      // Delivery agent / agent-employee: which agent's local id to filter orders (and, for a
      // real agent, their own staff) by — see listOrdersByAgent/listEmployeesByAgent above.
      let agentOrdersFilterId = null;
      let agentStaffFilterId = null;
      if (uid) {
        const ownMerchant = data.merchants.find(m => m.authUid === uid);
        if (ownMerchant) {
          filterAuthUid = ownMerchant.authUid;
          // Only a merchant reading THEIR OWN uid's employees passes
          // isOwningMerchantOfEmployee() (it requires merchants/{request.auth.uid} to
          // exist) — so this merchantId-filtered list is only valid when WE are the
          // merchant, never when we're one of their employees (see the ownerType ===
          // 'merchant' branch below, which deliberately does NOT reuse this).
          employeeFilterMerchantId = ownMerchant.id;
        } else {
          // Not a merchant themselves — a direct get() on their own employee doc (always
          // allowed by the rules) tells us if they're a merchant's employee, without
          // depending on the (separately restricted) full 'employees' list below.
          const empDoc = await window.authApi.getPrivateDoc('employees', uid).catch(() => null);
          if (empDoc && empDoc.ownerType === 'merchant' && empDoc.status === 'active') {
            const owningMerchant = data.merchants.find(m => m.id === empDoc.merchantId);
            if (owningMerchant && owningMerchant.authUid) filterAuthUid = owningMerchant.authUid;
            // NOT employeeFilterMerchantId here on purpose: isOwningMerchantOfEmployee()
            // needs merchants/{request.auth.uid} to exist, which is false for an
            // employee's own uid, so a merchantId-filtered list of the whole team would
            // still be denied for this identity (Firestore can't prove every possible
            // matching doc — i.e. every colleague's doc — passes the rule for THIS
            // caller). Merchant employees don't have an 'employees' permission anyway
            // (see MERCHANT_EMPLOYEE_PERMS) — they only ever need their own doc, which
            // IS covered by the direct request.auth.uid == empUid clause in the rule.
            ownEmployeeDocOnly = { _uid: uid, ...empDoc };
          } else if (empDoc && empDoc.ownerType === 'admin') {
            // Admin employees are deliberately NOT delegated any access to the full
            // 'employees' collection (see firestore.rules comment: employee management
            // isn't delegable, not even to an admin employee) — the rule only lets them
            // read their OWN doc. Wrap it as a single-item "list" so at least their own
            // login/session lookup (data.employees.find(...)) still works.
            ownEmployeeDocOnly = { _uid: uid, ...empDoc };
          } else if (empDoc && empDoc.ownerType === 'delivery_agent' && empDoc.status === 'active') {
            // مندوب توصيل: بدون هذا الفرع كان يسقط على listCollection('employees') غير المفلتر
            // فيُرفض من الـ rules، وما ترجع وثيقة المندوب نفسه، فيفشل تسجيل دخوله.
            ownEmployeeDocOnly = { _uid: uid, ...empDoc };
            agentOrdersFilterId = empDoc.id;
            agentStaffFilterId = empDoc.id;
          } else if (empDoc && empDoc.ownerType === 'agent_employee' && empDoc.status === 'active') {
            // موظف تابع لمندوب: وثيقته هو فقط + طلبات المندوب اللي يشتغل تحته.
            ownEmployeeDocOnly = { _uid: uid, ...empDoc };
            agentOrdersFilterId = empDoc.agentId;
          }
          // Otherwise: the real admin, or an anonymous/unmatched identity — the
          // unfiltered listCollection('orders'/'employees') below already covers those.
        }
      }
      ordersPromise = filterAuthUid
        ? window.authApi.listOrdersByMerchant(filterAuthUid)
        : (agentOrdersFilterId != null
            ? window.authApi.listOrdersByAgent(agentOrdersFilterId)
            : _listOrDeny('orders'));
      employeesPromise = ownEmployeeDocOnly
        ? (agentStaffFilterId != null
            ? window.authApi.listEmployeesByAgent(agentStaffFilterId)
                .catch(() => [])
                .then(staff => [ownEmployeeDocOnly, ...staff])
            : Promise.resolve([ownEmployeeDocOnly]))
        : (employeeFilterMerchantId != null
            ? window.authApi.listEmployeesByMerchant(employeeFilterMerchantId)
            : _listOrDeny('employees'));
    } catch (e) {
      // Any failure while figuring this out just falls back to the old unfiltered attempt
      // — never worse than before this fix.
      ordersPromise = _listOrDeny('orders');
      employeesPromise = _listOrDeny('employees');
    }

    // Each collection is fetched independently now (Promise.allSettled instead of
    // Promise.all) so that a permission-denied on ANY one of them — e.g. a Firestore rule
    // that restricts who can list a given collection — doesn't wipe out everything else.
    // Before this change, one denied collection silently emptied the entire app (storefront,
    // dashboards, everything) for that visitor, because a single failed promise inside
    // Promise.all rejects the whole batch.
    const _merchantsPromise = _fastSlug
      ? (fastMerchantReq || window.authApi.listMerchantBySlug(_fastSlug)).then(r => (r.length ? r : Promise.reject(new Error('fast-miss'))))
      : window.authApi.listCollection('merchants');
    const _reviewsPromise = _fastSlug
      ? _merchantsPromise.then(r => window.authApi.listReviewsByMerchant(r[0]._uid))
      : window.authApi.listCollection('product_reviews');
    const attachReviews = allReviews => data.merchants.forEach(m => {
      (m.products || []).forEach(p => {
        p.reviews = allReviews.filter(r => r.merchantId === m.id && r.productId === p.id);
      });
    });
    const [merchantsRes, ordersRes, joinReqRes, employeesRes, employeeReqRes, supportChatsRes, offersRes, reviewsRes, exemptionsRes] = await Promise.allSettled([
      _merchantsPromise,
      ordersPromise,
      _listOrDeny('join_requests'),
      employeesPromise,
      _listOrDeny('employee_requests'),
      _listOrDeny('support_chats'),
      // offers is publicly readable (allow read: if true — see firestore.rules), so this
      // never hits the "all-or-nothing list" restriction the orders/employees fixes above
      // work around; every visitor, logged in or not, can list it the same way.
      _fastSlug ? Promise.resolve([]) : window.authApi.listCollection('offers'), // العروض للسوق العام والأدمن فقط
      // product_reviews: same "publicly readable" shape as offers — any visitor, logged in
      // or not, can list every review for every merchant (see firestore.rules). Attached to
      // each product below once merchants have loaded.
      deferReviews ? Promise.resolve([]) : _reviewsPromise,
      // commission_exemptions: طلبات/موافقات إعفاء العمولة. عامة القراءة (الزبون يحتاجها لحساب الرسوم)،
      // لكن 'approved' فيها يكتبه الأدمن فقط (firestore.rules) — هذا هو مصدر الحقيقة الوحيد للإعفاء.
      fastExemptionsReq || window.authApi.listCollection('commission_exemptions')
    ]);
    if (deferReviews && merchantsRes.status === 'fulfilled') {
      _reviewsPromise.then(list => {
        if (!list.length) return;
        attachReviews(list); // data.merchants الحالية وقت الوصول
        const typing = document.activeElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName);
        if (publicStoreMerchantId && !typing) refreshStorefrontView();
      }).catch(e => console.error('Storage error while loading product reviews:', e));
    }

    if (_fastSlug && merchantsRes.status !== 'fulfilled') {
      // ما لقينا التاجر بالاستعلام السريع (مثلاً رابطه مشتق ولم يُحفظ) — نرجع للتحميل الكامل المعتاد
      console.warn('Fast store load failed, loading all data:', merchantsRes.reason);
      window.__fastStoreMode = false;
      return fetchRemoteData();
    }
    if (merchantsRes.status === 'fulfilled') {
      window.__fastStoreMode = !!_fastSlug;
      const merchantPubs = merchantsRes.value;
      if (_fastSlug) merchantPubs.forEach(m => { if (!m.shortSlug) m.shortSlug = _fastSlug; });
      // Each merchant's private balance/sales-count doc is fetched separately and on its own
      // try/catch: a visitor who isn't that merchant (or their employee/admin) is *expected*
      // to be denied here by the security rules — that must not stop the public storefront
      // (product list, shop name, theme...) from loading for everyone else.
      const merchantPrivs = _guestNow ? merchantPubs.map(() => null) : await Promise.all(merchantPubs.map(async m => {
        try { return await window.authApi.getPrivateDoc('merchant_private', m._uid); }
        catch (e) { return null; }
      }));
      // [أمان] نتجاهل تماماً الحقل القديم commissionRequests المخزّن بوثيقة التاجر (كان قابلاً للتعديل
      // من التاجر) ونبنيه فقط من مجموعة commission_exemptions. لو فشل جلبها نترك [] (لا نصدّق القديم).
      const exemptionsByMerchant = new Map();
      if (exemptionsRes.status === 'fulfilled') {
        exemptionsRes.value.forEach(e => {
          if (!e || !e.merchantAuthUid) return;
          const { _uid, merchantAuthUid, merchantId, ...req } = e;
          if (!exemptionsByMerchant.has(merchantAuthUid)) exemptionsByMerchant.set(merchantAuthUid, []);
          exemptionsByMerchant.get(merchantAuthUid).push(req);
        });
      } else {
        console.error('Storage error while loading commission exemptions:', exemptionsRes.reason);
      }
      // أسعار الشراء (سرّية، من وثيقة product_costs). الزوار والمحلات الأخرى يُرفض جلبها بالقواعد، فنتجاهل الخطأ بصمت.
      const merchantCostDocs = _guestNow ? merchantPubs.map(() => null) : await Promise.all(merchantPubs.map(async m => {
        try { return await window.authApi.getPrivateDoc('product_costs', m._uid); }
        catch (e) { return null; }
      }));
      const approvedMerchants = merchantPubs.map((m, i) => ({ ...m, ...(merchantPrivs[i] || { balance: 0, salesCount: 0 }), authUid: m._uid, productCosts: (merchantCostDocs[i] && merchantCostDocs[i].costs) || {}, commissionRequests: exemptionsByMerchant.get(m._uid) || [] }));
      // Pending join requests (submitted by anyone, not yet approved — no login account exists
      // for them yet) live in their own collection so an anonymous visitor can create one
      // without needing write access to anything else.
      let pendingMerchants = [];
      if (joinReqRes.status === 'fulfilled') {
        // ملاحظة: طلبات الانضمام ممكن تنكتب من خارج الموقع (مثلاً n8n) بوثيقة معرّفها عشوائي
        // من Firestore وبدون حقل id رقمي. نحفظ معرّف الوثيقة الحقيقي بـ _docId حتى الرفض/الحذف
        // يستهدف الوثيقة الصحيحة، ونعطي id رقمي مؤقت للعرض وأزرار الواجهة.
        pendingMerchants = joinReqRes.value.map((r, i) => {
          const { _uid, ...rest } = r;
          const okId = rest.id != null && rest.id !== '' && Number.isFinite(Number(rest.id));
          return {
            ...rest,
            id: okId ? Number(rest.id) : Date.now() * 1000 + i,
            _docId: _uid,
            shop: rest.shop || rest.shopName || '',
            name: rest.name || rest.ownerName || ''
          };
        });
      } else {
        // Couldn't list pending join requests (e.g. admin-only read rule and we're not the
        // admin) — keep whatever pending entries we already had locally instead of dropping them.
        pendingMerchants = data.merchants.filter(m => m.status === 'pending' && !m.authUid);
      }
      data.merchants = [...approvedMerchants, ...pendingMerchants];
      // Baseline the "last synced" snapshot to what the server actually has right now, so
      // saveData()'s diff (see lastSyncedMerchantSnapshots above) compares against reality —
      // not against whatever this admin's session happened to save last.
      approvedMerchants.forEach(m => {
        const { password: _pw, balance: _b, salesCount: _s, authUid: _a, _docId: _d, commissionRequests: _cr, ...publicFields } = m;
        lastSyncedMerchantSnapshots.set(m.authUid, JSON.stringify(publicFields));
      });
    } else {
      console.error('Storage error while loading merchants:', merchantsRes.reason);
    }

    // Attach reviews to their products. Reviews live in their own collection (not embedded in
    // the merchant doc) specifically so an anonymous customer can post one — writing to the
    // merchant doc itself requires being that merchant/its employee/admin (see
    // firestore.rules), which a guest checking out or reviewing a product never is. Matched by
    // (merchantId, productId) rather than nested inside the merchant doc; re-attached fresh
    // from the server on every fetch (not appended) so a review deleted by the merchant/admin
    // for moderation actually disappears instead of lingering from a stale local copy.
    if (reviewsRes.status === 'fulfilled') {
      if (!deferReviews) attachReviews(reviewsRes.value);
    } else {
      console.error('Storage error while loading product reviews:', reviewsRes.reason);
    }

    if (ordersRes.status === 'fulfilled') {
      data.orders = ordersRes.value.map(o => { const { _uid, ...rest } = o; return rest; });
      data.orders.forEach(o => lastSyncedOrderSnapshots.set(o.id, JSON.stringify(o)));
      ordersLoadDenied = false;
    } else if (!isPermissionDeniedError(ordersRes.reason)) {
      // Expected for any signed-out visitor or non-admin/non-merchant session now that
      // firestore.rules restricts orders — that case is silent on purpose (see
      // isPermissionDeniedError above). Anything else (network, misconfigured rules, ...)
      // still gets logged loudly like before.
      console.error('Storage error while loading orders:', ordersRes.reason);
    } else if (currentRole === 'merchant' || currentRole === 'employee' || currentRole === 'admin') {
      // Permission-denied is only "expected" for an anonymous/logged-out visitor. If we get
      // here while someone is actually inside the app (merchant/employee/admin), their real
      // Firebase Auth session must be missing or broken — this is exactly the bug where a
      // merchant appears logged in but never sees any customer orders. Surface it once instead
      // of failing silently forever.
      ordersLoadDenied = true;
    }

    // Same pattern as merchants: an active employee (admin already set a username/password)
    // lives in 'employees' keyed by its auth uid; a not-yet-approved employee request
    // (submitted by a merchant, waiting on the admin) lives in 'employee_requests' keyed by id.
    let activeEmployees = data.employees.filter(e => e.authUid);
    if (employeesRes.status === 'fulfilled') {
      activeEmployees = employeesRes.value.map(e => { const { _uid, ...rest } = e; return { ...rest, authUid: _uid }; });
    } else if (!isPermissionDeniedError(employeesRes.reason)) {
      // Expected for any visitor who isn't an admin, that employee themselves, or the
      // owning merchant — see isPermissionDeniedError above.
      console.error('Storage error while loading employees:', employeesRes.reason);
    }
    let pendingEmployees = data.employees.filter(e => !e.authUid);
    if (employeeReqRes.status === 'fulfilled') {
      pendingEmployees = employeeReqRes.value.map(r => { const { _uid, ...rest } = r; return rest; });
    } else if (!isPermissionDeniedError(employeeReqRes.reason)) {
      // Expected for any visitor who isn't the admin or the owning merchant — see
      // isPermissionDeniedError above.
      console.error('Storage error while loading employee requests:', employeeReqRes.reason);
    }
    data.employees = [...activeEmployees, ...pendingEmployees];

    // Merchant support chats — firestore.rules only grants LIST on this collection to the
    // admin/support-permission employee (an unfiltered list query can't be scoped to "just
    // my own doc" server-side, same reason order_tracking uses get-only). A merchant instead
    // gets their own single doc via a targeted get() below — allowed by isMerchantSelf().
    if (supportChatsRes.status === 'fulfilled') {
      data.supportChats = supportChatsRes.value.map(c => { const { _uid, ...rest } = c; return { ...rest, authUid: c.authUid || _uid }; });
    } else if (!isPermissionDeniedError(supportChatsRes.reason)) {
      console.error('Storage error while loading support chats:', supportChatsRes.reason);
    }

    if (offersRes.status === 'fulfilled') {
      data.offers = offersRes.value.map(o => { const { _uid, ...rest } = o; return { ...rest, id: rest.id != null ? rest.id : _uid }; });
      data.offers.forEach(o => lastSyncedOfferSnapshots.set(String(o.id), JSON.stringify(o)));
    } else if (!isPermissionDeniedError(offersRes.reason)) {
      console.error('Storage error while loading offers:', offersRes.reason);
    } else if (currentRole === 'merchant' && loggedInMerchantId != null) {
      const m = data.merchants.find(x => x.id === loggedInMerchantId);
      if (m && m.authUid) {
        try {
          const own = await window.authApi.getPrivateDoc('support_chats', m.authUid);
          if (own) {
            const idx = data.supportChats.findIndex(c => c.authUid === m.authUid);
            if (idx >= 0) data.supportChats[idx] = { ...own, authUid: m.authUid };
            else data.supportChats.push({ ...own, authUid: m.authUid });
          } else {
            // getPrivateDoc() resolves to null (not a thrown error) when the doc genuinely
            // doesn't exist on the server — which is exactly what happens right after the
            // admin ends the session (endSupportSession deletes the Firestore doc outright).
            // The old code only ever ADDED/UPDATED the local entry here and never removed
            // one, so a merchant's browser kept showing the ended chat's messages and unread
            // badge forever — "the support session never ends or gets deleted" from their
            // side, even though it really was deleted on the server. Drop the stale local
            // copy so a fresh session starts clean next time they open the chat.
            data.supportChats = data.supportChats.filter(c => c.authUid !== m.authUid);
          }
        } catch (e) { /* offline or a real error — keep whatever's already in memory */ }
      }
    } else if (currentRole === 'employee' && currentEmployee() && currentEmployee().ownerType === 'delivery_agent') {
      // Same fallback fetch as the merchant branch above, for a delivery agent's own
      // support thread (offers list is admin-only, so this else-if branch is where an
      // agent session — exactly like a merchant session — actually reaches this code).
      const emp = currentEmployee();
      if (emp && emp.authUid) {
        try {
          const own = await window.authApi.getPrivateDoc('support_chats', emp.authUid);
          if (own) {
            const idx = data.supportChats.findIndex(c => c.authUid === emp.authUid);
            if (idx >= 0) data.supportChats[idx] = { ...own, authUid: emp.authUid };
            else data.supportChats.push({ ...own, authUid: emp.authUid });
          } else {
            data.supportChats = data.supportChats.filter(c => c.authUid !== emp.authUid);
          }
        } catch (e) { /* offline or a real error — keep whatever's already in memory */ }
      }
    }
  }
  if (!Array.isArray(data.supportChats)) data.supportChats = [];
  data.supportChats.forEach(c => {
    if (!Array.isArray(c.messages)) c.messages = [];
    if (typeof c.unreadForAdmin !== 'boolean') c.unreadForAdmin = false;
    if (typeof c.unreadForMerchant !== 'boolean') c.unreadForMerchant = false;
    if (typeof c.unreadForAgent !== 'boolean') c.unreadForAgent = false;
  });

  if (!Array.isArray(data.employees)) data.employees = [];
  data.employees.forEach(ensureEmployeeDefaults);
  await migratePlainTextPasswords();
  data.merchants.forEach(ensureMerchantTheme);
  data.orders.forEach(o => {
    if (!o.status) o.status = 'accepted';
    if (!o.deliveryStatus) o.deliveryStatus = 'none';
    if (typeof o.itemDeduction !== 'number') o.itemDeduction = 0;
    if (typeof o.cancelled !== 'boolean') o.cancelled = false;
    // ---- Customer-initiated cancellation request pipeline ----
    // cancelStage walks: 'none' -> 'customer_requested' (customer asked, merchant must
    // confirm with them first) -> 'merchant_approved' (merchant confirmed + wrote their own
    // note, now awaiting the admin's final say) -> back to 'none' (either side undid it) or
    // finalized by setting o.cancelled = true via the existing cancel fields.
    if (!o.cancelStage) o.cancelStage = 'none';
    if (typeof o.cancelRequestReason !== 'string') o.cancelRequestReason = '';
    if (!o.cancelRequestedAt) o.cancelRequestedAt = null;
    if (typeof o.merchantCancelNote !== 'string') o.merchantCancelNote = '';
    if (!o.merchantCancelAt) o.merchantCancelAt = null;
    // ---- Delivery-agent routing (see deliveryAgentForMerchant/handOverInvoiceToShipping
    // in 11-order-management.js) — defaults so orders from before this feature existed
    // don't break any code that reads these fields.
    if (typeof o.deliveryAgentId === 'undefined') o.deliveryAgentId = null;
    if (!o.deliveryAssignedAt) o.deliveryAssignedAt = null;
    if (typeof o.agentFeeSnapshot !== 'number') o.agentFeeSnapshot = 0;
    if (o.agentCommissionTypeSnapshot !== 'fixed' && o.agentCommissionTypeSnapshot !== 'percentage') o.agentCommissionTypeSnapshot = 'fixed';
    if (typeof o.agentCommissionValueSnapshot !== 'number') o.agentCommissionValueSnapshot = 0;
    if (typeof o.returnReason !== 'string') o.returnReason = ''; // سبب "غير واصل" — يكتبه المندوب أو الأدمن، يظهر للتاجر وللأدمن
    // منطقة الزبون المحددة داخل المحافظة (co-area بالتشيك أوت) — قبل هذا الحقل كانت تُطوى
    // فقط داخل نص العنوان الحر، فما يكدر الكود يطابقها مع مناطق المندوب المسعّرة
    // (agentDeliveryQuote). طلبات قديمة قبل هذا الحقل ترجع فاضية = "كل مناطق المحافظة".
    if (typeof o.area !== 'string') o.area = '';
  });
  if (typeof data.settings.itemDeduction !== 'number') data.settings.itemDeduction = 0;
  if (typeof data.settings.itemDeductionPercent !== 'number') data.settings.itemDeductionPercent = 0;
  if (!Array.isArray(data.settings.shippingZones) || data.settings.shippingZones.length === 0) {
    data.settings.shippingZones = [
      { id: 'z1', name: 'بغداد', fastPrice: 4000, slowPrice: 2000 },
      { id: 'z2', name: 'باقي المحافظات', fastPrice: 7000, slowPrice: 4000 }
    ];
  }
  if (!data.settings.adminPassword) data.settings.adminPassword = ''; // no default password (see verifyPassword: empty never matches)
  if (!data.settings.adminUsername) data.settings.adminUsername = 'admin';
  if (!data.settings.feeType) data.settings.feeType = 'fixed';
  // Custom areas added by merchants or the admin beyond the built-in AREAS_BY_GOVERNORATE
  // list — shared platform-wide (see populateAreaSelect) so a new area entered by one
  // merchant's own-delivery pricing is also usable in checkout for every other store.
  if (!data.settings.customAreas || typeof data.settings.customAreas !== 'object') data.settings.customAreas = {};
  if (!Array.isArray(data.announcements)) data.announcements = [];
  data.announcements.forEach(a => { if (!Array.isArray(a.readBy)) a.readBy = []; });
  if (!Array.isArray(data.ledgerClosures)) data.ledgerClosures = [];
  if (!Array.isArray(data.agentLedgerClosures)) data.agentLedgerClosures = [];
  if (!Array.isArray(data.agentSettlements)) data.agentSettlements = [];
  if (!Array.isArray(data.agentCashLogs)) data.agentCashLogs = [];
  if (!Array.isArray(data.subscriptionPayments)) data.subscriptionPayments = [];
  if (!Array.isArray(data.merchantPayments)) data.merchantPayments = [];
  if (!Array.isArray(data.agentPayments)) data.agentPayments = [];
  if (!Array.isArray(data.agentPaymentRequests)) data.agentPaymentRequests = [];
  // دفعات المندوب وطلبات الأدمن: كل هوية تقرا اللي تسمح به القواعد فقط —
  // المندوب دفعاته وطلباته (فلتر agentId)، التاجر دفعات المندوب المخصصة له، الأدمن/موظف الحسابات الكل.
  // فشل القراءة (صلاحيات) متوقع لأي هوية ثانية — نبقي اللي بالذاكرة وما نوقف التحميل.
  try {
    const payUid = window.authApi && window.authApi.currentUid();
    if (payUid) {
      const ownMerchant = data.merchants.find(m => m.authUid === payUid);
      const me = data.employees.find(e => e.authUid === payUid);
      const mapPays = list => list.map(({ _uid, ...p }) => ({ ...p, id: p.id || _uid }));
      if (ownMerchant) {
        data.agentPayments = mapPays(await window.authApi.listPaymentsByMerchant(payUid));
      } else if (me && me.ownerType === 'delivery_agent') {
        data.agentPayments = mapPays(await window.authApi.listPaymentsByAgent(me.id));
        data.agentPaymentRequests = mapPays(await window.authApi.listPaymentRequestsByAgent(me.id));
      } else if (!me || me.ownerType === 'admin') {
        data.agentPayments = mapPays(await window.authApi.listCollection('agent_payments'));
        data.agentPaymentRequests = mapPays(await window.authApi.listCollection('agent_payment_requests'));
      }
    }
  } catch (e) { /* permission-denied متوقع لأي هوية ما لها صلاحية */ }
  if (!Array.isArray(data.agentAdjustments)) data.agentAdjustments = [];
  if (!data.settings.tracking || typeof data.settings.tracking !== 'object') data.settings.tracking = { fbPixelId: '', tiktokPixelId: '', ga4Id: '' };
  if (typeof data.settings.agentDueAlertThreshold !== 'number') data.settings.agentDueAlertThreshold = 0; // 0 = التنبيه معطّل
}

async function loadData() {
  await fetchRemoteData();
  if (typeof initTracking === 'function') initTracking(); // after settings are loaded, before routing so the first page view is captured
  routeOnLoad();
}

