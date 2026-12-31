const CACHE = 'xci-app-v22';
const ASSETS = [
  './', './index.html', './manifest.webmanifest', './css/app.css',
  './js/data-words-a.js', './js/data-words-b.js', './js/data-words-c.js', './js/data-pep.js',
  './js/data-words.js', './js/data-extra.js', './js/analyzer.js',
  './js/store.js', './js/speech.js', './js/online.js', './js/app.js',
  './ocr/tesseract.min.js', './ocr/worker.min.js',
  './ocr/tesseract-core-simd-lstm.wasm.js', './ocr/tesseract-core-simd-lstm.wasm',
  './ocr/tesseract-core-lstm.wasm.js', './ocr/tesseract-core-lstm.wasm',
  './ocr-data/eng.traineddata',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png', './icons/apple-touch-icon.png'
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('message', e => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(res => {
    if (res.ok && new URL(e.request.url).origin === self.location.origin) {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
    }
    return res;
  }).catch(() => caches.match('./index.html'))));
});
