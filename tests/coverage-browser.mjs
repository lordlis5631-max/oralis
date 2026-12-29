import assert from 'node:assert/strict';
import {join} from 'node:path';
import {until} from './chromium.mjs';

const eq=assert.deepEqual;
const exists=(p,q)=>p.eval(q=>!!document.querySelector(q),q);
const click=(p,q)=>p.eval(q=>document.querySelector(q).click(),q);
const see=(p,t)=>until(()=>p.eval(t=>document.body.innerText.includes(t),t),t);
const state=p=>p.eval(async()=>{
  const {openStorage,readAll}=await import('./js/storage.js');
  const db=await openStorage();
  try {const {classes,sessions}=await readAll(db);return {classes,sessions};}
  finally {db.close();}
});
const count=(p,q)=>p.eval(q=>document.querySelectorAll(q).length,q);
const rows='.coverage-panel tbody tr';
const search='.coverage-panel input';
const select='.coverage-panel select';
const subject='[data-coverage="subject"]';
const bank='[data-coverage="bank"]';
const disabled=p=>p.eval(()=>document.querySelector('.setup-review .primary').disabled);
const widths=[1366,1024,768,390,360,320];

async function seed(p,base) {
  await p.goto(base);
  await until(()=>p.eval(()=>!!navigator.serviceWorker.controller),'контроль страницы');
  await p.eval(async()=>{
    const {openStorage,getOne,saveClass,saveSession,localSet}=await import('./js/storage.js');
    const {createSession,transition}=await import('./js/session.js');
    const {loadBanks}=await import('./js/bank.js');
    const {checkSession}=await import('./js/session-validation.js');
    const banks=await loadBanks(),db=await openStorage();
    async function roster(id) {
      const old=await getOne(db,'classes',id);
      const students=Array.from({length:35},(_,i)=>({id:id+'-'+(i+1),number:i+1,active:true,
        fullName:i===5||i===16?'Фёдоров Тестовый':i===6?'Длинная-Двойная-Фамилия Синтетический':'Ученик '+(i+1),
        displayName:i===16?'Тест Ф.':''}));
      return saveClass(db,{...old,students},old.revision);
    }
    const one=await roster('class-0'),two=await roster('class-1');
    async function save(c,id,day,title,start,n,correct=false) {
      const bank=banks.find(b=>b.id===id);
      const date='2025-09-'+day;
      let s=createSession(c,bank,{date,title,topics:bank.topics,
        present:c.students.slice(start).map(p=>p.id),settings:{nameMode:'number',
          reading:bank.reading,answer:bank.answer,target:n}},()=>.999,new Date(date+'T09:00:00').getTime());
      function step(type,extra={},gap=1000) {
        s=transition(s,{type,...extra},bank,{now:s.updatedAt+gap,elapsed:100,rng:()=>.5});
      }
      step('begin');
      for(let i=0;i<n;i++){step('open');step('grade',{grade:4});}
      step('completed');
      if(correct) step('correct',{studentId:c.students[0].id,grade:5,reason:'Проверка'},20*86400000);
      checkSession(s,bank);
      await saveSession(db,s,undefined,bank);
    }
    const ru='ru-7-participle';
    await save(one,ru,'01','Причастие · повторение',0,4,true);
    await save(one,'ru-8-oge-2','05','Грамматические основы',3,2);
    await save(one,ru,'08','Причастие · устный опрос',0,2);
    await save(one,'lit-7-taras-bulba-iv-v','15','Тарас Бульба · главы IV–V',0,2);
    await save(two,ru,'08','Другой класс',0,3);
    localSet('class',one.id);localSet('welcome','seen');
    db.close();
  });
}
async function layout(p,dir,name,anchor) {
  for(const w of widths) {
    await p.size(w,w<500?820:768,w<500);
    await p.eval(q=>document.querySelector(q).scrollIntoView({block:'start'}),anchor);
    const overflow=await p.eval(()=>[document.documentElement,...document.querySelectorAll(
      '.coverage,.coverage-scroll,.coverage-panel,.archive-filters,.history-item,.rotation-counts,.student-filter'
    )].filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>[e.className,e.clientWidth,e.scrollWidth]));
    eq(overflow,[],name+' '+w+': '+JSON.stringify(overflow));
    assert.ok(await p.eval(()=>[...document.querySelectorAll('.history-item')].every(item=>{
      const [title,status,actions]=Array.from(item.children,node=>node.getBoundingClientRect());
      const apart=(a,b)=>a.bottom<=b.top||b.bottom<=a.top||a.right<=b.left||b.right<=a.left;
      return status.height<=34&&apart(title,status)&&apart(title,actions)&&apart(status,actions);
    })),'статус и заголовок карточки '+w);
    if(w===1024) assert.ok(await p.eval(()=>[...document.querySelectorAll('.coverage-scroll thead th:nth-child(2)')]
      .every(th=>getComputedStyle(th).whiteSpace==='nowrap')));
    if([1366,1024,360,320].includes(w)) await p.screenshot(join(dir,'69-'+name+'-'+w+'.png'));
  }
  await p.size(1366,768);
}

