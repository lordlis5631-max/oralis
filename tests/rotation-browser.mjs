import assert from 'node:assert/strict';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {until} from './chromium.mjs';
import {parseBackup} from '../js/results.js';

const eq=assert.deepEqual;
const text=(p,t)=>until(()=>p.eval(t=>document.body.innerText.includes(t),t),t);
const disabled=p=>p.eval(()=>document.querySelector('.setup-review .primary').disabled);
const read=p=>p.eval(async()=>{
  const {openStorage,readAll}=await import('./js/storage.js');
  const db=await openStorage();
  try{return await readAll(db);}finally{db.close();}
});
const press=(p,q)=>p.eval(q=>document.querySelector(q).click(),q);
const preset=i=>'[data-preset-today="test-'+i+'"]';
const check=i=>'[data-student="test-'+i+'"]';
const mode=p=>p.eval(()=>document.querySelector('.rotation [aria-pressed=true]').dataset.mode);
const disconnected={offline:true,latency:0,downloadThroughput:0,uploadThroughput:0};
const selector='select:has(option[value="class-2"])';

async function seed(p,base) {
  await p.goto(base);
  await until(()=>p.eval(()=>!!navigator.serviceWorker.controller),'готовность офлайн');
  await p.eval(async()=>{
    const {openStorage,getOne,saveClass,saveSession,localSet}=await import('./js/storage.js');
    const {createSession,transition}=await import('./js/session.js');
    const {loadBanks}=await import('./js/bank.js');
    const bank=(await loadBanks()).find(b=>b.id==='ru-8-oge-2');
    const db=await openStorage();
    const old=await getOne(db,'classes','class-2');
    const students=Array.from({length:30},(_,i)=>({id:'test-'+i,fullName:i===3?'Тестовая Длинная-Двойная Фамилия':
      'Ученик '+(i===2?2:i+1),displayName:'',active:true}));
    const roster=await saveClass(db,{...old,students},old.revision);
    let s=createSession(roster,bank,{date:'2024-01-10',title:'ОГЭ № 2 · Первый опрос',topics:bank.topics,
      present:students.map(x=>x.id),settings:{nameMode:'number',reading:10,answer:60,delivery:'call',target:5}},()=>.99,
      new Date('2024-01-10T09:00:00').getTime());
    function step(type){s=transition(s,{type,grade:4},bank,{now:s.updatedAt+1000,elapsed:100,rng:()=>.5});}
    step('begin');
    for(let i=0;i<5;i++){step('open');step('grade');}
    step('completed');
    await saveSession(db,s,undefined,bank,roster.revision);
    localSet('class',roster.id);
    db.close();
  });
}
export async function rotationBrowser(chrome,base,dir) {
  const context=await chrome.context(),p=await chrome.tab(context);
  const url=base+'assessment.html';
  let sessionId;
  const saved=async page=>(await read(page)).sessions.find(s=>s.id===sessionId);
  const shot=name=>p.screenshot(join(dir,'67-'+name+'.png'));
  await p.size(1366,768);
  await seed(p,base);
  await p.call('Network.emulateNetworkConditions',disconnected);
  await p.goto(url);
  eq(await mode(p),'random');
  await p.click('Равномерно');
  await p.value('#rotation-since','2099-01-01');eq(await disabled(p),true);
  await p.value('#rotation-since','');eq(await disabled(p),true);
  await p.value('#rotation-since','2024-01-11');await text(p,'Без оценки по предмету 30 из 30');
  await p.value('#rotation-since','2024-01-10');await text(p,'Без оценки по предмету 25 из 30');
  await press(p,preset(0));await press(p,check(0));
  eq(await p.eval(q=>document.querySelector(q).disabled,preset(0)),true);
  await press(p,check(0));eq(await p.eval(q=>document.querySelector(q).getAttribute('aria-pressed'),preset(0)),'false');
  await p.click('Снять отметки');await press(p,check(0));await press(p,preset(0));
  eq(await disabled(p),true);await text(p,'Верните хотя бы одного');
  await p.click('Отметить всех');await press(p,preset(0));
  await press(p,check(6));await press(p,preset(7));
  await p.click('Повторить настройки');
  eq(await mode(p),'balanced');
  await text(p,'В очереди 28 · План 5');await text(p,'Без оценки по банку 24 из 29');
  await p.value('#plan-target',29);eq(await disabled(p),true);
  await p.value('#plan-target',5);
  await p.eval(()=>{for(const id of [1,2])document.querySelector('[data-bank-control=topic-'+id+']').click();});
  await text(p,'Без оценки по банку 29 из 29');
  assert.ok(!await p.eval(()=>/undefined|NaN/.test(document.body.innerText)));
  await p.value('#plan-target',1);
  for(const [w,h] of [[1366,768],[1024,768],[390,844],[360,640],[320,640]]){
    await p.size(w,h,w<500);
    await p.eval(()=>{document.activeElement.blur();scrollTo(0,0);});
    assert.ok(await p.eval(()=>document.documentElement.scrollWidth<=innerWidth&&
      [...document.querySelectorAll('.attendance-list,.rotation,.rotation-fields')].every(x=>x.scrollWidth<=x.clientWidth+1)),'ширина '+w);
    if(w===1366||w===390)await shot('plan-'+w);
    await p.eval(()=>{
      document.querySelector('[data-preset-today="test-7"]').scrollIntoView({block:'center'});
      document.querySelector('.attendance-list').parentElement.scrollIntoView({block:'start'});
    });
    if(w===1024||w===360)await shot('attendance-'+w);
  }
  await p.size(1366,768);
  await p.click('Начать проверочную');await text(p,'Вызвать первого ученика');
  const target=await p.eval(()=>location.href);
  sessionId=new URL(target).searchParams.get('id');
  const draft=await saved(p);
  eq(draft.queue.length,28);
  eq(draft.attendance['test-7'],'today');eq(draft.attendance['test-6'],'absent');
  eq(draft.queue.slice(-5).sort(),['test-0','test-1','test-2','test-3','test-4']);
  eq(draft.settings.distribution,{mode:'balanced',since:'2024-01-10'});
  eq(draft.usedTicketIds.length,0);
  await p.click('Вызвать первого ученика');await text(p,'Открыть билет');
  assert.ok(!await p.eval(()=>/Без оценки по предмету|Равномерно|Учитывать с|Длинная/.test(document.body.innerText)));
  eq((await saved(p)).queue,draft.queue);
  await p.key('Enter');await text(p,'Билет ');await wait(480);await p.key('4','Digit4');
  await text(p,'План выполнен');await p.click('Сохранить незавершённой');await text(p,'Проверочная сохранена');
  const work=await saved(p);eq(work.queue,draft.queue.slice(1));
  await p.goto(url);eq(await mode(p),'balanced');eq(await p.eval(()=>document.querySelector('#rotation-since').value),'2024-01-10');
  await text(p,'Без оценки по предмету 24 из 30');await text(p,'В очереди 30');
  await p.value(selector,'class-1');eq(await mode(p),'random');
  await p.value(selector,'class-2');eq(await mode(p),'balanced');
  eq(await p.eval(()=>document.querySelectorAll('[data-preset-today][aria-pressed=true]').length),0);
  await p.goto(target);await text(p,'Новый отрезок');await p.click('Новый отрезок');
  await text(p,'Вернуть пропущенных «Не сегодня» (1)');
  await press(p,'dialog input[type=checkbox]');await p.click('Начать отрезок');await text(p,'Открыть билет');
  eq((await saved(p)).queue,[...work.queue,'test-7']);
  await p.click('Управление');await text(p,'Открыть меню учителя');await p.click('Открыть меню учителя');
  await p.click('Сохранить и закончить урок');await text(p,'Проверочная сохранена');
  const packet=await p.eval(async()=>{
    const {openStorage,readAll}=await import('./js/storage.js');
    const {backup}=await import('./js/results.js');
    const db=await openStorage();
    try{return JSON.stringify(await backup(await readAll(db)));}finally{db.close();}
  });
  const parsed=await parseBackup(packet);
  eq(parsed.sessions,(await read(p)).sessions);
  const q=await chrome.tab(await chrome.context());await q.goto(base);
  await q.eval(async text=>{
    const {openStorage,importStorage,readAll}=await import('./js/storage.js');
    const {parseBackup}=await import('./js/results.js');
    const db=await openStorage();
    await importStorage(db,await parseBackup(text),'restore',await readAll(db));
    db.close();
  },packet);
  eq((await read(q)).sessions,parsed.sessions);
  eq((await read(q)).classes,parsed.classes);
  await q.goto(target);await text(q,'Продолжить текущий отрезок');
  await q.click('Продолжить текущий отрезок');await text(q,'Открыть билет');
  eq((await saved(q)).queue,(await saved(p)).queue);
  eq(p.issues,[]);eq(q.issues,[]);await q.close();
  console.log('PASS Q09: период, смена банка, настройки класса, 28 в очереди, защита проектора, условие возврата и восстановление JSON офлайн');
  await p.goto(url);
  const other=await chrome.tab(context);await other.goto(base);
  await other.eval(async()=>{
    const {openStorage,readAll,deleteSession}=await import('./js/storage.js');
    const db=await openStorage();
    const s=(await readAll(db)).sessions.find(s=>s.state==='completed');
    await deleteSession(db,s.id,s.revision);db.close();
  });
  await other.close();
  await p.click('Начать проверочную');await text(p,'История изменилась');
  eq((await read(p)).sessions.length,1);
  await p.goto(url);await text(p,'Без оценки по предмету 29 из 30');
  await p.click('Случайно');await p.click('Сразу открыть билет');await press(p,preset(3));
  await p.click('Начать проверочную');await text(p,'Вызвать первого ученика');
  sessionId=await p.eval(()=>new URL(location.href).searchParams.get('id'));
  await p.click('Вызвать первого ученика');await text(p,'Билет ');
  const auto=await saved(p);
  eq(auto.settings.distribution.mode,'random');eq(auto.attendance['test-3'],'today');
  eq(auto.usedTicketIds.length,1);assert.notEqual(auto.currentStudentId,'test-3');
  eq((await read(p)).classes.find(c=>c.id==='class-2').distribution.mode,'random');
  eq(p.issues,[]);await p.close();
  console.log('PASS Q10: защита от устаревшей истории, переход на случайную очередь и автовыдача с предварительным пропуском');
}
