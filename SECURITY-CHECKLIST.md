# Security checklist (manual steps — cannot be done from code)

- [ ] Revoke any GitHub token that was ever pasted in chat/email; create a new fine-grained token (this repo only, Contents: read/write, short expiry).
- [ ] Enable 2FA on GitHub, Google/Firebase, domain registrar and hosting.
- [ ] Firestore → `storage/admin-credentials` must contain only the username (no password hash). If a hash is there, log in as admin once, then change the admin password.
- [ ] Firebase Console → App Check → enable with reCAPTCHA, then enforce for Firestore/Storage/Auth.
- [ ] Google Cloud Console → Credentials → restrict the Firebase Web API key to your domain (HTTP referrers).
- [ ] Set Google Cloud budget alerts; schedule Firestore backups/exports.
- [ ] GitHub → Settings → Code security: enable Secret scanning + push protection and Dependabot alerts.
- [ ] Test `firestore.rules` in the Rules Playground (merchant A must not edit merchant B; visitors must not read other customers' orders).

## Known limitation
`index.html` still uses `script-src 'unsafe-inline'` because the UI relies on ~395 inline `onclick=` handlers.
Removing it requires migrating them to `addEventListener` (a larger refactor).
