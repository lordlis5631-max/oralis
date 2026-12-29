// J13. Два изолированных профиля с вымышленными классами, без внешнего журнала.
import assert from 'node:assert/strict';
import {isolated,until} from './chromium.mjs';

await isolated(async (chrome,base)=>{
  async function offline(){
    const p=await chrome.tab(await chrome.context());
    await p.goto(base);
    await until(()=>p.eval(()=>!!navigator.serviceWorker.controller),'установка SW');
    await p.call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
    return p;
  }
  const source=await offline();
  const copy=await source.eval(async()=>{
    const {openStorage,readAll,saveClass,saveSession,saveTransfer}=await import('./js/storage.js');
    const {createSession,transition}=await import('./js/session.js');
    const {journalEntries}=await import('./js/journal.js');
    const {loadBanks}=await import('./js/bank.js');
    const {backup}=await import('./js/results.js');
    const db=await openStorage(),banks=await loadBanks(),classes=[];
    for (const c of (await readAll(db)).classes){
      const students=Array.from({length:35},(_,i)=>({id:c.id+'-s'+i,active:true,displayName:'',fullName:'Тест '+(i+1)}));
      classes.push(await saveClass(db,{...c,students},c.revision));
    }
    const date='2026-12-10',rng=()=>.999;
    for(let i=0;i<6;i++){
      const roster=classes[i%5],bank=banks.find(b=>b.id===(i%2?'lit-7-taras-bulba-iv-v':'ru-7-participle'));
      let s=createSession(roster,bank,{date,title:'Урок '+(i+1),topics:bank.topics,
        present:roster.students.map(s=>s.id),notToday:[roster.students.at(-1).id],
        settings:{nameMode:'number',reading:bank.reading,answer:bank.answer,target:5}},
        rng,new Date(date+'T08:30:00').getTime()+3600000*i);
      function step(type,fields={}){
        s=transition(s,{type,...fields},bank,{now:s.updatedAt+1000,elapsed:150,rng});
      }
      step('begin');
      for (const grade of [4,5,3,2,4]){step('open');step('grade',{grade});}
      step(i===5?'unfinished':'completed');
      await saveSession(db,s,undefined,bank);
      for(const index of [0,1]) s=await saveTransfer(db,journalEntries(s)[index],true);
      if(i===0||i===5){
        const revision=s.revision;
        step('correct',{studentId:roster.students[0].id,grade:5,reason:'Тест'});
        await saveSession(db,s,revision);
      }
    }
    const data=await readAll(db);db.close();
    return JSON.stringify(await backup(data));
  });
  const data=JSON.parse(copy);
  assert.equal(data.version,5);
  const target=await offline();
  const restored=await target.eval(async copy=>{
    const {openStorage,readAll,importStorage}=await import('./js/storage.js');
    const {parseBackup}=await import('./js/results.js');
    const db=await openStorage(),prior=await readAll(db);
    if(prior.sessions.length||prior.classes.some(c=>c.students.length))throw Error('Нужен пустой профиль');
    await importStorage(db,await parseBackup(copy),'restore',prior);
    const {sessions,classes}=await readAll(db);db.close();
    return {sessions,classes};
  },copy);
  assert.deepEqual(restored,{sessions:data.sessions,classes:data.classes});
  await target.goto(base+'history.html?journal=1');
  await target.value('#journal-date','2026-12-10');
  const count=q=>target.eval(q=>document.querySelectorAll(q).length,q);
  assert.equal(await count('.journal-work'),6);
  assert.equal(await count('.journal-row'),30);
  assert.equal(await count('.journal-row :checked'),10);
  assert.equal(await count('[data-transfer=changed]'),2);
  await target.value('#journal-mode','pending');
  assert.equal(await count('.journal-row'),20);
  for(const n of [8,3,3,3,3]){
    await target.click('Следующий класс');
    const initial=await count('.journal-row');
    assert.equal(initial,n);
    for(let left=initial;left>0;left--){
      await target.eval(()=>document.querySelector('.journal-row input').click());
      await until(async()=>await count('.journal-row')===left-1,'подтверждение записи');
    }
  }
  await target.value('#journal-class','');
  await target.value('#journal-mode','all');
  assert.equal(await count('.journal-row :checked'),30);
  assert.equal(await count('[data-transfer=changed]'),0);
  await source.goto(base+'history.html?journal=1');
  await source.value('#journal-date','2026-12-10');
  assert.equal(await source.eval(()=>document.querySelectorAll('.journal-row :checked').length),10);
  assert.deepEqual([...source.issues,...target.issues],[]);
  console.log('PASS J13: 6 уроков, 5 классов по 35, 30 отметок, JSON v5 восстановлен офлайн в пустом профиле. Все классы и работы совпали. 10 перенесены, 2 исправлены, 18 ожидают. Подтверждены все 30, исходный профиль не изменился.');
  await target.close();await source.close();
});
