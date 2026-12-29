import assert from 'node:assert/strict';
import {join} from 'node:path';
import {until} from './chromium.mjs';

const eq=assert.deepEqual;
const card='dialog.student-history';
const click=(p,q)=>p.eval(q=>{const el=document.querySelector(q);el.focus();el.click();},q);
const text=(p,q=card)=>p.eval(q=>document.querySelector(q)?.innerText,q);
const count=(p,q)=>p.eval(q=>document.querySelectorAll(q).length,q);
const state=p=>p.eval(async()=>{
  const {openStorage,readAll}=await import('./js/storage.js');
  const db=await openStorage();
  try {
    const {classes,sessions}=await readAll(db,['classes','sessions']);
    return {classes,sessions};
  } finally {db.close();}
});
async function seed(p){
  return p.eval(async()=>{
    const {openStorage,getOne,saveClass,saveSession,saveTransfer}=await import('./js/storage.js');
    const {createSession,transition}=await import('./js/session.js');
    const {journalEntries}=await import('./js/journal.js');
    const {loadBanks}=await import('./js/bank.js');
    const {responseDate}=await import('./js/rotation.js');
    const db=await openStorage(),banks=await loadBanks();
    const roster=await getOne(db,'classes','class-0');
    const students=['Примерова Алёна','Примерова Алёна','Нет Ответов','Длинная-Двойная-Фамилия Синтетический']
      .map((fullName,i)=>({fullName,id:'s'+i,displayName:'',number:i+1,active:true}));
    const group=await saveClass(db,{...roster,students},roster.revision);
    const rng=()=>.999;
    const ids=[];
    for(const [i,grade] of [3,4,4,5,3,4,5,4,2,3].entries()){
      const bank=banks.find(b=>b.id===(i===2||i===6?'lit-7-taras-bulba-iv-v':i===7?'ru-7-n-nn':'ru-7-participle'));
      const at=+new Date(2026,8,i+1,9);
      let s=createSession(group,bank,{date:responseDate(at),topics:bank.topics,title:bank.topics[0],
        present:students.map(x=>x.id),settings:{reading:bank.reading,answer:bank.answer,nameMode:'number'}},rng,at);
      function step(type,fields={}){s=transition(s,{type,...fields},bank,{now:s.updatedAt+1000,elapsed:300,rng});}
      step('begin');step('open');
      if(i===3) step('replace',{reason:'technical'});
      step('grade',{grade});
      if(i===0){step('open');step('grade',{grade:2});}
      step(i===6?'unfinished':i===9?'cancelled':'completed');
      if(i===8)step('annulResult',{studentId:'s0'});
      await saveSession(db,s,undefined,bank);
      if(i<5)s=await saveTransfer(db,journalEntries(s).find(r=>r.student.id==='s0'),true);
      if(i===4){
        const prev=s.revision;step('correct',{grade:5,studentId:'s0',reason:'Тест'});
        await saveSession(db,s,prev);
      }
      ids.push(s.id);
    }
    db.close();return ids;
  });
}
export async function studentBrowser(chrome,base,dir){
  const p=await chrome.tab(await chrome.context());
  const start=async q=>{
    await click(p,q);
    await until(()=>p.eval(()=>!!document.querySelector('.student-view')||document.querySelector('.student-body>p')?.textContent.includes('пока нет')),'открытие карточки');
  };
  const close=async()=>{
    await p.key('Escape');
    await until(async()=>!await count(p,card),'закрытие карточки');
  };
  const answer='.student-view section .student-answer';
  const grades=()=>p.eval(q=>[...document.querySelectorAll(q+' .grade')].map(n=>n.textContent),answer);
  try{
    await p.size(1366,768);
    await p.goto(base);
    await until(()=>p.eval(()=>!!navigator.serviceWorker.controller),'подготовка офлайн');
    const ids=await seed(p);
    await p.call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
    await p.goto(base+'classes.html');
    const before=await state(p);
    const person=n=>'tbody tr:nth-child('+n+') .student-name';
    await start(person(1));
    eq(await grades(),['4','5','4','5','5','4','4','3']);
    eq(await count(p,'.student-topic-line'),4);
    eq(await text(p,'[data-trend=mixed]'),'Колебания 3–5');
    eq(await count(p,'[data-trend=few]'),2);
    eq(await text(p,'.student-overview>div:last-child strong'),'4 из 8');
    eq(await text(p,'.student-overview>div:first-child strong'),'4,25');
    assert.match(await text(p),/Сверить · 3 → 5/);
    assert.match(await text(p,'#student-context'),/№ 1/);
    eq(await p.eval(()=>location.search+location.hash),'');
    await click(p,'.student-other summary');
    assert.match(await text(p,'.student-other'),/Ответ аннулирован/);
    assert.match(await text(p,'.student-other'),/Замена билета/);
    await click(p,'.student-other summary');
    await p.eval(()=>document.activeElement.blur());
    for (const w of [1366,1024,768,640,480,390,360,320]){
      await p.size(w,w<500?844:768,w<500);
      await p.eval(()=>document.querySelector('dialog').scrollTop=0);
      const bad=await p.eval(()=>{
        const root=document.querySelector('dialog');
        return [root,...root.querySelectorAll('.student-body,.student-answer,.student-filters,.student-overview,.student-topic-line,.student-scores')]
          .filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>[n.className,n.clientWidth,n.scrollWidth]);
      });
      eq(bad,[],w+' '+JSON.stringify(bad));
      if([1366,640,360,320].includes(w))await p.screenshot(join(dir,'72-student-'+w+'.png'));
      assert.ok(await p.eval(()=>{
        const d=document.querySelector('dialog');d.scrollTop=d.scrollHeight;
        const box=d.querySelector('header button').getBoundingClientRect();
        return box.top>=0&&box.bottom<=innerHeight;
      }));
    }
    await p.size(1366,768);
    await p.eval(()=>document.querySelector('dialog').scrollTop=0);
    await p.value('#student-subject','Русский язык');
    eq(await count(p,answer),6);
    await p.value('#student-topic','ru-7-participle');
    eq(await count(p,answer),5);
    await p.value('#student-from','2026-09-04');
    await p.value('#student-to','2026-09-05');
    eq(await grades(),['5','5']);
    eq(await text(p,'[data-trend]'),'Мало данных');
    await click(p,'.student-other summary');
    await p.eval(()=>document.activeElement.blur());
    await p.screenshot(join(dir,'72-student-filter.png'));
    await p.value('#student-to','2026-08-01');
    eq(await count(p,answer),0);assert.match(await text(p),/Проверьте начало/);
    eq(await count(p,'.student-trend'),0);
    await p.value('#student-from','2026-07-01');
    assert.match(await text(p),/записей нет/);
    await click(p,'.student-filter-status button');
    eq(await count(p,answer),8);
    await close();
    eq(await p.eval(()=>document.activeElement===document.querySelector('.student-name')),true);
    await start(person(2));eq(await grades(),['2']);await close();
    await start(person(3));eq(await count(p,answer),0);assert.match(await text(p),/пока нет/);
    await p.click('Закрыть');
    eq(await state(p),before);
    console.log('PASS P06 P07: два тёзки, разные предметы, исправление, попытки, пустая история, фильтры, Escape, возврат фокуса и 320–1366 px без сети');
    await p.goto(base+'history.html?id='+ids[0]);
    const trigger='[data-result-row="s0"] .student-name';
    await start(trigger);eq(await count(p,answer),8);
    await close();await p.click('Компактная ведомость');
    await start(trigger);eq(await count(p,answer),8);
    const href=await p.eval(()=>document.querySelector('.student-answer a').href);
    eq(href,base+'history.html?id='+ids[7]);
    await click(p,'.student-answer a');
    await until(()=>p.eval(id=>location.href.endsWith(id)&&!!document.querySelector('.results-table'),ids[7]),'исходная ведомость');
    eq(await state(p),before);
    await p.goto(base+'classes.html');
    await p.eval(async id=>{
      const {openStorage,getOne,saveSession,saveClass}=await import('./js/storage.js');
      const {transition}=await import('./js/session.js');
      const db=await openStorage(),s=await getOne(db,'sessions',id);
      const bank=await getOne(db,'banks',s.bankKey);
      await saveSession(db,transition(s,{type:'purgeResult',studentId:'s0'},bank),s.revision);
      const c=await getOne(db,'classes','class-0');
      c.students[0].fullName='Тест После Переименования';
      c.students[0].active=false;
      await saveClass(db,c,c.revision);db.close();
    },ids[7]);
    await start(person(1));eq(await count(p,answer),7);await close();
    await p.goto(base+'classes.html');
    await click(p,'.roster-layout input[type=checkbox]');
    await start(person(1));eq(await count(p,answer),7);
    assert.match(await text(p),/Тест После Переименования/);
    await close();
    eq(p.issues,[]);
    console.log('PASS P08: полная и компактная ведомости, переход к работе, отсутствие записи при просмотре, удаление результата, переименование и архив');
  }finally{await p.close();}
  await analyticsBrowser(chrome,base,dir);
}

