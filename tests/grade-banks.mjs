import {isolated,until} from './chromium.mjs';
import assert from 'node:assert/strict';
// В одном профиле по шесть ответов на каждую редакцию, в том числе на обе редакции одной темы.
await isolated(async(chrome,root)=>{
  const p=await chrome.tab(await chrome.context());
  await p.goto(root);
  await until(()=>p.eval(()=>!!navigator.serviceWorker.controller),'кэш');
  await p.call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  const counts=await p.eval(async()=>{
    const {openStorage,getOne,saveClass,saveSession,readAll}=await import('./js/storage.js');
    const {createSession,transition}=await import('./js/session.js');
    const {loadBanks}=await import('./js/bank.js');
    const {responseDate}=await import('./js/rotation.js');
    const db=await openStorage(),banks=await loadBanks(),rng=()=>.999;
    const c=await getOne(db,'classes','class-0');
    if(c.students.length||(await readAll(db)).sessions.length)throw Error('Профиль занят');
    const students=['Тест Первый','Тест Второй'].map((fullName,n)=>({fullName,id:'p'+n,active:true,displayName:''}));
    const roster=await saveClass(db,{...c,students},c.revision);
    let i=0;
    for(const bank of banks) for(const grade of [5,2,3,4,4,5]){
      const at=+new Date(2026,0,1+i++,10);
      let s=createSession(roster,bank,{date:responseDate(at),title:bank.topics[0],topics:bank.topics,
        present:students.map(x=>x.id),settings:{reading:bank.reading,answer:bank.answer,nameMode:'number'}},rng,at);
      for(const type of ['begin','open','grade','completed'])s=transition(s,{type,grade},bank,{now:s.updatedAt+1000,elapsed:300,rng});
      await saveSession(db,s,undefined,bank);
    }
    db.close();return [banks.length,i];
  });
  await p.goto(root+'classes.html');
  await p.eval(()=>document.querySelector('.student-name').click());
  await until(()=>p.eval(()=>!!document.querySelector('.student-trend')),'аналитика');
  assert.deepEqual(counts,[12,72]);
  assert.deepEqual(await p.eval(()=>[
    document.querySelectorAll('[data-trend=up]').length,
    document.querySelectorAll('.student-review').length,
    document.querySelector('.student-overview strong').textContent
  ]),[11,0,'3,83']);
  assert.deepEqual(await p.eval(()=>[...document.querySelectorAll('.student-topic-line.numeric')]
    .map(n=>+n.children[1].textContent).sort((a,b)=>a-b)),[...Array(10).fill(6),12]);
  for(const [w,h] of [[1366,768],[1093,614],[683,384],[360,640],[320,568]]){
    await p.size(w,h,w<500);
    const bad=await p.eval(()=>{
      const d=document.querySelector('dialog');
      const selectors='.student-body,.student-view,.student-overview,.student-topic-line,.student-trend,.student-answer,.student-scores';
      return [d,...d.querySelectorAll(selectors)].filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.className);
    });
    assert.deepEqual(bad,[],String(w));
  }
  for(const [subject,n] of [['Русский язык',4],['Литература',7]]){
    await p.value('#student-subject',subject);
    assert.equal(await p.eval(()=>document.querySelectorAll('.student-trend').length),n);
  }
  assert.deepEqual(p.issues,[]);
  await p.close();
  console.log('PASS все банки без сети · записей каталога '+counts[0]+' · ответов '+counts[1]+' · 11 тем · 4 по русскому языку и 7 по литературе · средний балл 3,83 · нет горизонтальной прокрутки при 1366×768, 1093×614, 683×384, 360×640, 320×568.');
});
