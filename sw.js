const CACHE='ecotrack-shell-v12';
const CORE=['./','./index.html','./styles.css','./config.js','./manifest.webmanifest','./icon-192.png','./icon-512.png','./assets/icon.svg','./app.js?v=12'];

self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(CACHE);
  await Promise.all(CORE.map(async path=>{
    const request=new Request(path,{cache:'reload'});
    const response=await fetch(request);
    if(!response.ok)throw new Error('Could not cache '+path);
    await cache.put(request,response);
  }));
  await self.skipWaiting();
})()));

self.addEventListener('activate',event=>event.waitUntil((async()=>{
  const keys=await caches.keys();
  await Promise.all(keys.filter(key=>key.startsWith('ecotrack-shell-')&&key!==CACHE).map(key=>caches.delete(key)));
  await self.clients.claim();
})()));

self.addEventListener('fetch',event=>{
  const request=event.request;
  const url=new URL(request.url);
  if(request.method!=='GET'||url.origin!==location.origin)return;

  const isNavigation=request.mode==='navigate';
  const isAppScript=url.pathname.endsWith('/app.js');

  if(isNavigation||isAppScript){
    event.respondWith(fetch(request,{cache:'no-store'}).then(response=>{
      if(response.ok)caches.open(CACHE).then(cache=>cache.put(request,response.clone()));
      return response;
    }).catch(async()=>{
      return await caches.match(request)||await caches.match('./index.html');
    }));
    return;
  }

  event.respondWith(caches.match(request).then(hit=>hit||fetch(request).then(response=>{
    if(response.ok)caches.open(CACHE).then(cache=>cache.put(request,response.clone()));
    return response;
  })));
});
