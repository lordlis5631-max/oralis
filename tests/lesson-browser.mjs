import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {until,unlockFixture} from './chromium.mjs';
import {checkSession} from '../js/session-validation.js';
import {countSegment} from '../js/lesson.js';
import {bankFixture} from './literature-fixtures.mjs';

const {bank}=await bankFixture('ru-8-oge-9');
const roster=JSON.parse(await readFile('tests/fixtures/demo_classes.json','utf8')).classes.at(-1);
const eq=assert.deepEqual;
const text=(page,t)=>until(()=>page.eval(t=>document.body.innerText.includes(t),t),t);
const visible=(p,selector)=>until(()=>p.eval(q=>!!document.querySelector(q)?.getClientRects().length,selector),selector);
const fit=p=>p.eval(()=>document.documentElement.scrollWidth<=innerWidth);
const state=async p=>{
  const s=await p.eval(async()=>{
    const {openStorage,readAll}=await import('./js/storage.js');
    const db=await openStorage();
    try{return (await readAll(db,['sessions'])).sessions.sort((a,b)=>b.createdAt-a.createdAt)[0];}
    finally {db.close();}
  });
  checkSession(s,bank);
  return s;
};
async function setup(p,base,n=22) {
  await p.goto(base);
  await until(()=>p.eval(()=>!!navigator.serviceWorker.controller),'SW');
  await p.eval(async students=>{
    const {openStorage,getOne,saveClass}=await import('./js/storage.js');
    const db=await openStorage(),r=await getOne(db,'classes','class-4');
    r.students=students.map(p=>({...p,fullName:p.displayName,displayName:'',active:true}));
    await saveClass(db,r,r.revision);db.close();
  },roster.students.slice(0,n));
  await p.goto(base+'assessment.html');
  await p.value('select:has(option[value="class-4"])','class-4');
  await p.eval(()=>{for (const id of [0,2]) document.querySelector('[data-bank-control="topic-'+id+'"]').click();});
  await text(p,'Регламент — 10 + 60 с');
}
async function begin(p) {
  await p.click('Начать проверочную');
  await text(p,'Вызвать первого ученика');
  const url=await p.eval(()=>location.href);
  await p.click('Вызвать первого ученика');
  return url;
}
async function call(p) {
  await visible(p,'.call-screen');
  const s=await state(p);
  eq(s.state,'calling');eq(s.queue[0],s.candidateId);
  eq(await p.eval(()=>!!document.querySelector('.ticket-number,.timer,.task-text,.ticket-body,.grade,.attendance-list')),false);
  eq(await p.eval(()=>document.querySelector('h1').textContent),'Ученик № '+s.classSnapshot.students.find(x=>x.id===s.candidateId).number);
  return s;
}
async function refuseOnce(p,event) {
  await p.eval(event=>{
    const original=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(s,...args) {
      const request=original.call(this,s,...args);
      if(this.name==='sessions'&&s.events.slice(-2).some(e=>e.type===event)) {
        IDBObjectStore.prototype.put=original;
        window.failedSession=s;
        this.transaction.abort();
      }
      return request;
    };
  },event);
}
async function issue(p) {
  await p.key('Enter');
  await visible(p,'.ticket-number');
  await wait(445);
}
async function mark(p,stop=false) {
  await issue(p);
  await p.key('4','Digit4');
  if(stop)await text(p,'План выполнен');else await call(p);
}
async function dashboard(chrome,base,dir) {
  const context=await chrome.context();
  const p=await chrome.tab(context);
  const shot=(name,full=false)=>p.screenshot(join(dir,'63-lesson-'+name+'.png'),full);
  await p.size(1366,768);
  await setup(p,base);
  eq(await p.eval(()=>[...document.querySelectorAll('.plan-controls button')].map(b=>b.textContent)),
    ['Сначала вызвать','Сразу открыть билет','Весь класс','5 учеников','Без лимита','7 мин']);
  await p.click('5 учеников');await p.value('#plan-target','23');
  await text(p,'от 1 до 22');
  await p.value('#plan-target',6);await text(p,'В очереди 22 · План 6');
  await p.click('Весь класс');await p.click('5 учеников');await p.click('7 мин');
  await p.value('#plan-minutes',121);await text(p,'от 1 до 120');
  await p.value('#plan-minutes',5);
  await text(p,'В очереди 22 · План 5');await text(p,'6 мин 40 с');await text(p,'времени может не хватить');
  await p.value('#plan-minutes',10);await text(p,'План 5 · 10 мин');
  await p.click('Без лимита');await p.click('7 мин');await text(p,'План 5 · 7 мин');
  await p.value('input[type=date]','2025-10-01');
  await p.value('input[maxlength="160"]','Пробный опрос');
  await p.eval(()=>window.scrollTo(0,0));
  await p.eval(()=>document.activeElement.blur());
  await wait(200);await shot('setup',true);
  await shot('plan');
  for(const [w,h] of [[360,640],[390,844],[1024,768],[1366,768]]){
    await p.size(w,h,w<500);
    assert.ok(await fit(p),'настройка '+w);
    assert.ok(await p.eval(()=>[...document.querySelectorAll('.plan-quantity')].every(e=>e.scrollWidth<=e.clientWidth+1)),'поля плана '+w);
    if (w===360) {
      await p.eval(()=>document.querySelector('.setup-review').scrollIntoView());
      await shot('plan-mobile');
      await p.eval(()=>scrollTo(0,0));
    }
    if(w>=1024) assert.ok(await p.eval(()=>document.querySelector('.setup-review .primary').getBoundingClientRect().bottom<=innerHeight),'старт '+w);
  }
  await p.call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  const url=await begin(p);
  let s=await call(p);
  const ids=s.queue;
  eq(new Set(ids).size,22);
  await p.eval(()=>{
    const now=performance.now.bind(performance);
    performance.now=()=>now()+15000;
  });
  await until(async()=> (await state(p)).segments[0].spent>=15000,'контрольная точка на вызове');
  await p.key('2','Digit2');await p.key('к','KeyR');
  eq((await state(p)).attempts.length,0);
  eq(await p.eval(()=>[...document.querySelectorAll('.call-screen .shortcut')].map(b=>
    [b.querySelector('kbd').textContent,b.getAttribute('aria-label'),b.disabled])),
    [['Enter','Открыть билет',false],['A','Отсутствует',false],['S','Отложить',false],['D','Не сегодня',false],['Backspace','Вернуть предыдущего',true]]);
  await p.key('Backspace');await p.key('d','KeyD',2);
  eq((await state(p)).queue,ids);
  await shot('call-1366');
  await p.size(1024,768);
  await shot('call-1024');
  await p.key('ф','KeyA');await until(async()=>(await state(p)).candidateId===ids[1],'A');
  await p.key('s','KeyS');await p.key('ы','KeyS');
  await until(async()=>(await state(p)).candidateId===ids[2],'S');
  await p.key('в','KeyD');await until(async()=>(await state(p)).candidateId===ids[3],'D');
  await p.key('Backspace','Backspace',0,true);
  eq((await state(p)).attendance[ids[2]],'today');
  await shot('shortcuts');
  await p.size(360,640,true);assert.ok(await fit(p));await shot('shortcuts-mobile');
  await p.size(1024,768);
  await p.key('Backspace');await until(async()=>(await state(p)).candidateId===ids[2],'Backspace');
  eq((await state(p)).queue,[...ids.slice(2),ids[1]]);
  await p.key('т','KeyN');await until(async()=>(await state(p)).candidateId===ids[3],'N');
  s=await call(p);
  eq([s.queue.at(-1),s.attempts.length,s.attendance[ids[0]],s.attendance[ids[2]]],[ids[1],0,'absent','today']);
  await p.click('Вернуть предыдущего');
  await until(async()=>(await state(p)).candidateId===ids[2],'возврат');
  await p.key('и','KeyB');await text(p,'Вернуть экран');await p.key('b','KeyB');
  await text(p,'Продолжить вызов');await p.click('Продолжить вызов');
  eq((await call(p)).candidateId,ids[2]);
  await p.key('Escape');await text(p,'При дублировании');
  await p.click('Открыть меню учителя');await p.click('Добавить в очередь');
  await until(async()=>(await state(p)).queue.length===22,'возврат в очередь');
  await p.click('Вызвать следующим');await until(async()=>(await state(p)).queue[0]===roster.students[0].id,'ручной порядок');
  await p.click('Возобновить');s=await call(p);
  await p.goto(url);await text(p,'Восстановление проверочной');
  await p.click('Продолжить вызов');eq((await call(p)).candidateId,s.candidateId);
  const other=await chrome.tab(context);
  await other.goto(url);await text(other,'открыта в другой вкладке');await other.close();
  await refuseOnce(p,'issue');
  await p.key('Enter');await text(p,'Не удалось сохранить');
  eq((await state(p)).usedTicketIds,[]);
  eq(await p.eval(()=>!!document.querySelector('.ticket-body')),false);
  await p.key('Enter');await p.click('Повторить сохранение');await visible(p,'.ticket-number');
  eq((await state(p)).currentAttemptId,await p.eval(()=>window.failedSession.currentAttemptId));
  await p.key('Enter');await p.key('Enter','Enter',0,true);await p.key('2','Digit2');
  await p.key('a','KeyA');await p.key('n','KeyN');await p.key('d','KeyD');await p.key('Backspace');
  s=await state(p);eq([s.attempts.length,s.results.length,s.currentStudentId],[1,0,roster.students[0].id]);
  await shot('ticket-1024');
  await p.size(1366,768);await shot('ticket-1366');
  await p.key('к','KeyR');await until(async()=>(await state(p)).attempts.length===2,'первая замена');
  await p.key('r','KeyR');await until(async()=>(await state(p)).attempts.length===3,'вторая замена');
  await p.key('s','KeyS');await call(p);
  await p.key('Enter','NumpadEnter');await visible(p,'.ticket-number');await wait(450);
  await refuseOnce(p,'grade');await p.key('4','Numpad4');await text(p,'Не удалось сохранить');
  eq((await state(p)).results.length,0);await p.click('Повторить сохранение');
  eq((await call(p)).results.length,1);
  await p.key('z','KeyZ',2);await text(p,'Исправление результата');
  await p.click('К предупреждению');await p.click('Открыть меню учителя');await p.click('Поставить 5');
  await call(p);
  for(let i=0;i<4;i++)await mark(p,i===3);
  s=await state(p);eq([s.state,s.queue.length,countSegment(s),s.attempts.length],['stopped',17,5,8]);
  await shot('stop');await p.goto(url);await text(p,'План выполнен');
  await p.click('Продолжить');await p.click('Изменить план');await p.value('#plan-target',1);await p.click('Начать опрос');
  await call(p);await mark(p,true);
  await p.click('Сохранить и закончить урок');await text(p,'Проверочная сохранена');
  await p.goto(base+'assessment.html');await text(p,'Продолжить проверочную');
  for (const [w,h] of [[1366,768],[1024,768],[360,640]]) {
    await p.size(w,h,w<500);
    assert.ok(await fit(p));
    assert.ok(await p.eval(()=>{
      const row=document.querySelector('.resume-item');
      const info=row.firstElementChild.getBoundingClientRect(),action=row.querySelector('a').getBoundingClientRect();
      return innerWidth<=700 ? action.top-info.bottom>=16&&action.width===info.width :
        action.left-info.right>=32&&row.getBoundingClientRect().right-action.right<=8&&
        Math.abs(action.top+action.height/2-info.top-info.height/2)<1;
    }),'размещение кнопки продолжения '+w);
    if(w!==1024) await shot('resume-'+w);
  }
  await p.size(1366,768);
  await p.click('Продолжить проверочную');await text(p,'Следующий урок');
  eq(await p.eval(()=>location.href),url);
  await p.click('Следующий урок');await p.click('Изменить план');await p.value('#plan-target',5);await p.click('Начать опрос');
  for(let i=0;i<5;i++){await call(p);await mark(p,i===4);}
  s=await state(p);eq([s.results.filter(r=>!r.supersededAt).length,countSegment(s),new Set(s.usedTicketIds).size],[11,5,14]);
  await p.click('Завершить проверочную');
  await p.eval(()=>document.querySelector('dialog.close-work .danger').click());
  await text(p,'Проверочная завершена');await p.click('Открыть ведомость');
  await text(p,'Сводка работы');
  const totals=await p.eval(()=>Object.fromEntries([...document.querySelectorAll('.work-summary dt')].map(label=>[label.textContent,label.nextElementSibling.textContent])));
  eq(totals['За последнюю часть опроса'],'5 из 5');eq(totals['С отметкой'],'11 из 22');
  await text(p,'Не опрошен');await shot('results',true);
  await verifyJournal(p,dir);
  console.log('PASS A/S/D, Backspace, N, кнопки на 360 и 1024, продолжение той же проверочной на 360/1024/1366');
  console.log('PASS T01–T07 T09 T11 T16 T17: офлайн 8Г, русская и английская раскладки, сбои Enter и отметки, блокировка второй вкладки, 11 учеников, 14 уникальных выдач');
  await p.eval(async()=>{
    const {openStorage,getOne,saveClass}=await import('./js/storage.js');
    const db=await openStorage(),r=await getOne(db,'classes','class-4');
    r.students.shift();await saveClass(db,r,r.revision);db.close();
  });
  await p.goto(base+'assessment.html');await p.click('Повторить настройки');
  await text(p,'В очереди 21 · План 5');
  eq(await p.eval(async()=>[document.querySelector('input[type=date]').value===(await import('./js/ui.js')).today(),
    document.querySelector('input[maxlength="160"]').value,document.querySelector('select:has(option[value=number])').value,
    document.querySelector('[data-bank-control=version]').value,document.querySelectorAll('[data-student]:checked').length]),
  [true,bank.topics.join(', '),'number',bank.key,21]);
  await p.eval(async()=>{
    const {openStorage,readAll}=await import('./js/storage.js');
    const {loadBanks}=await import('./js/bank.js');
    const {setupPage}=await import('./js/setup-ui.js');
    const db=await openStorage(),data=await readAll(db);
    document.querySelector('#app').replaceChildren(...setupPage(db,data,(await loadBanks()).filter(b=>b.id!=='ru-8-oge-9')));
    db.close();
  });
  await p.click('Повторить настройки');await text(p,'недоступен. Выберите банк');
  assert.ok(await p.eval(()=>document.querySelector('.setup-review .primary').disabled));
  eq(p.issues,[]);await p.close();
  console.log('PASS T19: новый состав, дата и безопасный режим имени, недоступная версия блокирует повтор');
}

