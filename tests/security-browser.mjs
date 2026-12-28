import assert from 'node:assert/strict';
import {join} from 'node:path';
import {enterPin,fixturePin,installFixturePin,until} from './chromium.mjs';

const securityKey='oralis-security-v1';
const changedPin='50241673';
const off={offline:true,latency:0,downloadThroughput:0,uploadThroughput:0};
const locked=(page)=>page.eval(()=>!!document.querySelector('#unlock-pin'));
const has=(page,text)=>page.eval((text)=>document.body.innerText.includes(text),text);
const waitText=(page,text)=>until(()=>has(page,text),text);
const unlocked=(page)=>until(async()=>!await locked(page)&&
  await page.eval(()=>!!document.querySelector('#app h1')),'вход');
const read=(page)=>page.eval(async ()=>{
  const {openStorage,readAll}=await import('./js/storage.js');
  const db=await openStorage();
  try{return await readAll(db);}finally{db.close();}
});
const options=(page)=>page.eval((key)=>JSON.parse(localStorage.getItem(key)),securityKey);
const securityRoute='backup.html#security';
const assertGate=async (page)=>{
  assert.ok(await page.eval(()=>{
    const pin=document.getElementById('unlock-pin');
    return pin?.type==='password'&&pin.inputMode==='numeric'&&pin.maxLength===8&&
      !document.querySelector('nav,#ticket-lookup,.ticket-body,table,#security,.pin-screen details');
  }));
};
const expireIdle=(page)=>page.eval(()=>localStorage.setItem('oralis-security-activity-v1',String(Date.now()-16*60000)));

