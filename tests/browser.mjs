import {lessonEndBrowser} from './lesson-end-browser.mjs';
import {nextLessonBrowser} from './next-lesson-browser.mjs';
import {sheetBrowser} from './sheet-browser.mjs';
import {homeBrowser} from './home-browser.mjs';
import {skillsBrowser} from './oge9-review-browser.mjs';
import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile,readdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {isolated,until} from './chromium.mjs';
import {parseBackup} from '../js/results.js';
import {extra,projectorNamesOnResume,workerUpgrade} from './acceptance-extra.mjs';
import {auditBrowser} from './audit-browser.mjs';
import {audit102Browser} from './audit-102-browser.mjs';
import {audit103Browser} from './audit-103-browser.mjs';
import {literatureBrowser} from './literature-browser.mjs';
import {oge2Browser} from './oge2-browser.mjs';
import {oge9Browser} from './oge9-browser.mjs';
import {nnBrowser} from './nn-browser.mjs';
import {securityBrowser} from './security-browser.mjs';
import {rotationBrowser} from './rotation-browser.mjs';
import {studentBrowser} from './student-history-browser.mjs';
import {journalBrowser,endOfDayBrowser} from './journal-browser.mjs';
import {coverageBrowser} from './coverage-browser.mjs';
import {classroomBrowser} from './classroom-browser.mjs';
import {lessonBrowser} from './lesson-browser.mjs';
import {finalBrowser} from './final-browser.mjs';

const screenshots=resolve(process.env.ORALIS_SCREENSHOTS??'docs/screenshots');
const scenario=JSON.parse(await readFile('tests/fixtures/scenario_7a.json','utf8'));
const roster=await readFile('tests/fixtures/7a_paste.txt','utf8');
const off={offline:true,latency:0,downloadThroughput:0,uploadThroughput:0};
const on={...off,offline:false};
const userDate='2026-12-07';
const found=(page,text)=>page.eval((text)=>document.body.innerText.includes(text),text);
const waitText=async (page,text)=>{
  try {return await until(()=>found(page,text),text);}
  catch(e) {console.error(await page.eval(()=>document.body.innerText.slice(0,2000)),page.issues);throw e;}
};
const shot=(page,name,enabled=true)=>enabled?page.screenshot(join(screenshots,name+'.png')):null;
const state=(page,names)=>page.eval(async (names)=>{
  const {openStorage,readAll}=await import('./js/storage.js');
  const db=await openStorage();const data=await readAll(db,names);db.close();return data;
},names);
const session=async (page)=>(await state(page,['sessions'])).sessions[0];
const visible=async (page)=>page.eval(()=>document.querySelector('.projector .ticket-number')?.textContent);
const fit=async (page)=>assert.ok(await page.eval(()=>document.documentElement.scrollWidth<=innerWidth),'Горизонтальный скролл');
const waitTicket=async (page)=>until(()=>visible(page),'открытие билета');
const setChecked=(page,selector,list)=>page.eval((selector,list)=>{
  const rows=[...document.querySelectorAll(selector)];
  for(const i of list) rows[i].click();
},selector,list);
async function worker(page) {
  await until(()=>page.eval(()=>!!navigator.serviceWorker.controller),'готовность SW');
}