export async function lessonBrowser(chrome,base,dir) {
  await mobileChange(chrome,base,dir);
  await safeDay(chrome,base,dir);
  await restorePhases(chrome,base);
  await boundaries(chrome,base,dir);
  await dashboard(chrome,base,dir);
  for (const auto of [false,true]) await five(chrome,base,auto);
}

async function five(chrome,base,auto) {
  const p=await chrome.tab(await chrome.context());
  await p.size(1024,768);await setup(p,base);
  await p.click('5 учеников');
  if(auto)await p.click('Сразу открыть билет');
  const url=await begin(p);
  const latencies=[];
  for(let i=0;i<5;i++){
    if (!auto){
      await call(p);
      if (i===1) {
        await p.click('Заблокировать');await visible(p,'#unlock-pin');await unlockFixture(p);
        await p.click('Продолжить вызов');await call(p);
      }
      if (i%2)await p.click('Открыть билет');
      else await p.key('Enter');
    }
    await visible(p,'.ticket-number');await wait(460);
    const start=performance.now();
    await p.key('4','Digit4');
    await until(()=>p.eval((i,auto)=>i===4?document.body.innerText.includes('План выполнен'):
      auto?document.querySelector('.projector-meta')?.textContent.includes('Опрошено '+(i+1)+' из'):
      !!document.querySelector('.call-screen'),i,auto),'следующий экран');
    latencies.push(Math.round(performance.now()-start));
  }
  const saved=await state(p);
  eq([saved.results.length,saved.usedTicketIds.length,saved.queue.length,saved.stop],[5,5,17,'plan']);
  await p.key('я','KeyZ',2);await text(p,'Исправление результата');
  await p.click('К предупреждению');await p.click('Открыть меню учителя');
  await p.click('Сохранить и закончить урок');await text(p,'Проверочная сохранена');
  await p.goto(url);await text(p,'Исправление результата');await p.click('К предупреждению');
  await p.click('Открыть меню учителя');await p.click('Поставить 5');await text(p,'План выполнен');
  const fixed=await state(p);eq(fixed.queue,saved.queue);eq(fixed.usedTicketIds,saved.usedTicketIds);
  eq(p.issues,[]);await p.close();
  console.log('PASS T06 T09 T11: 5/22, исправление на остановке, '+(auto?'авто':'вызов')+', от команды до обнаружения DOM, мс',latencies);
}
async function boundaries(chrome,base,dir) {
  const p=await chrome.tab(await chrome.context());
  await p.size(1024,768);await setup(p,base,2);
  await p.click('7 мин');await p.value('#plan-minutes',1);
  const url=await begin(p);const s=await call(p);
  await text(p,'На полный билет нужно 01:10');
  await p.screenshot(join(dir,'66-time.png'));
  await p.eval(()=>{
    const now=performance.now.bind(performance);
    window.jump=0;
    performance.now=()=>now()+window.jump;
    window.jump+=60000;
    document.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true}));
    document.dispatchEvent(new KeyboardEvent('keyup',{key:'Enter',code:'Enter',bubbles:true}));
  });
  await text(p,'Время опроса закончилось');
  eq((await state(p)).candidateId,s.candidateId);
  eq((await state(p)).attempts,[]);
  await p.click('Продолжить');await p.click('Изменить план');await p.value('#plan-minutes',1);
  await text(p,'времени может не хватить');await p.value('#plan-minutes',5);
  await text(p,'Запас по регламенту — 2 мин 20 с');await p.click('Начать опрос');await call(p);
  await p.eval(()=>document.querySelector('button[aria-keyshortcuts="S"]').focus());
  await p.key('Enter');await until(async()=>(await state(p)).candidateId!==s.candidateId,'Enter по кнопке');
  await wait(440);await p.click('Отложить');await text(p,'Все вызовы отложены');
  await p.click('Вернуться к отложенным');await call(p);
  await p.click('Не сегодня');await until(async()=>(await state(p)).queue.length===1,'остался один');
  await wait(440);await p.key('n','KeyN');await text(p,'Нет доступных вызовов');
  await p.key('Backspace');eq((await call(p)).queue.length,1);
  await p.key('d','KeyD');await text(p,'Нет доступных вызовов');
  await p.click('Сохранить и закончить урок');await text(p,'Проверочная сохранена');
  eq((await state(p)).attempts.length,0);
  await p.goto(url);await p.click('Следующий урок');
  await p.eval(()=>document.querySelector('dialog input[type=checkbox]').click());
  await p.click('Изменить план');await p.value('#plan-minutes',5);await p.click('Начать опрос');
  eq((await call(p)).queue.length,2);
  for(const [w,h] of [[360,640],[390,844],[1024,768],[1366,768]]){
    await p.size(w,h,w<500);
    assert.ok(await fit(p));
    assert.ok(await p.eval(()=>[...document.querySelectorAll('button')].every(b=>b.getBoundingClientRect().right<=innerWidth)));
    if(w<500)await p.screenshot(join(dir,'63-lesson-call-'+w+'.png'));
  }
  await p.key('а','KeyF');await until(()=>p.eval(()=>!!document.fullscreenElement),'полный экран');
  await p.eval(()=>document.exitFullscreen());await text(p,'При дублировании');
  await p.click('Назад');await p.click('Продолжить вызов');await call(p);
  await issue(p);
  await p.eval(()=>{const now=performance.now.bind(performance);performance.now=()=>now()+305000;});
  await text(p,'Завершите ответ');await text(p,'Время истекло');
  await until(async()=>(await state(p)).segments.at(-1).spent>=305000,'общее время после нуля');
  await p.key('4','Digit4');await text(p,'Время опроса закончилось');
  await until(async()=>(await state(p)).state==='stopped','остановка после оценки');
  const ended=await state(p);
  eq([ended.attempts.length,ended.results.length,ended.queue.length],[1,1,1]);
  eq(p.issues,[]);await p.close();
  console.log('PASS T08 T09 T10 T22: Enter на границе, фокус, круг S, все N, сохранение без выдач, явный возврат, fullscreen, истечение во время ответа');
}

