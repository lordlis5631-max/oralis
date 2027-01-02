import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {until} from './chromium.mjs';
import {bankFixture} from './literature-fixtures.mjs';
import {checkSession} from '../js/session-validation.js';

const {bank}=await bankFixture('ru-8-oge-9');
const roster=JSON.parse(await readFile('tests/fixtures/demo_classes.json','utf8')).classes[0];
const eq=assert.deepEqual;
const has=(p,q)=>p.eval(q=>!!document.querySelector(q)?.getClientRects().length,q);
const visible=(p,q)=>until(()=>has(p,q),q);
const text=(p,label)=>until(()=>p.eval(label=>document.body.innerText.includes(label),label),label);

async function seed(p,delivery,finished) {
  return p.eval(async(roster,delivery,finished)=>{
    const {openStorage,getOne,saveClass,saveSession,localSet}=await import('./js/storage.js');
    const {loadBanks}=await import('./js/bank.js');
    const {createSession,transition}=await import('./js/session.js');
    const {responseDate}=await import('./js/rotation.js');
    const db=await openStorage(),old=await getOne(db,'classes','class-0');
    const bank=(await loadBanks()).find(b=>b.id==='ru-8-oge-9');
    const students=roster.students.slice(0,30).map((p,i)=>({id:'t'+i,number:i+1,fullName:'Пример '+i,active:true,displayName:''}));
    const group=await saveClass(db,{...old,name:'8А',students},old.revision);
    localSet('welcome','seen');
    const rng=()=>.999,now=Date.now()-(finished?5:2)*76000;
    let s=createSession(group,bank,{date:responseDate(now),title:bank.topics[0],topics:bank.topics,
      present:students.map(p=>p.id),notToday:['t27','t28','t29'],
      settings:{delivery,reading:10,answer:60,nameMode:'number',target:5,minutes:7}},rng,now);
    const act=(type,elapsed=0)=>{s=transition(s,{type,grade:4},bank,{elapsed,now:s.updatedAt+elapsed,rng});};
    act('begin');
    for(let i=0;i<(finished?5:2);i++){
      if(delivery==='call')act('open',2000);
      act('grade',delivery==='call'?74000:76000);
    }
    if(!finished)act('unfinished');
    await saveSession(db,s,undefined,bank);db.close();return s.id;
  },roster,delivery,finished);
}

