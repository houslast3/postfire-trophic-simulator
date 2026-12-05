const CACHE = 'fogo-v59';
const ASSETS = [
  './', './index.php', './manifest.json', './cadeia_trofica.html',
  './assets/css/style.css', './assets/css/trophic.css',
  './assets/js/graficos.js', './assets/js/invasion_v4.js', './assets/js/amazonia.js',
  './assets/js/trophic_web.js', './assets/js/pwa.js',
  './data/amazonia_locais.json', './data/amazonia_especies.json',
  './data/amazonia_modelos.json', './data/amazonia_tracos_plantas.json', './data/chuva_v5.json'
];
self.addEventListener('install', function(e){
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(function(c){
    return Promise.allSettled(ASSETS.map(function(u){ return c.add(u).catch(function(){}); }));
  }));
});
self.addEventListener('activate', function(e){
  e.waitUntil(caches.keys().then(function(ks){
    return Promise.all(ks.filter(function(k){ return k !== CACHE; }).map(function(k){ return caches.delete(k); }));
  }).then(function(){ return self.clients.claim(); }));
});
self.addEventListener('fetch', function(e){
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.pathname.indexOf('/api/') >= 0 || url.search.indexOf('api=') >= 0){
    e.respondWith(fetch(req).catch(function(){
      return new Response(JSON.stringify({ok:false, offline:true}), {headers:{'Content-Type':'application/json'}});
    }));
    return;
  }
  e.respondWith(
    caches.match(req).then(function(hit){
      var fetchP = fetch(req).then(function(res){
        if (res && res.status === 200 && url.origin === location.origin){
          var copy = res.clone();
          caches.open(CACHE).then(function(c){ c.put(req, copy); });
        }
        return res;
      }).catch(function(){ return hit; });
      return hit || fetchP;
    })
  );
});