async function restorePhases(chrome,base) {
  const source=await chrome.tab(await chrome.context());
  await setup(source,base,6);await source.click('5 учеников');
  await source.value('#plan-target',1);
  await begin(source);await call(source);
  for (const phase of ['calling','active','stopped']) {
    if(phase==='active') await issue(source);
    if(phase==='stopped') {await source.key('4','Digit4');await text(source,'План выполнен');}
    const original=await state(source);
    const file=await source.eval(async()=>{
      const {openStorage,readAll}=await import('./js/storage.js');
      const {backup}=await import('./js/results.js');
      const db=await openStorage(),data=await readAll(db);db.close();
      return JSON.stringify(await backup(data,'oralis-session'));
    });
    const p=await chrome.tab(await chrome.context());await p.goto(base);
    assert.ok(await p.eval(async file=>{
      const {openStorage,readAll,importStorage}=await import('./js/storage.js');
      const {parseBackup}=await import('./js/results.js');
      const db=await openStorage();
      try {
        const good=await parseBackup(file);
        const bad=structuredClone(good);
        bad.sessions[0].queue.push('чужой');
        try {await importStorage(db,bad,'merge');return false;} catch {}
        if((await readAll(db)).sessions.length) return false;
        await importStorage(db,good,'merge');return true;
      } finally {db.close();}
    },file));
    const copy=await state(p);
    eq(copy.state,phase);eq(copy.queue,original.queue);eq(copy.results,original.results);
    eq(copy.usedTicketIds,original.usedTicketIds);
    await p.goto(base+'assessment.html?id='+copy.id);
    if(phase==='stopped')await text(p,'План выполнен');
    else {
      await text(p,'Восстановление проверочной');
      await p.click(phase==='calling'?'Продолжить вызов':'Продолжить ответ');
      await visible(p,phase==='calling'?'.call-screen':'.ticket-number');
      const restored=await state(p);
      eq(restored.candidateId,original.candidateId);eq(restored.currentAttemptId,original.currentAttemptId);
      eq(restored.usedTicketIds,original.usedTicketIds);
    }
    eq(p.issues,[]);await p.close();
  }
  await source.close();
  console.log('PASS T15: три изолированных импорта, проверка до записи, восстановление вызова, открытого ответа и остановки');
}

