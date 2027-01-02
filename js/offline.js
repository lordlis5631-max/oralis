import {btn,h} from './ui.js';

export const appVersion='1.4.3';

export function updateReminder() {
  const title=h('strong');
  const key='oralis-update-later';
  let release='',later='';
  try {later=sessionStorage.getItem(key)??'';} catch {}
  const node=h('aside',{class:'update-note',hidden:true,'aria-label':'Обновление приложения'},
    h('p',{role:'status'},title,' После урока закройте все вкладки Oralis и откройте сайт снова.'),
    btn('Позже',()=>{
      node.hidden=true;
      later=release;
      try {sessionStorage.setItem(key,release);} catch {}
    },'quiet'));
  function notify(info) {
    release=info?.release??'';
    node.hidden=!release||later===release;
    const version=info?.version;
    title.textContent='Доступно обновление Oralis'+(version&&version!==appVersion?' '+version:'')+'.';
  }
  return {node,notify};
}

// Только установленный и ожидающий своей очереди worker. Никогда не вызываем
// skipWaiting и не перезагружаем вкладки с незавершённой работой.
function watchUpdate(registration,notify) {
  const service=navigator.serviceWorker;
  let waiting,timeout;
  function check() {
    const next=registration.waiting;
    if (next===waiting) return;
    clearTimeout(timeout);
    waiting=next;
    notify(null);
    if (!waiting||!registration.active||!service.controller) return;
    // Старая сборка при откате может не отвечать на запрос номера.
    timeout=setTimeout(()=>{
      if (registration.waiting===next) notify({release:'unknown'});
    },1500);
    try {waiting.postMessage({type:'oralis-version'});} catch {}
  }
  service.addEventListener('message',event=>{
    const data=event.data;
    if (!waiting||event.source!==waiting||waiting!==registration.waiting||data?.type!=='oralis-version'||
      typeof data.release!=='string'||!data.release||!/^\d+\.\d+\.\d+$/.test(data.version)) return;
    clearTimeout(timeout);
    notify(data);
  });
  const watch=()=>{
    registration.installing?.addEventListener('statechange',check);
    check();
  };
  registration.addEventListener('updatefound',watch);
  window.addEventListener('pageshow',check);
  service.addEventListener('controllerchange',check);
  window.addEventListener('online',()=>{void registration.update().catch(()=>{});});
  watch();
}

export function offlineBadge(notify) {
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
    watchUpdate(registration,notify);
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