async function auth(chrome,base,shots) {
  const context=await chrome.context();
  const page=await chrome.tab(context);
  try {
    for(const route of ['','classes.html','assessment.html','assessment.html?id=not-a-session',
      'bank.html','keys.html','history.html?id=not-a-session',securityRoute]){
      await page.goto(base+route,true,false);
      await assertGate(page);
    }
    await page.size(1366,768);
    await page.screenshot(join(shots,'59-pin-desktop.png'));
    await installFixturePin(page);
    for(let i=0;i<5;i++) {
      await enterPin(page,'00000000',false);
      await until(async()=>(await options(page)).failures===i+1,'учтена неверная попытка');
    }
    await waitText(page,'Неверный PIN-код');
    await waitText(page,'Повторите попытку через');
    assert.ok((await options(page)).retryAt>Date.now());
    await page.goto(base+securityRoute,true,false);
    assert.ok(await page.eval(()=>document.querySelector('.pin-screen button[type=submit]').disabled));
    await page.eval(()=>{const now=Date.now;Date.now=()=>now()+31000;});
    await until(()=>page.eval(()=>!document.querySelector('.pin-screen button[type=submit]').disabled),'пауза закончилась');
    await page.value('#unlock-pin',fixturePin);
    await page.eval(()=>document.querySelector('#unlock-pin').focus());
    await page.key('Enter');
    await unlocked(page);
    assert.equal((await options(page)).idle,0);
    assert.equal((await options(page)).remember,false);
    await page.goto(base+securityRoute,true,false);
    await waitText(page,'Безопасность');
    const fresh=await chrome.tab(context);
    try {
      await fresh.goto(base+'keys.html',true,false);
      await assertGate(fresh);
    } finally{await fresh.close();}

    await page.eval(()=>{document.querySelector('#remember-option').checked=true;});
    assert.deepEqual(await page.eval(()=>[...document.querySelector('#idle-lock').options].map((o)=>o.value)),['0','15','30','60','120']);
    await page.click('Сохранить настройки входа');
    await waitText(page,'Настройки входа сохранены');
    const second=await chrome.tab(context);
    try{
      await second.size(360,760,true);
      await second.goto(base+'keys.html',true,false);
      await waitText(second,'Ключи к билетам');
      assert.equal(await locked(second),false);
      await page.goto(base+securityRoute,true,false);
      assert.equal(await page.eval(()=>document.querySelectorAll('#security details').length),1);
      await page.eval(()=>{document.querySelector('#security details').open=true;});
      await page.screenshot(join(shots,'59-pin-settings.png'),true);
      const enterNew=async(confirmation)=>{
        await page.value('#current-pin',fixturePin);
        await page.value('#new-pin',changedPin);
        await page.value('#confirm-pin',confirmation);
        await page.click('Изменить PIN-код');
      };
      const before=await read(page);
      await enterNew('00000000');
      await waitText(page,'Новый PIN-код и подтверждение различаются');
      await enterNew(changedPin);
      await waitText(page,'PIN-код обновлён');
      assert.deepEqual(await read(page),before);
      await until(()=>locked(second),'отзыв доступа в другой вкладке');
      await second.screenshot(join(shots,'59-pin-mobile-360.png'));
      await enterPin(second,fixturePin,false);
      await waitText(second,'Неверный PIN-код');
      await enterPin(second,changedPin,false);
      await unlocked(second);
      await until(()=>second.eval(()=>!!navigator.serviceWorker.controller),'готовый офлайн-кэш');
      await second.call('Network.emulateNetworkConditions',off);
      await second.click('Заблокировать');
      await until(()=>locked(second),'офлайн-блокировка');
      await enterPin(second,changedPin,false);
      await unlocked(second);
      await second.value('#ticket-lookup','001');
      await waitText(second,'Билет 001');
      await second.goto(base+securityRoute,true,false);
      await second.value('#idle-lock','15');
      await second.click('Сохранить настройки входа');
      await waitText(second,'Настройки входа сохранены');
      await expireIdle(second);
      await until(()=>locked(second),'автоблокировка без сети');
      await enterPin(second,changedPin,false);
      await unlocked(second);
      assert.equal((await options(second)).idle,15);
      const beforeReset=await options(second);
      await second.click('Сбросить настройки безопасности');
      await second.click('Подтвердить сброс');
      await until(()=>locked(second),'сброс безопасности');
      const reset=await options(second);
      assert.equal(reset.remember,false);
      assert.equal(reset.idle,0);
      assert.notDeepEqual(reset.verifier,beforeReset.verifier);
      assert.deepEqual(await read(second),before);
      assert.deepEqual(second.issues,[]);
    } finally{await second.close();}
    assert.deepEqual(page.issues,[]);
  }finally{await page.close();}
}
async function assessment(chrome,base) {
  const context=await chrome.context();
  const page=await chrome.tab(context);
  const other=await chrome.tab(context);
  try {
    await page.goto(base);
    const id=await page.eval(async ()=>{
      const {openStorage,saveClass,getOne,saveSession}=await import('./js/storage.js');
      const {createSession,transition}=await import('./js/session.js');
      const {loadBanks}=await import('./js/bank.js');
      const db=await openStorage();
      try {
        const saved=await getOne(db,'classes','class-0');
        const group=await saveClass(db,{...saved,students:['Первый','Второй'].map((name,i)=>({
          id:'pin-fixture-'+i,fullName:'Фикстуров '+name,displayName:'',active:true}))},saved.revision);
        const [bank]=await loadBanks();
        let session=createSession(group,bank,{title:'PIN · синтетический опрос',date:'2026-12-16',
          present:group.students.map((s)=>s.id),topics:bank.topics,settings:{delivery:'auto',reading:10,answer:80,planned:70,nameMode:'number'}},()=>.999);
        session=transition(session,{type:'begin'},bank,{now:session.updatedAt+500,rng:()=>0});
        session=transition(session,{type:'grade',grade:5},bank,{now:session.updatedAt+500,rng:()=>0});
        await saveSession(db,session,undefined,bank);
        return session.id;
      } finally{db.close();}
    });
    await page.goto(base+'assessment.html?id='+id);
    await page.click('Продолжить ответ');
    await until(()=>page.eval(()=>!!document.querySelector('.projector')),'экран ответа');
    const before=await read(page);
    await other.goto(base+securityRoute);
    await other.value('#idle-lock','15');
    await other.click('Сохранить настройки входа');
    await waitText(other,'Настройки входа сохранены');
    await expireIdle(other);
    await until(()=>page.eval(()=>!!document.querySelector('.projector')),'ответ не скрыт');
    // Два цикла таймера дают обеим вкладкам возможность сверить активный сеанс.
    await new Promise((resolve)=>setTimeout(resolve,2150));
    assert.ok(await page.eval(()=>!!document.querySelector('.projector')));
    assert.equal(await locked(other),false);
    await page.click('Управление');
    await page.click('Заблокировать');
    await until(()=>locked(page),'блокировка в ходе ответа');
    await until(()=>locked(other),'блокировка другой вкладки');
    const paused=await read(page);
    const previous=before.sessions[0],saved=paused.sessions[0];
    assert.equal(saved.state,'paused');
    assert.equal(saved.currentAttemptId,previous.currentAttemptId);
    assert.deepEqual(saved.results,previous.results);
    assert.deepEqual(saved.usedTicketIds,previous.usedTicketIds);
    assert.deepEqual(paused.classes,before.classes);
    assert.deepEqual(paused.banks,before.banks);
    await enterPin(page,fixturePin,false);
    await unlocked(page);
    await waitText(page,'Восстановление проверочной');
    await page.click('Продолжить ответ');
    await until(()=>page.eval(()=>!!document.querySelector('.projector')),'продолжение');
    const resumed=(await read(page)).sessions[0];
    assert.equal(resumed.currentAttemptId,previous.currentAttemptId);
    assert.deepEqual(resumed.results,previous.results);
    assert.deepEqual(resumed.usedTicketIds,previous.usedTicketIds);
    assert.deepEqual(page.issues,[]);
  }finally{await other.close();await page.close();}
}

