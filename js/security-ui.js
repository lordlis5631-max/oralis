import {h,btn,card,check,field,input,muted,notice,row,select,modal} from './ui.js';
import {authorized,changePin,idleExpired,idleOptions,revoke,securityKey,setOptions,settings,signIn,touch} from './security.js';

const pinField=(id,autocomplete='off')=>input('',{id,type:'password',inputmode:'numeric',maxlength:8,
  pattern:'[0-9]{8}',autocomplete,required:''});
const errorText=(error)=>error?.message||'Не удалось открыть настройки безопасности.';
const resetHelp='Для сброса забытого PIN-кода удалите только записи oralis-security-v1 и oralis-security-activity-v1 в локальном хранилище сайта и запись oralis-security-tab-v1 в хранилище сеанса. Закройте вкладки Oralis, снова откройте приложение и введите первоначальный PIN-код.';

function lockScreen(root,badge,begin) {
  document.title='Вход · Oralis';
  const pin=pinField('unlock-pin');
  const message=h('div',{'aria-live':'polite'});
  const cooldown=h('p',{class:'muted small',hidden:true});
  const remember=check('Запомнить вход в этом профиле',false,()=>{},{id:'remember-login'});
  const submit=h('button',{type:'submit',class:'button primary'},'Войти');
  let busy=false;
  function update() {
    let remaining=0;
    try {remaining=Math.max(0,Math.ceil((settings().retryAt-Date.now())/1000));}
    catch(error) {message.replaceChildren(notice(errorText(error),'danger'));}
    cooldown.hidden=!remaining;
    if (remaining) cooldown.textContent='Повторите попытку через '+remaining+' с.';
    submit.disabled=busy||!!remaining;
  }
  const form=h('form',{class:'stack',novalidate:'',autocomplete:'off',onsubmit:async (event)=>{
    event.preventDefault();
    if (submit.disabled) return;
    busy=true;
    message.replaceChildren();
    update();
    try {
      await signIn(pin.value,remember.querySelector('input').checked);
      pin.value='';
      clearInterval(countdown);
      begin();
    } catch (error) {
      pin.value='';
      message.replaceChildren(notice(errorText(error),'danger'));
      pin.focus();
    } finally {busy=false;update();}
  }},field('Восьмизначный PIN-код',pin),remember,submit,message,cooldown);
  pin.addEventListener('keydown',(event)=>{
    if (event.key==='Enter'&&!event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  root.replaceChildren(h('main',{class:'pin-screen',id:'main'},card(
    h('div',{class:'row pin-header'},h('img',{src:'./oralis.svg',alt:'',width:32,height:32}),h('strong',{},'Oralis'),badge),
    h('h1',{},'Вход в Oralis'),form,h('details',{},h('summary',{},'Не помню PIN-код'),muted(resetHelp)))));
  update();
  const countdown=setInterval(update,1000);
}

// A reload releases the assessment lock and discards DOM, timers and unsaved form fields.
export function securityGate(root,badge,{activeAssessment,start}) {
  let started=false,locking=false,checking=false,prepareLock;
  let activityWrittenAt=0,lastIdleCheck=0;
  const pageTitle=document.title;

  const hide=()=>{
    root.hidden=true;
    document.querySelectorAll('dialog').forEach((dialog)=>{dialog.hidden=true;});
  };
  async function concealAndReload() {
    if (locking) return;
    locking=true;
    hide();
    try {await prepareLock?.();}
    finally {location.reload();}
  }
  function allowed() {
    try {return authorized();}
    catch {return false;}
  }
  async function checkIdle(record=false) {
    if (!started||locking) return;
    if (!allowed()) {await concealAndReload();return;}
    const state=settings(),now=Date.now();
    if (idleExpired(state,now)) {
      if (checking||now-lastIdleCheck<5000&&!record) return;
      checking=true;
      lastIdleCheck=now;
      try {
        if (await activeAssessment()) {if(record) touch();return;}
        if (await revoke({epoch:state.epoch,onlyIfIdle:true})) await concealAndReload();
      } finally {checking=false;}
    } else if (record&&state.idle&&now-activityWrittenAt>=3000) {
      touch(now);
      activityWrittenAt=now;
    }
  }
  function check(record=false) {void checkIdle(record).catch(()=>{if(!allowed()) void concealAndReload();});}
  function begin() {
    if(started) return;
    started=true;
    document.title=pageTitle;
    root.replaceChildren(h('main',{class:'container'},muted('Загружаем Oralis…')));
    start();
  }
  async function boot() {
    if (allowed()) {
      try {
        const state=settings();
        if (idleExpired(state)&&!await activeAssessment()) {
          await revoke({epoch:state.epoch,onlyIfIdle:true});
        }
        if (allowed()) {begin();return;}
      } catch {}
    }
    lockScreen(root,badge,begin);
  }
  window.addEventListener('storage',(event)=>{
    if (started&&(event.key===securityKey||event.key===null)&&!allowed()) void concealAndReload();
  });
  window.addEventListener('pagehide',()=>{if(started) hide();});
  window.addEventListener('pageshow',(event)=>{
    if (event.persisted&&started) {
      void checkIdle().catch(()=>{}).finally(()=>{
        if (!locking&&allowed()) {
          root.hidden=false;
          document.querySelectorAll('dialog').forEach((dialog)=>{dialog.hidden=false;});
        }
      });
    }
  });
  for (const name of ['pointerdown','keydown','touchstart','wheel','click','input']) {
    window.addEventListener(name,()=>check(true),{capture:true,passive:true});
  }
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)check();});
  window.addEventListener('focus',()=>check());
  setInterval(()=>check(),1000);
  return {
    boot,
    prepare(fn){prepareLock=fn;},
    async lock(reset=false) {
      await revoke({reset});
      await concealAndReload();
    }
  };
}

