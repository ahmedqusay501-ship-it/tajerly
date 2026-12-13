# فحص الطلبات (مجاني: Firebase Spark + Cloudflare Workers)

1. Firebase Console ← Project settings ← Service accounts ← Generate new private key.
   هذا الملف سري جداً: لا ترفعه على GitHub ولا ترسله لأحد.
2. من داخل هذا المجلد: `npx wrangler login`
3. `npx wrangler deploy`
4. `npx wrangler secret put FIREBASE_SA` والصق محتوى ملف المفتاح كله، وبعدها احذف الملف من جهازك.
5. راقب التشغيل: `npx wrangler tail`

حدود الفحص: يفحص الطلبات المعلّقة فقط، ولا يفحص أجرة التوصيل للمحلات المسعّرة حسب المندوب.
إذا التاجر غيّر سعر المنتج بعد ما انطلب، راح تطلع ملاحظة على الطلب القديم.