export async function lessonEndBrowser(chrome,base,dir){
  const p=await chrome.tab(await chrome.context());
  const shot=name=>p.screenshot(join(dir,'78-'+name+'.png'));
  const state=async()=>{
    const s=await p.eval(async()=>{
      const {openStorage,getOne}=await import('./js/storage.js');
      const db=await openStorage();
      try{return await getOne(db,'sessions',new URL(location.href).searchParams.get('id'));}
      finally{db.close();}
    });
    checkSession(s,bank);
    return s;
  };
  const open=async(delivery,stopped)=>{
    await p.size(1366,768);
    const id=await seed(p,delivery,stopped);
    const url=base+'assessment.html?id='+id;
    await p.goto(url);
    return url;
  };
  const fit=async(w,h)=>{
    await p.size(w,h,w<500);
    const sizes=await p.eval(()=>{
      const box=document.querySelector('dialog[open]')??document.querySelector('.lesson-end')??document.querySelector('.neutral');
      const bad=[document.documentElement,box,...box.querySelectorAll('button,.row,dl,dd,dt')].filter(el=>el.scrollWidth>el.clientWidth+1);
      return [bad.map(e=>[e.className,e.clientWidth,e.scrollWidth]),box.querySelector('.primary').getBoundingClientRect().bottom<=innerHeight+1];
    });
    if(sizes[0].length||!sizes[1])await shot('error-'+w);
    eq(sizes,[[],true],w+'×'+h);
  };
  const sizes=[[1366,768],[1024,768],[683,384],[568,320],[390,844],[360,640],[320,568]];
  const save='Сохранить и закончить урок';
  const closed='Проверочная сохранена';
  try{
    await p.goto(base);await until(()=>p.eval(()=>!!navigator.serviceWorker.controller),'SW');
    await p.call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
    const url=await open('auto',false);await p.click('Продолжить ответ');await visible(p,'.projector');
    const original=await state();
    await p.key('l','KeyL',2);eq(await has(p,'.last-indicator'),false);
    await p.key('д','KeyL');await visible(p,'.last-indicator');
    await p.key('д','KeyL',0,true);await shot('last-1366');
    await p.click('Управление');
    eq(await p.eval(()=>document.querySelector('.last-action').getAttribute('aria-pressed')),'true');
    await p.click('Последний ответ');await until(async()=>!await has(p,'.last-indicator'),'снятие L');
    await p.click('Последний ответ');await visible(p,'.last-indicator');
    await shot('controls-1366');await p.click('Управление');
    await p.key(' ','Space');await text(p,'Проверочная приостановлена');
    const paused=await state();await shot('pause-1366');
    await p.click(save);await text(p,closed);const saved=await state();
    eq(saved.currentAttemptId,original.currentAttemptId);eq(saved.attempts,paused.attempts);eq(saved.queue,original.queue);
    await p.goto(url);await p.click('Продолжить ответ');await visible(p,'.last-indicator');
    await wait(480);
    await p.eval(()=>{
      const put=IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put=function(data,...args){
        const req=put.call(this,data,...args);
        if(this.name==='sessions'&&data.results.length===3){
          IDBObjectStore.prototype.put=put;this.transaction.abort();
        }
        return req;
      };
    });
    await p.key('5','Digit5');await visible(p,'.save-failed');
    eq((await state()).results,saved.results);
    await p.click('Повторить сохранение');await text(p,closed);
    const stopped=await state();
    eq(stopped.state,'unfinished');eq(stopped.queue,original.queue);eq(stopped.usedTicketIds,original.usedTicketIds);
    eq(stopped.results.length,3);eq(stopped.results.at(-1).attemptId,original.currentAttemptId);
    eq(await has(p,'.ticket-body'),false);eq(await p.eval(()=>document.body.innerText.includes('Пример')),false);
    await p.key('z','KeyZ',2);await text(p,'Исправление результата');
    await p.click('К предупреждению');await p.click('Открыть меню учителя');await p.click('Поставить 4');await text(p,closed);
    eq((await state()).usedTicketIds,original.usedTicketIds);
    console.log('PASS END06: L/Д, удержание, кнопка и отмена, сохранение, сбой записи, повтор и Ctrl+Z без лишней выдачи');

    for (const delivery of ['call','auto']) {
      const path=await open(delivery,true);await text(p,'План выполнен');
      const before=await state();
      eq(await p.eval(()=>[...document.querySelectorAll('.lesson-totals dd')].map(n=>n.textContent)),['5','5 из 30','22']);
      await text(p,'6 мин 20 с');
      eq(await p.eval(()=>/Пример|Средн|Билет №|Отметка/.test(document.body.innerText)||!!document.querySelector('.ticket-body,.grade,.projector-name')),false);
      if(delivery==='call'){
        for(const [w,h] of sizes){await fit(w,h);if([1366,360,320,568].includes(w))await shot('plan-'+w);}
      }else await text(p,'сразу откроет следующий билет');
      await p.size(1366,768);
      await p.click('Ещё один');
      if(delivery==='call'){await visible(p,'.call-screen');eq((await state()).candidateId,before.queue[0]);await p.key('Enter');}
      await visible(p,'.projector');
      const one=await state();eq(one.currentStudentId,before.queue[0]);eq(one.usedTicketIds.length,6);
      await wait(460);await p.key('5','Digit5');await text(p,'План выполнен');
      eq(await p.eval(()=>[...document.querySelectorAll('.lesson-totals dd')].map(n=>n.textContent)),['6','6 из 30','21']);
      const after=await state();eq(after.queue,before.queue.slice(1));eq(after.usedTicketIds,one.usedTicketIds);
      eq(after.events.filter(e=>e.type==='call').length,delivery==='call'?6:0);
      await p.click('Продолжить');await visible(p,'dialog.next-lesson');
      eq(await p.eval(()=>[document.querySelector('#plan-target').value,document.querySelector('#plan-minutes').value]),['5','7']);
      await p.key('Escape');await p.click('Завершить проверочную');await visible(p,'dialog.close-work');
      await text(p,'Опрошено 6 из 30 · В очереди 21');
      eq(await p.eval(()=>document.activeElement.matches('.danger')),false);
      if(delivery==='call'){
        for(const [w,h] of sizes){await fit(w,h);if([1366,360].includes(w))await shot('confirm-'+w);}
      }
      await p.key('Escape');eq(await state(),after);
      await p.click('Завершить проверочную');
      if(delivery==='call'){
        await p.size(360,640,true);
        await p.click('Сохранить для продолжения');await text(p,closed);eq((await state()).state,'unfinished');
        await p.goto(path);await text(p,'Следующий урок');eq(await has(p,'.end-actions .row:first-child .button:nth-child(3)'),false);
      }else{
        await p.eval(()=>document.querySelector('dialog.close-work .danger').click());
        await text(p,'Проверочная завершена');eq((await state()).state,'completed');
        await p.goto(base+'assessment.html?class=class-0&repeat='+before.id);
        await text(p,'Настройки восстановлены');
        eq(await p.eval(()=>[document.querySelector('#plan-target').value,document.querySelector('#plan-minutes').value]),['5','7']);
      }
    }
    console.log('PASS END07: оба режима, ещё один, суммарные ответы, предыдущий план и таймер, семь размеров офлайн');
    console.log('PASS END08: подтверждение с числами, Esc без изменений, сохранение и явное завершение');

    const path=await open('call',false);
    await p.click('Продолжить с паузы');await visible(p,'.call-screen');
    const first=await state();
    await p.key('д','KeyL');eq(await has(p,'.last-indicator'),false);
    await p.key(' ','Space');await text(p,'Проверочная приостановлена');
    await p.size(360,640,true);await shot('pause-360');await p.click(save);await text(p,closed);
    const second=await state();eq(second.candidateId,first.candidateId);eq(second.attempts,first.attempts);
    await p.goto(path);await p.click('Продолжить с паузы');await visible(p,'.call-screen');
    await p.key('Enter');await visible(p,'.projector');await p.key('l','KeyL');await visible(p,'.last-indicator');
    await p.key(' ','Space');await text(p,'Проверочная приостановлена');
    await p.click('Меню учителя');await p.click('Открыть меню учителя');await p.click('Завершить с текущими результатами');
    await text(p,'Начатый ответ останется без отметки');await p.click('Сохранить для продолжения');await text(p,closed);
    const current=await state();eq(current.state,'unfinished');eq(current.attempts.at(-1).lastAnswer,true);
    await p.goto(path);await p.click('Продолжить ответ');await visible(p,'.last-indicator');
    await wait(480);await p.key('4','Digit4');await text(p,closed);
    eq((await state()).results.at(-1).attemptId,current.currentAttemptId);
    eq((await state()).queue,current.queue);
    eq(p.issues,[]);
    console.log('PASS END09: пауза при вызове и ответе, защита начатого ответа, сохранение и возобновление той же попытки');
  } finally {await p.close();}
}
