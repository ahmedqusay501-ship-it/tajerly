# Security checklist (manual steps — cannot be done from code)

- [ ] Revoke any GitHub token that was ever pasted in chat/email; create a new fine-grained token (this repo only, Contents: read/write, short expiry).
- [ ] Enable 2FA on GitHub, Google/Firebase, domain registrar and hosting.
- [ ] Firestore → `storage/admin-credentials` must contain only the username (no password hash). If a hash is there, log in as admin once, then change the admin password.
- [ ] Firebase Console → App Check → enable with reCAPTCHA, then enforce for Firestore/Storage/Auth.
- [ ] Google Cloud Console → Credentials → restrict the Firebase Web API key to your domain (HTTP referrers).
- [ ] Set Google Cloud budget alerts; schedule Firestore backups/exports.
- [ ] GitHub → Settings → Code security: enable Secret scanning + push protection and Dependabot alerts.
- [ ] Test `firestore.rules` in the Rules Playground (merchant A must not edit merchant B; visitors must not read other customers' orders).

- [ ] Redeploy the Cloudflare worker (`cd tajerly-link-preview && npx wrangler deploy`) so the new security headers (anti-iframe/clickjacking, nosniff, HSTS) go live. GitHub Pages alone cannot send headers.
- [ ] Admin 2FA: deploy `functions-admin-mfa`, enroll, test a login, then set `mfaEnforced()` to `true` in `firestore.rules` (it is `false` today, so a stolen admin password alone is enough).
- [ ] n8n webhooks (`N8N_JOIN_WEBHOOK_URL`, `N8N_EMPLOYEE_WEBHOOK_URL` in `js/08-...`) are public URLs: anyone can POST to them and spam your notifications. Add a header-auth check in n8n or move the trigger to a Firestore-based one.
- [ ] GitHub → Settings → Branches: protect `main` (require PR, block force-push). Confirm Secret scanning + Push protection show as Enabled.

## Known limitation
`index.html` still uses `script-src 'unsafe-inline'` because the UI relies on ~395 inline `onclick=` handlers.
Removing it requires migrating them to `addEventListener` (a larger refactor).

## Accepted risks (by design)
- `order_tracking/{merchant}_{phone}` is readable by anyone who knows a merchant id and a phone number: it holds only product names, prices and status (no name/address). Fix later by adding a random token to the key.
- Firebase Web API key in the code is public by design: restrict it by HTTP referrer (see above).