async function setupRoster(page,base) {
  await page.goto(base+'classes.html');
  assert.equal((await state(page,['classes'])).classes.length,5);
  assert.ok((await state(page,['classes'])).classes.every((c)=>c.students.length===0));
  await page.click('Импорт списка');
  await page.value('textarea',roster);
  await page.click('Предпросмотр вставленного списка');
  await waitText(page,'Предпросмотр · 30');
  assert.ok(await found(page,'Совпадающие ФИ'));
  assert.ok(await page.eval(()=>[...document.querySelectorAll('dialog button')].find((b)=>b.textContent==='Сохранить список').disabled));
  await setChecked(page,'dialog .import-preview input[type=checkbox]',[0]);
  await page.click('Сохранить список');
  await until(async ()=>(await state(page,['classes'])).classes.find((c)=>c.name==='7А').students.length===30,'сохранение 7А');
  const saved=(await state(page,['classes'])).classes.find((c)=>c.name==='7А');
  assert.equal(new Set(saved.students.map((s)=>s.id)).size,30);
  assert.equal(saved.students[2].fullName,saved.students[3].fullName);
  return saved;
}
async function imports(page,base,temp) {
  await page.goto(base+'classes.html');
  await page.click('7Г · 0');
  await page.click('Импорт списка');
  await page.upload('dialog[open] input[type=file]','tests/fixtures/demo_rosters.xlsx');
  await waitText(page,'Предпросмотр · 30');
  await page.value('dialog[open] select','7Г');
  await waitText(page,'Предпросмотр · 32');
  await page.click('Отмена');
  assert.equal((await state(page,['classes'])).classes.find((c)=>c.name==='7Г').students.length,0);
  assert.equal(await page.eval(()=>document.activeElement?.textContent),'Импорт списка');
  await page.click('Импорт списка');
  await page.upload('dialog[open] input[type=file]','tests/fixtures/demo_rosters.xlsx');
  await waitText(page,'Предпросмотр · 30');
  await page.value('dialog[open] select','7Г');
  await waitText(page,'Предпросмотр · 32');
  await page.click('Сохранить список');
  await until(async ()=>(await state(page,['classes'])).classes.find((c)=>c.name==='7Г').students.length===32,'сохранение 7Г');
  await page.click('8А · 0');
  await page.click('Импорт списка');
  await page.upload('dialog[open] input[type=file]','tests/fixtures/unsafe_cells.csv');
  await waitText(page,'без формул и HTML');
  await page.click('Отмена');
  await writeFile(join(temp,'invalid.xlsx'),'не XLSX');
  await page.click('Импорт списка');
  await page.upload('dialog[open] input[type=file]',join(temp,'invalid.xlsx'));
  await waitText(page,'не является книгой XLSX');
  await page.click('Отмена');
  assert.equal((await state(page,['classes'])).classes.find((c)=>c.name==='8А').students.length,0);
  await page.click('Импорт списка');
  await page.upload('dialog[open] input[type=file]','tests/fixtures/import_edge_cases.csv');
  await waitText(page,'Предпросмотр · 4');
  await page.click('Отмена');
  await writeFile(join(temp,'import.json'),JSON.stringify({format:'oralis-roster',version:1,
    students:[{fullName:'Фикстуров Сергей',displayName:'Фикстуров'}]}));
  await page.click('Импорт списка');
  await page.upload('dialog[open] input[type=file]',join(temp,'import.json'));
  await waitText(page,'Предпросмотр · 1');
  await page.click('Сохранить список');
  await until(async ()=>(await state(page,['classes'])).classes.find((c)=>c.name==='8А').students.length===1,'импорт JSON');
  await page.click('Правка');
  await page.value('dialog[open] input','Фикстуров Сергей Иванович');
  await page.click('Сохранить');
  await waitText(page,'Фикстуров Сергей Иванович');
  await page.click('По алфавиту');
  console.log('PASS B01 B02 B09 B10 B12 V08: предпросмотр, подтверждение, отмена, JSON, XLSX, CSV');
}

