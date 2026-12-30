import assert from 'node:assert/strict';
import {readFile,mkdir,readdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {runInNewContext} from 'node:vm';
import {backup,parseBackup} from '../js/results.js';
import {parseTable} from '../js/roster.js';
import {readWorkbook} from '../js/workbook.js';
import {until} from './chromium.mjs';

const contains=(page,word)=>until(()=>page.eval((word)=>document.body.innerText.includes(word),word),word);
const waitDownload=(directory,name)=>until(async ()=>(await readdir(directory)).includes(name),name);
const read=(page)=>page.eval(async ()=>{
  const {openStorage,readAll}=await import('./js/storage.js');
  const db=await openStorage();const result=await readAll(db);db.close();return result;
});

async function attendanceAndMigration(chrome,base,screenshots) {
  const page=await chrome.tab(await chrome.context());
  await page.size(1024,768);
  await page.goto(base+'data/catalog.json',false);
  await until(()=>page.eval(()=>document.readyState==='complete'&&location.pathname.endsWith('/catalog.json')),'новый профиль');
  await page.eval(()=>new Promise((resolve,reject)=>{
    const req=indexedDB.open('oralis-workspace',1);
    req.onupgradeneeded=()=>{
      const db=req.result;
      const classes=db.createObjectStore('classes',{keyPath:'id'});
      classes.add({id:'legacy',name:'7А',revision:4,updatedAt:123,archived:false,students:[
        {id:'one',fullName:'Фикстуров Даниил',displayName:'',active:true},
        {id:'two',fullName:'Фикстуров Даниил',displayName:'',active:true}
      ]});
      db.createObjectStore('sessions',{keyPath:'id'});
      db.createObjectStore('banks',{keyPath:'key'});
    };
    req.onsuccess=()=>{req.result.close();resolve();};
    req.onerror=()=>reject(req.error);
  }));
  await page.goto(base+'assessment.html');
  await contains(page,'Фикстуров Даниил · № 2');
  const labels=await page.eval(()=>[...document.querySelectorAll('.attendance-list label')].map((e)=>e.textContent));
  assert.deepEqual(labels,['Фикстуров Даниил · № 1','Фикстуров Даниил · № 2']);
  await page.eval(()=>document.querySelector('input[data-student="two"]').click());
  await contains(page,'1 из 2');
  await page.screenshot(join(screenshots,'24-aud08-attendance-legacy-names.png'));
  await page.click('Сразу открыть билет');
  await page.click('Начать проверочную');
  await contains(page,'Вызвать первого ученика');
  const saved=(await read(page)).sessions[0];
  assert.deepEqual(saved.attendance,{one:'waiting',two:'absent'});
  assert.equal(saved.settings.nameMode,'number');
  assert.equal((await read(page)).classes[0].revision,4);
  await page.click('Вызвать первого ученика');
  await contains(page,'Отвечает: Ученик № 1');
  assert.ok(await page.eval(()=>!document.body.innerText.includes('Фикстуров')&&!document.querySelector('.result-actions')));
  await page.screenshot(join(screenshots,'25-aud09-number-projector-1024.png'));
  await page.close();
  console.log('PASS AUD-08 AUD-09: миграция IndexedDB 1→2, номера в старом списке, отсутствие по ID, проектор по умолчанию');
}

async function seedSessions(page) {
  return page.eval(async ()=>{
    const {openStorage,getOne,saveClass,saveSession}=await import('./js/storage.js');
    const {loadBanks}=await import('./js/bank.js');
    const {createSession,transition}=await import('./js/session.js');
    const [bank]=await loadBanks();
    const db=await openStorage();
    const original=await getOne(db,'classes','class-0');
    const roster=await saveClass(db,{...original,students:[
      {id:'one',fullName:'Сценариев Андрей',displayName:'',active:true},
      {id:'two',fullName:'Сценариев Андрей',displayName:'',active:true}
    ]},original.revision);
    const options={present:['one','two'],date:'2026-12-07',topics:bank.topics,
      settings:{delivery:'auto',reading:10,answer:80,planned:70,nameMode:'number'}};
    const sessions=[];
    for (const title of ['Работа для удаления','Проверочная для сверки']) {
      let s=createSession(roster,bank,{...options,title},()=>.99,0);
      for (const cmd of [{type:'begin'},{type:'replace',reason:'technical'},{type:'grade',grade:2},{type:'grade',grade:5}]) {
        s=transition(s,cmd,bank,{now:s.updatedAt+500,elapsed:100,rng:()=>0});
      }
      await saveSession(db,s,undefined,bank);
      sessions.push(s);
    }
    db.close();
    return sessions;
  });
}
async function rejectIncomplete(page,temp,base,original) {
  await page.goto(base+'backup.html');
  for(const type of ['grade','issue']) {
    const bad=structuredClone(await backup(original));
    bad.sessions[0].events=bad.sessions[0].events.filter((e)=>e.type!==type);
    const name=join(temp,'missing-'+type+'.json');
    await writeFile(name,JSON.stringify(bad));
    await page.upload('input[type=file]',name);
    await contains(page,type==='grade'?'журнал должен содержать выдачу каждого сохранённого билета':'в журнале отсутствует выдача перед отметкой');
    assert.deepEqual(await read(page),original);
    assert.ok(await page.eval(()=>![...document.querySelectorAll('button')].some((b)=>b.textContent==='Применить копию')));
  }
  console.log('PASS AUD-07: импорт с пропущенными выдачами или отметками отклонён до записи');
}
const rowMenu=(page,id)=>page.eval((id)=>{
  for (const menu of document.querySelectorAll('.result-actions')) menu.open=false;
  document.querySelector('[data-result-row="'+id+'"] .result-actions').open=true;
},id);
const session=(data,id)=>data.sessions.find((s)=>s.id===id);

async function editAndRemove(page,base,original,targets,screenshots) {
  const [target,other]=targets;
  await page.size(1366,768);
  await page.goto(base+'history.html?id='+target.id);
  await rowMenu(page,'one');
  await page.screenshot(join(screenshots,'26-aud10-result-menu.png'));
  await page.click('Исправить отметку');
  await contains(page,'Сценариев Андрей · № 1');
  await page.value('dialog[open] select','4');
  await page.value('dialog[open] input','Сверка с листом');
  await page.click('Подтвердить изменение');
  await contains(page,'Отметка изменена.');
  await contains(page,'4,5');
  await rowMenu(page,'one');
  await page.click('Аннулировать ответ');
  assert.ok(await page.eval(()=>document.querySelector('dialog[open]').innerText.includes('Сценариев Андрей · № 1')));
  await page.click('Отмена');
  assert.equal(session(await read(page),target.id).attendance.one,'graded');
  await rowMenu(page,'one');
  await page.click('Аннулировать ответ');
  await page.click('Подтвердить аннулирование');
  await contains(page,'Ответ аннулирован.');
  const annulled=session(await read(page),target.id);
  assert.equal(annulled.attendance.one,'annulled');
  assert.equal(annulled.attempts.length,target.attempts.length);
  assert.deepEqual(annulled.usedTicketIds,target.usedTicketIds);
  assert.equal(annulled.results.filter((r)=>r.supersededAt===null).length,1);
  assert.equal(annulled.events.find((event)=>event.type==='result_annulled').prior,4);
  await rowMenu(page,'one');
  await page.click('Удалить результат');
  assert.ok(await page.eval(()=>document.querySelector('dialog[open]').innerText.includes('Сценариев Андрей · № 1')));
  await page.screenshot(join(screenshots,'27-aud10-delete-answer-confirmation.png'));
  await page.click('Отмена');
  assert.deepEqual(session(await read(page),target.id),annulled);
  await rowMenu(page,'one');
  await page.click('Удалить результат');
  await page.click('Удалить результат окончательно');
  await contains(page,'Результат удалён.');
  const after=await read(page);
  const updated=session(after,target.id);
  assert.equal(updated.attendance.one,'ungraded');
  assert.ok(await page.eval(()=>!document.querySelector('[data-result-row="one"] .result-actions')));
  assert.deepEqual(updated.attempts,target.attempts.filter((a)=>a.studentId==='two'));
  assert.deepEqual(updated.results,target.results.filter((r)=>r.studentId==='two'));
  assert.deepEqual(updated.usedTicketIds,target.usedTicketIds);
  assert.deepEqual(session(after,other.id),other);
  assert.deepEqual(after.classes,original.classes);
  assert.ok(await page.eval(()=>document.querySelector('.metrics strong').textContent==='1'&&
    document.querySelectorAll('.metrics strong')[1].textContent==='5'));
  return updated;
}

async function exportsAndRestore(chrome,page,base,context,downloads,updated,other) {
  await chrome.api.call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads,browserContextId:context});
  for (const format of ['XLSX','CSV','JSON']) await page.click(format);
  for (const name of ['oralis-vedomost.xlsx','oralis-vedomost.csv','oralis-session.json']) await waitDownload(downloads,name);
  const json=await parseBackup(await readFile(join(downloads,'oralis-session.json'),'utf8'));
  assert.deepEqual(json.sessions,[updated]);
  const csv=parseTable(await readFile(join(downloads,'oralis-vedomost.csv'),'utf8'),';');
  assert.equal(csv.find((row)=>row.at(-1)==='1')[1],'');
  assert.equal(csv.find((row)=>row.at(-1)==='2')[1],'5');
  assert.equal(csv.find((row)=>row.at(-1)==='2')[4],'2');
  const workbookContext={ArrayBuffer,Uint8Array};
  runInNewContext(await readFile('vendor/xlsx-0.20.3.js','utf8'),workbookContext);
  const api=workbookContext.XLSX;
  const book=readWorkbook(api,Uint8Array.from(await readFile(join(downloads,'oralis-vedomost.xlsx'))).buffer);
  const results=api.utils.sheet_to_json(book.Sheets.Ведомость,{header:1,defval:null});
  const attempts=api.utils.sheet_to_json(book.Sheets.Попытки,{header:1});
  assert.equal(results.find((row)=>row.at(-1)===1)[1],null);
  assert.equal(results.find((row)=>row.at(-1)===2)[1],5);
  assert.equal(results.find((row)=>row.at(-1)===2)[4],2);
  assert.equal(attempts.length,2);
  await page.goto(base+'backup.html');
  await page.click('Скачать резервную копию JSON');
  await waitDownload(downloads,'oralis-backup.json');
  const fresh=await chrome.tab(await chrome.context());
  await fresh.goto(base+'backup.html');
  await fresh.upload('input[type=file]',join(downloads,'oralis-backup.json'));
  await contains(fresh,'Предпросмотр копии');
  await fresh.click('Применить копию');
  await fresh.click('Подтвердить импорт');
  await contains(fresh,'Импорт завершён.');
  const imported=await read(fresh);
  assert.deepEqual(session(imported,updated.id),updated);
  assert.deepEqual(session(imported,other.id),other);
  await fresh.close();
}

