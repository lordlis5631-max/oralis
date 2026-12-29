import assert from 'node:assert/strict';
import {join} from 'node:path';
import {mkdir,readFile} from 'node:fs/promises';
import {parseBackup} from '../js/results.js';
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

const dayLink='history.html?journal=1';
const marker=page=>page.eval(async()=>{
  const {openStorage,lastBackup}=await import('./js/storage.js');
  const db=await openStorage();
  const saved=await lastBackup(db);db.close();
  return saved?.at??null;
});
async function inspectDay(p,dir,name){
  for (const w of [1366,1024,900,768,680,640,390,360,320]){
    await p.size(w,w<500?844:768,w<500);
    await p.eval(()=>window.scrollTo(0,0));
    const bad=await p.eval(()=>[document.documentElement,...document.querySelectorAll(
      '.day-summary,.day-links,.copy-reminder,.journal,.journal-tools,.journal-actions,.journal-switch,.journal-filters,.journal-period,.journal-row,.journal-tracking'
    )].filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>[n.className,n.clientWidth,n.scrollWidth]));
    eq(bad,[],name+' '+w+' '+JSON.stringify(bad));
    const collisions=await p.eval(()=>{
      const visible=[...document.querySelectorAll('.journal-filters :is(input,select,button),.journal-tools button,.day-links a,.copy-reminder button')]
        .filter(e=>e.getClientRects().length).map(e=>e.getBoundingClientRect());
      return visible.some((a,i)=>a.height<44||visible.slice(i+1).some(b=>
        Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top)&&Math.min(a.right,b.right)>Math.max(a.left,b.left)));
    });
    assert.ok(!collisions,'пересечения или высота '+name+' '+w);
    if([1366,640,360].includes(w))await p.screenshot(join(dir,'71-'+name+'-'+w+'.png'),name==='home'&&w<1000);
  }
  await p.size(1366,768);
}

