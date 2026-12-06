export const appVersion='1.0.0';

export function offlineBadge() {
  const badge=document.createElement('span');
  badge.className='pill';
  badge.setAttribute('role','status');
  badge.textContent='Готовим офлайн';
  if (!('serviceWorker' in navigator) || !isSecureContext) {
    badge.textContent='Офлайн недоступен';
    return badge;
  }
  function refresh() {
    const ready=!!navigator.serviceWorker.controller;
    badge.textContent=ready?(navigator.onLine?'Готово офлайн':'Офлайн · готово'):'Готовим офлайн';
    badge.className='pill'+(ready?' success':'');
  }
  navigator.serviceWorker.addEventListener('controllerchange',refresh);
  window.addEventListener('online',refresh);
  window.addEventListener('offline',refresh);
  refresh();
  navigator.serviceWorker.register('./sw.js',{scope:'./',updateViaCache:'none'}).then((registration)=>{
    const watch=()=>{
      const worker=registration.installing;
      worker?.addEventListener('statechange',()=>{
        if (worker.state==='redundant' && !navigator.serviceWorker.controller) badge.textContent='Офлайн недоступен';
      });
    };
    watch();
    registration.addEventListener('updatefound',watch);
  }).catch(()=>{badge.textContent='Офлайн недоступен';});
  return badge;
}
