const CACHE='ecotrack-shell-v15';
const CORE=['./','./index.html','./styles.css','./config.js','./manifest.webmanifest','./icon-192.png','./icon-512.png','./assets/icon.svg','./remedies.js','./app.js?v=13'];

self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(CACHE);
  for(const path of CORE){
    try{
      const request=new Request(path,{cache:'reload'});
      const response=await fetch(request);
      if(response.ok)await cache.put(request,response);
    }catch(error){
      console.warn('EcoTrack cache skipped:',path,error);
    }
  }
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
    event.respondWith((async()=>{
      try{
        const response=await fetch(request,{cache:'no-store'});
        if(response.ok){
          const copy=response.clone();
          const cache=await caches.open(CACHE);
          await cache.put(request,copy);
        }
        return response;
      }catch(error){
        return await caches.match(request)||await caches.match('./index.html')||Response.error();
      }
    })());
    return;
  }

  event.respondWith((async()=>{
    const cached=await caches.match(request);
    if(cached)return cached;
    try{
      const response=await fetch(request);
      if(response.ok){
        const copy=response.clone();
        const cache=await caches.open(CACHE);
        await cache.put(request,copy);
      }
      return response;
    }catch(error){
      return Response.error();
    }
  })());
});