async function deleteWork(page,base,updated,other,classes) {
  await page.goto(base+'history.html');
  await page.eval(()=>[...document.querySelectorAll('.history-item')].find((item)=>item.textContent.includes('Работа для удаления'))
    .querySelector('.result-actions').open=true);
  await page.click('Удалить проверочную');
  assert.ok(await page.eval(()=>document.querySelector('dialog[open]').innerText.includes('7А · Работа для удаления · 07.12.2026')));
  await page.click('Отмена');
  assert.deepEqual(session(await read(page),updated.id),updated);
  await page.eval(()=>[...document.querySelectorAll('.history-item')].find(item=>item.textContent.includes('Работа для удаления')).querySelector('.result-actions summary').click());
  await page.click('Удалить проверочную');
  await page.click('Удалить проверочную окончательно');
  await contains(page,'Проверочная удалена из истории.');
  const after=await read(page);
  assert.deepEqual(after.sessions,[other]);
  assert.deepEqual(after.classes,classes);
}

async function resetLocal(chrome,page,base,context,downloads,other,screenshots) {
  const parallel=await chrome.tab(context);
  await parallel.goto(base+'classes.html');
  await contains(parallel,'Сценариев Андрей');
  await page.goto(base+'backup.html');
  await page.eval(async ()=>{
    const {openStorage,getOne}=await import('./js/storage.js');
    window.priorDb=await openStorage();
    window.priorRoster=await getOne(window.priorDb,'classes','class-0');
    localStorage.setItem('oralis-history-density','compact');
    localStorage.setItem('another-app','keep');
    const cache=await caches.open('another-app-cache');
    await cache.put(location.origin+'/foreign',new Response('keep'));
    await new Promise((resolve,reject)=>{
      const req=indexedDB.open('another-app-db',1);
      req.onupgradeneeded=()=>req.result.createObjectStore('keep').add('keep',1);
      req.onsuccess=()=>{req.result.close();resolve();};
      req.onerror=()=>reject(req.error);
    });
  });
  const before=await read(page);
  await page.click('Удалить локальные данные');
  assert.ok(await page.eval(()=>[...document.querySelectorAll('dialog[open] button')].find((b)=>b.textContent==='Удалить все данные').disabled));
  await page.click('Отмена');
  assert.deepEqual(await read(page),before);
  await parallel.eval(()=>new Promise((resolve,reject)=>{
    navigator.locks.request('oralis-assessment',()=>new Promise((release)=>{
      window.releaseTestAssessment=release;
      resolve();
    })).catch(reject);
  }));
  await page.click('Удалить локальные данные');
  await page.eval(()=>document.querySelector('dialog[open] input[type=checkbox]').click());
  await page.click('Удалить все данные');
  await contains(page,'Закройте вкладку проведения проверочной');
  assert.deepEqual(await read(page),before);
  await page.click('Отмена');
  await parallel.eval(()=>window.releaseTestAssessment());
  await page.click('Удалить локальные данные');
  // Chromium может отложить снимок фоновой страницы, пока активна параллельная вкладка.
  await page.call('Page.bringToFront');
  await page.screenshot(join(screenshots,'28-reset-local-confirmation.png'));
  await page.click('Скачать копию перед удалением');
  await waitDownload(downloads,'oralis-before-clear.json');
  const recovered=await parseBackup(await readFile(join(downloads,'oralis-before-clear.json'),'utf8'));
  assert.deepEqual(recovered.sessions,[other]);
  await page.eval(()=>document.querySelector('dialog[open] input[type=checkbox]').click());
  await page.click('Удалить все данные');
  await contains(page,'Локальные данные Oralis удалены.');
  const reset=await read(page);
  assert.deepEqual([reset.sessions,reset.banks],[[],[]]);
  assert.equal(reset.classes.length,5);
  assert.ok(reset.classes.every((r)=>r.students.length===0));
  await contains(parallel,'В списке 0');
  assert.ok(await parallel.eval(()=>!document.body.innerText.includes('Сценариев Андрей')));
  await assert.rejects(page.eval(async ()=>{
    const {saveClass}=await import('./js/storage.js');
    const roster=window.priorRoster;
    try{await saveClass(window.priorDb,roster,0);}finally{window.priorDb.close();}
  }),/сброшены/);
  const keys=await page.eval(async ()=>{
    const cache=await caches.open('another-app-cache');
    const foreign=await (await cache.match(location.origin+'/foreign')).text();
    const foreignDb=await new Promise((resolve,reject)=>{
      const req=indexedDB.open('another-app-db');
      req.onerror=reject;req.onsuccess=()=>resolve(req.result);
    });
    const data=await new Promise((resolve,reject)=>{
      const req=foreignDb.transaction('keep').objectStore('keep').get(1);
      req.onerror=reject;req.onsuccess=()=>resolve(req.result);
    });
    foreignDb.close();
    return [localStorage.getItem('oralis-history-density'),localStorage.getItem('another-app'),foreign,data];
  });
  assert.deepEqual(keys,[null,'keep','keep','keep']);
  await parallel.close();
  console.log('PASS RESET: отмена, копия, атомарное удаление, защита от устаревшей вкладки, сохранность соседних хранилищ');
}

export async function audit102Browser(chrome,base,temp,screenshots) {
  await attendanceAndMigration(chrome,base,screenshots);
  const context=await chrome.context();
  const page=await chrome.tab(context);
  await page.goto(base);
  const targets=await seedSessions(page);
  const original=await read(page);
  const downloads=join(temp,'audit-102-downloads');
  await mkdir(downloads,{recursive:true});
  await rejectIncomplete(page,temp,base,original);
  const updated=await editAndRemove(page,base,original,targets,screenshots);
  await exportsAndRestore(chrome,page,base,context,downloads,updated,targets[1]);
  await deleteWork(page,base,updated,targets[1],original.classes);
  console.log('PASS AUD-10: целевые исправление, аннулирование, удаление ответа и сеанса, статистика, XLSX/CSV/JSON и импорт');
  await resetLocal(chrome,page,base,context,downloads,targets[1],screenshots);
  await page.close();
}

