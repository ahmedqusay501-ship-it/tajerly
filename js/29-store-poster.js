// ملصق QR للمتجر — يترسم على canvas وينزل صورة PNG بحجم A5 للطباعة
function buildStorePoster(shopName, url) {
  const c = document.createElement('canvas');
  c.width = 1240; c.height = 1748;
  const x = c.getContext('2d');
  x.fillStyle = '#FFFFFF'; x.fillRect(0, 0, c.width, c.height);
  x.fillStyle = '#0F172A'; x.fillRect(0, 0, c.width, 420);
  x.textAlign = 'center'; x.direction = 'rtl';
  const text = (t, y, size, color, weight) => {
    do { x.font = `${weight || 700} ${size}px Tajawal, Cairo, Arial, sans-serif`; size -= 4; }
    while (x.measureText(t).width > 1100 && size > 24);
    x.fillStyle = color; x.fillText(t, 620, y);
  };
  text(shopName, 200, 100, '#FFFFFF', 800);
  text('اطلب أونلاين من محلنا', 320, 60, '#E2E8F0');

  const qr = qrcode(0, 'M');
  qr.addData(url); qr.make();
  const n = qr.getModuleCount();
  const cell = Math.floor(820 / n);
  const start = Math.round((1240 - cell * n) / 2);
  x.fillStyle = '#000000';
  for (let r = 0; r < n; r++)
    for (let col = 0; col < n; col++)
      if (qr.isDark(r, col)) x.fillRect(start + col * cell, 530 + r * cell, cell, cell);

  text('وجّه كاميرا الموبايل على الرمز', 1480, 56, '#0F172A', 800);
  x.direction = 'ltr';
  text(url.replace(/^https?:\/\//, ''), 1570, 36, '#475569', 400);
  x.direction = 'rtl';
  text('تاجرلي', 1690, 34, '#94A3B8');
  return c;
}

async function downloadStorePoster(merchantId) {
  const m = data.merchants.find(x => x.id === merchantId);
  if (!m || typeof qrcode !== 'function') { showToast('تعذر إنشاء الملصق، حدّث الصفحة'); return; }
  if (document.fonts) await document.fonts.ready;
  const a = document.createElement('a');
  a.href = buildStorePoster(m.shop, storeLinkUrl(m)).toDataURL('image/png');
  a.download = `poster-${m.id}.png`;
  document.body.appendChild(a); a.click(); a.remove();
}
