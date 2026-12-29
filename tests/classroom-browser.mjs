import assert from 'node:assert/strict';
import {once} from 'node:events';
import {cp,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {siteServer} from '../tools/serve.mjs';
import {until} from './chromium.mjs';

const eq=assert.deepEqual;
const text=(p,t)=>until(()=>p.eval(t=>document.body.innerText.includes(t),t),t);
const state=p=>p.eval(async()=>{
  const {openStorage,readAll}=await import('./js/storage.js');
  const db=await openStorage();
  try {return (await readAll(db,['sessions'])).sessions[0];} finally {db.close();}
});
const fit=p=>p.eval(()=>document.documentElement.scrollWidth<=innerWidth&&
  [...document.querySelectorAll('.student-filter,.list,.update-note')].every(x=>x.scrollWidth<=x.clientWidth+1));
const search='.student-filter input';
const group='.student-filter select';
const count=p=>p.eval(()=>document.querySelectorAll('.list>div:not([hidden])').length);
const shown=p=>p.eval(()=>!!document.querySelector('.update-note:not([hidden])'));
const shot=(p,dir,name)=>p.screenshot(join(dir,'68-'+name+'.png'));
const scroll=p=>p.eval(()=>document.querySelector('.student-filter').parentElement.scrollIntoView({block:'start'}));

async function seed(p,base) {
  await p.goto(base);
  await until(()=>p.eval(()=>!!navigator.serviceWorker.controller),'офлайн');
  await p.eval(async()=>{
    const {openStorage,getOne,saveClass,localSet}=await import('./js/storage.js');
    const db=await openStorage();
    const roster=await getOne(db,'classes','class-0');
    const students=Array.from({length:35},(_,i)=>({number:35-i,id:'s'+(35-i),active:true,
      fullName:i===0||i===18?'Фёдоров Тестовый':'Ученик '+(35-i),
      displayName:i===18?'Тест Ф.':''}));
    await saveClass(db,{...roster,students},roster.revision);
    localSet('class',roster.id);localSet('welcome','seen');
    db.close();
  });
}
async function prepare(p,base,dir) {
  await seed(p,base);
  eq(await shown(p),false);
  await p.goto(base+'classes.html');
  await p.value(search,'Тест Ф.');
  eq(await p.eval(()=>[...document.querySelectorAll('tr:not([hidden]) td.numeric')].map(x=>x.textContent)),['17']);
  eq(await p.eval(()=>document.querySelector('[data-move]').disabled),true);
  await p.value(search,'');
  eq(await p.eval(()=>document.querySelector('[data-move]').disabled),false);
  await p.goto(base+'assessment.html');
  await p.value(search,'федор');
  eq(await count(p),2);
  await text(p,'Фёдоров Тестовый · № 17');
  await text(p,'Фёдоров Тестовый · № 35');
  eq(await p.eval(q=>document.querySelector(q).selectedOptions[0].textContent,group),'Все · 2');
  await p.value(search,'№ 17');
  eq(await count(p),1);
  await p.eval(()=>document.querySelector('.attendance-row:not([hidden]) button').click());
  await p.value(search,'7');
  await p.eval(()=>document.querySelector('.attendance-row:not([hidden]) input').click());
  await p.value(search,'');
  await p.value(group,'absent');eq(await count(p),1);
  await p.value(group,'today');eq(await count(p),1);
  await p.value(group,'waiting');eq(await count(p),33);
  await text(p,'Присутствуют 34 из 35');
  await text(p,'В очереди 33');
  await p.value(search,'№ 17');
  await text(p,'Совпадений нет');
  eq(await p.eval(()=>[...document.querySelectorAll('button')].find(x=>x.innerText==='Снять отметки').disabled),true);
  await p.value(group,'all');
  await p.value(search,'федор');
  await p.click('5 учеников');
  for(const w of [1366,1024,390,360,320]) {
    await p.size(w,w>500?768:740,w<500);
    await scroll(p);assert.ok(await fit(p),'ширина настройки '+w);
    assert.ok(await p.eval(()=>[...document.querySelectorAll('.student-filter input,.student-filter select')].every(x=>
      x.labels[0]?.querySelector('span')?.getClientRects().length&&x.getBoundingClientRect().height>=44)));
    if([1366,360].includes(w))await shot(p,dir,'search-'+w);
  }
  await p.size(1366,768);
  await p.value('select:has([value=class-1])','class-1');
  await p.value('select:has([value=class-1])','class-0');
  eq(await count(p),35);eq(await p.eval(q=>document.querySelector(q).value,search),'');
  await p.eval(()=>{
    document.querySelector('[data-preset-today=s17]').click();
    document.querySelector('[data-student=s7]').click();
  });
  await p.value(group,'today');
  await p.click('Начать проверочную');await text(p,'Вызвать первого ученика');
  const draft=await state(p);
  eq(draft.queue.length,33);
  eq([draft.attendance.s7,draft.attendance.s17],['absent','today']);
  await p.click('Вызвать первого ученика');await text(p,'Открыть билет');await text(p,'Сохранено');
  eq(await p.eval(()=>!!document.querySelector('.student-filter,.update-note')),false);
  await shot(p,dir,'call');
  console.log('PASS U03: поиск в классе и при настройке, 35 учеников, тёзки, пересечение фильтров, смена класса, 33 в очереди при фильтре из одного');
}

async function answer(p,dir) {
  await p.key('Enter');await text(p,'Билет ');await text(p,'Сохранено');
  const original=await state(p);
  await wait(550);await shot(p,dir,'ticket');
  // Задержать только подтверждение транзакции с новой оценкой.
  await p.eval(()=>{
    const proto=IDBObjectStore.prototype,orig=proto.put;
    proto.put=function(data,...params) {
      const req=orig.call(this,data,...params);
      if(this.name==='sessions'&&data.results?.length===1) {
        proto.put=orig;
        const handler=this.transaction.oncomplete;
        this.transaction.oncomplete=()=>setTimeout(handler,850);
      }
      return req;
    };
  });
  await p.key('4','Digit4');await text(p,'Сохранение…');
  eq(await p.eval(()=>!!document.querySelector('.projector')&&!document.querySelector('.grade')),true);
  await shot(p,dir,'saving');
  await p.key('5','Digit5');
  await text(p,'Открыть билет');await text(p,'Сохранено');
  eq((await state(p)).results.map(r=>r.grade),[4]);
  await p.key('Enter');await text(p,'Билет ');await wait(520);
  await p.eval(()=>{
    const proto=IDBObjectStore.prototype,orig=proto.put;
    proto.put=function(data,...args) {
      const req=orig.call(this,data,...args);
      if(this.name==='sessions'&&data.results?.length===2){proto.put=orig;this.transaction.abort();}
      return req;
    };
  });
  await p.key('5','Digit5');await text(p,'Не удалось сохранить данные');
  eq(await p.eval(()=>!!document.querySelector('.save-status,.projector,.call-screen')),false);
  eq((await state(p)).results.length,1);
  await text(p,'Браузер прервал запись');
  await shot(p,dir,'failure');
  await p.click('Повторить сохранение');await text(p,'Открыть билет');await text(p,'Сохранено');
  eq((await state(p)).results.map(r=>r.grade),[4,5]);
  eq((await state(p)).usedTicketIds.length,2);
  console.log('PASS U04: задержка подтверждения, повторный ввод, отказ записи, нейтральная ошибка, повтор без дубликата');
  await p.click('Управление');await text(p,'Открыть меню учителя');
  await p.click('Открыть меню учителя');await text(p,'Посещаемость и очередь');
  await p.value(group,'graded');eq(await count(p),2);
  await p.value(group,'today');eq(await count(p),1);
  await p.value(search,'17');
  for(const w of [1024,360,320]) {
    await p.size(w,768,w<500);await scroll(p);
    assert.ok(await fit(p),'ширина меню '+w);
    if(w!==320)await shot(p,dir,'menu-'+w);
  }
  await p.click('Добавить в очередь');await text(p,'Совпадений нет');
  eq((await state(p)).queue.at(-1),'s17');
  eq(await p.eval(q=>document.querySelector(q).value,search),'17');
  await p.value(group,'waiting');eq(await count(p),1);
  await p.click('Вызвать следующим');
  await until(async()=>(await state(p)).queue[0]==='s17','ручной выбор');
  await p.size(1366,768);await p.click('Возобновить');await text(p,'Ученик № 17');
  await p.key('Enter');await text(p,'Билет ');await text(p,'Сохранено');
  eq((await state(p)).results[0].attemptId,original.currentAttemptId);
  eq(await p.eval(()=>!!document.querySelector('.student-filter,.update-note,.list')),false);
  console.log('PASS U05: меню, статусы, возврат и вызов № 17, состояние фильтра и приватность на проекторе');
}

async function updates(chrome,context,p,base,dir,path) {
  const previous=await state(p);
  const second=await chrome.tab(context);
  await second.goto(base);
  eq(await shown(second),false);
  const sw=await readFile(join(path,'sw.js'),'utf8');
  const script=await readFile(join(path,'js/offline.js'),'utf8');
  // В изолированной копии ожидающий worker всегда на одну правку новее.
  const current=script.match(/appVersion='(\d+\.\d+\.\d+)'/)[1];
  const version=current.replace(/\d+$/,patch=>String(Number(patch)+1));
  await writeFile(join(path,'js/offline.js'),script.replace(/appVersion='[^']+'/,"appVersion='"+version+"'"));
  await writeFile(join(path,'sw.js'),sw.replace(/const RELEASE = "[^"]+"/,'const RELEASE = "future-test"')
    .replace(/const VERSION = "[^"]+"/,'const VERSION = "'+version+'"'));
  await p.eval(async()=>{window.oldController=navigator.serviceWorker.controller;await (await navigator.serviceWorker.getRegistration()).update();});
  await text(second,'Доступно обновление Oralis '+version);
  eq(await shown(p),false);
  eq(await p.eval(()=>window.oldController===navigator.serviceWorker.controller&&!!document.querySelector('.projector')),true);
  const during=await state(p);
  for(const key of ['queue','currentAttemptId','results','usedTicketIds'])eq(during[key],previous[key]);
  for(const w of [1366,360,320]){
    await second.size(w,w===1366?768:740,w<500);
    assert.ok(await fit(second),'ширина оповещения '+w);
    if(w!==320)await shot(second,dir,'update-'+w);
  }
  await second.click('Позже');
  await second.goto(base+'history.html');await wait(350);
  eq(await shown(second),false);
  await p.key('Escape');await text(p,'Открыть меню учителя');await p.click('Открыть меню учителя');
  await p.click('Сохранить и закончить урок');await text(p,'Проверочная сохранена');
  await text(p,'Доступно обновление Oralis '+version);
  const saved=await state(p);
  eq(saved.state,'unfinished');
  eq(saved.currentAttemptId,previous.currentAttemptId);
  await p.goto(base+'history.html?id='+saved.id);
  await text(p,'Доступно обновление Oralis '+version);
  await p.value('input[type=search]','№ 17');
  eq(await p.eval(()=>[...document.querySelectorAll('[data-result-row]')].map(e=>e.dataset.resultRow)),['s17']);
  await p.close();
  eq(await second.eval(async()=>!!(await navigator.serviceWorker.getRegistration()).waiting),true);
  eq(p.issues,[]);eq(second.issues,[]);
  await second.close();
  await wait(400);
  const next=await chrome.tab(context);
  await next.goto(base);
  await text(next,'Oralis '+version);
  eq(await shown(next),false);eq(await state(next),saved);
  await next.call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  await next.goto(base+'assessment.html?id='+saved.id);
  await text(next,'Продолжить ответ');await next.click('Продолжить ответ');await text(next,'Билет ');
  eq((await state(next)).currentAttemptId,previous.currentAttemptId);
  eq(next.issues,[]);
  await next.close();
  console.log('PASS U06: ожидающая сборка во время ответа, две вкладки, «Позже», версия после закрытия, ведомость по № и прежняя попытка без сети');
}
export async function classroomBrowser(chrome,temp,dir) {
  const path=join(temp,'classroom-dist');
  await cp('dist',path,{recursive:true});
  const server=siteServer(()=>path);
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const base='http://127.0.0.1:'+server.address().port+'/oralis/';
  const context=await chrome.context(),p=await chrome.tab(context);
  try {
    await prepare(p,base,dir);
    await answer(p,dir);
    await updates(chrome,context,p,base,dir,path);
  } finally {server.close();server.closeAllConnections();}
}
