// ---------- وصول ولوحة مفاتيح: يضيف أسماء وأدواراً للعناصر، بدون ما يغيّر الشكل أو منطق الموقع ----------
(function () {
  const NATIVE = /^(BUTTON|INPUT|SELECT|TEXTAREA|LABEL|SUMMARY)$/;
  const BACKDROP = '.modal-overlay, .sidebar-overlay, .store-menu-backdrop';
  let seq = 0;
  const ensureId = (el) => el.id || (el.id = 'a11y-' + (++seq));
  const setAttr = (el, name, value) => { if (el.getAttribute(name) !== value) el.setAttribute(name, value); };

  // عناصر div/span/a/img عليها onclick: تنوصل بـ Tab وتشتغل بـ Enter والمسافة
  function clickable(el) {
    if (NATIVE.test(el.tagName) || (el.tagName === 'A' && el.hasAttribute('href')) || el.matches(BACKDROP)) return;
    el.dataset.a11yClick = '1';
    if (!el.hasAttribute('tabindex')) el.tabIndex = 0;
    // عنصر بداخله أزرار ثانية ما ناخذ دور "زر" حتى تبقى أزراره مقروءة
    if (!el.querySelector('button, a, input, select, textarea, [onclick]')) setAttr(el, 'role', 'button');
    if (el.matches('.toggle, .theme-pick, .theme-group-tab, .store-filter-chip, .size-chip-box, .store-color-box, .store-cat-icon')) {
      setAttr(el, 'aria-pressed', String(el.matches('.selected, .on')));
    }
    if (el.classList.contains('disabled')) setAttr(el, 'aria-disabled', 'true');
    if ((el.getAttribute('onclick') || '').startsWith('pickReviewStars(')) {
      setAttr(el, 'aria-label', 'تقييم ' + (Array.from(el.parentNode.children).indexOf(el) + 1) + ' من 5');
    }
    if (el.tagName === 'IMG') setAttr(el, 'aria-label', 'عرض الصورة ' + (Array.from(el.parentNode.children).indexOf(el) + 1));
  }

  // أزرار رموزها ما تنقري
  function iconButton(el) {
    if (el.hasAttribute('aria-label')) return;
    const text = el.textContent.trim();
    const onclick = el.getAttribute('onclick') || '';
    let label = '';
    if (el.classList.contains('qty-btn')) label = /,\s*-1\)/.test(onclick) ? 'تقليل الكمية' : 'زيادة الكمية';
    else if (el.classList.contains('cart-remove')) label = 'حذف من السلة';
    else if (text === '✕' || text === '×') label = /(^|;)\s*close/.test(onclick) ? 'إغلاق' : 'حذف';
    if (label) el.setAttribute('aria-label', label);
  }

  // ربط كل حقل بعنوانه
  function field(el) {
    if (/^(hidden|button|submit)$/.test(el.type)) return;
    if (el.dataset.a11yPh) { setAttr(el, 'aria-label', el.placeholder); return; } // يتبع تغيّر اللغة
    if (el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby') || (el.labels && el.labels.length)) return;
    const prev = el.previousElementSibling;
    if (prev && prev.tagName === 'LABEL' && !prev.htmlFor && !prev.querySelector('input, select, textarea')) {
      prev.htmlFor = ensureId(el);
    } else if (el.placeholder) {
      el.dataset.a11yPh = '1';
      el.setAttribute('aria-label', el.placeholder);
    }
  }

  function image(el) {
    if (el.hasAttribute('alt')) return;
    let alt = '';
    if (el.classList.contains('store-logo')) alt = 'شعار المتجر';
    else if (el.id.startsWith('store-img-') || el.closest('.landing-slide')) {
      const name = document.querySelector('.product-detail-name, .landing-name');
      alt = name && name.firstChild ? name.firstChild.textContent.trim() : 'صورة المنتج';
    }
    el.alt = alt;
  }

  // ---------- النوافذ المنبثقة ----------
  const openers = new Map();
  const isOpen = (m) => m.classList.contains('show');

  function dialog(m) {
    const box = m.firstElementChild;
    if (!box) return;
    setAttr(box, 'role', /alarm|alert/.test(m.id) ? 'alertdialog' : 'dialog');
    setAttr(box, 'aria-modal', 'true');
    if (!box.hasAttribute('tabindex')) box.tabIndex = -1;
    const title = box.querySelector('.modal-title, .product-detail-name');
    if (title) setAttr(box, 'aria-labelledby', ensureId(title));
    if (isOpen(m) && !openers.has(m)) {
      openers.set(m, document.activeElement);
      // ننقل التركيز للنافذة نفسها (مو لحقل) حتى ما تطلع لوحة مفاتيح الموبايل فجأة
      setTimeout(() => { if (isOpen(m) && !m.contains(document.activeElement)) box.focus({ preventScroll: true }); }, 60);
    } else if (!isOpen(m) && openers.has(m)) {
      const back = openers.get(m);
      openers.delete(m);
      const now = document.activeElement;
      if (back && back.isConnected && (now === document.body || m.contains(now))) back.focus({ preventScroll: true });
    }
  }

  function topModal() {
    let top = null, z = -1;
    document.querySelectorAll('.modal-overlay.show').forEach((m) => {
      const mz = Number(getComputedStyle(m).zIndex) || 0;
      if (mz >= z) { top = m; z = mz; }
    });
    // إذا أكو طبقة ثانية فوق النافذة (مثل التحقق بخطوتين) ما نلمس شي
    const hit = top && document.elementFromPoint(innerWidth / 2, innerHeight / 2);
    return top && (!hit || top.contains(hit)) ? top : null;
  }

  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing) return;
    const t = e.target;
    if ((e.key === 'Enter' || e.key === ' ') && t.dataset && t.dataset.a11yClick) {
      e.preventDefault();
      if (!e.repeat) t.click();
      return;
    }
    if (e.key !== 'Escape' && e.key !== 'Tab') return;
    const m = topModal();
    if (!m) return;
    if (e.key === 'Escape') {
      // Esc = نفس زر "إلغاء/إغلاق". نوافذ الإنذار ما بيها زر close فتبقى لحد ما تضغط "استلمت"
      const btn = Array.from(m.querySelectorAll('button[onclick^="close"]')).find((b) => !b.disabled && b.offsetParent);
      if (btn) { e.preventDefault(); btn.click(); }
      return;
    }
    const items = Array.from(m.querySelectorAll('button, a[href], input, select, textarea, [tabindex="0"]'))
      .filter((el) => !el.disabled && el.offsetParent);
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    const i = items.indexOf(document.activeElement);
    if (e.shiftKey && i <= 0) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (i === -1 || i === items.length - 1)) { e.preventDefault(); first.focus(); }
  });

  // ---------- تطبيق على الموجود وعلى كل ما ينرسم لاحقاً ----------
  function scan() {
    document.querySelectorAll('[onclick]').forEach(clickable);
    document.querySelectorAll('button, span.x, .banner-slide-thumb span').forEach(iconButton);
    document.querySelectorAll('input, select, textarea').forEach(field);
    document.querySelectorAll('img').forEach(image);
    document.querySelectorAll('.modal-overlay').forEach(dialog);
  }
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; scan(); });
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'placeholder'] });
  scan();
})();
