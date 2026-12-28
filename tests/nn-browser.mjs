import assert from 'node:assert/strict';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {runInNewContext} from 'node:vm';
import {parsePublicBank,publicBankFile} from '../js/bank.js';
import {parseBackup,resultsCsv,tables} from '../js/results.js';
import {readWorkbook} from '../js/workbook.js';
import {until} from './chromium.mjs';
import {bankFixture} from './literature-fixtures.mjs';

const lookup='#ticket-lookup';
const version='[data-bank-control="version"]';
const visible=(page,text)=>until(()=>page.eval((text)=>document.body.innerText.includes(text),text),text);
const state=(page)=>page.eval(async ()=>{
  const {readAll,openStorage}=await import('./js/storage.js');
  const db=await openStorage();
  try {return await readAll(db);} finally {db.close();}
});
async function offline(page) {
  await until(()=>page.eval(()=>!!navigator.serviceWorker.controller),'SW');
  await page.call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
}
async function shot(page,dir,name,full=false) {
  await page.eval(async ()=>{
    await new Promise((resolve)=>requestAnimationFrame(resolve));
    await Promise.allSettled(document.getAnimations().map((animation)=>animation.finished));
  });
  await page.screenshot(join(dir,'56-nn-'+name+'.png'),full);
}

async function mobile(chrome,base,temp,dir,bank) {
  const phone=await chrome.tab(await chrome.context());
  const file=process.env.ORALIS_NN_PUBLIC_FILE??join(temp,'nn-public.json');
  if (!process.env.ORALIS_NN_PUBLIC_FILE) await writeFile(file,JSON.stringify(await publicBankFile(bank)));
  try {
    await phone.size(360,640,true);
    await phone.goto(base+'keys.html');
    await phone.eval(()=>{document.querySelector('.bank-disclosure').open=true;});
    await phone.value('[data-bank-control="topic"]',bank.topics[0]);
    await phone.value(lookup,'1');
    await visible(phone,'Билет 001');
    await phone.click('Далее');
    await visible(phone,'Билет 002');
    await phone.click('Назад');
    await visible(phone,'Билет 001');
    await phone.value(lookup,'061');
    await visible(phone,'Номер не найден');
    assert.equal(await phone.eval(()=>!!document.querySelector('.key-card')),false);
    await phone.value(lookup,'001');
    await phone.eval(()=>{document.querySelector('.key-import').open=true;});
    await phone.upload('.key-import input[type=file]',file);
    await visible(phone,'Версия банка доступна на этом устройстве');
    assert.deepEqual((await state(phone)).banks,[bank]);

    for (const [width,height] of [[320,640],[360,640],[390,844],[430,932]]) {
      await phone.size(width,height,true);
      if (width===390) await offline(phone);
      await phone.goto(base+'keys.html');
      if (width>=390) await visible(phone,'Офлайн · готово');
      assert.equal(await phone.eval((selector)=>document.querySelector(selector).value,version),bank.key);
      const failures=await phone.eval((bank)=>{
        const input=document.querySelector('#ticket-lookup'),failures=[];
        const grades=Object.entries(bank.grading).map(([grade,caption])=>grade+' — '+caption);
        for (const mode of ['brief','detail']) {
          const detailed=mode==='detail';
          document.querySelector('[data-mode="'+mode+'"]').click();
          for (const ticket of bank.tickets) {
            input.value=ticket.number;
            input.dispatchEvent(new Event('input',{bubbles:true}));
            const card=document.querySelector('.key-card'),items=ticket.blocks[0].items;
            const entries=[...card.querySelectorAll('.key-item')];
            const criteria=card.querySelector('.nn-criteria');
            const scale=[...card.querySelectorAll('.rubric:not(.nn-criteria) p')].map((p)=>p.textContent);
            const correct=entries.length===5&&entries.every((row,i)=>{
              const item=items[i],prompt=row.querySelector('.key-prompt');
              return row.querySelector('strong').textContent===item.answer&&row.textContent.includes(item.reason)&&
                row.querySelector('.key-sign').textContent===' · '+item.sign&&!row.querySelector('.key-detail')&&
                (detailed?prompt?.textContent===item.prompt:!prompt);
            });
            if (!correct||card.dataset.keyMode!==mode||card.querySelector('.ticket-number').textContent!=='Билет '+ticket.number||
              card.querySelector('.pill').textContent!=='v'+bank.version||criteria?.open!==detailed||
              criteria.querySelectorAll('p').length!==2||criteria.querySelector('summary').textContent!=='Критерии · 6 баллов'||
              criteria.querySelectorAll('p')[0].textContent!=='№ 1. '+items[0].details||
              criteria.querySelectorAll('p')[1].textContent!=='№ 2–5, каждый. '+items[1].details||
              [items[0].details,items[1].details].some((text)=>card.textContent.split(text).length!==2)||
              scale.join('|')!==grades.join('|')||document.documentElement.scrollWidth>innerWidth||
              [...card.querySelectorAll('p')].some((p)=>p.checkVisibility()&&p.scrollWidth>p.clientWidth+1)) {
              failures.push([ticket.number,mode]);
            }
          }
        }
        return failures;
      },bank);
      assert.deepEqual(failures,[],'Ключи при '+width+' px');
      await phone.click(width===320||width===390?'Кратко':'Подробно');
      await phone.value(lookup,width===320?'001':'048');
      if (width===390) {
        await phone.eval(()=>document.querySelector('.nn-criteria summary').click());
        await visible(phone,'№ 2–5, каждый.');
      }
      await phone.eval(()=>{document.activeElement.blur();window.scrollTo(0,0);});
      await shot(phone,dir,'keys-'+width,true);
    }
    assert.ok(await phone.eval(async (bank)=>{
      const {keyBody}=await import('./js/tickets-ui.js');
      const ticket=bank.tickets[0],items=ticket.blocks[0].items;
      items[4].details='Индивидуальный критерий';
      const rendered=keyBody(ticket,bank,'detail');
      return !rendered.querySelector('.nn-criteria')&&[...rendered.querySelectorAll('.key-item .key-detail')]
        .every((row,i)=>row.textContent===items[i].details)&&rendered.querySelectorAll('.key-item .key-detail').length===5;
    },bank));
    assert.deepEqual(phone.issues,[]);
  } finally {await phone.close();}
  console.log('PASS Н/НН: 480 отображений ключей, критерии для обоих весов, 320/360 онлайн и 390/430 офлайн, импорт и поиск');
}