async function cycle(chrome,context,base,temp,offline=false) {
  let page=await chrome.tab(context);
  const allow=!offline;
  await page.size(1366,768);
  await page.goto(base);
  if(await found(page,'Понятно')) await page.click('Понятно');
  await worker(page);
  if(offline) {
    await page.call('Network.emulateNetworkConditions',off);
    await page.goto(base+'bank.html');
    await waitText(page,'Банк билетов');
    await page.value('#ticket-lookup','001');
    await waitText(page,'Теория и доказательство');
    await page.goto(base+'backup.html');
    await waitText(page,'Резервное копирование');
  }
  const r=await setupRoster(page,base);
  if (allow) await imports(page,base,temp);
  assert.equal(r.students.length,30);
  await page.goto(base+'assessment.html');
  await page.value('input[type=date]',userDate);
  assert.ok(await found(page,'55 мин'));
  assert.ok(await found(page,'45 мин'));
  await fit(page);
  await shot(page,'02-setup-1366',allow);
  await page.size(1024,768);
  await fit(page);
  await shot(page,'03-setup-1024',allow);
  await page.click('Снять отметки');
  assert.ok(await found(page,'хотя бы одного'));
  await page.click('Отметить всех');
  await setChecked(page,'[data-student]',scenario.initialAbsentIds.map((id)=>Number(id.slice(-3))-1));
  assert.ok(await found(page,'27 из 30'));
  await page.click('Сразу открыть билет');
  await page.click('Начать проверочную');
  await waitText(page,'Готовы начать проверочную?');
  const url=await page.eval(()=>location.href);
  await page.goto(base);
  await page.size(1366,768);
  await waitText(page,'Готова к началу');
  await page.click('Продолжить');
  await waitText(page,'Готовы начать проверочную?');
  await page.click('Вызвать первого ученика');
  await waitTicket(page);
  assert.ok(await found(page,'Ознакомление'));
  assert.ok(!await found(page,'Памятка оценивания'));
  if(allow) {
    await page.size(1366,768);
    await shot(page,'04-projector-1366',true);
    await page.size(1024,768);
    await shot(page,'05-projector-1024',true);
  }
  const first=(await session(page)).currentStudentId;
  await wait(440);
  const firstTicket=await visible(page);
  const before=performance.now();
  await page.key('5','Digit5');
  await page.key('5','Digit5',0,true);
  await page.key('5','Digit5');
  await until(async ()=>(await session(page)).results.length===1,'первая оценка');
  await until(async ()=>(await visible(page))!==firstTicket,'следующий билет в DOM');
  const gradeDelay=Math.round(performance.now()-before);
  let s=await session(page);
  assert.equal(s.results[0].studentId,first);
  assert.equal(s.attempts.length,2);
  assert.equal(s.results[0].grade,5);
  const second=s.currentStudentId;
  for(let i=0;i<3;i++) {
    await page.key('к','KeyR');
    await until(async ()=>(await session(page)).attempts.length===3+i,'замена '+i);
    if(allow && i===1) {
      const expected=await session(page);
      await page.goto(url);
      await waitText(page,'Восстановление проверочной');
      const saved=await session(page);
      assert.equal(saved.currentAttemptId,expected.currentAttemptId);
      assert.deepEqual(saved.usedTicketIds,expected.usedTicketIds);
      assert.equal(saved.currentStudentId,second);
      await page.click('Продолжить ответ');
      await waitTicket(page);
    }
  }
  s=await session(page);
  assert.equal(s.currentStudentId,second);
  assert.equal(s.results.length,1);
  assert.equal(s.events.filter((e)=>e.type==='replace').length,3);
  assert.ok(s.attempts.at(-1).clock.spent<1000);
  await page.key(' ','Space');
  await waitText(page,'Проверочная приостановлена');
  const paused=(await session(page)).attempts.at(-1).clock.spent;
  await shot(page,'08-paused',allow);
  await wait(300);
  assert.equal((await session(page)).attempts.at(-1).clock.spent,paused);
  await page.key(' ','Space');
  await waitTicket(page);
  await page.key('ы','KeyS');
  await until(async ()=>(await session(page)).queue.at(-1)===second,'отложение');
  const third=(await session(page)).currentStudentId;
  await wait(440);
  await page.key('2','Numpad2');
  await until(async ()=>(await session(page)).results.length===2,'оценка с цифровой клавиатуры');
  const fourth=(await session(page)).currentStudentId;
  await page.key('z','KeyZ',2);
  await waitText(page,'Исправление результата');
  s=await session(page);
  assert.equal(s.queue[0],fourth);
  assert.equal(s.correction.prior,2);
  assert.equal(s.currentStudentId,third);
  assert.equal(s.attempts.at(-1).status,'interrupted');
  await page.click('К предупреждению');
  await waitText(page,'При дублировании экрана');
  assert.ok(!await found(page,r.students.find((p)=>p.id===third).fullName));
  await page.click('Открыть меню учителя');
  await page.click('Поставить 4');
  await waitTicket(page);
  await until(async ()=>(await session(page)).currentStudentId===fourth,'возврат к ученику');
  assert.equal((await session(page)).results.filter((result)=>result.studentId===third&&result.supersededAt===null).length,1);
  const original=await session(page);
  await page.close();
  page=await chrome.tab(context);
  if(offline) await page.call('Network.emulateNetworkConditions',off);
  await page.goto(url);
  await waitText(page,'Восстановление проверочной');
  const restored=await session(page);
  assert.deepEqual(restored.usedTicketIds,original.usedTicketIds);
  assert.deepEqual(restored.queue,original.queue);
  assert.deepEqual(restored.results,original.results);
  assert.equal(restored.currentAttemptId,original.currentAttemptId);
  await page.click('Меню учителя');
  await page.click('Открыть меню учителя');
  await page.click('Добавить в очередь');
  const late=r.students[27].id;
  await until(async ()=>(await session(page)).queue.includes(late),'поздний приход');
  await page.click('Возобновить');
  await waitTicket(page);
  if(allow) {
    await page.key('и','KeyB');
    await waitText(page,'Проверочная приостановлена');
    assert.equal(await visible(page),undefined);
    await page.key('и','KeyB');
    await page.click('Продолжить ответ');
    await waitTicket(page);
    await page.key('а','KeyF');
    await until(()=>page.eval(()=>!!document.fullscreenElement),'F — fullscreen');
    await page.eval(()=>document.exitFullscreen());
    await waitText(page,'При дублировании экрана');
    await page.click('Назад');
    await page.click('Продолжить ответ');
    await waitTicket(page);
    await page.eval(()=>{
      const previous=IDBDatabase.prototype.transaction;
      window.oralisOriginalTransaction=previous;
      let armed=true;
      IDBDatabase.prototype.transaction=function(stores,mode,...rest) {
        if(armed&&mode==='readwrite'&&stores.includes('sessions')) {
          armed=false;
          throw new DOMException('Проверочный отказ записи','QuotaExceededError');
        }
        return previous.call(this,stores,mode,...rest);
      };
    });
    const gradeCount=(await session(page)).results.length;
    await wait(450);
    await page.key('3','Digit3');
    await waitText(page,'Не удалось сохранить данные');
    await page.size(1024,768);
    await shot(page,'12-save-error',true);
    assert.equal((await session(page)).results.length,gradeCount);
    assert.equal(await visible(page),undefined);
    await page.click('Повторить сохранение');
    await waitTicket(page);
    assert.equal((await session(page)).results.length,gradeCount+1);
    await page.eval(()=>{
      IDBDatabase.prototype.transaction=window.oralisOriginalTransaction;
      const original=IDBObjectStore.prototype.put;
      window.oralisOriginalPut=original;
      let armed=true;
      IDBObjectStore.prototype.put=function(record,...args) {
        const request=original.call(this,record,...args);
        if(armed&&this.name==='sessions'&&record.events.at(-1)?.type==='issue') {
          armed=false;
          this.transaction.abort();
        }
        return request;
      };
    });
    const transactionBefore=await session(page);
    await wait(450);
    await page.key('3','Digit3');
    await waitText(page,'Не удалось сохранить данные');
    const interrupted=await session(page);
    assert.deepEqual(interrupted.results,transactionBefore.results);
    assert.deepEqual(interrupted.usedTicketIds,transactionBefore.usedTicketIds);
    assert.equal(interrupted.currentStudentId,transactionBefore.currentStudentId);
    await page.click('Повторить сохранение');
    await waitTicket(page);
    assert.equal((await session(page)).results.length,transactionBefore.results.length+1);
    await page.eval(()=>{IDBObjectStore.prototype.put=window.oralisOriginalPut;});
    const competing=await chrome.tab(context);
    await competing.goto(url);
    await waitText(competing,'Проверочная открыта в другой вкладке');
    await competing.close();
  }
  let checked=0;
  while ((s=await session(page)).state==='active') {
    const n=s.results.length;
    await wait(440);
    if(checked===0) {
      await page.click('Управление');
      await page.click('3');
    } else await page.key(String(2+checked%4),'Digit'+(2+checked%4));
    await until(async ()=>(await session(page)).results.length===n+1,'оценка '+n);
    checked++;
    if (allow && (await session(page)).results.filter((r)=>r.supersededAt===null).length===10) {
      const expected=await session(page);
      await page.close();
      page=await chrome.tab(context);
      await page.goto(url);
      await waitText(page,'Восстановление проверочной');
      const loaded=await session(page);
      assert.deepEqual(loaded.results,expected.results);
      assert.deepEqual(loaded.queue,expected.queue);
      assert.deepEqual(loaded.usedTicketIds,expected.usedTicketIds);
      await workerUpgrade(page,base);
      await page.click('Продолжить ответ');
      await waitTicket(page);
    }
    if (allow && (await session(page)).queue.length===10) {
      await page.key('Escape');
      await waitText(page,'При дублировании экрана');
      await page.click('Открыть меню учителя');
      await page.click('Сохранить и закончить урок');
      await waitText(page,'Проверочная сохранена');
      const saved=await session(page);
      assert.equal(saved.state,'unfinished');
      assert.equal(saved.queue.length,10);
      await page.goto(base);
      await page.size(1366,768);
      await waitText(page,'Незавершённая');
      await shot(page,'01-home-unfinished',true);
      await page.goto(url);
      await waitText(page,'Восстановление проверочной');
      await page.click('Продолжить ответ');
      await waitTicket(page);
    }
  }
  await waitText(page,'Проверочная завершена');
  assert.equal(s.results.filter((r)=>r.supersededAt===null).length,28);
  assert.equal(new Set(s.usedTicketIds).size,s.usedTicketIds.length);
  assert.ok(r.students.slice(28).every((p)=>s.attendance[p.id]==='absent'&&!s.results.some((value)=>value.studentId===p.id)));
  await page.click('Открыть ведомость');
  await page.size(1366,768);
  await waitText(page,'Средняя отметка');
  await fit(page);
  await shot(page,'09-history',allow);
  const downloads=join(temp,offline?'off':'on');
  await mkdir(downloads,{recursive:true});
  await chrome.api.call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads,browserContextId:context});
  for(const format of ['XLSX','CSV','JSON']) await page.click(format);
  await until(async ()=>(await readdir(downloads)).filter((name)=>!name.endsWith('.crdownload')).length===3,
    'загрузки '+downloads,10000);
  const exported=await parseBackup(await readFile(join(downloads,'oralis-session.json'),'utf8'));
  assert.deepEqual(exported.sessions[0].results,s.results);
  assert.deepEqual(exported.sessions[0].usedTicketIds,s.usedTicketIds);
  const phone=await chrome.tab(context);
  if(offline) await phone.call('Network.emulateNetworkConditions',off);
  await phone.size(360,640,true);
  await phone.goto(base+'keys.html');
  const finalNumber=exported.banks[0].tickets.find((t)=>t.id===s.usedTicketIds.at(-1)).number;
  await phone.value('#ticket-lookup',finalNumber);
  await waitText(phone,'Билет '+finalNumber);
  assert.ok(await found(phone,'v2.0.0'));
  await phone.close();
  assert.ok(page.requests.every((r)=>r.url.startsWith(base)||r.url.startsWith('blob:')||r.url.startsWith('data:')));
  assert.ok(page.requests.every((r)=>r.method==='GET'&&!r.postData));
  assert.deepEqual(page.issues,[]);
  console.log('PASS '+(offline?'OFFLINE':'ONLINE')+': 28 оценённых, '+s.usedTicketIds.length+' уникальных выдач, 2 отсутствующих, XLSX/CSV/JSON; первая оценка '+gradeDelay+' мс');
  return {page,session:s};
}
async function layout(chrome,base,context) {
  const page=await chrome.tab(context);
  await page.goto(base+'bank.html');
  const stats=[];
  for(const [width,height,full] of [[1024,768,true],[1366,768,true],[1024,690,false],[1366,690,false]]) {
    await page.size(width,height);
    if(full) await page.eval(()=>document.documentElement.requestFullscreen());
    const report=await page.eval(async ()=>{
      const {loadBanks}=await import('./js/bank.js');
      const {projector}=await import('./js/projector.js');
      const {createSession,transition}=await import('./js/session.js');
      const [bank]=await loadBanks();
      const p={id:'p',fullName:'Испытательная Александра-Виктория Константиновна',displayName:'',active:true};
      const root=document.querySelector('#app');
      const source=createSession({id:'c',name:'7А',students:[p]},bank,{present:['p'],topics:bank.topics,title:'Причастие',date:'2026-12-07',
        settings:{delivery:'auto',reading:10,answer:80,nameMode:'full',planned:70}},()=>0);
      const s=transition(source,{type:'begin'},bank,{rng:()=>0});
      let longest={height:0,length:0}, over=0, min=Infinity;
      for(const ticket of bank.tickets) {
        s.attempts[0].ticketId=ticket.id;
        const {node,measure}=projector(s,bank,{pause:()=>{},replace:()=>{},defer:()=>{},grade:()=>{},fullscreen:()=>{},menu:()=>{}});
        root.replaceChildren(node);
        measure();
        const body=node.querySelector('.ticket-body');
        const rect=body.getBoundingClientRect();
        const text=[...node.querySelectorAll('.task-text')];
        min=Math.min(min,...text.map((e)=>parseFloat(getComputedStyle(e).fontSize)));
        if(document.documentElement.scrollWidth>innerWidth || text.some((e)=>e.scrollWidth>e.clientWidth+1)) throw new Error('Горизонтальное переполнение '+ticket.number);
        if(rect.bottom>innerHeight) {
          over++;
          if(node.querySelector('.scroll-hint').hidden) throw new Error('Нет признака прокрутки '+ticket.number);
        }
        if(node.querySelectorAll('.ticket-block').length!==ticket.blocks.length) throw new Error('Потерян блок '+ticket.number);
        const length=text.reduce((n,e)=>n+e.textContent.length,0);
        if(length>longest.length) longest={number:ticket.number,length,height:rect.height};
      }
      s.attempts[0].ticketId=bank.tickets.find((t)=>t.number===longest.number).id;
      const pview=projector(s,bank,{pause:()=>{},replace:()=>{},defer:()=>{},grade:()=>{},fullscreen:()=>{},menu:()=>{}});
      root.replaceChildren(pview.node);pview.measure();
      return {longest,over,min,fullscreen:!!document.fullscreenElement,count:bank.tickets.length};
    });
    assert.equal(report.fullscreen,full);
    assert.equal(report.count,120);
    assert.ok(report.min>=22);
    await fit(page);
    if(full) {
      await shot(page,'0'+(width===1024?'6':'7')+'-longest-'+width);
      await page.eval(()=>document.exitFullscreen());
    }
    stats.push({width,height,...report});
  }
  console.log('PASS F01 V04: '+JSON.stringify(stats));
  await page.goto(base+'bank.html');
  await page.size(1366,768);
  await page.value('#ticket-lookup','051');
  await page.screenshot(join(screenshots,'14-bank.png'));
  const phone=await chrome.tab(await chrome.context());
  for(const [width,height] of [[360,640],[390,844]]) {
    await phone.size(width,height,true);
    await phone.goto(base+'keys.html');
    for(const n of ['1','01','001','120','0','121','текст']) {
      await phone.value('#ticket-lookup',n);
      await waitText(phone,/^0*1$/.test(n)?'Билет 001':n==='120'?'Билет 120':'Номер не найден');
    }
    const report=await phone.eval(async ()=>{
      const {loadBanks}=await import('./js/bank.js');
      const [bank]=await loadBanks();
      const {keyBody}=await import('./js/tickets-ui.js');
      const scratch=document.createElement('div');document.querySelector('.key-main').append(scratch);
      let longest={size:0};
      for(const t of bank.tickets) {
        scratch.replaceChildren(keyBody(t,bank));
        const metric=scratch.innerText.length;
        const keys=[...scratch.querySelectorAll('.key-item p > strong')].map((e)=>e.textContent);
        const expected=t.blocks.flatMap((b)=>b.items.map((item)=>item.answer));
        if (JSON.stringify(keys)!==JSON.stringify(expected)) throw new Error('Неверные ключи '+t.number);
        if(metric>longest.size)longest={size:metric,n:t.number};
        if(document.documentElement.scrollWidth>innerWidth) throw new Error('Переполнение ключа '+t.number);
      }
      scratch.remove();
      return longest;
    });
    assert.equal(await phone.eval(()=>document.querySelector('#ticket-lookup').inputMode),'numeric');
    await phone.value('#ticket-lookup',width===360?'047':report.n);
    await waitText(phone,'Памятка оценивания');
    await fit(phone);
    assert.ok(await phone.eval(()=>[...document.querySelectorAll('.key-toolbar button')].every((b)=>{
      const rect=b.getBoundingClientRect();return rect.width>=44&&rect.height>=44;
    })));
    assert.equal(await phone.eval(()=>document.querySelector('.key-card').dataset.keyMode),'brief');
    const briefHeight=await phone.eval(()=>document.querySelector('.key-card').getBoundingClientRect().height);
    await shot(phone,width===360?'10-keys-360':'11-keys-long-390');
    if(width===390) await phone.screenshot(join(screenshots,'13-keys-long-390-full.png'),true);
    await phone.click('Подробно');
    assert.equal(await phone.eval(()=>document.querySelector('.key-card').dataset.keyMode),'detail');
    assert.equal(await phone.eval(()=>document.querySelectorAll('.key-prompt').length),5);
    assert.ok(await phone.eval((height)=>document.querySelector('.key-card').getBoundingClientRect().height>height,briefHeight));
    await fit(phone);
    await phone.eval(async ()=>{
      await new Promise((resolve)=>requestAnimationFrame(resolve));
      await Promise.allSettled(document.getAnimations().map((animation)=>animation.finished));
    });
    await shot(phone,width===360?'16-keys-detail-360':'17-keys-detail-390');
    await phone.click('Кратко');
    await phone.click('Очистить');
    await waitText(phone,'Поиск по номеру');
  }
  assert.deepEqual(phone.issues,[]);
  await phone.close();
  await page.close();
  console.log('PASS F04 F05 F06 F07 V07: 240 отображений ключей, оба мобильных viewport, независимый профиль');
}

