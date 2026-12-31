// App shell only. Weather and routes are never cached here, so an old forecast can't pass as a new one.
const V='ritje-7';
const SHELL=['./','index.html','style.css','manifest.webmanifest','js/app.js','js/theme.js','js/training.js','js/fuel.js','js/weather.js','js/routes.js','js/kit.js','js/plan.js','js/places.js','js/history.js','js/works.js','vendor/leaflet.js','vendor/leaflet.css','fonts/overpass.woff2','icons/icon-180.png','icons/icon-192.png'];
self.addEventListener('install',e=>e.waitUntil(caches.open(V).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('ritje-')&&x!==V).map(x=>caches.delete(x)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==location.origin)return;
  const saved=()=>caches.match(e.request,{ignoreSearch:true}).then(r=>r||(e.request.mode==='navigate'?caches.match('index.html'):undefined));
  const fresh=fetch(e.request).then(r=>{if(r.ok){const c=r.clone();caches.open(V).then(k=>k.put(e.request,c))}return r});
  // On a weak signal the saved copy opens after 3 seconds; the new one is kept for next time.
  const slow=new Promise(ok=>setTimeout(ok,3000)).then(saved).then(r=>r||fresh);
  e.waitUntil(fresh.catch(()=>{}));
  e.respondWith(Promise.race([fresh,slow]).catch(()=>saved().then(r=>r||Response.error())));
});