async function projectorLayout(chrome,base,dir,bank) {
  const page=await chrome.tab(await chrome.context());
  try {
    await page.goto(base+'bank.html');
    await page.value('[data-bank-control="topic"]',bank.topics[0]);
    await page.value(lookup,'040');
    assert.ok(await page.eval(()=>{
      const card=document.querySelector('.key-card');
      if (card.checkVisibility()) return false;
      card.closest('details').querySelector('summary').click();
      return card.checkVisibility()&&card.querySelectorAll('.key-item').length===5;
    }));
    for (const [width,height] of [[1024,768],[1024,660],[1366,768],[1366,660],[1280,720],[819,614]]) {
      await page.size(width,height);
      await page.eval(async (bank)=>{
        const {createSession,transition}=await import('./js/session.js');
        const {projector}=await import('./js/projector.js');
        const roster={id:'nn-layout',name:'7А',students:[{id:'p',fullName:'Фикстуров Первый',active:true}]};
        const draft=createSession(roster,bank,{present:['p'],topics:bank.topics,title:bank.title,date:'2026-12-13',
          settings:{delivery:'auto',reading:bank.reading,answer:bank.answer,planned:70,nameMode:'number'}});
        const show=(index)=>{
          const s=transition(draft,{type:'begin'},bank,{rng:()=>(index+.5)/bank.tickets.length});
          const view=projector(s,bank,{});
          document.querySelector('#app').replaceChildren(view.node);
          view.measure();
          return view.node;
        };
        for (const [index,ticket] of bank.tickets.entries()) {
          const node=show(index),body=node.querySelector('.ticket-body'),block=ticket.blocks[0];
          const list=body.querySelector('ol.task-text'),rows=[...list.querySelectorAll('li')];
          const expected=block.items.map(({prompt})=>prompt);
          if (node.querySelector('.ticket-number').textContent!=='Билет '+ticket.number+' · v'+bank.version||
            body.querySelectorAll('.ticket-block').length!==1||body.querySelectorAll('.instruction').length!==1||
            body.textContent!==block.label+block.title+block.instruction+expected.join('')||
            rows.length!==5||!rows.every((li,i)=>li.textContent===expected[i])||
            node.querySelector('.key-card,td.grade,[data-points]')||document.documentElement.scrollWidth>innerWidth||
            parseFloat(getComputedStyle(list).fontSize)<18||body.getBoundingClientRect().bottom>innerHeight) {
            throw new Error('Билет '+ticket.number+' при '+innerWidth+'×'+innerHeight);
          }
        }
        show(39);
      },bank);
      if (height===768) await shot(page,dir,'projector-'+width);
    }
    assert.deepEqual(page.issues,[]);
  } finally {await page.close();}
  console.log('PASS Н/НН: 360 отображений билетов на проекторе, весь текст помещается, пять условий без закрытых полей');
}

