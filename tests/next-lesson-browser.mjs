import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {until} from './chromium.mjs';

const eq=assert.deepEqual;
const has=(p,selector)=>p.eval(q=>!!document.querySelector(q)?.getClientRects().length,selector);
const see=(p,q)=>until(()=>has(p,q),q);
const click=(p,q)=>p.eval(q=>{
  const button=document.querySelector(q);
  if(!button?.getClientRects().length||button.disabled)throw Error(q);
  button.focus();button.click();
},q);
async function seed(p){
  const roster=JSON.parse(await readFile('tests/fixtures/demo_classes.json','utf8')).classes[0];
  return p.eval(async roster=>{
    const {openStorage,getOne,saveClass,saveSession,localSet}=await import('./js/storage.js');
    const {loadBanks}=await import('./js/bank.js');
    const {createSession,transition}=await import('./js/session.js');
    const {responseDate}=await import('./js/rotation.js');
    const db=await openStorage(),old=await getOne(db,'classes','class-0');
    const bank=(await loadBanks()).find(b=>b.id==='ru-8-oge-9');
    const students=roster.students.slice(0,30).map((p,i)=>({id:'r'+i,number:i+1,fullName:
      [22,28].includes(i)?'Пример Дарья':i===29?'Звёздная-Синтетическая Александра':p.displayName,
      active:true,displayName:''}));
    const group=await saveClass(db,{...old,students,name:'8А'},old.revision);
    localSet('welcome','seen');
    const ids=[];
    for(const kind of ['normal','pause','answer','empty','short','auto']){
      const now=Date.now()-(kind==='pause'?0:3*86400000)-150000;
      const rng=()=>.999;
      let s=createSession(group,bank,{date:responseDate(now),title:bank.topics[0],topics:bank.topics,
        present:students.slice(0,kind==='empty'?2:28).map(p=>p.id),
        notToday:kind==='empty'?[]:['r22','r24','r26'],
        settings:{reading:10,answer:60,delivery:kind==='auto'?'auto':'call',nameMode:'number',target:kind==='empty'?null:kind==='auto'?1:5,minutes:7}},rng,now);
      const act=(type,args={})=>{s=transition(s,{type,...args},bank,{elapsed:1000,now:s.updatedAt+1000,rng});};
      act('begin');
      if(kind==='auto')act('grade',{grade:5});
      else if(kind==='empty'){
        act('skip',{reason:'absent'});act('skip',{reason:'absent'});
      }else{
        act('pause');act('leave',{studentId:'r27'});act('begin');
        for(let i=0;i<(kind==='normal'?5:1);i++){act('open');act('grade',{grade:4});}
        if(kind==='answer')act('open');
        if(kind==='short')for(const id of s.queue.slice(2))act('leave',{studentId:id});
      }
      act('unfinished');
      await saveSession(db,s,undefined,bank);ids.push(s.id);
    }
    db.close();return ids;
  },roster);
}

