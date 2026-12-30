// [أمان] ضد clickjacking: إذا انفتح الموقع داخل iframe لموقع غريب، اخفِ الصفحة وارجع للمستوى الأعلى.
if (window.top !== window.self) { document.documentElement.style.display = 'none'; try { window.top.location.href = location.href; } catch (e) { /* sandboxed: يبقى مخفي */ } }
  // Decide the boot-loading look (platform mark vs the merchant's own logo + name) using only
  // signals available synchronously at page load — no need to wait for the data fetch to finish.
  //
  // A visitor is a "customer boot" when either:
  //   • they opened a store link on the platform:   tajerly.shop/?s=CODE
  //   • or they opened a merchant's OWN custom domain (any host that isn't the platform itself) —
  //     routeOnLoad() always sends such a host straight to that merchant's storefront.
  // In both cases the merchant's logo + shop name are the hero of the loading screen and the
  // platform's logo + name only appear small in the corner.
  function bootNormHost(h) {
    return (h || '').trim().toLowerCase().replace(/^www\./, '').replace(/\/+$/, '');
  }
  // Hosts that are the platform itself (or a dev/preview host) — NOT a merchant custom domain.
  function bootIsCustomHost(host) {
    if (!host) return false;
    if (host === 'tajerly.shop') return false;
    if (host === 'localhost' || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.indexOf(':') !== -1) return false;
    if (/\.(github\.io|pages\.dev|workers\.dev|web\.app|firebaseapp\.com|netlify\.app|vercel\.app)$/.test(host)) return false;
    return true;
  }
  // Puts the merchant's logo and/or name on the boot screen (whichever is known).
  function bootApplyBrand(logo, name) {
    try {
      if (logo) {
        var img = document.getElementById('boot-logo-merchant-img');
        var placeholder = document.getElementById('boot-logo-merchant-placeholder');
        if (img && placeholder) {
          img.src = logo;
          img.style.display = 'block';
          placeholder.style.display = 'none';
        }
      }
      if (name) {
        var nameEl = document.getElementById('boot-merchant-name');
        if (nameEl) nameEl.textContent = name;
      }
    } catch (e) {}
  }
  function bootReadCache(key) {
    try {
      var raw = localStorage.getItem('boot-brand-cache:' + key);
      if (raw) return JSON.parse(raw);
      var oldLogo = localStorage.getItem('boot-logo-cache:' + key); // older versions cached the logo only
      if (oldLogo) return { logo: oldLogo, name: '' };
    } catch (e) {}
    return null;
  }

  (function () {
    try {
      var boot = document.getElementById('boot-loading');
      var params = new URLSearchParams(location.search);
      var slug = params.get('s'); // ?s=CODE
      var host = bootNormHost(location.hostname);
      var onCustomDomain = bootIsCustomHost(host);
      var isCustomerStore = !!slug || onCustomDomain;
      boot.classList.add(isCustomerStore ? 'boot-role-customer' : 'boot-role-merchant');

      // If this browser opened this same store link / custom domain before, its logo + name were
      // cached locally last time (see updateBootMerchantLogo) — show them immediately instead of
      // the generic placeholder, so a returning customer sees the store's own branding right away
      // instead of waiting on the database round-trip.
      if (isCustomerStore) {
        var cached = null;
        if (onCustomDomain) cached = bootReadCache(host);
        if (!cached && slug) cached = bootReadCache(decodeURIComponent(slug));
        if (cached) bootApplyBrand(cached.logo, cached.name);
      }
    } catch (e) {}
  })();

  // Fills in the merchant's real storefront logo + shop name on the customer boot screen once the
  // merchant record has loaded, and caches them locally (keyed by store link AND custom domain) so
  // the next visit can show them immediately, before the cache check above. Called from
  // openPublicStore() once the matching merchant is found. A merchant with no logo uploaded yet
  // just keeps the generic placeholder icon (the name still shows).
  function updateBootMerchantLogo(m) {
    try {
      if (!m) return;
      var logo = (m.theme && m.theme.logo) || '';
      var name = m.shop || '';
      bootApplyBrand(logo, name);
      var payload = JSON.stringify({ logo: logo, name: name });
      [m.linkSlug, m.shortSlug, bootNormHost(m.customDomain)].forEach(function (k) {
        if (k && k !== 'tajerly.shop') localStorage.setItem('boot-brand-cache:' + k, payload);
      });
    } catch (e) {}
  }
