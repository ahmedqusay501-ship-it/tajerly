// حركة الميدالية بالصفحة الرئيسية: ميلان خفيف يتبع المؤشر (شكل فقط). يتوقف مع تقليل الحركة.
(function () {
  var mq = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)');
  if (mq && mq.matches) return;
  var home = document.getElementById('home-screen');
  var medal = home && home.querySelector('.medal');
  if (!medal || !window.PointerEvent) return;
  var raf = 0, nx = 0, ny = 0;
  function apply() {
    raf = 0;
    medal.style.setProperty('--rx', (56 - ny * 10) + 'deg');
    medal.style.setProperty('--rz', (-28 + nx * 14) + 'deg');
  }
  home.addEventListener('pointermove', function (e) {
    if (e.pointerType === 'touch') return;
    nx = e.clientX / window.innerWidth - 0.5;
    ny = e.clientY / window.innerHeight - 0.5;
    if (!raf) raf = requestAnimationFrame(apply);
  }, { passive: true });
})();
