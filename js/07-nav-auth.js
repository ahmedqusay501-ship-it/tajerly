// ---------- ROLE-BASED NAV ----------
// Each role only ever sees its own set of tabs — a merchant can never reach another
// merchant's dashboard.
// labelKey points into I18N (see the i18n engine near the top of this script) instead of a
// literal string, so every place that reads a view/permission's display text stays correct
// no matter which language is active — see t(), buildNav(), and labelForPerm() below.
const ADMIN_VIEWS = [
  {id: 'dashboard', labelKey: 'nav_dashboard'},
  {id: 'requests', labelKey: 'nav_requests'},
  {id: 'employees', labelKey: 'nav_employees'},
  {id: 'accounting', labelKey: 'nav_accounting'},
  {id: 'dues', labelKey: 'nav_dues'},
  {id: 'merchant_payments', labelKey: 'nav_merchant_payments'},
  {id: 'subscriptions', labelKey: 'nav_subscriptions'},
  {id: 'announcements', labelKey: 'nav_announcements'},
  {id: 'support', labelKey: 'nav_support'},
  {id: 'settings', labelKey: 'nav_settings'},
  {id: 'shipping', labelKey: 'nav_shipping'},
  {id: 'delivery_agents', labelKey: 'nav_delivery_agents'},
  {id: 'agent_accounts', labelKey: 'nav_agent_accounts'},
  {id: 'admin_tools', labelKey: 'nav_admin_tools'},
  // المساعد الذكي مخفي من القائمة (الكود موجود بالريبو): لتفعيله رجّع السطر التالي وأضف 'assistant' لمجموعة 'الرئيسية'
  // {id: 'assistant', labelKey: 'nav_assistant'},
  {id: 'store', labelKey: 'nav_store_preview'}
];
const MERCHANT_VIEWS = [{id: 'merchant', labelKey: 'nav_merchant'}];
// Groups the admin sidebar into clear sections instead of one long flat list. Order here is
// what actually decides the on-screen order (ADMIN_VIEWS' own order no longer matters for
// display) — buildNav() below walks these groups and pulls in whichever ADMIN_VIEWS entries
// the current admin/admin-employee is actually allowed to see.
const ADMIN_NAV_GROUPS = [
  { label: 'الرئيسية', ids: ['dashboard'] },
  { label: 'التجار والموظفين', ids: ['requests', 'employees'] },
  { label: 'الحسابات والمالية', ids: ['accounting', 'dues', 'merchant_payments', 'subscriptions'] },
  { label: 'التواصل والدعم', ids: ['announcements', 'support'] },
  { label: 'مندوبين التوصيل', ids: ['delivery_agents', 'agent_accounts'] },
  { label: 'الإعدادات والنظام', ids: ['settings', 'shipping', 'admin_tools'] },
  { label: 'أخرى', ids: ['store'] }
];

// Delegable permission sets — what a merchant can hand to their own employee (each maps to
// one sub-tab inside the merchant panel), and what the admin can hand to an admin-team
// employee (each maps to one top-level admin tab). 'employees' itself is never delegable —
// only the real merchant/admin manages who has access. 'admin_tools' is ALSO never delegable
// — it holds admin credential changes, financial resets, and per-merchant admin actions, and
// is deliberately excluded here so it's never offered as a checkbox to any employee, no
// matter how much an admin trusts them. This is enforced again at the firestore.rules level
// (storage/admin-credentials write requires isAdmin()), not just hidden in the UI.
const MERCHANT_EMPLOYEE_PERMS = [
  {id: 'store', labelKey: 'perm_store'},
  {id: 'orders', labelKey: 'perm_orders'},
  {id: 'products', labelKey: 'perm_products'},
  {id: 'appearance', labelKey: 'perm_appearance'},
  {id: 'earnings', labelKey: 'perm_earnings'},
  {id: 'charts', labelKey: 'perm_charts'}
];
// 'delivery_agents' and 'agent_accounts' are excluded from delegation for the same reason as
// admin_tools above: managing agents means creating login credentials and setting/resetting
// money the platform takes from every delivery — an admin-team employee is never handed that,
// even if given every other permission.
const ADMIN_EMPLOYEE_PERMS = ADMIN_VIEWS.filter(v => v.id !== 'employees' && v.id !== 'admin_tools' && v.id !== 'assistant' && v.id !== 'delivery_agents' && v.id !== 'agent_accounts' && v.id !== 'subscriptions' && v.id !== 'merchant_payments'); // 'subscriptions' = أرباح المنصة من الاشتراكات، للأدمن الحقيقي فقط