async function safeDay(chrome,base,dir) {
  const p=await chrome.tab(await chrome.context());
  const shot=(name)=>p.screenshot(join(dir,'64-'+name+'.png'));
  await p.size(1366,768);await setup(p,base,29);
  await p.call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  await p.click('5 учеников');await p.value('#plan-target',1);await p.click('7 мин');
  await p.eval(async students=>{
    const {openStorage,getOne,saveClass}=await import('./js/storage.js');
    const db=await openStorage(),r=await getOne(db,'classes','class-0');
    r.students=students.map(x=>({...x,active:true,fullName:x.displayName,displayName:''}));
    await saveClass(db,r,r.revision);db.close();
  },JSON.parse(await readFile('tests/fixtures/demo_classes.json')).classes[0].students);
  const url=await begin(p);
  await call(p);await mark(p,true);
  await p.click('Продолжить');await text(p,'1 ученик · 7 мин');
  eq(await p.eval(()=>['target','minutes'].map(k=>document.querySelector('#plan-'+k).valueAsNumber)),[1,7]);
  await shot('repeat');await p.click('Начать опрос');await call(p);
  await p.key('я','KeyZ',2);await wait(100);
  const protectedState=await call(p);
  eq([protectedState.correction,protectedState.results[0].supersededAt],[null,null]);
  await mark(p,true);
  await p.key('z','KeyZ',2);await text(p,'Исправление результата');
  assert.ok(!await p.eval(()=>document.body.innerText.includes('Прежняя отметка')));
  await p.click('К предупреждению');await p.click('Открыть меню учителя');
  assert.ok(await p.eval(()=>[...document.querySelectorAll('button')].some(b=>b.textContent==='Завершить с текущими результатами'&&b.disabled)));
  await shot('correction');
  await p.click('Сохранить и закончить урок');await text(p,'Сохранено незавершённое исправление');
  const broken=await state(p);
  await p.goto(url);await p.click('К предупреждению');await p.click('Открыть меню учителя');
  await p.click('Вернуть прежнюю отметку');await text(p,'План выполнен');
  const restored=await state(p);
  eq(restored.results.filter(r=>r.supersededAt===null).map(r=>r.grade),[4,4]);
  eq(restored.usedTicketIds,broken.usedTicketIds);
  await p.click('Сохранить и закончить урок');await text(p,'Проверочная сохранена');
  await p.goto(base+'assessment.html');
  eq(await p.eval(()=>document.querySelector('.quick-start a').href),url);
  await p.eval(()=>[...document.querySelectorAll('[data-student]')].slice(0,2).forEach(el=>el.click()));
  await p.click('Повторить настройки');await text(p,'В очереди 27 · План 1');
  eq(await p.eval(()=>document.querySelectorAll('[data-student]:checked').length),27);
  await p.click('Отметить всех');eq(await p.eval(()=>document.querySelectorAll('[data-student]:checked').length),29);
  const mode='select:has(option[value=full])';
  await p.value(mode,'full');await p.value('select:has(option[value="class-4"])','class-0');
  eq(await p.eval(q=>document.querySelector(q).value,mode),'number');
  await text(p,'Банк для 8 класса');await p.eval(()=>scrollTo(0,0));await shot('switch');await begin(p);await visible(p,'.call-screen');
  assert.match(await p.eval(()=>document.querySelector('.call-screen h1').textContent),/^Ученик № /);
  // Сымитировать завершение из 1.2.0, затем загрузить как копию в отдельном профиле.
  const id=broken.currentStudentId;
  Object.assign(broken,{correction:null,currentStudentId:null,state:'completed',endedAt:broken.updatedAt});
  broken.queue.unshift(id);broken.attendance[id]='waiting';
  broken.events.push({id:'old-end',sessionId:broken.id,type:'completed',timestamp:broken.endedAt});
  checkSession(broken,bank);
  const q=await chrome.tab(await chrome.context());await q.goto(base);
  await q.eval(async(s,bank)=>{
    const {openStorage,importStorage}=await import('./js/storage.js');
    const {backup,parseBackup}=await import('./js/results.js');
    const db=await openStorage();
    await importStorage(db,await parseBackup(JSON.stringify(await backup({sessions:[s],banks:[bank],classes:[]}))),'merge');
    db.close();
  },broken,bank);
  await q.goto(base+'history.html?id='+broken.id);
  await q.click('Восстановить');await q.click('Отмена');eq((await state(q)).results.length,2);
  await q.click('Восстановить');await q.screenshot(join(dir,'64-legacy.png'));
  await q.click('Восстановить отметку');await text(q,'Отметка восстановлена.');
  eq((await state(q)).results.filter(r=>r.supersededAt===null).length,2);
  eq(q.issues,[]);eq(p.issues,[]);await q.close();await p.close();
  console.log('PASS W01–W04: граница отмены, сохранение правки, возврат оценки и восстановление 1.2.0, посещаемость, режим имени');
}

