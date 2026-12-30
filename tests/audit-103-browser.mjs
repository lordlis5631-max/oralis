import assert from 'node:assert/strict';
import {readFile,mkdir,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {parseBackup} from '../js/results.js';
import {until} from './chromium.mjs';

const contains=(page,word)=>until(()=>page.eval((word)=>document.body.innerText.includes(word),word),word);
const waitDownload=(directory,name)=>until(async ()=>(await readdir(directory)).includes(name),name);
const read=(page)=>page.eval(async ()=>{
  const {openStorage,readAll}=await import('./js/storage.js');
  const db=await openStorage();
  try{return await readAll(db);}finally{db.close();}
});
const session=(data,id)=>data.sessions.find((work)=>work.id===id);
const roster=(data,id)=>data.classes.find((group)=>group.id===id);

async function seedClasses(page) {
  return page.eval(async ()=>{
    const {openStorage,getOne,saveClass,saveSession}=await import('./js/storage.js');
    const {createSession,transition}=await import('./js/session.js');
    const {loadBanks}=await import('./js/bank.js');
    const [bank]=await loadBanks();
    const db=await openStorage();
    try {
      const first=await getOne(db,'classes','class-0'), second=await getOne(db,'classes','class-1');
      const students=[
        {id:'one',fullName:'Списков Алексей',displayName:'Первый',active:true},
        {id:'two',fullName:'Списков Алексей',displayName:'Второй',active:true},
        {id:'three',fullName:'Тестов Даниил',displayName:'',active:true}
      ];
      const a=await saveClass(db,{...first,students},first.revision);
      const b=await saveClass(db,{...second,students:[{id:'separate',fullName:'Списков Алексей',displayName:'',active:true}]},second.revision);
      async function seed(group,title,commands) {
        let s=createSession(group,bank,{present:group.students.map((p)=>p.id),title,topics:bank.topics,date:'2026-12-07',
          settings:{delivery:'auto',reading:10,answer:80,planned:70,nameMode:'number'}},()=>.999);
        for (const command of commands) s=transition(s,command,bank,{now:s.updatedAt+500,elapsed:100,rng:()=>0});
        await saveSession(db,s,undefined,bank);
        return s.id;
      }
      const main=await seed(a,'История 7А',[{type:'begin'},{type:'replace',reason:'technical'},{type:'grade',grade:2},
        {type:'grade',grade:4},{type:'grade',grade:5}]);
      const retained=await seed(b,'История 7Г',[{type:'begin'},{type:'grade',grade:5}]);
      const lock=await seed(a,'Незавершённая 7А',[{type:'unfinished'}]);
      return {first:a.id,second:b.id,main,retained,lock};
    } finally {db.close();}
  });
}

async function choosePupil(page,number) {
  await page.eval((number)=>{
    const button=[...document.querySelectorAll('tbody button[aria-label^="Удалить"]')].find((item)=>item.getAttribute('aria-label').endsWith('№ '+number));
    if (!button) throw new Error('В списке нет ученика № '+number);
    button.focus();
    button.click();
  },number);
}
async function confirm(page,mode) {
  await page.value('dialog[open] select',mode);
  const initiallyDisabled=await page.eval(()=>[...document.querySelectorAll('dialog[open] button')].find((b)=>b.textContent==='Удалить окончательно').disabled);
  assert.equal(initiallyDisabled,true);
  await page.eval(()=>document.querySelector('dialog[open] input[type=checkbox]').click());
  await page.click('Удалить окончательно');
}
async function closeBlocker(page,id) {
  await page.eval(async (id)=>{
    const {openStorage,getOne,saveSession}=await import('./js/storage.js');
    const {transition}=await import('./js/session.js');
    const db=await openStorage();
    try {
      const current=await getOne(db,'sessions',id);
      await saveSession(db,transition(current,{type:'completed'},null),current.revision);
    } finally {db.close();}
  },id);
}

async function verifyBlockers(page,base,ids,before) {
  await page.goto(base+'classes.html');
  await page.click('Удалить класс');
  await page.eval(()=>document.querySelector('dialog[open] input[type=checkbox]').click());
  await confirm(page,'erase');
  await contains(page,'Сначала завершите связанную проверочную «Незавершённая 7А»');
  assert.deepEqual(await read(page),before);
  await page.click('Отмена');
  await choosePupil(page,1);
  await confirm(page,'keep');
  await contains(page,'Сначала завершите связанную проверочную «Незавершённая 7А»');
  assert.deepEqual(await read(page),before);
  await page.click('Отмена');
  await closeBlocker(page,ids.lock);
  console.log('PASS AUD-12: незавершённый сеанс блокирует удаление класса и ученика до записи');
}

async function archiveRoundTrip(page) {
  await page.eval(()=>[...document.querySelectorAll('label')].find((l)=>l.textContent==='Показать архив').click());
  const button=(label)=>page.eval((label)=>{
    const row=[...document.querySelectorAll('tbody tr')].find((item)=>item.querySelector('td').textContent==='3');
    const control=[...row.querySelectorAll('button')].find((item)=>item.textContent===label);
    control.click();
  },label);
  await button('В архив');
  await until(async ()=>(await read(page)).classes.find((g)=>g.id==='class-0').students.find((s)=>s.id==='three').active===false,'архив ученика');
  await button('Вернуть');
  await until(async ()=>(await read(page)).classes.find((g)=>g.id==='class-0').students.find((s)=>s.id==='three').active===true,'восстановление ученика');
  await page.click('Архивировать класс');
  await until(async ()=>(await read(page)).classes.find((g)=>g.id==='class-0').archived,'архив класса');
  await page.click('Вернуть класс');
  await until(async ()=>(await read(page)).classes.find((g)=>g.id==='class-0').archived===false,'восстановление класса');
  await page.eval(()=>[...document.querySelectorAll('label')].find((l)=>l.textContent==='Показать архив').click());
}

async function removePupils(page,base,ids,before,screenshots) {
  await choosePupil(page,1);
  assert.ok(await page.eval(()=>document.querySelector('dialog[open]').innerText.includes('7А · Списков Алексей · № 1')));
  await confirm(page,'keep');
  await contains(page,'Ученик удалён из списка.');
  const kept=await read(page);
  assert.deepEqual(kept.sessions,before.sessions);
  assert.deepEqual(roster(kept,ids.first).students.map((s)=>[s.id,s.number]),[['two',2],['three',3]]);

  await choosePupil(page,2);
  assert.ok(await page.eval(()=>document.querySelector('dialog[open]').innerText.includes('7А · Списков Алексей · № 2')));
  await page.value('dialog[open] select','erase');
  await page.screenshot(join(screenshots,'29-aud12-delete-pupil-confirmation.png'));
  await page.click('Отмена');
  assert.deepEqual(await read(page),kept);
  await choosePupil(page,2);
  await confirm(page,'erase');
  await contains(page,'Ученик удалён из списка.');
  const erased=await read(page);
  const history=session(erased,ids.main);
  assert.deepEqual(roster(erased,ids.first).students.map((s)=>[s.id,s.number]),[['three',3]]);
  assert.deepEqual(history.classSnapshot.students.map((s)=>s.id),['one','three']);
  assert.ok(history.events.every((e)=>e.studentId!=='two'));
  assert.ok(history.attempts.every((a)=>a.studentId!=='two'));
  assert.ok(history.results.every((r)=>r.studentId!=='two'));
  assert.equal(Object.hasOwn(history.attendance,'two'),false);
  assert.deepEqual(history.usedTicketIds,session(kept,ids.main).usedTicketIds);
  assert.deepEqual(session(erased,ids.retained),session(kept,ids.retained));
  await page.goto(base+'history.html?id='+ids.main);
  const results=await page.eval(()=>({
    metrics:[...document.querySelectorAll('.metrics strong')].map((el)=>el.textContent),
    calls:[...document.querySelectorAll('tbody tr')].map((r)=>[r.dataset.resultRow,r.cells[4].textContent])
  }));
  assert.deepEqual(results.metrics.slice(0,2),['2','3,5']);
  assert.deepEqual(await page.eval(()=>[...document.querySelectorAll('.grade-bar')].map(el=>[el.firstChild.textContent,el.lastChild.textContent])),
    [['5','1'],['4','0'],['3','0'],['2','1']]);
  assert.deepEqual(Object.fromEntries(results.calls),{one:'1',three:'3'});
  await page.screenshot(join(screenshots,'30-aud11-aud12-history-after-deletion.png'),true);
  console.log('PASS AUD-11 AUD-12: два режима удаления ученика, пересчёт ведомости, исторический вызов третьего остался № 3');
}

async function removeClasses(page,base,ids,downloads,screenshots) {
  const prior=await read(page);
  await page.goto(base+'classes.html');
  await page.click('7Г · 1');
  await page.click('Удалить класс');
  await confirm(page,'keep');
  await contains(page,'Класс удалён из списка.');
  const kept=await read(page);
  assert.equal(roster(kept,ids.second),undefined);
  assert.deepEqual(kept.sessions,prior.sessions);
  await page.click('7А · 1');
  await page.click('Удалить класс');
  await page.value('dialog[open] select','erase');
  await page.screenshot(join(screenshots,'31-aud12-delete-class-with-history.png'));
  await page.click('Скачать копию перед удалением');
  await waitDownload(downloads,'oralis-before-roster-deletion.json');
  const copy=await parseBackup(await readFile(join(downloads,'oralis-before-roster-deletion.json'),'utf8'));
  assert.deepEqual(copy.sessions,kept.sessions);
  assert.deepEqual(copy.classes,kept.classes);
  await confirm(page,'erase');
  await contains(page,'Класс удалён из списка.');
  const after=await read(page);
  assert.equal(roster(after,ids.first),undefined);
  assert.deepEqual(after.sessions,[session(kept,ids.retained)]);
  assert.deepEqual(after.banks,kept.banks);
  console.log('PASS AUD-12: оба режима удаления класса, скачиваемая резервная копия, другая ведомость сохранена');
}

async function verifyRestore(chrome,page,base,downloads,context) {
  await mkdir(downloads,{recursive:true});
  const before=await read(page);
  await chrome.api.call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads,browserContextId:context});
  await page.goto(base+'backup.html');
  await page.click('Скачать резервную копию JSON');
  await waitDownload(downloads,'oralis-backup.json');
  const freshContext=await chrome.context();
  const fresh=await chrome.tab(freshContext);
  await chrome.api.call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads,browserContextId:freshContext});
  await fresh.goto(base+'backup.html');
  await fresh.upload('input[type=file]',join(downloads,'oralis-backup.json'));
  await contains(fresh,'Предпросмотр копии');
  await fresh.value('select','restore');
  await fresh.click('Применить копию');
  await fresh.click('Скачать текущую копию');
  await waitDownload(downloads,'oralis-before-restore.json');
  await fresh.eval(()=>document.querySelector('dialog[open] input[type=checkbox]').click());
  await fresh.click('Подтвердить импорт');
  await contains(fresh,'Импорт завершён.');
  assert.deepEqual(await read(fresh),before);
  await fresh.close();
}

