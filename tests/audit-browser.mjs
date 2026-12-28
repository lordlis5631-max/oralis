import assert from 'node:assert/strict';
import {readFile,mkdir,readdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {until} from './chromium.mjs';
import {sealBank} from '../js/bank.js';
import {parseBackup} from '../js/results.js';

const contains=(page,word)=>until(()=>page.eval((word)=>document.body.innerText.includes(word),word),word);
const read=(page)=>page.eval(async ()=>{
  const {openStorage,readAll}=await import('./js/storage.js');
  const db=await openStorage();const result=await readAll(db);db.close();return result;
});
const lookup=async (page,id)=>(await read(page)).sessions.find((s)=>s.id===id);
const expect=async (page,id,f,text)=>until(async ()=>f(await lookup(page,id)),text);
const noOverflow=(page)=>page.eval(()=>document.documentElement.scrollWidth<=innerWidth);
const waitDownload=(directory,name)=>until(async ()=>(await readdir(directory)).includes(name),name);
const networkOff={offline:true,latency:0,downloadThroughput:0,uploadThroughput:0};

async function compactHistory(page,base,id,screenshots) {
  await page.size(680,900);
  await page.goto(base+'history.html?id='+id);
  await page.click('Компактная ведомость');
  assert.equal(await page.eval(()=>document.querySelectorAll('thead th').length),2);
  assert.ok(await noOverflow(page));
  assert.ok(await page.eval(()=>{
    const table=document.querySelector('.results-table');
    table.scrollTop=table.scrollHeight;
    const top=table.querySelector('th').getBoundingClientRect().top;
    const fixed=Math.abs(top-table.getBoundingClientRect().top)<3;
    table.scrollTop=0;
    return fixed&&table.scrollWidth<=table.clientWidth;
  }));
  await page.screenshot(join(screenshots,'18-history-compact-680.png'));
  await page.value('input[type=search]','Примеров Даниил');
  const names=await page.eval(()=>[...document.querySelectorAll('.compact-person>div:first-child')].map((node)=>node.textContent));
  assert.deepEqual(names,['Примеров Даниил · № 3','Примеров Даниил · № 4']);
  await page.eval(()=>{document.querySelector('tbody .result-attempts').open=true;document.querySelector('tbody .result-actions').open=true;});
  await contains(page,'Исправить отметку');
  await page.screenshot(join(screenshots,'19-history-duplicate-names.png'));
  await page.goto(base+'history.html?id='+id);
  assert.ok(await page.eval(()=>!!document.querySelector('.history-compact')));
  await page.click('Полная ведомость');
  assert.equal(await page.eval(()=>document.querySelectorAll('thead th').length),8);
  console.log('PASS UI: двухколоночная ведомость в окне 680 px, закреплённая шапка, попытки, различение двух совпадающих ФИ');
}

async function startExhaustion(chrome,base) {
  const context=await chrome.context();
  const page=await chrome.tab(context);
  await page.size(1024,768);
  await page.goto(base+'classes.html');
  const id=await page.eval(async ()=>{
    const {openStorage,saveSession}=await import('./js/storage.js');
    const {loadBanks,sealBank}=await import('./js/bank.js');
    const {createSession}=await import('./js/session.js');
    const db=await openStorage();
    const [main]=await loadBanks();
    const {snapshotHash,snapshotVersion,...fields}=main;
    const id='auditor-bank',version='2.1.0',hash='d'.repeat(64);
    const bank=await sealBank({...fields,id,version,hash,key:id+'@'+version+'#'+hash,tickets:main.tickets.slice(0,2)});
    const students=[{id:'one',fullName:'Примеров Даниил',displayName:'',active:true},{id:'two',fullName:'Примеров Даниил',displayName:'',active:true}];
    const session=createSession({id:'auditor-class',name:'7А',students},bank,
      {present:['one','two'],title:'Причастие',date:'2026-12-07',topics:bank.topics,settings:{delivery:'auto',reading:10,answer:80,nameMode:'full',planned:70}},()=>.999);
    await saveSession(db,session,undefined,bank);db.close();
    return session.id;
  });
  const url=base+'assessment.html?id='+id;
  await page.goto(url);
  await page.click('Вызвать первого ученика');
  await contains(page,'Примеров Даниил · № 1');
  await page.key('r','KeyR');
  await expect(page,id,(s)=>s.usedTicketIds.length===2,'второй билет');
  await page.key('r','KeyR');
  await contains(page,'Билеты закончились');
  const paused=await lookup(page,id);
  await page.click('Отозвать запрос замены');
  await contains(page,'Продолжить текущий ответ?');
  await page.click('Отмена');
  assert.equal((await lookup(page,id)).blocked,true);
  await page.click('Сохранить незавершённой');
  await contains(page,'Проверочная сохранена');
  await page.goto(url);
  await contains(page,'Билеты закончились');
  return {page,context,id,paused};
}

async function portableBank(chrome,base,temp,page,context,id) {
  const downloads=join(temp,'audit-downloads');
  await mkdir(downloads,{recursive:true});
  await chrome.api.call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads,browserContextId:context});
  await page.goto(base+'history.html?id='+id);
  await page.click('Скачать банк для ключей');
  const name='oralis-bank-v2.1.0.json';
  await waitDownload(downloads,name);
  const path=join(downloads,name);
  const file=JSON.parse(await readFile(path,'utf8'));
  assert.deepEqual(Object.keys(file).sort(),['bank','format','version']);
  assert.ok(!JSON.stringify(file).includes('Примеров Даниил'));
  const phone=await chrome.tab(await chrome.context());
  await phone.size(390,844,true);
  await phone.goto(base+'keys.html');
  await until(()=>phone.eval(()=>!!navigator.serviceWorker.controller),'кэш независимого телефона');
  assert.equal((await read(phone)).sessions.length,0);
  assert.ok(await phone.eval(()=>[...document.querySelectorAll('select option')].every((o)=>!o.textContent.includes('v2.1.0'))));
  await phone.eval(()=>{document.querySelector('.key-import').open=true;});
  await phone.upload('.key-import input[type=file]',path);
  await contains(phone,'Версия банка доступна на этом устройстве');
  await phone.value('#ticket-lookup','001');
  await contains(phone,'Билет 001');
  assert.ok(await phone.eval(()=>document.querySelector('.key-heading').textContent.includes('v2.1.0')));
  const conflict=structuredClone(file);
  delete conflict.bank.snapshotVersion;
  delete conflict.bank.snapshotHash;
  conflict.bank.tickets[0].blocks[0].items[0].answer='Конфликт версий';
  conflict.bank=await sealBank(conflict.bank);
  const conflictingFile=join(temp,'bank-conflict.json');
  await writeFile(conflictingFile,JSON.stringify(conflict));
  await phone.upload('.key-import input[type=file]',conflictingFile);
  await contains(phone,'разные снимки');
  assert.equal((await read(phone)).banks[0].snapshotHash,file.bank.snapshotHash);
  await assert.rejects(phone.eval(async (bank)=>{
    const {openStorage,saveBank}=await import('./js/storage.js');
    const db=await openStorage();
    try {await saveBank(db,bank);}finally{db.close();}
  },conflict.bank),/разные снимки/);
  const mismatched=structuredClone(file);
  mismatched.bank.tickets[0].blocks[0].items[0].answer='Повреждённое значение';
  await writeFile(conflictingFile,JSON.stringify(mismatched));
  await phone.upload('.key-import input[type=file]',conflictingFile);
  await contains(phone,'контрольная сумма снимка не совпадает');
  await phone.call('Network.emulateNetworkConditions',networkOff);
  await phone.goto(base+'keys.html');
  await phone.value('#ticket-lookup','001');
  await contains(phone,'Билет 001');
  assert.ok(await phone.eval(()=>document.querySelector('.key-heading').textContent.includes('v2.1.0')));
  const offline=await read(phone);
  assert.equal(offline.sessions.length,0);
  assert.equal(offline.banks[0].snapshotHash,file.bank.snapshotHash);
  await phone.close();
  console.log('PASS AUD-03: публичный банк без персональных данных, независимый профиль офлайн, отказ при порче и конфликте');
}