async function servicePanel(chrome,base,shots) {
  const context=await chrome.context();
  const page=await chrome.tab(context);
  const actions='.footer .footer-action';
  const measure=()=>page.eval((actions)=>{
    const nodes=[...document.querySelectorAll(actions)];
    const properties=['fontFamily','fontSize','fontWeight','lineHeight','minHeight','padding','borderRadius','color','textDecorationLine'];
    const footer=document.querySelector('.footer');
    const badge=footer.querySelector('.pill');
    const boxes=[...footer.children].map((node)=>node.getBoundingClientRect().toJSON());
    const text=document.createRange();
    text.selectNodeContents(badge);
    return {
      labels:nodes.map((node)=>node.textContent),
      styles:nodes.map((node)=>properties.map((property)=>getComputedStyle(node)[property])),
      boxes, text:text.getBoundingClientRect().toJSON(),
      overflow:document.documentElement.scrollWidth>innerWidth,
      green:badge.classList.contains('success')&&badge.textContent==='Готово офлайн'
    };
  },actions);
  const center=(rect)=>rect.top+rect.height/2;
  const verify=({labels,styles,boxes,text,overflow,green},desktop,route)=>{
    assert.deepEqual(labels,['Резервное копирование','Безопасность','Заблокировать']);
    assert.deepEqual(styles,[styles[0],styles[0],styles[0]]);
    assert.equal(styles[0].at(-1),'none');
    assert.equal(overflow,false);
    assert.equal(green,true);
    assert.ok(Math.abs(center(boxes[1])-center(text))<=2,'текст по центру индикатора');
    assert.ok(boxes.slice(2).every(({height})=>height===44));
    if (desktop) assert.ok(boxes.every((box)=>Math.abs(center(box)-center(boxes[0]))<1),
      'единая ось панели на '+(route||'главной')+': '+JSON.stringify(boxes.map(({width,top,height})=>({width,top,height}))));
    else assert.ok(center(boxes[0])<center(boxes.at(-1)),'перенос кнопок на узкой странице');
  };
  try {
    await page.size(1366,768);
    for (const route of ['', 'classes.html','assessment.html','bank.html','history.html','backup.html','keys.html']) {
      await page.goto(base+route);
      await waitText(page,'Готово офлайн');
      verify(await measure(),true,route);
      if (route==='keys.html') await page.screenshot(join(shots,'59-footer-keys-1366.png'));
    }
    await page.goto(base);
    await page.eval(()=>document.querySelector('.footer').scrollIntoView({block:'end'}));
    await page.screenshot(join(shots,'59-footer-desktop-1366.png'));
    for (const label of (await measure()).labels) {
      const [x,y]=await page.eval((actions,label)=>{
        const target=[...document.querySelectorAll(actions)].find((node)=>node.textContent===label);
        const rect=target.getBoundingClientRect();
        return [rect.left+rect.width/2,rect.top+rect.height/2];
      },actions,label);
      await page.call('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});
      await until(()=>page.eval((actions,label)=>{
        const node=document.querySelector(actions+':hover');
        return node?.textContent===label&&getComputedStyle(node).backgroundColor==='rgb(238, 241, 255)';
      },actions,label),'общий фон наведения для '+label);
    }
    await page.call('Input.dispatchMouseEvent',{type:'mouseMoved',x:0,y:0});
    await page.eval(()=>document.querySelector('.footer .footer-action').focus());
    await page.key('Tab','Tab',8); // Shift+Tab moves out of the panel so all three actions can be tested in sequence.
    for (const label of (await measure()).labels) {
      await page.key('Tab');
      assert.ok(await page.eval((actions,label)=>{
        const node=document.activeElement;
        return node.matches(actions+':focus-visible')&&node.textContent===label&&getComputedStyle(node).outlineWidth==='3px';
      },actions,label),'видимый клавиатурный фокус для '+label);
    }
    await page.screenshot(join(shots,'59-footer-focus-1366.png'));

    for (const width of [320,360,390]) {
      await page.size(width,760,true);
      for (const route of ['', 'keys.html']) {
        await page.goto(base+route);
        verify(await measure(),false);
        if (width===360) {
          await page.eval(()=>document.querySelector('.footer').scrollIntoView({block:'end'}));
          await page.screenshot(join(shots,route?'59-footer-keys-360.png':'59-footer-home-360.png'));
        }
      }
    }
    assert.deepEqual(page.issues,[]);
  } finally {await page.close();}
}

export async function securityBrowser(chrome,base,shots) {
  await auth(chrome,base,shots);
  await assessment(chrome,base);
  await servicePanel(chrome,base,shots);
  console.log('PASS PIN: прямые маршруты, вход, неверные коды, задержка, Enter, запоминание, новый PIN, сброс, офлайн');
  console.log('PASS PIN: автоматическая блокировка не прерывает ответ, ручная сохраняет паузу и отзыв доступа во вкладках');
  console.log('PASS панель: семь страниц, выравнивание, перенос 320–390 px, индикатор офлайн, наведение и клавиатурный фокус');
}
