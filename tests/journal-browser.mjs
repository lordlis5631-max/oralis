import assert from 'node:assert/strict';
import {join} from 'node:path';
import {until} from './chromium.mjs';

const eq=assert.deepEqual;
const see=(p,s)=>until(()=>p.eval(s=>document.body.innerText.includes(s),s),s);
const count=(p,q='.journal-row')=>p.eval(q=>document.querySelectorAll(q).length,q);
const click=(p,q)=>p.eval(q=>document.querySelector(q).click(),q);
const offline=p=>p.call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
const current=p=>p.eval(()=>document.querySelector('#journal-class').value);
const check='.journal-row input';
const url='history.html?journal=1';
const read=p=>p.eval(async()=>{
  const {openStorage,readAll}=await import('./js/storage.js');
  const {backup,parseBackup}=await import('./js/results.js');
  const db=await openStorage(),data=await readAll(db);db.close();
  const copy=await parseBackup(JSON.stringify(await backup(data)));
  if(JSON.stringify(copy.sessions)!==JSON.stringify(data.sessions)) throw Error('JSON изменил работы');
  return {classes:data.classes,sessions:data.sessions};
});
async function seed(p,base){
  await p.goto(base);
  await until(()=>p.eval(()=>!!navigator.serviceWorker.controller),'контроль SW');
  return p.eval(async()=>{
    const {openStorage,getOne,saveClass,saveSession}=await import('./js/storage.js');
    const {createSession,transition}=await import('./js/session.js');
    const {loadBanks}=await import('./js/bank.js');
    const {responseDate}=await import('./js/rotation.js');
    const banks=await loadBanks(),db=await openStorage();
    async function create(id){
      const prev=await getOne(db,'classes',id);
      const students=['Альфа Тест','Бета Тест','Гамма Тест','Гамма Тест','Длинная-Двойная-Фамилия Синтетический','Ученик 6']
        .map((fullName,i)=>({id:id+'-'+i,fullName,active:true,displayName:'',number:i+1}));
      return saveClass(db,{...prev,students},prev.revision);
    }
    const a=await create('class-0'),b=await create('class-1');
    const time=new Date();time.setHours(9,0,0,0);
    const date=responseDate(+time);
    const yesterday=new Date(time);yesterday.setDate(time.getDate()-1);
    const past=responseDate(+yesterday);
    async function save(roster,id,title,grades,state,hour){
      const bank=banks.find(b=>b.id===id),rng=()=>.999;
      let s=createSession(roster,bank,{date:hour<0?past:date,title,topics:bank.topics,
        present:roster.students.map(s=>s.id),settings:{nameMode:'number',target:grades.length,
          reading:bank.reading,answer:bank.answer}},rng,hour<0?+yesterday:+time+hour*3600000);
      function step(type,fields={}){
        s=transition(s,{type,...fields},bank,{now:s.updatedAt+1000,elapsed:100,rng});
      }
      step('begin');
      for(const grade of grades){step('open');step('grade',{grade});}
      if(state!=='stopped')step(state);
      await saveSession(db,s,undefined,bank);
      return s.id;
    }
    const one=await save(a,'ru-7-participle','Причастие',[4,3,5,4,5],'completed',0);
    await save(a,'lit-7-taras-bulba-iv-v','Тарас Бульба · главы IV–V',[5,4],'unfinished',1);
    await save(b,'ru-7-participle','Причастие',[3,4,5],'completed',2);
    await save(b,'ru-7-participle','Отменённая работа',[3,4],'cancelled',3);
    const old=await save(b,'ru-7-participle','Повторение',[3,4],'completed',-1);
    db.close();
    return {date,past,one,old};
  });
}

