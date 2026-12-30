# التحقق بخطوتين للأدمن (بدون Blaze ولا دوال سيرفر)

## التشغيل (مرة وحدة، بالترتيب)
1. Firebase Console ← Authentication ← Settings ← Upgrade to Identity Platform. (خطة Spark: حد 3000 مستخدم مسجّل دخول باليوم.)
2. افتح Cloud Shell (https://shell.cloud.google.com) بحساب مالك المشروع ونفّذ. بدّل `ADMIN_UID` بمعرّف الوثيقة الموجودة بمجموعة `admins`:

```bash
P=billionaire-e8b22
H=(-H "Authorization: Bearer $(gcloud auth print-access-token)" -H "X-Goog-User-Project: $P" -H "Content-Type: application/json")
# تفعيل TOTP بالمشروع
curl -X PATCH "${H[@]}" "https://identitytoolkit.googleapis.com/admin/v2/projects/$P/config?updateMask=mfa" \
  -d '{"mfa":{"providerConfigs":[{"state":"ENABLED","totpProviderConfig":{"adjacentIntervals":1}}]}}'
# إيميل الأدمن وهمي، فنوثّقه يدوياً (Firebase يشترط هذا)
curl -X POST "${H[@]}" "https://identitytoolkit.googleapis.com/v1/projects/$P/accounts:update" \
  -d '{"localId":"ADMIN_UID","emailVerified":true}'
```

3. انشر الموقع، سجّل خروج ثم دخول كأدمن ← الإعدادات ← «تفعيل التحقق بخطوتين».
4. سجّل خروج ودخول: لازم يطلب الرمز.
5. بعد نجاح 4: بـ `firestore.rules` خلّي `mfaEnforced()` ترجع `true` وانشر القواعد من Console.

## إذا ضاع الموبايل
ماكو أكواد استرجاع. من Cloud Shell (نفس متغيرات `P` و`H`):

```bash
curl -X POST "${H[@]}" "https://identitytoolkit.googleapis.com/v1/projects/$P/accounts:update" \
  -d '{"localId":"ADMIN_UID","mfa":{}}'
```