export function lockButton(gate) {
  return btn('Заблокировать',()=>void gate.lock().catch((error)=>{
    modal('Не удалось заблокировать Oralis',notice(errorText(error),'danger'),()=>null);
  }),'quiet');
}

export function securitySettings(gate) {
  const current=pinField('current-pin','current-password');
  const next=pinField('new-pin','new-password');
  const confirm=pinField('confirm-pin','new-password');
  const state=settings();
  const remember=check('Запомнить вход в этом профиле',state.remember,()=>{},{id:'remember-option'});
  const checkbox=remember.querySelector('input');
  const idle=select(idleOptions.map((n)=>[String(n),n?n+' мин':'Отключено']),String(state.idle),undefined,{id:'idle-lock'});
  const preference=h('div',{'aria-live':'polite'});
  const feedback=h('div',{'aria-live':'polite'});
  const save=h('button',{type:'submit',class:'button'},'Сохранить настройки входа');
  const change=h('button',{type:'submit',class:'button'},'Изменить PIN-код');
  async function submit(event,button,status,action,success) {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled=true;
    try {await action();status.replaceChildren(notice(success,'success'));}
    catch(error){status.replaceChildren(notice(errorText(error),'danger'));}
    finally{button.disabled=false;}
  }
  const options=h('form',{class:'stack',onsubmit:(event)=>void submit(event,save,preference,
    ()=>setOptions({remember:checkbox.checked,idle:Number(idle.value)}),'Настройки входа сохранены.')},
    remember,field('Блокировка по бездействию',idle),save,preference);
  const credentials=h('form',{class:'stack',novalidate:'',onsubmit:(event)=>void submit(event,change,feedback,
    async ()=>{
      try {
        await changePin(current.value,next.value,confirm.value);
        checkbox.checked=false;
      } finally {current.value=next.value=confirm.value='';}
    },'PIN-код обновлён. Запоминание входа отключено.')},
    field('Текущий PIN-код',current),field('Новый PIN-код',next),field('Подтверждение PIN-кода',confirm),change,feedback);
  const reset=btn('Сбросить настройки безопасности',()=>modal('Сбросить настройки безопасности?',
    muted('Будут восстановлены первоначальный PIN-код и настройки входа. Классы, опросы и оценки сохранятся.'),
    (close)=>btn('Подтвердить сброс',async ()=>{
      try {await gate.lock(true);}
      catch(error){close();feedback.replaceChildren(notice(errorText(error),'danger'));}
    },'danger')),'quiet');
  const panel=card(h('h2',{},'Безопасность'),options,h('details',{},h('summary',{},'Изменение PIN-кода'),credentials),
    row(lockButton(gate),reset),h('details',{},h('summary',{},'Как сбросить забытый PIN-код'),muted(resetHelp)));
  panel.id='security';
  return panel;
}