async function oldCopyRestore(chrome,base,temp,page,context,id) {
  const downloads=join(temp,'audit-downloads');
  await mkdir(downloads,{recursive:true});
  await chrome.api.call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads,browserContextId:context});
  await page.click('Скачать сеанс JSON');
  await waitDownload(downloads,'oralis-session.json');
  const data=await parseBackup(await readFile(join(downloads,'oralis-session.json'),'utf8'));
  assert.equal(data.sessions[0].id,id);
  assert.equal(data.sessions[0].currentStudentId,null);
  assert.equal(data.sessions[0].results[0].grade,4);
  assert.deepEqual(data.sessions[0].queue,['two']);
  data.version=1;
  for (const bank of data.banks) {
    delete bank.snapshotVersion;
    delete bank.snapshotHash;
  }
  data.sessions[0].events.at(-1).studentId=null;
  const legacy=join(temp,'legacy-exhausted.json');
  await writeFile(legacy,JSON.stringify(data));
  const clean=await chrome.tab(await chrome.context());
  await clean.goto(base+'backup.html');
  await clean.upload('input[type=file]',legacy);
  await contains(clean,'Копия версии 1');
  await clean.click('Применить копию');
  await clean.click('Продолжить импорт');
  await contains(clean,'Добавить записи из копии?');
  await clean.click('Подтвердить импорт');
  await contains(clean,'Импорт завершён');
  const s=await lookup(clean,id);
  assert.equal(s.blocked,true);
  assert.deepEqual(s.queue,['two']);
  assert.deepEqual(s.usedTicketIds,data.sessions[0].usedTicketIds);
  assert.deepEqual(s.results,data.sessions[0].results);
  assert.equal(Object.hasOwn(s.events.at(-1),'studentId'),false);
  assert.match((await read(clean)).banks[0].snapshotHash,/^[a-f0-9]{64}$/);
  await clean.close();
  console.log('PASS AUD-01: JSON с исчерпанием между учениками и миграция версии 1 в отдельном профиле');
}