export async function endOfDayBrowser(chrome,base,temp,dir) {
  const context=await chrome.context(),p=await chrome.tab(context),downloads=join(temp,'end-day');
  await mkdir(downloads,{recursive:true});
  await chrome.api.call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads,browserContextId:context});
  let other;
  try {
    await p.goto(base);
    eq(await count(p,'.day-summary,.copy-reminder'),0);
    await p.click('Понятно');
    const {date,past,one}=await seed(p,base),baseline=await read(p);
    await offline(p);
    await p.goto(base);
    await see(p,'3 проверочные · 10 оценок · 2 класса');
    await see(p,'В журнале 0 из 10');
    eq(await count(p,'.day-links a'),1);
    await click(p,'.day-links a');
    await see(p,'Перенесено 0 из 10');
    eq(await p.eval(()=>document.querySelector('#journal-mode').value),'pending');
    await p.value('#journal-class','class-1');
    await p.click('Предыдущая дата');
    eq(await current(p),'class-1');eq(await count(p),2);
    eq(await p.eval(()=>document.querySelector('#journal-date').value),past);
    await p.click('Следующая дата');
    eq(await current(p),'class-1');eq(await count(p),3);
    await p.value('#journal-class','class-0');
    eq(await count(p,'button[aria-label="Предыдущая дата"]:disabled'),1);
    await p.value('#journal-class','');
    await p.value('#journal-mode','period');
    eq(await p.eval(()=>document.querySelector('#journal-from').value),date);
    eq(await count(p),10);
    await p.value('#journal-to',past);await see(p,'Начало периода позже');
    eq(await count(p),0);
    await p.value('#journal-from','');await see(p,'Укажите обе даты');
    await p.value('#journal-from',past);eq(await count(p),2);
    await p.value('#journal-to',date);eq(await count(p),12);
    await p.goto(base);
    eq(await count(p,'.day-links a'),1);
    await p.goto(base+dayLink);
    await p.value('#journal-mode','period');
    await p.value('#journal-from',past);await click(p,'#journal-start');
    await until(()=>p.eval(()=>document.querySelector('#journal-start').hidden),'начало учёта');
    eq(await read(p),baseline);
    await p.goto(base);await see(p,'За прошлые дни осталось 2');
    await inspectDay(p,dir,'home');
    await click(p,'.day-links a:last-child');await see(p,'Перенесено 0 из 2');
    eq(await p.eval(()=>document.querySelector('#journal-to').value),past);
    console.log('PASS K07: пустая база, сводка за день, выбор учёта, оба перехода, стрелки, класс, границы и пустой период офлайн');
    await p.click('К следующей');
    const index=()=>p.eval(()=>[...document.querySelectorAll('.journal-row input')].indexOf(document.activeElement));
    eq(await index(),0);
    await p.click('К следующей');eq(await index(),1);
    await p.key(' ','Space');await see(p,'Перенесено 1 из 2');
    await click(p,check);await see(p,'Все отметки перенесены.');
    await p.click('Отменить перенос');await see(p,'Перенесено 1 из 2');
    eq(await count(p),1);
    eq(await count(p,'#journal-undo:not([hidden])'),0);
    await p.value('#journal-to',date);
    await click(p,check);await see(p,'Перенесено 2 из 12');
    await inspectDay(p,dir,'period');
    await correct(p,base,one,'class-0-0',5);
    await p.goto(base+dayLink);await p.value('#journal-mode','changed');
    eq(await count(p),1);
    await click(p,check);await see(p,'Все исправления сверены.');
    await p.click('Отменить перенос');await see(p,'К сверке за все даты · 1');
    eq(await p.eval(()=>document.querySelector('.journal-grade').textContent),'4 →5');
    await p.value('#journal-mode','all');
    await click(p,check);await see(p,'Перенесено 1 из 10');
    await inspectDay(p,dir,'day');
    console.log('PASS K08: переход к следующей, пробел, отмена из пустого фильтра и после исправления 4 → 5, 320–1366 px');
    other=await chrome.tab(context);
    await offline(other);await other.goto(base+dayLink);
    await click(other,'.journal-row:nth-child(3) input');
    await see(other,'Перенесено 2 из 10');
    const otherData=await read(other);
    await p.click('Отменить перенос');
    await see(p,'Перенос не отменён');
    eq(await read(p),otherData);
    await p.goto(base);
    await see(p,'В журнале 2 из 10');
    await see(p,'За прошлые дни осталось 1');
    eq(await marker(p),null);
    await p.eval(()=>{
      const click=HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click=function(){
        HTMLAnchorElement.prototype.click=click;
        throw Error('Загрузка недоступна');
      };
    });
    await p.click('Скачать копию');await see(p,'Загрузка недоступна');eq(await marker(p),null);
    await p.click('Скачать копию');await see(p,'Копия сформирована');
    const path=join(downloads,'oralis-backup.json');
    const file=await until(()=>readFile(path,'utf8'),'полный файл из напоминания');
    const full=await parseBackup(file);
    eq(full.sessions,otherData.sessions);eq(full.classes,otherData.classes);
    const at=await marker(p);assert.ok(at>0);
    await p.goto(base);eq(await count(p,'.copy-reminder'),0);
    await p.goto(base+'backup.html');
    await see(p,'Копия от');await see(p,'Изменений нет.');
    console.log('PASS K09: конфликт при отмене, ошибка скачивания, повтор, полная JSON-копия из напоминания и сверка с БД');
    await p.eval(async id=>{
      const {openStorage,readAll,saveSession,saveTransfer}=await import('./js/storage.js');
      const {createSession,transition}=await import('./js/session.js');
      const {journalEntries}=await import('./js/journal.js');
      const db=await openStorage(),{classes,banks,sessions}=await readAll(db);
      const orig=sessions.find(s=>s.id===id),bank=banks.find(b=>b.key===orig.bankKey);
      const step=(s,type,fields={})=>transition(s,{type,...fields},bank,{now:s.updatedAt+1000,elapsed:200,rng:()=>.999});
      const updated=step(orig,'correct',{studentId:'class-0-0',grade:2,reason:'Тест'});
      await saveSession(db,updated,orig.revision);
      await saveTransfer(db,journalEntries(updated).find(e=>e.student.id==='class-0-2'),true);
      const roster=classes.find(c=>c.id==='class-1');
      let draft=createSession(roster,bank,{date:orig.date,title:'Дополнительный урок',topics:bank.topics,
        present:roster.students.map(s=>s.id),settings:{nameMode:'number',target:1,reading:bank.reading,answer:bank.answer}},
        ()=>.999,orig.createdAt);
      draft=step(step(step(step(draft,'begin'),'open'),'grade',{grade:5}),'completed');
      await saveSession(db,draft,undefined,bank);
      db.close();
    },one);
    await p.goto(base+'backup.html');await see(p,'Новых оценок — 1 · изменённых — 1 · изменений переноса — 1');
    await p.screenshot(join(dir,'71-copy.png'));
    await p.goto(base+'history.html?id='+one);await p.click('JSON');
    await until(()=>readFile(join(downloads,'oralis-session.json'),'utf8'),'одна ведомость');
    eq(await marker(p),at);
    await p.goto(base);eq(await count(p,'.copy-reminder'),0);
    await p.eval(async()=>{
      const {openStorage,lastBackup}=await import('./js/storage.js');
      const db=await openStorage(),stamp=await lastBackup(db);
      stamp.at-=8*86400000;
      await new Promise((resolve,reject)=>{
        const tx=db.transaction('meta','readwrite');
        tx.oncomplete=resolve;tx.onabort=reject;
        tx.objectStore('meta').put(stamp,'backupIndex');
      });
      db.close();
    });
    await p.goto(base);eq(await count(p,'.copy-reminder'),1);
    await see(p,'Новых оценок — 1 · изменённых — 1');
    await p.screenshot(join(dir,'71-reminder.png'),true);
    await p.goto(base+'backup.html');await p.click('Скачать резервную копию JSON');
    await see(p,'Изменений нет.');
    assert.ok((await marker(p))>=at);
    console.log('PASS K10: новая оценка, правка, флажок, частичная выгрузка, 8 дней, скачивание с экрана копий и сброс счётчиков');
    await p.eval(async()=>{
      const {openStorage,clearLocalData}=await import('./js/storage.js');
      const db=await openStorage();await clearLocalData(db);db.close();
    });
    await p.goto(base);eq(await marker(p),null);
    eq(await count(p,'.day-summary,.copy-reminder'),0);
    await p.goto(base+dayLink);await p.value('#journal-mode','period');
    eq(await p.eval(()=>document.querySelector('#journal-from').value),date);
    eq(p.issues,[]);eq(other.issues,[]);
    console.log('PASS K11: очистка профиля удаляет сведения о копии и начало учёта, сводка пустой базы скрыта');
  } finally {await other?.close();await p.close();}
}