async function analyticsBrowser(chrome,base,dir){
  const p=await chrome.tab(await chrome.context());
  const open=async tab=>{
    await tab.goto(base+'classes.html');
    await click(tab,'.student-name');
    await until(()=>tab.eval(()=>!!document.querySelector('[data-trend]')),'динамика');
  };
  const snapshot=tab=>tab.eval(()=>[...document.querySelectorAll('.student-trend')].map(row=>[
    row.firstChild.textContent,row.querySelector('time').textContent,!!row.querySelector('.student-review')
  ]));
  let other;
  try {
    await p.goto(base);
    await until(()=>p.eval(()=>!!navigator.serviceWorker.controller),'установка SW');
    const yesterday=await p.eval(async()=>{
      const {openStorage,getOne,saveClass,saveSession}=await import('./js/storage.js');
      const {createSession,transition}=await import('./js/session.js');
      const {loadBanks}=await import('./js/bank.js');
      const {responseDate}=await import('./js/rotation.js');
      const db=await openStorage(),banks=await loadBanks(),rng=()=>.999;
      const c=await getOne(db,'classes','class-0');
      const students=['Примерова Алёна','Тест Второй'].map((fullName,n)=>({fullName,id:'t'+n,active:true,displayName:''}));
      const roster=await saveClass(db,{...c,students},c.revision);
      const now=new Date();
      const time=ago=>+new Date(now.getFullYear(),now.getMonth(),now.getDate()-ago,0,0,1);
      for(const [id,ago,grades] of [
        ['ru-8-oge-9',0,[2,3,4,4,5]],['ru-8-oge-2',1,[5,4,3,3]],
        ['ru-7-participle',7,[4,4,4]],['lit-8-kapitanskaya-dochka-viii-ix',21,[4,5,3]]
      ]){
        const bank=banks.find(b=>b.id===id);
        for(const [i,grade] of grades.entries()){
          const at=time(ago+7*(grades.length-i-1));
          let s=createSession(roster,bank,{date:responseDate(at),title:bank.topics[0],topics:bank.topics,
            present:students.map(x=>x.id),settings:{reading:bank.reading,answer:bank.answer,nameMode:'number'}},rng,at);
          for(const type of ['begin','open','grade','completed'])
            s=transition(s,{type,grade},bank,{now:s.updatedAt+1000,elapsed:300,rng});
          await saveSession(db,s,undefined,bank);
        }
      }
      db.close();
      return responseDate(time(1));
    });
    const before=await state(p);
    await p.size(1366,768);
    await open(p);
    const expected=[['Рост','сегодня',false],['Снижение','вчера',true],['Стабильно','7 дней назад',false],['Колебания 3–5','21 день назад',true]];
    eq(await snapshot(p),expected);
    for(const w of [1366,1024,800,640,621,620,480,390,360,320]){
      await p.size(w,w<500?844:768,w<500);
      await p.eval(()=>document.querySelector('dialog').scrollTop=0);
      eq(await p.eval(()=>[...document.querySelectorAll('dialog,.student-topics,.student-topic-line,.student-trend,.student-scores,.student-guide')]
        .filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.className)),[],String(w));
      if([1366,640,360,320].includes(w))await p.screenshot(join(dir,'73-trends-'+w+'.png'));
    }
    await p.eval(()=>document.querySelector('.student-guide summary').focus());
    const enter={key:'Enter',code:'Enter',windowsVirtualKeyCode:13};
    await p.call('Input.dispatchKeyEvent',{type:'keyDown',...enter,text:'\r'});
    await p.call('Input.dispatchKeyEvent',{type:'keyUp',...enter});
    eq(await count(p,'.student-guide[open]'),1);
    eq(await p.eval(()=>document.querySelector('dialog').scrollWidth<=document.querySelector('dialog').clientWidth),true);
    await p.size(1366,768);
    await p.eval(()=>document.querySelector('.student-guide').scrollIntoView({block:'center'}));
    await p.screenshot(join(dir,'73-guide.png'));
    await p.value('#student-to',yesterday);
    eq(await count(p,'.student-review'),0);
    eq(await count(p,'[data-trend]'),4);
    eq(await text(p,'[data-trend=down]+time'),yesterday.split('-').reverse().join('.'));
    await p.value('#student-topic','ru-8-oge-9');
    eq(await p.eval(()=>[...document.querySelectorAll('.student-scores span')].map(n=>+n.textContent)),[2,3,4,4]);
    await click(p,'.student-filter-status button');
    eq(await snapshot(p),expected);
    eq(await state(p),before);
    console.log('PASS M06 M07: четыре серии, давность, оба повода проверить снова, даты и сброс, клавиатура и ширины 320–1366 px');

    const copy=await p.eval(async()=>{
      const {openStorage,readAll}=await import('./js/storage.js');
      const {backup}=await import('./js/results.js');
      const db=await openStorage(),data=await readAll(db);db.close();
      return JSON.stringify(await backup(data));
    });
    other=await chrome.tab(await chrome.context());
    await other.goto(base);
    await until(()=>other.eval(()=>!!navigator.serviceWorker.controller),'второй профиль');
    await other.call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
    await other.eval(async raw=>{
      const {openStorage,readAll,importStorage}=await import('./js/storage.js');
      const {parseBackup}=await import('./js/results.js');
      const db=await openStorage(),prior=await readAll(db);
      if(prior.sessions.length||prior.classes.some(c=>c.students.length))throw Error('Нужен пустой профиль');
      await importStorage(db,await parseBackup(raw),'restore',prior);
      db.close();
    },copy);
    await open(other);
    eq(await snapshot(other),expected);eq(await state(other),before);
    eq([...p.issues,...other.issues],[]);
    console.log('PASS M08: JSON v5, 15 работ, классы и аналитика совпали после восстановления в отдельном профиле без сети');
  }finally{await p.close();await other?.close();}
}