async function assessment(chrome,base,temp,dir,bank) {
  const context=await chrome.context();
  const page=await chrome.tab(context);
  const names=(await readFile('tests/fixtures/7a_paste.txt','utf8')).trim().split(/\r?\n/).slice(0,6);
  const directory=join(temp,'nn-exports');
  await mkdir(directory);
  const downloaded=async(name)=>{
    await until(async()=>(await readdir(directory)).includes(name),name);
    return join(directory,name);
  };
  try {
    await chrome.api.call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:directory,browserContextId:context});
    await page.size(1366,768);
    await page.goto(base+'classes.html');
    const classId=await page.eval(async (names)=>{
      const {openStorage,readAll,saveClass}=await import('./js/storage.js');
      const db=await openStorage();
      try {
        const roster=(await readAll(db,['classes'])).classes.find((c)=>c.name==='7А');
        const students=names.map((fullName,i)=>({id:'nn-fixture-'+i,fullName,displayName:'',active:true}));
        return (await saveClass(db,{...roster,students},roster.revision)).id;
      } finally {db.close();}
    },names);
    await offline(page);
    await page.goto(base+'assessment.html');
    await page.value('select:has(option[value="'+classId+'"])',classId);
    const toggle=(name)=>page.eval((name)=>[...document.querySelectorAll('input[data-bank-control^="topic-"]')]
      .find((input)=>input.closest('label').textContent===name).click(),name);
    await toggle(bank.topics[0]);
    await visible(page,'Нет готового банка');
    assert.ok(await page.eval(()=>[...document.querySelectorAll('button')].find((b)=>b.textContent==='Начать проверочную').disabled));
    await toggle('Причастие');
    await visible(page,'Регламент — 10 + 60 с · 70 с на билет');
    await visible(page,'6 из 6');
    assert.equal(await page.eval((s)=>document.querySelector(s).value,version),bank.key);
    await shot(page,dir,'setup');
    await page.click('Сразу открыть билет');
    await page.click('Начать проверочную');
    await visible(page,'Вызвать первого ученика');
    const url=await page.eval(()=>location.href);
    const current=async ()=>(await state(page)).sessions[0];
    const label=()=>page.eval(()=>document.querySelector('.projector .ticket-number')?.textContent);
    const advance=(previous)=>until(async()=>{
      const shown=await label();
      return shown&&shown!==previous?shown:null;
    },'новый билет');
    await page.click('Вызвать первого ученика');
    await visible(page,'Ознакомление');
    const first=await current();
    assert.equal(first.bankKey,bank.key);
    assert.deepEqual([first.attempts[0].clock.reading,first.attempts[0].clock.answer],[10000,60000]);
    await until(()=>page.eval(()=>document.querySelector('.timer-phase')?.textContent==='Ответ'&&
      document.querySelector('.timer')?.textContent==='01:00'),'переход с 10 на 60 секунд',13000);
    assert.equal((await current()).results.length,0);
    const before=await label();
    await page.key('r','KeyR');
    const replacement=await advance(before);
    assert.equal((await current()).currentStudentId,first.currentStudentId);
    const grades=[5,4,3,2,4,5];
    await wait(460);
    await page.key('5','Digit5');
    const second=await advance(replacement);
    await page.key('Escape');
    await visible(page,'При дублировании экрана');
    await page.click('Открыть меню учителя');
    await page.click('Сохранить и закончить урок');
    await visible(page,'Проверочная сохранена');
    const pending=await current();
    assert.equal(pending.state,'unfinished');
    await page.goto(url);
    await visible(page,'Восстановление проверочной');
    await page.click('Продолжить ответ');
    try {
      await until(async()=>await label()===second,'прежний билет');
    } catch (error) {
      throw new Error(JSON.stringify({expected:second,actual:await label(),
        title:await page.eval(()=>document.body.innerText.slice(0,700)),issues:page.issues}),{cause:error});
    }
    const continued=await current();
    for (const field of ['results','queue','settings','usedTicketIds','currentAttemptId','bankKey']) {
      assert.deepEqual(continued[field],pending[field]);
    }
    for (const [i,grade] of grades.slice(1).entries()) {
      const shown=await label();
      await wait(460);
      await page.key(String(grade),'Digit'+grade);
      if (i<grades.length-2) await advance(shown);
    }
    await visible(page,'Проверочная завершена');
    const snapshot=await state(page),[finished]=snapshot.sessions;
    assert.deepEqual(finished.results.map(({grade})=>grade),grades);
    assert.equal(new Set(finished.usedTicketIds).size,7);
    assert.deepEqual(snapshot.banks,[bank]);
    await page.goto(base+'history.html?id='+finished.id);
    await visible(page,bank.topics[0]);
    await shot(page,dir,'history',true);
    for(const label of ['XLSX','CSV','JSON','Скачать банк для ключей']) await page.click(label);
    const sheets=tables(finished,bank);
    const csv=await readFile(await downloaded('oralis-vedomost.csv'),'utf8');
    assert.equal(csv,resultsCsv(finished,bank,sheets.Ведомость));
    const packet=await readFile(await downloaded('oralis-session.json'),'utf8');
    assert.deepEqual((await parseBackup(packet,[bank])).sessions,[finished]);
    const exported=await readFile(await downloaded('oralis-bank-v1.0.0.json'),'utf8');
    assert.deepEqual(await parsePublicBank(exported),bank);
    const workbookContext={ArrayBuffer,Uint8Array};
    runInNewContext(await readFile('vendor/xlsx-0.20.3.js','utf8'),workbookContext);
    const api=workbookContext.XLSX;
    const workbookBytes=Uint8Array.from(await readFile(await downloaded('oralis-vedomost.xlsx'))).buffer;
    const book=readWorkbook(api,workbookBytes);
    for (const [name,rows] of Object.entries(sheets)) {
      const actual=api.utils.sheet_to_json(book.Sheets[name],{header:1,defval:null});
      assert.deepEqual(JSON.parse(JSON.stringify(actual)),rows);
    }
    await page.goto(base+'backup.html');
    await page.click('Скачать резервную копию JSON');
    const backup=await downloaded('oralis-backup.json');
    const newContext=await chrome.context();
    const other=await chrome.tab(newContext);
    try {
      await chrome.api.call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:directory,browserContextId:newContext});
      await other.goto(base+'backup.html');
      assert.equal((await state(other)).sessions.length,0);
      await other.upload('input[type=file]',backup);
      await visible(other,'Предпросмотр копии');
      await other.value('select','restore');
      await other.click('Применить копию');
      await other.click('Скачать текущую копию');
      await downloaded('oralis-before-restore.json');
      await other.eval(()=>document.querySelector('dialog[open] input[type=checkbox]').click());
      await other.click('Подтвердить импорт');
      await visible(other,'Импорт завершён');
      assert.deepEqual(await state(other),snapshot);
      assert.deepEqual(other.issues,[]);
    } finally {await other.close();}
    assert.deepEqual(page.issues,[]);
  } finally {await page.close();}
  console.log('PASS Н/НН: опрос офлайн, 10 → 60 с, замена, явное сохранение и возобновление, 7 билетов и 6 отметок');
  console.log('PASS Н/НН: XLSX, CSV, JSON сеанса и банка, резервная копия восстановлена в отдельном профиле');
}

export async function nnBrowser(chrome,base,temp,screenshots) {
  const {bank}=await bankFixture('ru-7-n-nn');
  await mobile(chrome,base,temp,screenshots,bank);
  await projectorLayout(chrome,base,screenshots,bank);
  await assessment(chrome,base,temp,screenshots,bank);
}