await isolated(async (chrome,base,temp)=>{
  console.log('Браузер:',(await chrome.api.call('Browser.getVersion')).product,'Node',process.version);
  await mkdir(screenshots,{recursive:true});
  if (process.argv.includes('--lesson-end')) return lessonEndBrowser(chrome,base,screenshots);
  if (process.argv.includes('--next-lesson')) return nextLessonBrowser(chrome,base,screenshots);
  if (process.argv.includes('--sheet')) return sheetBrowser(chrome,base,screenshots);
  if (process.argv.includes('--home')) return homeBrowser(chrome,base,screenshots);
  if (process.argv.includes('--skills')) return skillsBrowser(chrome,base,screenshots);
  if (process.argv.includes('--student')) return studentBrowser(chrome,base,screenshots);
  if (process.argv.includes('--day')) return endOfDayBrowser(chrome,base,temp,screenshots);
  if (process.argv.includes('--journal')) return journalBrowser(chrome,base,screenshots);
  if (process.argv.includes('--coverage')) return coverageBrowser(chrome,base,screenshots);
  if (process.argv.includes('--classroom')) return classroomBrowser(chrome,temp,screenshots);
  if (process.argv.includes('--rotation')) return rotationBrowser(chrome,base,screenshots);
  if (process.argv.includes('--lesson')) return lessonBrowser(chrome,base,screenshots);
  if (process.argv.includes('--final')) {
    await finalBrowser(chrome,base,temp,screenshots);
    return;
  }
  if (process.argv.includes('--security')) {
    await securityBrowser(chrome,base,screenshots);
    return;
  }
  if (process.argv.includes('--nn')) {
    await nnBrowser(chrome,base,temp,screenshots);
    return;
  }
  if (process.argv.includes('--oge9')) {
    await oge9Browser(chrome,base,temp,screenshots);
    return;
  }
  if (process.argv.includes('--oge2')) {
    await oge2Browser(chrome,base,temp,screenshots);
    return;
  }
  if (process.argv.includes('--literature')||process.argv.includes('--literature-ui')) {
    await literatureBrowser(chrome,base,temp,screenshots,{uiOnly:process.argv.includes('--literature-ui')});
    return;
  }
  if (process.argv.includes('--audit-102')) {
    await audit102Browser(chrome,base,temp,screenshots);
    return;
  }
  if (process.argv.includes('--projector-names')) {
    await projectorNamesOnResume(chrome,base,screenshots);
    return;
  }
  if (process.argv.includes('--audit-103')) {
    await audit103Browser(chrome,base,temp,screenshots);
    return;
  }
  const context=await chrome.context();
  const online=await cycle(chrome,context,base,temp);
  await layout(chrome,base,context);
  await extra(chrome,base,temp,online,context,screenshots);
  await auditBrowser(chrome,base,temp,online,screenshots);
  await audit102Browser(chrome,base,temp,screenshots);
  await audit103Browser(chrome,base,temp,screenshots);
  await online.page.close();
  const offline=await cycle(chrome,await chrome.context(),base,temp,true);
  await offline.page.close();
  await literatureBrowser(chrome,base,temp,screenshots);
  await finalBrowser(chrome,base,temp,screenshots);
  await oge2Browser(chrome,base,temp,screenshots);
  await oge9Browser(chrome,base,temp,screenshots);
  await nnBrowser(chrome,base,temp,screenshots);
  await securityBrowser(chrome,base,screenshots);
  await lessonBrowser(chrome,base,screenshots);
  await rotationBrowser(chrome,base,screenshots);
  await classroomBrowser(chrome,temp,screenshots);
  await coverageBrowser(chrome,base,screenshots);
  await journalBrowser(chrome,base,screenshots);
  await endOfDayBrowser(chrome,base,temp,screenshots);
  await studentBrowser(chrome,base,screenshots);
  await skillsBrowser(chrome,base,screenshots);
  await homeBrowser(chrome,base,screenshots);
  await sheetBrowser(chrome,base,screenshots);
  await nextLessonBrowser(chrome,base,screenshots);
  await lessonEndBrowser(chrome,base,screenshots);
});

