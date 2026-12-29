// Дополнительная проверка длинной истории в чистом профиле без сети.
import assert from 'node:assert/strict';
import {isolated,until} from './chromium.mjs';

await isolated(async(chrome,base)=>{
  const p=await chrome.tab(await chrome.context());
  await p.goto(base);
  await until(()=>p.eval(()=>!!navigator.serviceWorker.controller),'подготовка офлайн');
  await p.call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  const expected=await p.eval(async()=>{
    const {openStorage,readAll,importStorage,localSet}=await import('./js/storage.js');
    const {createSession,transition}=await import('./js/session.js');
    const {responseDate}=await import('./js/rotation.js');
    const {loadBanks}=await import('./js/bank.js');
    const bank=(await loadBanks()).find(b=>b.id==='ru-7-participle');
    const db=await openStorage(),prior=await readAll(db);
    let seed=42;
    const rng=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2**32);
    const sessions=[],classes=[],counts={};
    for(const row of prior.classes) {
      const students=Array.from({length:35},(_,i)=>({id:row.id+'-s'+i,fullName:'Тест '+i,displayName:'',active:true}));
      const roster={...row,students};
      classes.push(roster);
      const present=students.map(s=>s.id);
      for(let t=0;t<60;t++) {
        const time=new Date(2024,0,1+t,9).getTime();
        let s=createSession(roster,bank,{date:responseDate(time),title:'Проба '+t,topics:bank.topics,present,
          settings:{reading:10,answer:80,nameMode:'number',target:5}},rng,time);
        function act(type){s=transition(s,{type,grade:4},bank,{now:s.updatedAt+1000,elapsed:400,rng});}
        act('begin');
        for (let k=0;k<5;k++) {act('open');act('grade');}
        act('completed');
        for(const {studentId} of s.results) counts[studentId]=(counts[studentId]??0)+1;
        sessions.push(s);
      }
    }
    const selected=classes.at(-1).id;
    localSet('class',selected);
    await importStorage(db,{classes,sessions,banks:[bank]},'restore',prior);
    db.close();
    return {counts,selected,last:sessions.at(-1).results.map(r=>r.studentId)};
  });
  await p.goto(base+'assessment.html');
  await p.click('Равномерно');
  await p.value('#rotation-since','2024-01-01');
  await p.eval(()=>document.querySelector('[data-coverage=subject]').click());
  await p.value('.coverage-panel select','class');
  const counts=await p.eval(()=>[...document.querySelectorAll('[data-coverage-id]')].map(row=>[
    row.dataset.coverageId,Number(row.cells[1].textContent),row.cells[3].textContent]));
  assert.equal(counts.length,35);
  for (const [id,n,date] of counts) {
    assert.equal(n,expected.counts[id]??0);
    assert.equal(date!=='—',n>0);
  }
  assert.equal(counts.reduce((sum,[,n])=>sum+n,0),300);
  await p.eval(()=>document.querySelector('[data-preset-today]').click());
  await p.click('5 учеников');
  await p.click('Начать проверочную');
  await until(()=>p.eval(()=>document.body.innerText.includes('Вызвать первого ученика')),'запуск на длинной истории');
  const saved=await p.eval(async()=>{
    const {openStorage,readAll}=await import('./js/storage.js');
    const {backup,parseBackup}=await import('./js/results.js');
    const db=await openStorage();
    const source=await readAll(db);db.close();
    const copy=await parseBackup(JSON.stringify(await backup(source)));
    const fresh=copy.sessions.find(s=>s.state==='draft');
    return {queue:fresh.queue,roster:fresh.classId,version:copy.version,all:copy.sessions.length,
      same:JSON.stringify(source.sessions)===JSON.stringify(copy.sessions),
      results:copy.sessions.reduce((acc,s)=>acc+s.results.length,0)};
  });
  assert.equal(saved.roster,expected.selected);
  assert.equal(saved.queue.length,34);
  assert.equal(new Set(saved.queue).size,34);
  assert.ok(!saved.queue.includes(expected.selected+'-s0'));
  const order=saved.queue.map(id=>(expected.last.includes(id)?1000:0)+(expected.counts[id]??0));
  assert.deepEqual(order,[...order].sort((a,b)=>a-b));
  assert.deepEqual([saved.version,saved.all,saved.same,saved.results],[5,301,true,1500]);
  await p.goto(base+'history.html');
  const total=()=>p.eval(()=>document.querySelectorAll('.history-item').length);
  assert.equal(await total(),301);
  await p.value('#history-class',expected.selected);
  assert.equal(await total(),61);
  assert.deepEqual(p.issues,[]);
  console.log('PASS R08: 35 строк сводки сверены с независимым подсчётом 300 оценок класса, в истории 61 из 301');
  console.log('PASS длинная история офлайн · 5 классов по 35 · 300 завершённых работ · 1500 оценок · 34 в новой очереди · все 301 сеанс совпали после чтения JSON v5');
  await p.goto(base+'history.html?journal=1');
  await p.value('#journal-date','2024-02-29');
  assert.equal(await p.eval(()=>document.querySelectorAll('.journal-row').length),25);
  assert.equal(await p.eval(()=>document.querySelectorAll('.journal-work').length),5);
  await p.value('#journal-class',expected.selected);
  assert.equal(await p.eval(()=>document.querySelectorAll('.journal-row').length),5);
  await p.eval(()=>document.querySelector('.journal-row input').click());
  await until(()=>p.eval(()=>document.body.innerText.includes('Перенесено 1 из 5')),'перенос в длинной истории');
  await p.value('#journal-mode','pending');
  assert.equal(await p.eval(()=>document.querySelectorAll('.journal-row').length),4);
  assert.deepEqual(p.issues,[]);
  console.log('PASS J10: 29 февраля в длинной истории · 25 из 1500 отметок, 5 классов, флажок и фильтр офлайн');
  await p.value('#journal-class','');
  await p.value('#journal-mode','period');
  await p.value('#journal-from','2024-01-01');
  await p.value('#journal-to','2024-02-29');
  const remaining=()=>p.eval(()=>document.querySelectorAll('.journal-row').length);
  assert.equal(await remaining(),1499);
  await p.size(640,768);
  await p.eval(()=>{
    const boxes=document.querySelectorAll('.journal-row input');
    boxes[748].focus();boxes[748].scrollIntoView({block:'center'});
  });
  assert.ok(await p.eval(()=>Math.abs(document.querySelector('.journal-tools').getBoundingClientRect().top)<1));
  await p.click('К следующей');
  assert.equal(await p.eval(()=>[...document.querySelectorAll('.journal-row input')].indexOf(document.activeElement)),749);
  await p.key(' ','Space');
  await until(async()=>await remaining()===1498,'перенос в середине периода');
  assert.ok(await p.eval(()=>{
    const bar=document.querySelector('.journal-tools').getBoundingClientRect();
    const box=document.activeElement.getBoundingClientRect();
    return bar.top>=0&&bar.bottom<=box.top&&box.bottom<=innerHeight;
  }));
  await p.click('Отменить перенос');
  await until(async()=>await remaining()===1499,'отмена переноса в длинном списке');
  await p.value('#journal-mode','all');
  await p.click('Предыдущая дата');
  assert.equal(await p.eval(()=>document.querySelector('#journal-date').value),'2024-02-28');
  assert.deepEqual(p.issues,[]);
  console.log('PASS K12: период 60 дней, 1500 результатов, 1499 неперенесённых, видимость панели и фокуса в середине списка, перенос, отмена и переход даты');
  await p.goto(base+'classes.html');
  const first=await p.eval(()=>document.querySelector('.roster-layout [aria-pressed=true]').textContent);
  const sample=await p.eval(async()=>{
    const {openStorage,readAll}=await import('./js/storage.js');
    const db=await openStorage(),{classes}=await readAll(db,['classes']);db.close();
    return classes.map(c=>({label:c.name+' · '+c.students.length,ids:c.students.map(s=>s.id)}));
  });
  const ids=sample.find(c=>c.label===first).ids;
  const index=ids.reduce((best,id,i)=>expected.counts[id]>expected.counts[ids[best]]?i:best,0);
  const size=expected.counts[ids[index]];
  assert.ok(size>12);
  await p.eval(index=>document.querySelectorAll('.student-name')[index].click(),index);
  await until(()=>p.eval(()=>!!document.querySelector('.student-overview')),'карточка в длинной истории');
  assert.equal(await p.eval(()=>document.querySelectorAll('.student-answer').length),12);
  while(await p.eval(()=>!!document.querySelector('.student-timeline button'))) await p.click('Показать ещё');
  assert.equal(await p.eval(()=>document.querySelectorAll('.student-answer').length),size);
  assert.equal(await p.eval(()=>document.querySelector('.student-overview strong').textContent),'4');
  assert.deepEqual(p.issues,[]);
  assert.equal(await p.eval(()=>document.querySelector('[data-trend]').textContent),'Стабильно');
  assert.equal(await p.eval(()=>document.querySelectorAll('.student-scores span').length),5);
  assert.equal(await p.eval(()=>document.querySelectorAll('.student-review').length),0);
  console.log('PASS M10: 1500 оценок, стабильная серия из пяти четвёрок без подсказки');
  console.log('PASS P10: индивидуальная история из 1500 оценок, все '+size+' ответов совпали с независимым подсчётом, показ порциями офлайн');
  await p.close();
});