export async function nextLessonBrowser(chrome,base,dir){
  const p=await chrome.tab(await chrome.context());
  const shot=name=>p.screenshot(join(dir,'77-'+name+'.png'));
  const dialog='dialog.next-lesson';
  const input=i=>'[data-lesson-student="r'+i+'"]';
  const state=()=>p.eval(async()=>{
    const {openStorage,getOne}=await import('./js/storage.js');
    const db=await openStorage();
    try{return await getOne(db,'sessions',new URL(location.href).searchParams.get('id'));}
    finally{db.close();}
  });
  const close=async()=>{await p.key('Escape');await until(async()=>!await has(p,dialog),'закрытие');};
  const title=()=>p.eval(()=>document.querySelector('.neutral .primary')?.textContent);
  const startDisabled=()=>p.eval(()=>document.querySelector('dialog .primary').disabled);
  async function fit(w,h){
    await p.size(w,h,w<500);
    const errors=await p.eval(()=>{
      const d=document.querySelector('dialog'),button=d.querySelector('.primary').getBoundingClientRect();
      const errors=[document.documentElement,d,...d.querySelectorAll('.lesson-body,.lesson-roster,.plan-controls,.row')]
        .filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>[e.className,e.scrollWidth,e.clientWidth]);
      if(button.bottom>innerHeight||button.top<0||button.height<44)errors.push(button.toJSON());
      return errors;
    });
    if(errors.length)await shot('fit-error');
    eq(errors,[],w+' × '+h);
  }
  try{
    await p.size(1366,768);await p.goto(base);
    await until(()=>p.eval(()=>!!navigator.serviceWorker.controller),'SW');
    const ids=await seed(p);
    const open=i=>p.goto(base+'assessment.html?id='+ids[i]);
    await p.call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
    await open(0);
    const before=await state();eq(before.results.length,5);
    eq(await title(),'Следующий урок');
    await p.click('Следующий урок');await see(p,dialog);
    eq(await p.eval(()=>[document.querySelector('#plan-target').value,document.querySelector('#plan-minutes').value,
      document.querySelector('#lesson-all-today').checked,document.querySelectorAll('[data-lesson-student]').length]),['5','7',false,0]);
    for(const [w,h] of [[1366,768],[1024,768],[683,384],[568,320],[390,844],[360,640],[320,568]]){
      await fit(w,h);
      if([1366,360,320].includes(w))await shot('plan-'+w);
    }
    await click(p,'#lesson-all-today');
    await p.click('Выбрать учеников');
    eq(await p.eval(()=>document.querySelectorAll('[data-lesson-student]:checked').length),before.queue.length+3);
    eq(await has(p,input(0)),false);
    eq(await p.eval(()=>[...document.querySelectorAll('.lesson-roster label')].filter(x=>x.textContent.includes('Пример Дарья')).map(x=>x.innerText.trim())),
      ['Пример Дарья · № 23','Пример Дарья · № 29']);
    for(const i of [24,27,28,5])await click(p,input(i));
    eq(await p.eval(()=>document.querySelector('#lesson-all-today').indeterminate),true);
    for(const [w,h] of [[320,568],[360,640],[1024,768]]){
      await fit(w,h);await p.eval(()=>document.querySelector('.lesson-body').scrollTop=0);
      if(w!==320)await shot('attendance-'+w);
    }
    await p.click('Скрыть список');eq(await p.eval(()=>document.querySelectorAll('[data-lesson-student]').length),0);
    await p.click('Изменить план');await p.value('#plan-target',99);eq(await startDisabled(),true);
    await p.value('#plan-target',4);await p.value('#plan-minutes',121);eq(await startDisabled(),true);
    await p.value('#plan-minutes',6);eq(await startDisabled(),false);
    for(const [w,h] of [[320,568],[1024,768]]){
      await fit(w,h);await shot('edit-'+w);
    }
    await close();eq(await state(),before);
    console.log('PASS NL05: семь размеров, имена скрыты до выбора, тёзки, план, границы полей и отмена без записи');
    await p.click('Следующий урок');await p.click('Выбрать учеников');
    for(const i of [28,27,26,22,5])await click(p,input(i));
    await p.click('Изменить план');await p.value('#plan-target',4);await p.value('#plan-minutes',6);
    await p.eval(()=>{
      const put=IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put=function(data,...args){
        const request=put.call(this,data,...args);
        if(this.name==='sessions'&&data.events.some(e=>e.type==='segment')){
          IDBObjectStore.prototype.put=put;this.transaction.abort();
        }
        return request;
      };
    });
    await p.click('Начать опрос');await see(p,'.save-failed');eq(await state(),before);
    await p.click('Повторить сохранение');await see(p,'.call-screen');
    const next=await state();
    eq(next.results,before.results);eq(next.usedTicketIds,before.usedTicketIds);
    eq(next.queue,[...before.queue.slice(1),'r22','r26','r27','r28']);
    eq([next.candidateId,next.attendance.r5,next.attendance.r24,next.attendance.r29],['r6','absent','today','absent']);
    eq(next.segments.map(x=>[x.target,x.minutes]),[[5,7],[4,6]]);
    eq(next.events.filter(e=>e.type==='segment').length,1);
    eq(await p.eval(()=>document.querySelector('.call-screen h1').innerText),'Ученик № 7');
    eq(await p.eval(()=>!!document.querySelector('dialog,[data-lesson-student]')),false);
    await p.key('Enter');await see(p,'.projector');
    const opened=await state();
    eq(opened.usedTicketIds.length,6);eq(new Set(opened.usedTicketIds).size,6);
    await open(0);await p.click('Продолжить ответ');await see(p,'.projector');
    eq((await state()).currentAttemptId,opened.currentAttemptId);
    async function save(){
      const answering=await has(p,'.projector');
      await p.click('Управление');
      if(answering)await p.click('Меню учителя');
      await until(()=>p.eval(()=>document.body.innerText.includes('Открыть меню учителя')),'вход в меню');
      await p.click('Открыть меню учителя');
      await p.click('Сохранить и закончить урок');
      await until(()=>p.eval(()=>document.body.innerText.includes('Проверочная сохранена')),'сохранение');
    }
    // При уходе с урока во время ответа не запускаем второй опрос.
    await save();
    console.log('PASS NL06: отмена транзакции, повтор, новый состав и план записаны один раз, шестой билет и восстановление офлайн');
    await open(1);
    const paused=await state();eq(await title(),'Продолжить с паузы');
    await p.click('Продолжить с паузы');await see(p,'.call-screen');
    const resumed=await state();eq(resumed.segments.length,1);eq(resumed.queue,paused.queue);
    eq(resumed.candidateId,paused.candidateId);eq(resumed.usedTicketIds,paused.usedTicketIds);
    await save();
    await open(2);const answer=await state();
    eq(await title(),'Продолжить ответ');eq(await p.eval(()=>document.body.innerText.includes('Следующий урок')),false);
    await p.click('Продолжить ответ');await see(p,'.projector');
    eq((await state()).currentAttemptId,answer.currentAttemptId);await save();
    await open(3);await p.click('Следующий урок');eq(await startDisabled(),true);
    await p.click('Выбрать учеников');await click(p,input(4));eq(await startDisabled(),false);
    await p.click('Начать опрос');await see(p,'.call-screen');eq((await state()).queue,['r4']);await save();
    await open(4);await p.key('Space');await see(p,dialog);
    eq(await p.eval(()=>document.querySelector('#plan-target').value),'2');
    await click(p,'#lesson-all-today');eq(await p.eval(()=>document.querySelector('#plan-target').value),'5');
    await close();await p.click('Следующий урок');await close();eq(await p.eval(()=>document.activeElement.textContent),'Следующий урок');
    await open(5);const auto=await state();eq(auto.stop,'plan');
    await p.click('Следующий урок');await see(p,dialog);
    eq(await p.eval(()=>document.querySelector('dialog').innerText.includes('сразу откроется билет')),true);
    await p.click('Начать опрос');await see(p,'.projector');
    const issued=await state();
    eq(issued.currentStudentId,auto.queue[0]);eq(issued.queue,auto.queue.slice(1));
    eq(issued.results,auto.results);eq(new Set(issued.usedTicketIds).size,2);
    eq(issued.events.filter(e=>e.type==='segment').length,1);
    eq(p.issues,[]);
    console.log('PASS NL09: предупреждение об автоматическом открытии, та же очередь, один новый билет');
    console.log('PASS NL07: пауза, уже показанный билет, пустая очередь с отсутствующими, короткий остаток, пробел и Esc');
  }finally{await p.close();}
}