export async function coverageBrowser(chrome,base,dir) {
  const p=await chrome.tab(await chrome.context());
  try {
    await seed(p,base);
    const before=await state(p);
    await p.call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
    await p.goto(base+'assessment.html');
    await p.click('Равномерно');
    await p.value('#rotation-since','2025-09-01');
    await see(p,'Без оценки по предмету 30 из 35');
    await see(p,'Без оценки по банку 31 из 35');
    eq(await exists(p,'.coverage-panel'),false);
    await p.eval(q=>document.querySelector(q).focus(),subject);
    eq(await p.eval(q=>document.activeElement===document.querySelector(q),subject),true);
    await p.key(' ','Space');
    eq(p.issues,[]);
    await until(()=>exists(p,'.coverage-panel'),'панель раскрывается клавиатурой');
    eq(await count(p,rows),30);
    await p.value(search,'федор');eq(await count(p,rows),2);
    await see(p,'Фёдоров Тестовый · № 17');
    await p.value(search,'№ 17');eq(await count(p,rows),1);
    await p.value(search,'Нет совпадений');await see(p,'Совпадений нет');
    await click(p,bank);eq(await count(p,rows),31);
    eq(await p.eval(()=>document.querySelectorAll('[data-coverage][aria-expanded=true]').length),1);
    await p.value(select,'present');
    const dates=()=>p.eval(()=>[...document.querySelectorAll('.coverage-panel tbody tr')].slice(-5).map(row=>
      [row.dataset.coverageId,...[...row.querySelectorAll('td')].map(cell=>cell.textContent)]));
    eq((await dates()).slice(-1)[0],['class-0-2','2','08.09.2025','08.09.2025']);
    await click(p,subject);
    await p.value(select,'class');
    eq((await dates()).map(([id,n,,d])=>[id,n,d]),[
      ['class-0-3','1','01.09.2025'],['class-0-4','2','05.09.2025'],['class-0-5','1','05.09.2025'],
      ['class-0-1','2','08.09.2025'],['class-0-2','2','08.09.2025']]);
    eq(await p.eval(()=>document.querySelector('.coverage-panel tbody tr').dataset.coverageId),'class-0-6');
    await click(p,'[data-student="class-0-7"]');
    await click(p,'[data-preset-today="class-0-6"]');
    await see(p,'Без оценки по предмету 29 из 34');
    await see(p,'В очереди 33');
    await layout(p,dir,'coverage','.rotation-fields');
    await p.eval(()=>document.querySelector('.rotation').scrollIntoView({block:'start'}));
    await p.eval(()=>{const e=document.querySelector('.coverage-scroll');e.scrollTop=e.scrollHeight;});
    await p.screenshot(join(dir,'69-dates-1366.png'));
    for(const w of [1024,360,320]) {
      await p.size(w,768,w<500);
      assert.ok(await p.eval(()=>{
        document.querySelector('.rotation').scrollIntoView({block:'start'});
        const box=document.querySelector('.coverage-scroll');box.scrollTop=box.scrollHeight;
        return box.scrollWidth<=box.clientWidth+1;
      }));
      await p.screenshot(join(dir,'69-dates-'+w+'.png'));
    }
    await p.size(1366,768);
    await p.value(select,'present');eq(await count(p,rows),34);
    await p.value('#rotation-since','2025-09-06');
    await see(p,'Без оценки по предмету 32 из 34');
    await p.value('#rotation-since','');eq(await disabled(p),true);
    eq(await count(p,rows),0);
    await p.value('#rotation-since','2025-09-01');
    await click(p,bank);await click(p,bank);eq(await exists(p,'.coverage-panel'),false);
    await click(p,subject);
    await click(p,'[data-bank-control=subject-1]');eq(await count(p,rows),0);
    await see(p,'Без оценки по предмету 32 из 34');
    await click(p,subject);await p.value('select:has([value=class-1])','class-1');
    eq(await count(p,rows),0);
    await p.click('Равномерно');await p.value('#rotation-since','2025-09-01');
    await see(p,'Без оценки по предмету 35 из 35');
    await click(p,subject);await p.click('Случайно');eq(await exists(p,'.coverage-panel'),false);
    eq(await state(p),before);
    console.log('PASS R06: 35 учеников, поиск, тёзки, даты, давность, класс, банк и предмет, посещаемость, клавиатура, 320–1366, без записи данных');

    await p.goto(base+'history.html');
    const total=()=>count(p,'.history-item');
    eq(await total(),5);
    await p.value('#history-class','class-0');eq(await total(),4);
    await p.value('#history-subject','Русский язык');eq(await total(),3);
    await p.value('#history-from','2025-09-05');eq(await total(),2);
    await p.value('#history-to','2025-09-08');eq(await total(),2);
    await layout(p,dir,'archive','.topbar');
    await p.value('#history-from','2025-09-08');eq(await total(),1);
    await see(p,'Причастие · устный опрос');
    await p.value('#history-to','2025-09-01');await see(p,'Дата начала периода позже даты окончания');
    eq(await total(),0);
    await p.value('#history-from','');eq(await total(),1);
    await see(p,'Причастие · повторение');
    await p.value('#history-subject','Литература');eq(await total(),0);
    await see(p,'проверочных нет');
    await p.value('#history-to','');eq(await total(),1);
    await p.click('Ведомость');await see(p,'Тарас Бульба · главы IV–V');
    await p.eval(()=>history.back());
    await until(()=>exists(p,'#history-class'),'возврат к фильтрам');
    eq(await total(),1);
    await p.click('Сбросить');eq(await total(),5);
    eq(await state(p),before);
    await p.value('#history-class','class-1');
    await click(p,'.history-item summary');
    await p.click('Удалить проверочную');
    await p.click('Удалить проверочную окончательно');
    await see(p,'Проверочная удалена из истории.');
    eq(await total(),0);
    await p.click('Сбросить');eq(await total(),4);
    eq((await state(p)).sessions,before.sessions.filter(s=>s.classId!=='class-1'));
    eq(p.issues,[]);
    console.log('PASS R07: история офлайн, пересечение, обе границы, сброс, возврат, пустая выборка, ошибочный интервал, 320–1366');
  } finally {await p.close();}
}