async function finalDeparture(page,base,id) {
  await page.goto(base+'history.html?id='+id);
  await page.eval(async (id)=>{
    const {openStorage,getOne,saveSession}=await import('./js/storage.js');
    const {createSession}=await import('./js/session.js');
    const db=await openStorage();
    const older=await getOne(db,'sessions',id);
    const bank=await getOne(db,'banks',older.bankKey);
    const students=older.classSnapshot.students;
    const session=createSession({id:older.classId,name:'7А',students},bank,
      {present:[students[1].id],title:'Уход с урока',date:older.date,topics:older.topics,settings:older.settings},()=>.99);
    await saveSession(db,session,undefined,bank);
    window.testDeparture=session.id;
    db.close();
  },id);
  const departure=await page.eval(()=>window.testDeparture);
  await page.goto(base+'assessment.html?id='+departure);
  await page.click('Меню учителя');
  await page.click('Открыть меню учителя');
  await page.click('Ушёл');
  await contains(page,'Проверочная завершена');
  const done=await lookup(page,departure);
  assert.equal(done.state,'completed');
  assert.equal(done.attendance.two,'left_ungraded');
  assert.deepEqual(done.results,[]);
  console.log('PASS AUD-05: уход последнего ожидающего закрывает сеанс через меню учителя');
}

export async function auditBrowser(chrome,base,temp,online,screenshots) {
  await compactHistory(online.page,base,online.session.id,screenshots);
  const {page,context,id,paused}=await startExhaustion(chrome,base);
  await page.screenshot(join(screenshots,'20-aud06-exhaustion-1024.png'));
  await page.click('Отозвать запрос замены');
  await page.screenshot(join(screenshots,'21-aud06-withdraw-confirmation.png'));
  await page.click('Продолжить с текущим билетом');
  await contains(page,'Примеров Даниил · № 1');
  const current=await lookup(page,id);
  assert.equal(current.currentAttemptId,paused.currentAttemptId);
  assert.deepEqual(current.usedTicketIds,paused.usedTicketIds);
  assert.equal(current.attempts.at(-1).clock.spent,paused.attempts.at(-1).clock.spent);
  assert.equal(current.events.at(-1).type,'replacement_withdrawn');
  await page.screenshot(join(screenshots,'22-projector-duplicate-name-1024.png'));
  await page.size(1366,768);
  await page.screenshot(join(screenshots,'23-projector-duplicate-name-1366.png'));
  await wait(450);
  await page.key('4','Digit4');
  await contains(page,'Билеты закончились');
  assert.equal((await lookup(page,id)).currentStudentId,null);
  assert.ok(await page.eval(()=>![...document.querySelectorAll('button')].some((b)=>b.textContent==='Отозвать запрос замены')));
  console.log('PASS AUD-06: безопасный отзыв замены после восстановления, прежняя попытка и время, следующий билет не повторяется');
  await oldCopyRestore(chrome,base,temp,page,context,id);
  await page.click('Завершить с текущими результатами');
  await page.click('Завершить проверочную');
  await contains(page,'Проверочная завершена');
  assert.equal((await lookup(page,id)).results.length,1);
  await portableBank(chrome,base,temp,page,context,id);
  await finalDeparture(page,base,id);
  await page.close();
}