async function verifyJournal(p,dir) {
  const rows=()=>p.eval(()=>document.querySelectorAll('[data-result-row]').length);
  await p.value('#grade-period','today');eq(await rows(),11);
  await p.value('#grade-period','date');await p.value('#grade-date','2001-01-01');eq(await rows(),0);
  await p.value('#grade-period','graded');eq(await rows(),11);
  await p.value('#grade-period','latest');eq(await rows(),5);
  const expected=await p.eval(()=>[...document.querySelectorAll('td.grade')].map(n=>Number(n.textContent)));
  await p.eval(()=>{
    window.fileMap={};
    const create=URL.createObjectURL.bind(URL);
    URL.createObjectURL=blob=>{window.fileMap[blob.type.split(';')[0]]=blob;return create(blob);};
    HTMLAnchorElement.prototype.click=function(){if(!this.download)throw new Error('unexpected link');};
  });
  for(const type of ['XLSX','CSV','JSON'])await p.click(type);
  await until(()=>p.eval(()=>Object.keys(window.fileMap).length===3),'выгрузка ведомости');
  const exported=await p.eval(async()=>{
    const {readWorkbook,workbookRows,xlsx}=await import('./js/workbook.js');
    const {parseBackup}=await import('./js/results.js');
    const api=await xlsx();
    const book=readWorkbook(api,await Object.values(window.fileMap).find(b=>b.type.includes('spreadsheet')).arrayBuffer());
    const data=workbookRows(api,book,'Ведомость');
    const csv=await window.fileMap['text/csv'].text();
    const saved=(await parseBackup(await window.fileMap['application/json'].text())).sessions[0];
    return [book.SheetNames,data.slice(1).map(r=>r[1]),data.slice(1).map(r=>r[8]),
      csv.trim().split('\r\n').length-1,csv.includes('Дата ответа'),saved.results.filter(r=>r.supersededAt===null).length];
  });
  eq(exported,[['Ведомость'],expected,[3,3,3,3,3],5,true,11]);
  await p.size(780,820);eq(await rows(),5);
  eq(await p.eval(()=>[...document.querySelectorAll('th')].filter(t=>t.offsetWidth).map(t=>t.textContent)),['Отметка','ФИ','Подробности']);
  for (const w of [780,360]) {
    await p.size(w,820,w===360);assert.ok(await fit(p));
    await p.eval(()=>document.querySelector('.card.sheet').scrollIntoView());
    await p.screenshot(join(dir,'65-journal-'+w+'.png'));
  }
  await p.size(1366,768);
  console.log('PASS W06–W07: 11 оценок, 5 за последний отрезок, фильтры, экспорт XLSX/CSV выборки и полный JSON');
}

