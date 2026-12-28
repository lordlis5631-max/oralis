import assert from 'node:assert/strict';
import {mkdir,readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {runInNewContext} from 'node:vm';
import {finalBankId} from '../js/final-bank.js';
import {parsePublicBank} from '../js/bank.js';
import {parseBackup} from '../js/results.js';
import {readWorkbook} from '../js/workbook.js';
import {bankFixture,books} from './literature-fixtures.mjs';
import {checkContinuationKeys} from './literature-browser.mjs';
import {until} from './chromium.mjs';

const {bank}=await bankFixture(finalBankId);
const control=(name)=>`[data-bank-control="${name}"]`;
const offline={offline:true,latency:0,downloadThroughput:0,uploadThroughput:0};
const contains=(page,value)=>until(()=>page.eval((text)=>document.body.innerText.includes(text),value),value);
const clickControl=(page,name)=>page.eval((selector)=>document.querySelector(selector).click(),control(name));
const selected=(page)=>page.eval((selector)=>document.querySelector(selector)?.value,control('version'));
const read=(page)=>page.eval(async()=>{
  const {openStorage,readAll}=await import('./js/storage.js');
  const db=await openStorage();
  try {return await readAll(db);} finally {db.close();}
});

async function chooseFinal(page) {
  await page.eval(()=>{
    const disclosure=document.querySelector('.bank-disclosure');
    if(disclosure) disclosure.open=true;
    document.querySelector('[name="bank-subject"][value="Литература"]').click();
  });
  await page.value(control('work'),books[1].id);
  await clickControl(page,'mode-final');
  assert.equal(await selected(page),bank.key);
  assert.equal(await page.eval(()=>document.querySelector('.chapter-controls')===null),true);
  await contains(page,'80 уникальных вопросов · 60 билетов · 2 вопроса на билет');
  await contains(page,'Главы I–XIV · Пилотный банк');
}

export async function finalKeysBrowser(page,base,width,shot) {
  await page.size(width,width===360?800:844,true);
  await page.goto(base+'keys.html');
  await chooseFinal(page);
  await page.eval(()=>{document.querySelector('.bank-disclosure').open=false;});
  await page.click('Кратко');
  for(const input of ['1','001','30','31','60']) {
    await page.value('#ticket-lookup',input);
    await contains(page,'Билет '+input.padStart(3,'0'));
  }
  await checkContinuationKeys(page,bank,false);
  await page.click('Подробно');
  await checkContinuationKeys(page,bank,true);
  const longest=bank.tickets.reduce((a,b)=>keyLength(b)>keyLength(a)?b:a);
  await page.value('#ticket-lookup',longest.number);
  if(shot) await page.screenshot(shot,true);
  await page.goto(base+'keys.html');
  assert.equal(await selected(page),bank.key);
  assert.ok(await page.eval((selector)=>document.querySelector(selector)?.checked,control('mode-final')));
  await page.click('Кратко');
}

const keyLength=(ticket)=>ticket.blocks.reduce((n,{items:[item]})=>n+item.answer.length+item.prompt.length,0);

async function checkProjectorLayout(page,shots) {
  for(const [width,height] of [[1024,768],[1366,768]]) {
    await page.size(width,height);
    const result=await page.eval(async(bank)=>{
      const {createSession,transition}=await import('./js/session.js');
      const {projector}=await import('./js/projector.js');
      const root=document.querySelector('#app');
      const draft=createSession({id:'fixture',name:'8А',students:[{id:'x',fullName:'Фикстуров Ученик',active:true}]},bank,
        {present:['x'],title:'Проба',date:'2026-12-21',topics:bank.topics,settings:{delivery:'auto',reading:10,answer:60,planned:60,nameMode:'number'}});
      function show(i) {
        const session=transition(draft,{type:'begin'},bank,{rng:()=>(i+.5)/60});
        const {node,measure}=projector(session,bank,{});
        root.replaceChildren(node);
        measure();
        return node;
      }
      let longest=0,longestSize=0,min=Infinity;
      const invalid=[];
      for(const [i,ticket] of bank.tickets.entries()) {
        const node=show(i);
        const prompts=[...node.querySelectorAll('.task-text')];
        const length=ticket.blocks.reduce((sum,block)=>sum+block.items[0].prompt.length,0);
        if(length>longestSize){longestSize=length;longest=i;}
        if(prompts.length!==2||prompts.some((prompt,i)=>prompt.textContent!==ticket.blocks[i].items[0].prompt)||
          node.querySelector('.key-card,.grade,[data-points]')||node.querySelector('.ticket-body').getBoundingClientRect().bottom>innerHeight||
          document.documentElement.scrollWidth>innerWidth) invalid.push(ticket.number);
        min=Math.min(min,...prompts.map((prompt)=>parseFloat(getComputedStyle(prompt).fontSize)));
      }
      show(longest);
      return {invalid,min,longest:bank.tickets[longest].number};
    },bank);
    assert.deepEqual(result.invalid,[]);
    assert.ok(result.min>=22);
    await page.screenshot(join(shots,`62-final-projector-${width}.png`));
    console.log('PASS итоговый проектор '+width+'x'+height+': '+JSON.stringify(result));
  }
}

export async function finalBrowser(chrome,base,temp,shots) {
  const context=await chrome.context(),page=await chrome.tab(context);
  const directory=join(temp,'final-exports');
  const publicName='oralis-bank-'+bank.id+'-v'+bank.version+'.json';
  let sessionId;
  try {
    await page.goto(base+'bank.html');
    await chooseFinal(page);
    await clickControl(page,'mode-chapters');
    assert.deepEqual(await page.eval(()=>[...document.querySelectorAll('.chapter-controls input')].map((el)=>el.dataset.bankControl)),
      ['chapter-VI','chapter-VII','chapter-VIII','chapter-IX','chapter-X','chapter-XI']);
    await clickControl(page,'chapter-VIII');
    await page.click('Выбрать главы VIII–IX');
    const former=await bankFixture('lit-8-kapitanskaya-dochka-viii-ix',{version:'2.0.0'});
    await page.value(control('version'),former.bank.key);
    await clickControl(page,'mode-final');
    await clickControl(page,'mode-chapters');
    assert.equal(await selected(page),former.bank.key);
    await page.value(control('work'),books[0].id);
    assert.equal(await page.eval((selector)=>document.querySelector(selector)===null,control('mode-final')),true);
    await checkProjectorLayout(page,shots);

    await page.goto(base);
    await page.eval(async()=>{
      const {openStorage,getOne,saveClass}=await import('./js/storage.js');
      const db=await openStorage();
      try {
        const group=await getOne(db,'classes','class-0');
        await saveClass(db,{...group,name:'8А · синтетический класс',students:Array.from({length:32},(_,i)=>({id:'final-fixture-'+i,
          fullName:'Фикстуров Ученик '+(i+1),displayName:'',active:true}))},group.revision);
      } finally {db.close();}
    });
    await page.goto(base+'assessment.html');
    await page.value('select:has(option[value="class-0"])','class-0');
    await chooseFinal(page);
    await contains(page,'Регламент — 10 + 60 с · 70 с на билет');
    await page.value('input[type="number"][min="10"][max="300"]','65');
    await contains(page,'Регламент — 10 + 65 с');
    await page.value('input[type="number"][min="10"][max="300"]','60');
    await page.screenshot(join(shots,'62-final-setup.png'));
    await until(()=>page.eval(()=>!!navigator.serviceWorker.controller),'офлайн-кэш');
    await page.call('Network.emulateNetworkConditions',offline);
    await page.click('Сразу открыть билет');
    await page.click('Начать проверочную');
    await page.click('Начать с этим резервом');
    await contains(page,'Вызвать первого ученика');
    const url=await page.eval(()=>location.href);
    sessionId=new URL(url).searchParams.get('id');
    const current=async()=>(await read(page)).sessions.find(({id})=>id===sessionId);
    await page.click('Вызвать первого ученика');
    await contains(page,'Ознакомление');
    await until(()=>page.eval(()=>document.querySelector('.timer-phase')?.textContent==='Ответ'),'фаза ответа',14000);
    assert.equal((await current()).results.length,0);
    const before=await current();
    await page.key(' ','Space');
    await contains(page,'Проверочная приостановлена');
    await page.goto(url);
    await page.click('Продолжить ответ');
    await contains(page,'Итоговый опрос (I–XIV)');
    assert.equal((await current()).currentAttemptId,before.currentAttemptId);
    await page.key('к','KeyR');
    await until(async()=>(await current()).usedTicketIds.length===2,'замена');
    await page.key('ы','KeyS');
    await until(async()=>(await current()).usedTicketIds.length===3,'отложение');
    for(let n=1;n<=32;n++) {
      await wait(435);
      await page.key('5','Digit5');
      await until(async()=>(await current()).results.length===n,'итоговая оценка '+n);
    }
    await contains(page,'Проверочная завершена');
    const completed=await current(),used=completed.usedTicketIds;
    assert.equal(completed.bankKey,bank.key);
    assert.equal(used.length,34);
    assert.equal(new Set(used).size,34);
    assert.equal(new Set(used.slice(0,30).flatMap((id)=>bank.tickets.find((ticket)=>ticket.id===id).lexemes)).size,60);

    await mkdir(directory,{recursive:true});
    await chrome.api.call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:directory,browserContextId:context});
    await page.goto(base+'history.html?id='+sessionId);
    await contains(page,'Итоговый опрос (I–XIV)');
    await page.eval((id)=>{document.querySelector(`[data-result-row="${id}"] .result-actions`).open=true;},completed.results[0].studentId);
    await page.click('Исправить отметку');
    await page.value('dialog[open] select','4');
    await page.value('dialog[open] input','Синтетическая сверка');
    await page.click('Подтвердить изменение');
    await contains(page,'Отметка изменена.');
    for(const label of ['XLSX','CSV','JSON','Скачать банк для ключей']) await page.click(label);
    const names=['oralis-vedomost.xlsx','oralis-vedomost.csv','oralis-session.json',publicName];
    await until(async()=>{
      const downloaded=await readdir(directory);
      return names.every((name)=>downloaded.includes(name));
    },'загрузка файлов');
    const exported=await parseBackup(await readFile(join(directory,names[2]),'utf8'),[bank]);
    assert.deepEqual(exported.sessions,[JSON.parse(JSON.stringify(await current()))]);
    assert.deepEqual(exported.banks,[bank]);
    assert.deepEqual(await parsePublicBank(await readFile(join(directory,publicName),'utf8')),bank);
    const sheetContext={ArrayBuffer,Uint8Array};
    runInNewContext(await readFile('vendor/xlsx-0.20.3.js','utf8'),sheetContext);
    const workbook=readWorkbook(sheetContext.XLSX,Uint8Array.from(await readFile(join(directory,names[0]))).buffer);
    const summary=Object.fromEntries(sheetContext.XLSX.utils.sheet_to_json(workbook.Sheets.Сводка,{header:1}));
    assert.deepEqual([summary.Главы,summary['ID банка'],summary['SHA-256 банка']],['I–XIV',bank.id,bank.hash]);
    assert.ok((await readFile(join(directory,names[1]),'utf8')).includes(bank.hash));
    assert.deepEqual(page.issues,[]);
  } finally {await page.close();}

  const phone=await chrome.tab(await chrome.context());
  try {
    await finalKeysBrowser(phone,base,390,join(shots,'62-final-keys-390.png'));
    await phone.eval(()=>{document.querySelector('.key-import').open=true;});
    await phone.upload('.key-import input[type=file]',join(directory,publicName));
    await contains(phone,'Версия банка доступна на этом устройстве');
    assert.deepEqual((await read(phone)).banks,[bank]);
    await until(()=>phone.eval(()=>!!navigator.serviceWorker.controller),'кэш телефона');
    await phone.call('Network.emulateNetworkConditions',offline);
    await finalKeysBrowser(phone,base,360,join(shots,'62-final-keys-offline-360.png'));
    assert.deepEqual(phone.issues,[]);
  } finally {await phone.close();}
  console.log('PASS итоговый опрос: 32 ученика, 34 выдачи, правка отметки, XLSX/CSV/JSON, импорт и 240 отображений ключей');
}
