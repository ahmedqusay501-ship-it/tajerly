// ---------- IMAGE STORE: كل صورة بمستند مستقل ----------
// A merchant's whole catalog is one Firestore document (1MB limit), so photos live in
// product_images/{id} and the catalog keeps only "fsimg:<id>". Old inline data: photos still work.
const IMG_REF = /^fsimg:([A-Za-z0-9]{10,40})$/;
const IMG_CACHE = 'tajerly-img'; // sw.js must not delete this cache
const imgLoads = new Map();

const imgCacheKey = (id) => new URL('_img/' + id, location.origin + '/').href;
async function cacheImage(id, dataUrl) {
  try { await (await caches.open(IMG_CACHE)).put(imgCacheKey(id), new Response(dataUrl)); }
  catch (e) { /* private mode: just download again next visit */ }
}
function loadImage(id) {
  if (!imgLoads.has(id)) {
    const load = (async () => {
      try {
        const hit = await (await caches.open(IMG_CACHE)).match(imgCacheKey(id));
        if (hit) return hit.text();
      } catch (e) { /* no Cache API */ }
      const dataUrl = await window.imageStore.get(id);
      cacheImage(id, dataUrl);
      return dataUrl;
    })();
    load.catch(() => imgLoads.delete(id)); // allow a retry
    imgLoads.set(id, load);
  }
  return imgLoads.get(id);
}
async function resolveImage(value) {
  const ref = IMG_REF.exec(value || '');
  return ref ? loadImage(ref[1]) : value;
}
// Returns the reference to save. If the upload isn't possible (rules not published yet, offline),
// returns the photo itself, which is how the site worked before — nothing is lost.
async function storeImage(dataUrl) {
  if (!window.imageStore) return dataUrl;
  try {
    const slow = new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 20000));
    const id = await Promise.race([window.imageStore.put(dataUrl), slow]);
    imgLoads.set(id, Promise.resolve(dataUrl));
    cacheImage(id, dataUrl);
    return 'fsimg:' + id;
  } catch (e) {
    console.error('Image upload failed, keeping it inline:', e);
    showToast('انحفظت الصورة داخل بيانات المتجر (ما گدرنا نرفعها منفصلة)');
    return dataUrl;
  }
}

// Any <img src="fsimg:…">, however it got onto the page, is filled in when it nears the screen
// (so a visitor only costs reads for photos they actually see).
(function () {
  const hydrate = async (img) => {
    const ref = img.getAttribute('src');
    if (!IMG_REF.test(ref)) return;
    try {
      const url = await resolveImage(ref);
      if (img.getAttribute('src') === ref) img.src = url;
    } catch (e) { console.warn('Image load failed', ref, e); }
  };
  const near = new IntersectionObserver((entries) => entries.forEach((entry) => {
    if (!entry.isIntersecting) return;
    near.unobserve(entry.target);
    hydrate(entry.target);
  }), { rootMargin: '300px' });
  const watch = (img) => { if (IMG_REF.test(img.getAttribute('src') || '')) near.observe(img); };
  new MutationObserver((changes) => changes.forEach((c) => {
    if (c.type === 'attributes') { if (c.target.tagName === 'IMG') watch(c.target); return; }
    c.addedNodes.forEach((n) => {
      if (n.nodeType !== 1) return;
      if (n.tagName === 'IMG') watch(n);
      else n.querySelectorAll('img[src^="fsimg:"]').forEach(watch);
    });
  })).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });
})();