// What a delivery agent can hand to their own employee — each maps to one sub-tab inside the
// agent's own dashboard (see agentPanelAllowedTabs()/applyAgentEmployeeGating() in
// 11-order-management.js). 'employees' itself (managing who works under this agent) is never
// delegable — only the real agent manages that, same principle as MERCHANT_EMPLOYEE_PERMS above.
const AGENT_EMPLOYEE_PERMS = [
  {id: 'orders', labelKey: 'perm_agent_orders'},
  {id: 'history', labelKey: 'perm_agent_history'},
  {id: 'accounts', labelKey: 'perm_agent_accounts'}
];

function currentEmployee() {
  return loggedInEmployeeId != null ? data.employees.find(e => e.id === loggedInEmployeeId) : null;
}

function viewsForRole(role) {
  if (role === 'admin') return ADMIN_VIEWS;
  if (role === 'merchant') return MERCHANT_VIEWS;
  if (role === 'employee') {
    const emp = currentEmployee();
    if (!emp) return [];
    if (emp.ownerType === 'admin') {
      // 'admin_tools' excluded explicitly here too (defense in depth) — even if an
      // employee's permissions array were ever corrupted/tampered with to include it,
      // this view still wouldn't be offered, and the underlying Firestore writes it
      // triggers are separately blocked at the rules level regardless.
      return ADMIN_VIEWS.filter(v => v.id !== 'employees' && v.id !== 'admin_tools' && v.id !== 'assistant' && v.id !== 'subscriptions' && v.id !== 'merchant_payments' && emp.permissions.includes(v.id));
    }
    if (emp.ownerType === 'delivery_agent' || emp.ownerType === 'agent_employee') {
      // مندوب توصيل (أو موظف تابع له): تبويب وحيد يشوف فيه بس طلبات المندوب المسؤول عنه
      // (renderAgentOrders) — ما يوصله أي تبويب ثاني بلوحة الأدمن أو التاجر، حتى لو تلاعب
      // أحد بصلاحيات موظف عادي. أي فرق بالصلاحيات (الطلبات/السجل/الحسابات، ومنها تبويب
      // "موظفيني" اللي يبقى خاص بالمندوب الحقيقي بس) يُطبّق داخل نفس التبويب — شوف
      // agentPanelAllowedTabs()/applyAgentEmployeeGating() بملف 11-order-management.js.
      return [{ id: 'delivery_agent', labelKey: 'nav_my_deliveries' }];
    }
    // A merchant's employee always lands on the single merchant tab — which sub-sections
    // they can use inside it is gated separately (see applyEmployeeGating).
    return MERCHANT_VIEWS;
  }
  return [];
}

