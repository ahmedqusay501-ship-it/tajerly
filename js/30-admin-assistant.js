// ---------- المساعد الذكي (أدمن فقط) ----------
// الشات يمر عبر دالة السيرفر adminAssistant (functions-admin-assistant/) — مفتاح المزوّد ما يوصل المتصفح.
// النموذج ما ينفذ شي بنفسه: يطلب أداة (tool_use) والمتصفح ينفذها من القائمة البيضاء تحت.
//  - أدوات القراءة تشتغل مباشرة على بيانات الأدمن الحالية بالذاكرة.
//  - أدوات التعديل تظهر ببطاقة تأكيد بالشات، وما تنفذ إلا بضغطة "نفّذ" من الأدمن.
//  - الأدوات الخطيرة (تصفير/حذف) تفتح نافذة التأكيد الأصلية الموجودة بصفحة "إجراءات حساسة".
(function () {
  const MAX_ROUNDS = 8;      // أقصى جولات أدوات للرسالة الواحدة
  const MAX_HISTORY = 60;    // بعدها يطلب محادثة جديدة
  const RESULT_CAP = 12000;  // حد حجم نتيجة الأداة المرسلة للنموذج
  let history = [];
  let busy = false;

  const $ = (id) => document.getElementById(id);
  const isAdminNow = () => typeof currentRole !== 'undefined' && currentRole === 'admin' && !!(window.authApi && window.authApi.callFunction);
  const bool = (v) => v === true || v === 'true';
  const findM = (id) => (data.merchants || []).find((m) => m.id === Number(id));
  const typeLabel = (t) => (t === 'restaurant' ? 'مطعم' : 'ماركت');

  function merchantBrief(m) {
    // بدون اسم مستخدم/كلمة مرور/معرّف الدخول — هذي ما تطلع من المتصفح أبداً
    return {
      id: m.id, shop: m.shop, owner: m.name, phone: m.phone, governorate: m.governorate, area: m.area,
      status: m.status, type: m.type || 'market', category: m.category || null,
      hiddenFromMarket: !!m.hiddenFromMarket, visits: m.visits || 0, productsCount: (m.products || []).length
    };
  }
  const needM = (a) => { const m = findM(a.merchant_id); if (!m) throw new Error('ما لقيت تاجر بهذا المعرّف: ' + a.merchant_id); return m; };

  // ---------- أدوات القراءة ----------
  const READ = {
    get_platform_summary() {
      const ms = data.merchants || [], os = data.orders || [];
      const by = (arr, f) => arr.reduce((o, x) => { const k = f(x); o[k] = (o[k] || 0) + 1; return o; }, {});
      const paid = os.filter((o) => o.status === 'accepted' && !o.cancelled);
      return {
        merchants: { total: ms.length, byStatus: by(ms, (m) => m.status), byType: by(ms, (m) => m.type || 'market') },
        orders: { total: os.length, byStatus: by(os, (o) => (o.cancelled ? 'cancelled' : o.status)) },
        acceptedSalesTotal: paid.reduce((s, o) => s + (Number(o.price) || 0), 0),
        pendingJoinRequests: ms.filter((m) => m.status === 'pending').length
      };
    },
    list_merchants(a) {
      const q = String(a.query || '').trim().toLowerCase();
      let r = (data.merchants || []).filter((m) => (!a.status || m.status === a.status) && (!a.type || (m.type || 'market') === a.type));
      if (q) r = r.filter((m) => [m.shop, m.name, m.phone, m.area, m.governorate].some((v) => String(v || '').toLowerCase().includes(q)));
      const lim = Math.min(Math.max(parseInt(a.limit) || 25, 1), 50);
      return { count: r.length, merchants: r.slice(0, lim).map(merchantBrief) };
    },
    get_merchant(a) {
      const m = needM(a);
      const os = (data.orders || []).filter((o) => o.merchantId === m.id);
      const by = {}; os.forEach((o) => { const k = o.cancelled ? 'cancelled' : o.status; by[k] = (by[k] || 0) + 1; });
      let stats = null; try { stats = computeMerchantLiveStats(m.id); } catch (e) { /* اختياري */ }
      return { ...merchantBrief(m), ordersByStatus: by, liveStats: stats };
    },
    list_orders(a) {
      let os = (data.orders || []).filter((o) => (!a.merchant_id || o.merchantId === Number(a.merchant_id)) && (!a.status || o.status === a.status) && (bool(a.include_cancelled) || !o.cancelled));
      const lim = Math.min(Math.max(parseInt(a.limit) || 20, 1), 50);
      os = os.slice().sort((x, y) => (Number(y.id) || 0) - (Number(x.id) || 0));
      return {
        count: os.length,
        orders: os.slice(0, lim).map((o) => ({
          id: o.id, merchantId: o.merchantId, shop: (findM(o.merchantId) || {}).shop, status: o.status, cancelled: !!o.cancelled,
          price: o.price, product: o.productName || o.name || o.title || null, createdAt: o.createdAt || o.date || null
        }))
      };
    },
    list_pending_requests() { return { requests: (data.merchants || []).filter((m) => m.status === 'pending').map(merchantBrief) }; },
    navigate(a) {
      const ok = (typeof ADMIN_VIEWS !== 'undefined' ? ADMIN_VIEWS : []).some((v) => v.id === a.view) && a.view !== 'assistant';
      if (!ok) throw new Error('صفحة غير معروفة: ' + a.view);
      showView(a.view);
      return { ok: true, opened: a.view };
    }
  };

  // ---------- أدوات التعديل (تحتاج تأكيد) ----------
  const DANGER = { request_reset_merchant_money: resetMerchantMoney, request_reset_merchant_orders: resetMerchantOrders, request_reset_merchant_visits: resetMerchantVisits, request_reset_merchant_account: resetMerchantAccount, request_delete_merchant: deleteMerchant };
  const DANGER_TEXT = { request_reset_merchant_money: 'تصفير أموال', request_reset_merchant_orders: 'حذف كل طلبات', request_reset_merchant_visits: 'تصفير زيارات', request_reset_merchant_account: 'تصفير حساب كامل لـ', request_delete_merchant: 'حذف نهائي للتاجر' };

  const WRITE = {
    set_merchant_status: {
      describe: (a) => { const m = needM(a); return (bool(a.active) ? 'تفعيل' : 'تعطيل') + ' متجر "' + m.shop + '"'; },
      run(a) {
        const m = needM(a);
        if (m.status === 'pending') throw new Error('هذا التاجر طلب انضمام معلّق — يُقبل من صفحة الطلبات');
        const now = m.status === 'active';
        if (now === bool(a.active)) return { ok: true, note: 'الحالة كانت هيج أصلاً' };
        toggleMerchantStatus(m.id); return { ok: true, status: m.status };
      }
    },
    set_merchant_type: {
      describe: (a) => 'تغيير نوع "' + needM(a).shop + '" إلى ' + typeLabel(a.type),
      run(a) { const m = needM(a); setMerchantType(m.id, a.type); return { ok: true, type: m.type }; }
    },
    set_merchant_category: {
      describe: (a) => 'تغيير تصنيف "' + needM(a).shop + '" إلى ' + a.category,
      run(a) {
        const m = needM(a);
        if (typeof STORE_CATEGORIES !== 'undefined' && !STORE_CATEGORIES.includes(a.category)) throw new Error('تصنيف غير موجود. المتاح: ' + STORE_CATEGORIES.join('، '));
        setMerchantCategory(m.id, a.category); return { ok: true, category: m.category };
      }
    },
    set_merchant_market_visibility: {
      describe: (a) => (bool(a.hidden) ? 'إخفاء' : 'إظهار') + ' "' + needM(a).shop + '" ' + (bool(a.hidden) ? 'من' : 'في') + ' السوق العام',
      run(a) {
        const m = needM(a);
        if (!!m.hiddenFromMarket === bool(a.hidden)) return { ok: true, note: 'الحالة كانت هيج أصلاً' };
        toggleMerchantMarketVisibility(m.id); return { ok: true, hiddenFromMarket: !!m.hiddenFromMarket };
      }
    },
    send_announcement: {
      describe(a) {
        const ids = Array.isArray(a.merchant_ids) && a.merchant_ids.length ? a.merchant_ids : null;
        const who = ids ? ids.map((i) => (findM(i) || {}).shop || ('#' + i)).join('، ') : 'كل التجار';
        return 'إرسال إعلان إلى ' + who + ':\n«' + String(a.text || '').slice(0, 300) + '»';
      },
      async run(a) {
        const text = String(a.text || '').trim();
        if (!text) throw new Error('نص الإعلان فارغ');
        let target = 'all';
        if (Array.isArray(a.merchant_ids) && a.merchant_ids.length) {
          target = a.merchant_ids.map(Number).filter((i) => findM(i));
          if (!target.length) throw new Error('ما لقيت أي تاجر من القائمة');
        }
        data.announcements.unshift({ id: genId(), text, createdAt: new Date().toISOString(), target, readBy: [] });
        await saveData();
        try { logAudit('إعلان عبر المساعد الذكي', text.slice(0, 80)); } catch (e) { /* ignore */ }
        try { renderAnnouncementsAdmin(); } catch (e) { /* ignore */ }
        showToast('تم إرسال الإعلان');
        return { ok: true, target };
      }
    }
  };
  Object.keys(DANGER).forEach((name) => {
    WRITE[name] = {
      danger: true,
      describe: (a) => '⚠️ ' + DANGER_TEXT[name] + ' "' + needM(a).shop + '" — راح تنفتح نافذة تأكيد ثانية، وما ينفذ شي قبل تأكيدك فيها',
      run(a) { const m = needM(a); DANGER[name](m.id); return { ok: true, note: 'فتحت نافذة التأكيد للأدمن. العملية ما تنفذ إلا إذا ضغط تأكيد بالنافذة.' }; }
    };
  });

  // ---------- الواجهة ----------
  function renderText(t) {
    return esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
  }
  function addMsg(role, html, cls) {
    const box = $('as-msgs'); if (!box) return null;
    const d = document.createElement('div');
    d.className = 'as-msg as-' + role + (cls ? ' ' + cls : '');
    d.innerHTML = html;
    box.appendChild(d); box.scrollTop = box.scrollHeight;
    return d;
  }
  function setBusy(v) {
    busy = v;
    const b = $('as-send'), i = $('as-input');
    if (b) { b.disabled = v; b.textContent = v ? '...' : 'إرسال'; }
    if (i) i.disabled = v;
  }
  function confirmCard(name, input) {
    return new Promise((resolve) => {
      let desc;
      try { desc = WRITE[name].describe(input); } catch (e) { resolve({ ok: false, err: e.message }); return; }
      const danger = WRITE[name].danger;
      const card = addMsg('card', '<div class="as-card-t">' + (danger ? 'طلب إجراء خطير' : 'المساعد يريد ينفذ:') + '</div><div class="as-card-b">' + renderText(desc) + '</div><div class="as-card-a"><button class="btn small ' + (danger ? 'danger' : '') + '" data-a="y">' + (danger ? 'افتح نافذة التأكيد' : 'نفّذ') + '</button><button class="btn small ghost" data-a="n">إلغاء</button></div>');
      card.addEventListener('click', (e) => {
        const a = e.target && e.target.getAttribute && e.target.getAttribute('data-a'); if (!a) return;
        card.querySelectorAll('button').forEach((b) => { b.disabled = true; });
        card.querySelector('.as-card-a').innerHTML = a === 'y' ? '<span class="as-ok">تم الضغط على تنفيذ</span>' : '<span class="as-no">أُلغي</span>';
        resolve({ ok: a === 'y' });
      });
    });
  }

  async function runTool(tu) {
    const name = tu.name, input = tu.input || {};
    try {
      if (!isAdminNow()) throw new Error('الأدوات للأدمن فقط');
      if (READ[name]) return { out: await READ[name](input) };
      if (WRITE[name]) {
        const c = await confirmCard(name, input);
        if (c.err) throw new Error(c.err);
        if (!c.ok) return { out: { cancelled: true, note: 'الأدمن رفض التنفيذ' } };
        return { out: await WRITE[name].run(input) };
      }
      throw new Error('أداة غير مسموحة: ' + name);
    } catch (e) {
      return { out: { error: e.message || String(e) }, isError: true };
    }
  }

  function errMsg(e) {
    const c = (e && e.code) || '';
    if (/not-found/.test(c)) return 'دالة المساعد غير منشورة بعد على Firebase — راجع ADMIN-ASSISTANT-SETUP.md';
    if (/permission-denied/.test(c)) return (e.message || 'ما عندك صلاحية');
    if (/resource-exhausted/.test(c)) return e.message;
    if (/unauthenticated/.test(c)) return 'انتهت الجلسة — سجّل دخول من جديد';
    return (e && e.message) || 'صار خطأ غير متوقع';
  }

  async function send() {
    if (busy) return;
    const inp = $('as-input'); const text = (inp.value || '').trim();
    if (!text) return;
    if (!isAdminNow()) { showToast('المساعد للأدمن فقط'); return; }
    if (history.length >= MAX_HISTORY) { addMsg('err', 'المحادثة صارت طويلة — اضغط "محادثة جديدة"'); return; }
    inp.value = '';
    addMsg('user', renderText(text));
    history.push({ role: 'user', content: text });
    setBusy(true);
    const typing = addMsg('bot', '<span class="as-dots">يكتب...</span>');
    try {
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const res = (await window.authApi.callFunction('adminAssistant', { messages: history })).data;
        if (typing && typing.parentNode) typing.remove();
        document.querySelectorAll('.as-tmp').forEach((x) => x.remove());
        const blocks = (res && res.content) || [];
        history.push({ role: 'assistant', content: blocks });
        blocks.filter((b) => b.type === 'text' && b.text.trim()).forEach((b) => addMsg('bot', renderText(b.text)));
        const uses = blocks.filter((b) => b.type === 'tool_use');
        if (!uses.length) break;
        const results = [];
        for (const tu of uses) {
          const r = await runTool(tu);
          let s = JSON.stringify(r.out); if (s.length > RESULT_CAP) s = s.slice(0, RESULT_CAP) + '…(مقطوع)';
          results.push({ type: 'tool_result', tool_use_id: tu.id, content: s, is_error: !!r.isError });
        }
        history.push({ role: 'user', content: results });
        if (round === MAX_ROUNDS - 1) addMsg('err', 'وصلت الحد الأقصى من الخطوات — اكتب "كمّل" إذا تريد.');
        else addMsg('bot', '<span class="as-dots">يكتب...</span>', 'as-tmp');
      }
    } catch (e) {
      // لو انكسر التسلسل (tool_use بدون tool_result) نرجع للحالة الصحيحة حتى ما تتعطل المحادثة
      while (history.length && history[history.length - 1].role === 'assistant') history.pop();
      addMsg('err', esc(errMsg(e)));
    } finally {
      document.querySelectorAll('.as-tmp').forEach((x) => x.remove());
      if (typing && typing.parentNode) typing.remove();
      setBusy(false);
      const i = $('as-input'); if (i) i.focus();
    }
  }

  function reset() {
    history = [];
    const box = $('as-msgs'); if (box) box.innerHTML = '';
    addMsg('bot', 'هلا بيك 👋 أني مساعد تاجرلي. اسألني أي شي، أو أمرني: "عطّل محل ذوق"، "شكد مبيعات اليوم"، "ابعث إعلان لكل التجار"... وأي تعديل يطلع لك بطاقة تأكيد قبل التنفيذ.');
  }

  function init() {
    const s = $('as-send'); if (!s) return;
    s.addEventListener('click', send);
    $('as-input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
    $('as-clear').addEventListener('click', () => { if (!busy) reset(); });
    reset();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  window.__adminAssistant = { reset };
})();