async function correct(p,base,id,student,grade){
  await p.goto(base+'history.html?id='+id);
  const clean=()=>p.eval(()=>!document.body.innerText.split('\n').some(text=>['null','false','undefined'].includes(text.trim())));
  assert.ok(await clean(),'нет служебного текста в ведомости');
  await p.click('Компактная ведомость');
  assert.ok(await clean(),'нет служебного текста в компактной ведомости');
  await p.click('Полная ведомость');
  await click(p,'[data-result-row="'+student+'"] .result-actions summary');
  await p.click('Исправить отметку');
  await see(p,'Перенос в журнал уже отмечен');
  await p.value('dialog select',String(grade));
  await p.value('dialog input','Тест исправления');
  await p.click('Подтвердить изменение');
  await see(p,'Отметка изменена.');
  await see(p,'После переноса в журнал изменены отметки');
  assert.ok(await clean(),'нет служебного текста после изменения');
}

async function layout(p,dir){
  for(const w of [1366,1024,768,640,480,390,360,320]){
    await p.size(w,w<500?844:768,w<500);
    await p.eval(()=>window.scrollTo(0,0));
    const overflow=await p.eval(()=>[document.documentElement,...document.querySelectorAll(
      '.journal,.journal-filters,.journal-classes,.journal-work,.journal-row,.journal-head,.journal-warning'
    )].filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>[e.className,e.clientWidth,e.scrollWidth]));
    eq(overflow,[],'Ширина '+w+' '+JSON.stringify(overflow));
    assert.ok(await p.eval(()=>document.querySelector('.journal-warning .button').offsetHeight<=44),'Сверить в одну строку · '+w);
    assert.ok(await p.eval(()=>[...document.querySelectorAll('.journal-row')].every(row=>{
      const [name,grade,check]=Array.from(row.children,e=>e.getBoundingClientRect());
      return name.right<=grade.left&&grade.right<=check.left&&check.width>=44&&check.height>=44;
    })));
    if([1366,640,390,320].includes(w))await p.screenshot(join(dir,'70-journal-'+w+'.png'));
  }
  await p.size(1366,768);
}