async function mobileChange(chrome,base,dir) {
  const p=await chrome.tab(await chrome.context());
  await p.size(390,844,true);await p.goto(base+'keys.html');
  await until(()=>p.eval(()=>!!navigator.serviceWorker.controller),'SW ключей');
  await p.call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  await p.goto(base+'keys.html');
  await p.eval(()=>document.querySelector('.bank-disclosure').open=true);
  const topic='[data-bank-control=topic]';
  await p.value(topic,'ОГЭ № 2. Грамматические основы');
  await p.value('#ticket-lookup','012');await text(p,'Билет 012');
  await p.value(topic,bank.topics[0]);
  eq(await p.eval(()=>[document.activeElement.id,document.querySelector('#ticket-lookup').value,!!document.querySelector('.key-card')]),
    ['ticket-lookup','',false]);
  await p.eval(()=>{document.querySelector('.bank-disclosure').open=false;scrollTo(0,0);});
  await p.screenshot(join(dir,'66-keys.png'));
  await p.value('#ticket-lookup','012');await p.click('Подробно');await text(p,'Билет 012');
  await p.click('Кратко');await text(p,'Билет 012');
  eq(p.issues,[]);await p.close();
  console.log('PASS W09: смена банка офлайн очищает поиск и возвращает фокус, краткие и подробные ключи сохраняют номер');
}
