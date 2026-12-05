(function(){
  const FAB = () => document.getElementById('installFab');
  let dp = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); dp = e; FAB() && FAB().classList.add('on'); });
  window.addEventListener('appinstalled', () => { FAB() && FAB().classList.remove('on'); dp = null; toast('App instalado!', 'ok'); });
  window.__instalarApp = async function(){
    if (!dp) { toast('Use o menu do navegador → "Instalar app"', 'err'); return; }
    dp.prompt(); const r = await dp.userChoice; if (r.outcome === 'accepted') dp = null; FAB() && FAB().classList.remove('on');
  };
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js?v=44', { scope: './' }).then(reg => {
        reg.addEventListener('updatefound', () => {});
        setInterval(() => reg.update().catch(()=>{}), 60*60*1000);
      }).catch(()=>{});
    });
  }
  window.__checarAtualizacao = async function(){
    try {
      const r = await fetch('sw.js?ts=' + Date.now(), { cache: 'no-store' });
      const t = await r.text();
      const h = t.length + ':' + (t.match(/CACHE\s*=\s*['"]([^'"]+)/) || [,''])[1];
      const prev = localStorage.getItem('fogo_sw_hash');
      if (prev && prev !== h) { toast('Nova versão disponível. Recarregando...', 'ok'); setTimeout(()=>location.reload(true), 900); }
      else toast('Você está na versão mais recente.', 'ok');
      localStorage.setItem('fogo_sw_hash', h);
    } catch(e) { toast('Sem conexão — modo offline.', 'err'); }
  };
  window.addEventListener('online', () => toast('Online novamente.', 'ok'));
  window.addEventListener('offline', () => toast('Você está offline.', 'err'));
})();