// Sidebar icons (inline stroke SVGs, colored via currentColor so they follow the active/hover state)
const NAV_ICON_PATHS = {dashboard: '<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>', requests: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" x2="19" y1="8" y2="14"/><line x1="22" x2="16" y1="11" y2="11"/>', users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>', receipt: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8"/><path d="M12 17.5v-11"/>', wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>', banknote: '<rect width="20" height="12" x="2" y="6" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>', handcoins: '<path d="M11 15h2a2 2 0 1 0 0-4h-3c-.6 0-1.1.2-1.4.6L3 16"/><path d="m7 21 1.6-1.4c.3-.4.8-.6 1.4-.6h4c1.1 0 2.1-.4 2.8-1.2l4.6-4.4a2 2 0 0 0-2.75-2.91l-4.2 3.9"/><path d="m2 16 6 6"/><circle cx="16" cy="9" r="2.9"/><circle cx="6" cy="5" r="3"/>', repeat: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>', megaphone: '<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>', message: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>', sliders: '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>', truck: '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>', pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>', book: '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>', sparkle: '<path d="M9.94 14.34 8.5 18l-1.44-3.66L3.4 12.9l3.66-1.44L8.5 7.8l1.44 3.66 3.66 1.44z"/><path d="M18 4v4M16 6h4M18 16v4M16 18h4"/>', shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>', eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>', store: '<path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4"/><path d="M2 7h20"/>', bag: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>', package: '<path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>', palette: '<circle cx="13.5" cy="6.5" r=".5"/><circle cx="17.5" cy="10.5" r=".5"/><circle cx="8.5" cy="7.5" r=".5"/><circle cx="6.5" cy="12.5" r=".5"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/>', chart: '<path d="M3 3v18h18"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>', mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>', clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>', activity: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>', eye2: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>'};
const NAV_VIEW_ICON = {
  dashboard: 'dashboard', requests: 'requests', employees: 'users', accounting: 'receipt', dues: 'banknote', merchant_payments: 'handcoins',
  subscriptions: 'repeat', announcements: 'megaphone', support: 'message', settings: 'sliders', shipping: 'truck',
  delivery_agents: 'pin', agent_accounts: 'book', admin_tools: 'shield', assistant: 'sparkle', store: 'eye', merchant: 'store', delivery_agent: 'package'
};
function navIconSvg(name) {
  const p = NAV_ICON_PATHS[name];
  return p ? '<span class="nav-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + p + '</svg></span>' : '';
}

function buildNav(role) {
  const nav = document.getElementById('nav');
  const sidebar = document.getElementById('sidebar');
  const toggleBtn = document.getElementById('sidebar-toggle-btn');
  const list = viewsForRole(role);
  // A single-tab role (merchant) doesn't need a sidebar at all
  const needsNav = list.length > 1;
  sidebar.style.display = needsNav ? 'flex' : 'none';
  toggleBtn.style.display = needsNav ? '' : 'none';

  const renderBtn = (v) => {
    // Nav labels are plain text now (no emoji prefix), so each button is just its label —
    // no icon column to split out.
    return `<button data-view="${v.id}" onclick="showView('${v.id}')">${navIconSvg(NAV_VIEW_ICON[v.id])}<span>${t(v.labelKey)}</span></button>`;
  };

  if (role === 'admin' || (role === 'employee' && currentEmployee() && currentEmployee().ownerType === 'admin')) {
    // Grouped sidebar with section headers (see ADMIN_NAV_GROUPS) instead of one long flat
    // list of buttons — an admin-team employee only ever sees the sections that still have at
    // least one tab their permissions allow.
    const used = new Set();
    let html = '';
    ADMIN_NAV_GROUPS.forEach(group => {
      const items = list.filter(v => group.ids.includes(v.id));
      if (items.length === 0) return;
      items.forEach(v => used.add(v.id));
      html += `<div class="sidebar-section-label">${group.label}</div>` + items.map(renderBtn).join('');
    });
    const leftovers = list.filter(v => !used.has(v.id)); // defensive: any future view not yet grouped still shows up
    if (leftovers.length > 0) html += `<div class="sidebar-section-label">أخرى</div>` + leftovers.map(renderBtn).join('');
    nav.innerHTML = html;
  } else {
    nav.innerHTML = list.map(renderBtn).join('');
  }
  updateSupportNavBadge();
}

function toggleSidebar() {
  document.getElementById('sidebar').classList.toggle('open');
  document.getElementById('sidebar-overlay').classList.toggle('show');
}
function closeSidebar() {
  document.getElementById('sidebar').classList.remove('open');
  document.getElementById('sidebar-overlay').classList.remove('show');
}

function showView(id) {
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.querySelectorAll('#nav button').forEach(b => b.classList.remove('active'));
  const viewEl = document.getElementById('view-' + id);
  if (viewEl) viewEl.classList.add('active');
  const navBtn = document.querySelector(`#nav button[data-view="${id}"]`);
  if (navBtn) navBtn.classList.add('active');
  closeSidebar(); // on mobile, picking a page should close the drawer
  document.getElementById('main-content').scrollTop = 0;
  renderAll();
}

// ---------- ADMIN DASHBOARD SUB-TABS ----------
// The dashboard is split into sections (overview / charts / merchants / settlements)
// instead of stacking everything on one long page. currentDashTab remembers which
// section is open so re-renders (e.g. from the 5s live-refresh poll) don't reset it.
let currentDashTab = (() => { try { return sessionStorage.getItem('tajerly-atab') || 'overview'; } catch (e) { return 'overview'; } })();
function showDashboardTab(id) {
  currentDashTab = id;
  try { sessionStorage.setItem('tajerly-atab', id); } catch (e) {}
  document.querySelectorAll('#dash-subnav .toggle').forEach(b => b.classList.toggle('selected', b.dataset.dashtab === id));
  document.querySelectorAll('#dashboard-content .dash-tab').forEach(el => el.classList.toggle('active', el.dataset.dashtabContent === id));
  // Chart.js can't size a canvas that was hidden (display:none) when it was drawn,
  // so re-render the charts now that their tab is actually visible.
  if (id === 'charts') renderDashboardCharts();
}

// ---------- SESSION / AUTHENTICATION ----------
let currentRole = null; // 'admin' | 'merchant' | 'employee'
let loggedInEmployeeId = null; // set only when currentRole === 'employee'
// Kept in memory ONLY (never saved/sent anywhere else) for the duration of an admin session,
// so a real password reset (see resetAuthPassword) can prove to the Cloud Function that the
// caller really is the admin, without asking the admin to re-type their own password every time.
let adminSessionCreds = null; // { username } | null — marker for an active admin session (never holds a password/hash)

function showHomeScreen() {
  document.getElementById('public-store-screen').style.display = 'none';
  document.getElementById('general-market-screen').style.display = 'none';
  generalMarketActive = false;
  document.getElementById('restaurants-screen').style.display = 'none';
  restaurantsMarketActive = false;
  document.getElementById('login-screen').style.display = 'none';
  document.getElementById('join-screen').style.display = 'none';
  document.getElementById('app-shell').style.display = 'none';
  applyMarketPagesVisibility();
  document.getElementById('home-screen').style.display = 'flex';
  updateCartFab();
  updateStoreViewToggleFab();
}

function showLoginScreen() {
  document.getElementById('home-screen').style.display = 'none';
  document.getElementById('public-store-screen').style.display = 'none';
  document.getElementById('general-market-screen').style.display = 'none';
  generalMarketActive = false;
  document.getElementById('restaurants-screen').style.display = 'none';
  restaurantsMarketActive = false;
  document.getElementById('join-screen').style.display = 'none';
  document.getElementById('app-shell').style.display = 'none';
  document.getElementById('login-screen').style.display = 'flex';
  document.getElementById('login-username').value = '';
  document.getElementById('login-password').value = '';
  document.getElementById('login-error').textContent = '';
  updateCartFab();
  updateStoreViewToggleFab();
}

function showJoinScreen() {
  document.getElementById('home-screen').style.display = 'none';
  document.getElementById('login-screen').style.display = 'none';
  document.getElementById('public-store-screen').style.display = 'none';
  document.getElementById('general-market-screen').style.display = 'none';
  generalMarketActive = false;
  document.getElementById('restaurants-screen').style.display = 'none';
  restaurantsMarketActive = false;
  document.getElementById('app-shell').style.display = 'none';
  document.getElementById('join-screen').style.display = 'flex';
  populateAreaSelect('req-area', document.getElementById('req-governorate').value);
  updateCartFab();
  updateStoreViewToggleFab();
}

// One login box, one set of credentials — the account type (admin / merchant)
// is looked up automatically and decides what the person sees next.
// Generic helper: swap a button's label for a spinner + loading text while an async
// action runs, and always restore it afterwards (even if the action throws).
function withBtnLoading(btn, loadingText, fn) {
  if (!btn) return fn();
  const original = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = `<span class="btn-spinner"></span>${loadingText}`;
  const restore = () => { btn.disabled = false; btn.innerHTML = original; };
  try {
    const result = fn();
    if (result && typeof result.then === 'function') {
      return result.finally(restore);
    }
    restore();
    return result;
  } catch (e) {
    restore();
    throw e;
  }
}

async function _platformLoginCore() {
  const username = document.getElementById('login-username').value.trim();
  const password = document.getElementById('login-password').value;
  const errorBox = document.getElementById('login-error');

  // NEW accounts (approved from now on) use real Firebase Authentication. We try this
  // first since it's the secure path; if it fails for any reason (this is an old-style
  // account that predates this system, wrong password, etc.) we silently fall back to
  // the legacy check below — the person never sees a difference either way.
  if (window.authApi) {
    try {
      const uid = await window.authApi.signIn(username, password);
      // Firestore's security rules now scope 'orders'/'employees' reads to whoever is
      // actually signed in (a merchant/employee only sees their own data; an anonymous
      // visitor sees none). data.merchants/orders/employees were last loaded under the
      // PREVIOUS (anonymous, pre-login) identity, so they won't contain this person's own
      // records yet — refresh right now, under the new authenticated identity, before
      // looking anything up below. Without this, a real employee's very first login
      // attempt would wrongly appear to fail (their own employee doc isn't in `data`
      // yet), even though the password was correct.
      await fetchRemoteData();
      const merchant = data.merchants.find(x => x.authUid === uid && x.status !== 'pending');
      if (merchant) {
        errorBox.textContent = '';
        loggedInMerchantId = merchant.id;
        enterApp('merchant');
        return;
      }
      const employee = data.employees.find(x => x.authUid === uid && x.status === 'active');
      if (employee) {
        errorBox.textContent = '';
        loggedInEmployeeId = employee.id;
        enterApp('employee');
        return;
      }
      // Signed in successfully via Firebase Auth but no matching local record —
      // fall through to the legacy checks below rather than silently failing the login.
    } catch (e) {
      // auth/user-not-found or auth/wrong-password just means: not a new-style account
      // (or wrong password) — fall through to the legacy check, same as before.
    }
  }

  // ---- Admin: Firebase Authentication is the verifier (nothing secret lives in a public doc) ----
  if (username === data.settings.adminUsername && window.authApi && window.authApi.signInAdmin) {
    try {
      const adminUid = await window.authApi.signInAdmin(password);
      if (await window.authApi.isRegisteredAdmin(adminUid)) {
        await fetchRemoteData(); // reload everything under the real admin identity
        try { await scrubAdminCredentialHash(); } catch (e) { /* best effort */ }
        errorBox.textContent = '';
        adminSessionCreds = { username };
        enterApp('admin');
        return;
      }
      await window.authApi.signOutMain(); // a real account, but not a registered admin
    } catch (e) {
      if (e && e.code === 'admin-mfa-failed') { errorBox.textContent = 'فشل التحقق بخطوتين'; return; }
      // wrong password, or the admin Firebase account doesn't exist yet → legacy path below
    }
  }

  const adminLegacyHash = !!data.settings.adminPassword && data.settings.adminPassword.indexOf('pbkdf2$') !== 0;
  if (username === data.settings.adminUsername && data.settings.adminPassword && await verifyPassword(password, data.settings.adminPassword)) {
    // The visible login itself still uses the local username/password check above (so the
    // admin keeps whatever username they've set) — but firestore.rules now requires a REAL
    // signed-in Firebase Auth session before it lets the admin write anything at all. Without
    // this, every save (password changes, merchant approvals, settings...) would look like it
    // worked in the UI and then silently fail at the database.
    if (window.authApi) {
      try {
        const result = await window.authApi.ensureAdminAuth(password);
        if (result && result.justCreated) {
          // First-ever login under the new rules. Firestore Security Rules deliberately
          // block writing the 'admins' collection from inside the app (see firestore.rules) —
          // so this one-time registration step has to happen manually in the Firebase
          // Console. Keep this visible long enough to actually copy it.
          showToast('تم إنشاء حساب الدخول الفعلي — روح Firestore Database وأضف وثيقة بمجموعة admins بمعرّف: ' + result.uid, 15000);
          console.log('Admin Firebase Auth UID (register this in the "admins" collection):', result.uid);
        }
        // Same reason as the employee/merchant path above: data.orders/employees/etc. were
        // last loaded under the PREVIOUS (anonymous, pre-login) identity, so orders/employees
        // reads in that snapshot were denied by firestore.rules and came back empty. Now that
        // ensureAdminAuth() has established a real signed-in Firebase Auth session, refresh
        // everything under the authenticated admin identity before entering the dashboard —
        // otherwise the admin panel shows stale/empty data and "Missing or insufficient
        // permissions" errors even though the login itself succeeded.
        await fetchRemoteData();
      } catch (e) {
        if (e && e.code === 'admin-mfa-failed') { errorBox.textContent = 'فشل التحقق بخطوتين'; return; }
        if (e && e.code === 'admin-auth-password-mismatch') {
          errorBox.textContent = 'كلمة المرور تغيّرت محلياً بس ما تزامنت مع حساب الدخول الفعلي — سجّل دخول بكلمة المرور القديمة مرة، أو تواصل معي لإصلاحها';
          return;
        }
        console.error('Admin Firebase Auth setup failed — writes will be denied by firestore.rules until this succeeds:', e);
        errorBox.textContent = 'دخلت بنجاح لكن تعذر تفعيل صلاحيات الحفظ الحقيقية — تأكد من الاتصال بالإنترنت وحاول تسجيل الدخول مرة ثانية';
        return;
      }
    }
    errorBox.textContent = '';
    adminSessionCreds = { username };
    // One-time upgrade of an old unsalted SHA-256 admin hash to salted PBKDF2. Needs the real
    // admin Firebase session established above; if it can't be saved, the old hash simply stays.
    try {
      const adminUid = window.authApi && window.authApi.currentUid && window.authApi.currentUid();
      if (adminUid && await window.authApi.isRegisteredAdmin(adminUid)) {
        await scrubAdminCredentialHash(); // identity is now proven by Firebase → drop the hash for good
        // [أمان] تنظيف الهاشات القديمة المخزونة بوثائق الموظفين (saveDoc يفرّغها).
        for (const e of data.employees.filter(x => x.authUid && x.password)) {
          e.password = '';
          await window.authApi.saveDoc('employees', e.authUid, e).catch(() => {});
        }
      } else if (adminLegacyHash) {
        const prevHash = data.settings.adminPassword; // admin not registered yet: at least make the hash salted/slow
        data.settings.adminPassword = await hashPasswordStrong(password);
        if (!(await saveAdminCredentials())) data.settings.adminPassword = prevHash;
      }
    } catch (e) { console.warn('admin credential hardening skipped:', e); }
    enterApp('admin');
    return;
  }
  let merchant = null;
  for (const x of data.merchants) {
    if (x.username === username && x.status !== 'pending' && x.password && await verifyPassword(password, x.password)) { merchant = x; break; }
  }
  if (merchant && merchant.password.indexOf('pbkdf2$') !== 0) { try { merchant.password = await hashPasswordStrong(password); } catch (e) {} } // upgrade old SHA-256
  if (merchant) {
    // This account already has a real Firebase Auth login (authUid) — the attempt above at
    // the top of this function already tried that exact username/password against Firebase
    // and failed, yet the OLD locally-cached password hash still matches here. That means the
    // two have drifted out of sync (e.g. a password reset that only touched one side). Letting
    // them into the app anyway would look like a successful login, but every read that needs a
    // real signed-in identity — most importantly the merchant's own orders — would then be
    // silently denied by firestore.rules, making it look like customer orders never arrive.
    // Surface the real problem instead of hiding it behind a broken session.
    if (window.authApi && merchant.authUid) {
      errorBox.textContent = 'كلمة المرور ما تزامنت مع حساب الدخول الفعلي، فراح تدخل بس ما تكدر تشوف الطلبات — تواصل مع الإدارة لتصفير كلمة المرور';
      return;
    }
    errorBox.textContent = '';
    loggedInMerchantId = merchant.id;
    enterApp('merchant');
    return;
  }
  let employee = null;
  for (const x of data.employees) {
    if (x.username === username && x.status === 'active' && x.password && await verifyPassword(password, x.password)) { employee = x; break; }
  }
  if (employee && employee.password.indexOf('pbkdf2$') !== 0) { try { employee.password = await hashPasswordStrong(password); } catch (e) {} }
  if (employee) {
    // Same reasoning as the merchant case above.
    if (window.authApi && employee.authUid) {
      errorBox.textContent = 'كلمة المرور ما تزامنت مع حساب الدخول الفعلي، فراح تدخل بس ما تكدر تشوف الطلبات — تواصل مع الإدارة لتصفير كلمة المرور';
      return;
    }
    errorBox.textContent = '';
    loggedInEmployeeId = employee.id;
    enterApp('employee');
    return;
  }
  errorBox.textContent = 'اسم المستخدم أو كلمة المرور غير صحيحة';
}

// غلاف تسجيل الدخول: يقفل بعد محاولات فاشلة متكررة (يتضاعف القفل كل مرة)، ويمنع الضغط المتكرر.
let _loginBusy = false;
async function platformLogin() {
  if (_loginBusy) return;
  const errorBox = document.getElementById('login-error');
  const username = document.getElementById('login-username').value.trim();
  const lock = loginThrottleRemaining(username);
  if (lock > 0) {
    const mins = Math.floor(lock / 60000), secs = Math.ceil((lock % 60000) / 1000);
    errorBox.textContent = 'محاولات كثيرة خاطئة — انتظر ' + (mins ? mins + ' دقيقة و ' : '') + secs + ' ثانية';
    return;
  }
  _loginBusy = true;
  try {
    await _platformLoginCore();
    const entered = document.getElementById('app-shell').style.display === 'block';
    if (entered) loginThrottleClear(username);
    else if (errorBox.textContent === 'اسم المستخدم أو كلمة المرور غير صحيحة') loginThrottleFail(username);
  } finally { _loginBusy = false; }
}

function enterApp(role) {
  currentRole = role;
  document.getElementById('home-screen').style.display = 'none';
  document.getElementById('login-screen').style.display = 'none';
  document.getElementById('join-screen').style.display = 'none';
  document.getElementById('public-store-screen').style.display = 'none';
  document.getElementById('general-market-screen').style.display = 'none';
  generalMarketActive = false;
  document.getElementById('restaurants-screen').style.display = 'none';
  restaurantsMarketActive = false;
  document.getElementById('app-shell').style.display = 'block';

  const roleLabels = { admin: 'أدمن', merchant: 'تاجر', employee: 'موظف' };
  document.getElementById('topbar-role').textContent =
    (role === 'employee' && currentEmployee() && currentEmployee().ownerType === 'delivery_agent') ? 'مندوب توصيل' :
    (role === 'employee' && currentEmployee() && currentEmployee().ownerType === 'agent_employee') ? 'موظف توصيل' :
    (roleLabels[role] || '');
  let name = '';
  if (role === 'admin') { name = data.settings.adminUsername; applyMerchantDashboardColor(null); }
  if (role === 'merchant') { const m = data.merchants.find(x => x.id === loggedInMerchantId); name = m ? m.shop : ''; applyMerchantDashboardColor(m); }
  if (role === 'employee') {
    const emp = currentEmployee();
    if (emp && emp.ownerType === 'agent_employee') {
      // اسم الموظف نفسه — مع اسم شركة المندوب اللي يشتغل عنده (نفس فكرة عرض شركة المندوب
      // نفسه تحت)، حتى يعرف واضح هو مسجل دخول تحت شركة أي مندوب.
      const agent = data.employees.find(x => x.id === emp.agentId && x.ownerType === 'delivery_agent');
      name = agent && agent.companyName ? `${emp.name} — ${agent.companyName}` : emp.name;
    } else {
      name = emp ? (emp.ownerType === 'delivery_agent' && emp.companyName ? `${emp.name} — ${emp.companyName}` : emp.name) : '';
    }
    if (emp && emp.ownerType === 'merchant') {
      loggedInMerchantId = emp.merchantId;
      const m = data.merchants.find(x => x.id === emp.merchantId);
      applyMerchantDashboardColor(m || null);
    } else {
      applyMerchantDashboardColor(null);
    }
  }
  document.getElementById('topbar-name').textContent = name;

  buildNav(role);
  if (role === 'admin') showView('dashboard');
  else if (role === 'merchant') showView('merchant');
  else if (role === 'employee') {
    const emp = currentEmployee();
    if (emp && emp.ownerType === 'merchant') {
      showView('merchant');
    } else {
      const views = viewsForRole('employee');
      showView(views.length ? views[0].id : 'dashboard');
    }
  }

  if (role === 'admin') showDashboardTab(currentDashTab); // يرجع لنفس التبويب بعد تحديث الصفحة
  saveSession(role);
  warnIfOrdersLoadDenied();
  updateSupportFab();
}

function platformLogout() {
  currentRole = null;
  loggedInMerchantId = null;
  loggedInEmployeeId = null;
  adminSessionCreds = null;
  ordersLoadDenied = false;
  ordersLoadWarningShown = false;
  applyMerchantDashboardColor(null);
  resetAdminAlertTracking(); // next admin login re-seeds fresh instead of reusing a stale session's "seen" state
  resetAgentAlertTracking(); // same idea for a delivery agent's own "new assignment" alarm
  clearSession();
  const signedOut = window.authApi ? window.authApi.signOutMain().catch(() => {}) : Promise.resolve();
  signedOut.then(dropPushToken);
  showLoginScreen();
}