export async function audit103Browser(chrome,base,temp,screenshots) {
  const context=await chrome.context();
  const page=await chrome.tab(context);
  await page.size(1366,768);
  await page.goto(base+'classes.html');
  const ids=await seedClasses(page);
  const before=await read(page);
  const downloads=join(temp,'audit-103-downloads');
  await mkdir(downloads,{recursive:true});
  await chrome.api.call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads,browserContextId:context});
  await verifyBlockers(page,base,ids,before);
  await archiveRoundTrip(page);
  const staleSetup=await chrome.tab(context);
  await staleSetup.goto(base+'assessment.html');
  await contains(staleSetup,'3 из 3');
  const staleHistory=await chrome.tab(context);
  await staleHistory.goto(base+'history.html?id='+ids.main);
  await page.call('Page.bringToFront');
  await removePupils(page,base,ids,await read(page),screenshots);
  const afterPupils=await read(page);
  await staleSetup.click('Начать проверочную');
  await contains(staleSetup,'Список класса изменился. Откройте настройки проверочной заново.');
  assert.deepEqual(await read(page),afterPupils);
  await staleSetup.close();
  await staleHistory.click('JSON');
  await waitDownload(downloads,'oralis-session.json');
  const exported=await parseBackup(await readFile(join(downloads,'oralis-session.json'),'utf8'));
  assert.deepEqual(exported.classes,[roster(afterPupils,ids.first)]);
  assert.deepEqual(exported.sessions,[session(afterPupils,ids.main)]);
  await staleHistory.close();
  await verifyRestore(chrome,page,base,join(downloads,'after-pupil'),context);
  await chrome.api.call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads,browserContextId:context});
  await removeClasses(page,base,ids,downloads,screenshots);
  await verifyRestore(chrome,page,base,downloads,context);
  assert.deepEqual(page.issues,[]);
  await page.close();
  console.log('PASS AUD-12: выгрузка из старой вкладки и полное восстановление копий после удаления ученика и класса');
}
