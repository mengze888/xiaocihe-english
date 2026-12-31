/* 自毁桩：本应用已不再使用 Service Worker 缓存（APK 自带资源、桌面测试均不需要）。
   任何老版本页面注册 sw.js 时都会拿到这个桩：
   安装即抢权 → 激活时删光所有缓存 → 注销自己 → 让所有页面自动刷新到最新资源。
   之后浏览器里不再有任何 SW，也就不会再有「旧缓存拦截新代码」的问题。 */
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map(k => caches.delete(k)));
    } catch (e) {}
    try {
      await self.registration.unregister();
    } catch (e) {}
    try {
      const cs = await self.clients.matchAll({ type: 'window' });
      cs.forEach(c => { try { c.navigate(c.url); } catch (e) {} });
    } catch (e) {}
  })());
});