export async function journalBrowser(chrome,base,dir){
  const context=await chrome.context(),p=await chrome.tab(context);
  let second;
  try {
    const {date,past,one,old}=await seed(p,base),before=await read(p);
    await offline(p);
    await p.goto(base+'history.html');
    await p.click('Для журнала');
    await see(p,'Перенесено 0 из 10');
    eq(await count(p,'.journal-work'),3);
    eq(await count(p),10);
    await see(p,'Гамма Тест · № 3');
    await see(p,'Гамма Тест · № 4');
    eq(await current(p),'');
    await p.click('Следующий класс');eq(await current(p),'class-0');eq(await count(p),7);
    await p.click('Следующий класс');eq(await current(p),'class-1');eq(await count(p),3);
    eq(await count(p,'[aria-label="Следующий класс"]:disabled'),1);
    await p.click('Предыдущий класс');
    await p.eval(q=>document.querySelector(q).focus(),check);
    await p.key(' ','Space');await see(p,'Перенесено 1 из 7');
    eq(await p.eval(()=>document.activeElement.checked),true);
    await p.value('#journal-mode','pending');eq(await count(p),6);
    await click(p,check);await see(p,'Перенесено 2 из 7');eq(await count(p),5);
    await p.value('#journal-mode','all');
    await click(p,'.journal-work:last-child input');await see(p,'Перенесено 3 из 7');
    await click(p,'.journal-work:last-child input');await see(p,'Перенесено 2 из 7');
    const after=await read(p);
    eq(after.classes,before.classes);
    for(const s of after.sessions){
      if(s.id===one||s.state==='unfinished')s.revision-=2;
      for(const r of s.results)delete r.inJournal;
    }
    eq(after.sessions,before.sessions);
    await p.value('#journal-date',past);eq(await count(p),2);
    await click(p,check);await see(p,'Перенесено 1 из 2');
    await p.value('#journal-date','');await see(p,'Выберите дату ответа');
    await p.value('#journal-date','2001-01-01');await see(p,'нет действующих отметок');
    await p.goto(base+url);
    eq(await p.eval(()=>document.querySelector('#journal-date').value),'2001-01-01');
    await p.click('К истории');
    await see(p,'Новая проверочная');
    await p.click('Для журнала');
    await see(p,'Перенесено 2 из 10');
    console.log('PASS J06: офлайн, 2 класса, 3 работы за день, переключение, даты, клавиатура, фильтр, снятие, JSON и неизменность данных');
    await correct(p,base,one,'class-0-0',5);
    await p.eval(()=>window.scrollTo(0,0));
    await p.screenshot(join(dir,'70-result.png'));
    await correct(p,base,old,'class-1-0',4);
    await p.goto(base+'history.html');
    await see(p,'После переноса в журнал изменены отметки · 2');
    await p.click('Для журнала');
    await see(p,'Перенесено 1 из 10');
    eq(await count(p,'[data-transfer=changed]'),1);
    eq(await p.eval(()=>document.querySelector('.journal-grade').textContent),'4 →5');
    await layout(p,dir);
    await p.value('#journal-mode','pending');eq(await count(p),9);
    await p.click('Сверить');
    eq(await count(p,'#journal-date:disabled'),1);
    eq(await count(p,'[data-transfer=changed]'),2);
    await p.screenshot(join(dir,'70-changes.png'));
    await click(p,check);await see(p,'К сверке за все даты · 1');
    await click(p,check);await see(p,'Все исправления сверены.');
    await p.value('#journal-mode','pending');eq(await count(p),8);
    await p.value('#journal-mode','all');
    await p.goto(base+url);
    await see(p,'Перенесено 2 из 10');
    eq(await count(p,'.journal-warning:not([hidden])'),0);
    eq((await read(p)).sessions.flatMap(s=>s.results.filter(r=>r.inJournal)).length,3);
    console.log('PASS J07: правки двух дат через ведомости, сверка, повторное открытие, 320–1366, без перекрытий');
    await p.eval(()=>{
      const put=IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put=function(...args){
        const request=put.apply(this,args);
        if(this.name==='sessions'){IDBObjectStore.prototype.put=put;this.transaction.abort();}
        return request;
      };
    });
    const saved=await read(p);
    await click(p,check);
    await see(p,'Перенос не сохранён');
    eq(await count(p,check+':checked'),2);
    eq(await read(p),saved);
    second=await chrome.tab(context);await offline(second);
    await second.goto(base+url);
    await click(second,check);await see(second,'Перенесено 1 из 10');
    const fresh=await read(second);
    await click(p,check);await see(p,'Ведомость изменилась');
    eq(await read(p),fresh);
    await p.goto(base+url);await see(p,'Перенесено 1 из 10');
    await p.value('#journal-mode','pending');await p.value('#journal-class','class-1');
    for(let n=1;n<=3;n++){
      await click(p,check);
      await see(p,'Перенесено '+n+' из 3');
    }
    await see(p,'Все отметки перенесены.');
    await p.click('Предыдущий класс');eq(await count(p),6);
    eq(await p.eval(()=>document.querySelector('#journal-date').value),date);
    eq(p.issues,[]);eq(second.issues,[]);
    console.log('PASS J08: отмена транзакции, конфликт вкладок, сверка JSON, опустевший фильтр и переход между классами');
    await p.eval(async()=>{
      const {openStorage,readAll,saveSession}=await import('./js/storage.js');
      const {createSession,transition}=await import('./js/session.js');
      const {today}=await import('./js/ui.js');
      const db=await openStorage(),{classes,banks}=await readAll(db),bank=banks[0],roster=classes[0];
      let s=createSession(roster,bank,{title:'Урок идёт',date:today(),topics:bank.topics,
        present:roster.students.map(s=>s.id),settings:{nameMode:'number',target:3,
          reading:bank.reading,answer:bank.answer}},()=>.999,new Date(today()+'T10:05:00').getTime());
      for(const type of ['begin','open','grade','open'])
        s=transition(s,{type,grade:4},bank,{now:s.updatedAt+1000,elapsed:100,rng:()=>.999});
      await saveSession(db,s,undefined,bank);
      db.close();
    });
    const live=await read(p);
    await p.goto(base+url);
    await see(p,'сохраните или завершите проверочную');
    eq(await count(p,check+':disabled'),1);
    await click(p,check+':disabled');
    eq(await read(p),live);
    eq(p.issues,[]);
    console.log('PASS J12: при активном ответе запись в эту работу недоступна, оценки и очередь сохранены');
  } finally {await second?.close();await p.close();}
}
