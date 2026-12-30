import assert from 'node:assert/strict';
import {join} from 'node:path';
import {until} from './chromium.mjs';

const eq=assert.deepEqual;
const click=(p,q)=>p.eval(q=>{const el=document.querySelector(q);if(!el?.getClientRects().length)throw Error(q);el.focus();el.click();},q);
const text=(p,q)=>p.eval(q=>document.querySelector(q)?.innerText,q);
const has=(p,q)=>p.eval(q=>!!document.querySelector(q),q);
const see=(p,q)=>until(()=>has(p,q),q);
const offline=p=>p.call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
const row='[data-result-row="p0"] ';
const state=p=>p.eval(async()=>{
  const {openStorage,readAll}=await import('./js/storage.js');
  const db=await openStorage();
  try {return await readAll(db,['classes','sessions']);}finally{db.close();}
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
    const students=['Примерова Алёна','Примерова Алёна','Тестовый Ученик']
      .map((fullName,i)=>({fullName,id:'p'+i,displayName:'',number:i+1,active:true}));
    const group=await saveClass(db,{...roster,students,name:'8Т'},roster.revision);
    const rng=()=>.999,ids=[];
    for(const i of [1,2,3,4,5]){
      const b=banks.find(b=>b.id===(i===5?'ru-8-oge-2':'ru-8-oge-9'));
      const at=+new Date(2026,8,i,9);
      let s=createSession(group,b,{date:responseDate(at),topics:b.topics,title:b.topics[0],
        present:students.map(x=>x.id),settings:{reading:b.reading,answer:b.answer,nameMode:'number'}},rng,at);
      function step(type,fields={}){s=transition(s,{type,...fields},b,{now:s.updatedAt+1000,elapsed:300,rng});}
      step('begin');step('open');
      if(i===1)step('replace',{reason:'technical'});
      step('grade',{grade:i===3?5:4});step('open');step('grade',{grade:4});
      step(i===2?'unfinished':'completed');
      await saveSession(db,s,undefined,b);
      if(i===1)await saveTransfer(db,journalEntries(s).find(x=>x.student.id==='p0'),true);
      ids.push(s.id);
    }
    db.close();return ids;
  });
}
async function escape(p){
  await p.key('Escape');
  await until(async()=>!await has(p,'dialog'),'закрытие диалога');
}
async function open(p){
  await click(p,row+'.result-actions>summary');
  await click(p,row+'[data-review]');
  await see(p,'.review-dialog');
}
async function save(p,label='Сохранить'){
  await p.click(label);
  try {
    await until(async()=>!await has(p,'.review-dialog'),'запись разбора');
  } catch(e) {
    console.error(label,await text(p,'.review-dialog[open]'),p.issues);
    throw e;
  }
}
async function profile(p){
  await click(p,row+'.student-name');
  await see(p,'.student-view');
  await click(p,'.student-skills>summary');
}
async function fit(p,dir,name){
  for(const width of [1366,1024,640,541,540,390,360,320]){
    await p.size(width,width<500?820:768,width<500);
    const bad=await p.eval(()=>{
      const d=document.querySelector('dialog');
      d.scrollTop=0;
      document.activeElement.blur();
      if(d.matches('.student-history')) d.querySelector('.student-skills').scrollIntoView({block:'center'});
      return [d,...d.querySelectorAll('.review-grid,.review-body,.review-pair,.student-skills,.skill-line,summary,button')]
        .filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>[n.className,n.clientWidth,n.scrollWidth]);
    });
    eq(bad,[],width+' '+JSON.stringify(bad));
    await p.eval(()=>Promise.allSettled(document.getAnimations().map(a=>a.finished)));
    if([1366,360,320].includes(width))await p.screenshot(join(dir,'74-'+name+'-'+width+'.png'));
  }
  await p.size(1366,768);
}
export async function skillsBrowser(chrome,base,dir){
  const context=await chrome.context(),p=await chrome.tab(context);
  let other,sibling;
  try {
    await p.size(1366,768);await p.goto(base);
    await until(()=>p.eval(()=>!!navigator.serviceWorker.controller),'SW');
    const ids=await seed(p);
    const url=i=>base+'history.html?id='+ids[i-1];
    const work=async i=>(await state(p)).sessions.find(s=>s.id===ids[i-1]);
    await offline(p);
    await p.goto(url(5));eq(await has(p,'[data-review]'),false);
    await p.goto(url(1));
    const before=await work(1);
    await click(p,row+'.student-name');await see(p,'.student-view');
    eq(await has(p,'.student-skills'),false);await escape(p);
    await p.value('#grade-period','graded');
    await open(p);
    eq(await p.eval(()=>document.querySelectorAll('.review-choice').length),12);
    eq(await has(p,'.review-choice[aria-pressed=true]'),false);
    eq(await has(p,'.review-dialog .primary:disabled'),true);
    const choose=(i,v)=>p.eval((i,v)=>document.querySelectorAll('.review-pair')[i].querySelector('[data-value="'+v+'"]').click(),i,v);
    await p.eval(()=>document.querySelector('.review-choice').focus());
    const enter={key:'Enter',code:'Enter',windowsVirtualKeyCode:13};
    await p.call('Input.dispatchKeyEvent',{type:'keyDown',...enter,text:'\r'});
    await p.call('Input.dispatchKeyEvent',{type:'keyUp',...enter});
    eq(await has(p,'.review-choice[aria-pressed=true]'),true);
    await choose(0,1);
    eq(await has(p,'.review-choice[aria-pressed=true]'),false);
    await p.click('Всё верно');await escape(p);eq(await work(1),before);
    eq(await has(p,row+'.result-actions[open]'),false);
    await open(p);
    await p.click('Всё верно');
    assert.match(await text(p,'.review-summary'),/По шкале — 5 · В ведомости — 4/);
    await choose(3,0);await choose(5,0);
    await fit(p,dir,'review');
    await p.eval(()=>{
      const put=IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put=function(...args){
        const request=put.apply(this,args);
        if(this.name==='sessions'){IDBObjectStore.prototype.put=put;this.transaction.abort();}
        return request;
      };
    });
    await p.click('Сохранить');await see(p,'.review-dialog [role=alert]');
    eq(await work(1),before);
    eq(await p.eval(()=>document.querySelectorAll('.review-choice[aria-pressed=true]').length),6);
    await save(p);
    const after=await work(1);
    eq(after.attempts[1].oge9.marks,[[1,1],[1,0],[1,0]]);
    eq(after.attempts[0].oge9,undefined);
    eq(after.results,before.results);eq(after.results[0].inJournal,true);
    eq(await p.eval(()=>document.querySelector('#grade-period').value),'graded');
    eq(await text(p,row+'.review-status'),'Разобрано 6/6');
    console.log('PASS SK07: доступ по банку, отмена, фильтр, замена билета, отмена транзакции и повтор без потери флажка');
    await open(p);eq(await has(p,'.review-dialog .primary:disabled'),true);await escape(p);
    await p.goto(url(2));await p.size(390,844,true);
    const saved=await work(2);
    await open(p);await choose(0,1);await choose(1,0);
    assert.doesNotMatch(await text(p,'.review-summary'),/По шкале/);await save(p);
    eq((await work(2)).queue,saved.queue);eq((await work(2)).state,'unfinished');
    await p.goto(url(3));await open(p);await p.click('Всё верно');await choose(3,0);await save(p);
    await profile(p);await p.value('#student-topic','ru-8-oge-9');
    await click(p,'.student-skills>summary');
    const panel='.student-skills';
    assert.match(await text(p,panel),/Разобрано 3 из 4/);
    assert.match(await text(p,panel),/7 из 7 · 100%/);
    assert.match(await text(p,panel),/3 из 7 · 43%/);
    assert.match(await text(p,panel),/1\/3 → 0\/1 → 2\/3/);
    await fit(p,dir,'skills');
    await click(p,'.skill-line>summary');
    eq(await p.eval(()=>document.querySelector('.skill-line a').href),url(3));
    await p.value('#student-from','2026-09-03');await click(p,'.student-skills>summary');
    assert.match(await text(p,panel),/Один опрос/);
    await escape(p);
    await click(p,'[data-result-row="p1"] .student-name');await see(p,'.student-view');
    eq(await has(p,panel),false);await escape(p);
    console.log('PASS SK08: 320–1366 px, узкая ведомость, неполный разбор, тёзки, периоды, ссылки, 7/7 и 3/7');

    const copy=await p.eval(async()=>{
      const {openStorage,readAll}=await import('./js/storage.js');
      const {backup}=await import('./js/results.js');
      const db=await openStorage(),data=await readAll(db);db.close();
      return JSON.stringify(await backup(data));
    });
    eq(JSON.parse(copy).version,6);
    other=await chrome.tab(await chrome.context());
    await other.goto(base);
    await until(()=>other.eval(()=>!!navigator.serviceWorker.controller),'второй профиль');
    await offline(other);
    await other.eval(async raw=>{
      const {openStorage,readAll,importStorage}=await import('./js/storage.js');
      const {parseBackup}=await import('./js/results.js');
      const db=await openStorage(),prior=await readAll(db);
      if(prior.sessions.length||prior.classes.some(c=>c.students.length))throw Error('Нужен пустой профиль');
      await importStorage(db,await parseBackup(raw),'restore',prior);db.close();
    },copy);
    eq(await state(other),await state(p));
    await other.goto(url(1));await profile(other);
    assert.match(await text(other,panel),/3 из 7 · 43%/);
    console.log('PASS SK09: автономное восстановление JSON v6 во втором изолированном профиле, данные и доли совпали');

    sibling=await chrome.tab(context);
    await sibling.goto(url(3));await open(sibling);await sibling.click('Всё верно');
    await p.call('Page.bringToFront');
    await click(p,row+'.result-actions>summary');await p.click('Исправить отметку');
    await p.value('dialog select','3');await p.value('dialog input','Тест');
    await p.click('Подтвердить изменение');
    await until(async()=>await text(p,row+'.review-status')==='Сверить разбор','сверка');
    await until(async()=>!await has(p,'dialog'),'закрытие исправления');
    const revised=await work(3);
    await sibling.call('Page.bringToFront');
    await sibling.click('Сохранить');await see(sibling,'.review-dialog [role=alert]');
    assert.match(await text(sibling,'.review-dialog'),/другой вкладке/);eq(await work(3),revised);
    await p.call('Page.bringToFront');
    await profile(p);assert.match(await text(p,panel),/Разобрано 2 из 4 · Сверить 1/);
    await escape(p);await open(p);await save(p,'Подтвердить');
    await profile(p);assert.match(await text(p,panel),/Разобрано 3 из 4/);
    await escape(p);await open(p);await p.click('Сбросить');await save(p,'Удалить разбор');
    eq((await work(3)).results,revised.results);eq(await has(p,row+'.review-status'),false);
    await p.goto(url(1));await click(p,row+'.result-actions>summary');await p.click('Аннулировать ответ');
    await p.click('Подтвердить аннулирование');
    await until(async()=>!await has(p,row+'[data-review]'),'аннулирование');
    await until(async()=>!await has(p,'dialog'),'закрытие аннулирования');
    await profile(p);assert.match(await text(p,panel),/Разобрано 1 из 3/);await escape(p);
    await click(p,row+'.result-actions>summary');await p.click('Удалить результат');
    await p.click('Удалить результат окончательно');
    await until(async()=>!(await work(1)).attempts.some(a=>a.oge9),'удаление разбора');
    eq([...p.issues,...sibling.issues,...other.issues],[]);
    console.log('PASS SK10: конфликт вкладок, исправление и сверка, очистка, аннулирование и удаление вместе с попыткой');
  } finally {await p.close();await sibling?.close();await other?.close();}
}
