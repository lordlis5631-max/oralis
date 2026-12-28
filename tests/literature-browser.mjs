import assert from 'node:assert/strict';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {runInNewContext} from 'node:vm';
import {isDeepStrictEqual} from 'node:util';
import {parsePublicBank,sealBank} from '../js/bank.js';
import {literatureRubric} from '../js/bank-context.js';
import {parseBackup} from '../js/results.js';
import {parseTable} from '../js/roster.js';
import {readWorkbook} from '../js/workbook.js';
import {bankFixture,books,sourceFile,tarasContinuation,tarasVIII_IX,kapitanskayaBaseline,kapitanskayaContinuation,kapitanskayaX_XI} from './literature-fixtures.mjs';
import {until} from './chromium.mjs';

const off={offline:true,latency:0,downloadThroughput:0,uploadThroughput:0};
const rus='Русский язык', lit='Литература';
const title='Название для русского';
const selectWork='[data-bank-control="work"]';
const selectVersion='[data-bank-control="version"]';
const selectClass='select:has(option[value="class-0"])';
const reading='input[type=number][min="0"]', answer='input[type=number][max="300"]';
const exists=(page,value)=>page.eval((value)=>document.body.innerText.includes(value),value);
const visible=(page,value)=>until(()=>exists(page,value),value);
const byLabel=(page,label)=>page.eval((label)=>[...document.querySelectorAll('button')].find((item)=>item.textContent===label)?.disabled,label);
const fit=(page)=>page.eval(()=>document.documentElement.scrollWidth<=innerWidth);
const shot=async (page,directory,name,full=false)=>{
  await page.eval(async ()=>{
    await new Promise((resolve)=>requestAnimationFrame(resolve));
    await Promise.allSettled(document.getAnimations().map((animation)=>animation.finished));
  });
  await page.screenshot(join(directory,name+'.png'),full);
};
const val=(page,selector)=>page.eval((selector)=>document.querySelector(selector)?.value,selector);
const read=(page)=>page.eval(async ()=>{
  const {openStorage,readAll}=await import('./js/storage.js');
  const db=await openStorage();
  try {return await readAll(db);} finally {db.close();}
});
const downloadsReady=(directory,names)=>until(async ()=>{
  const list=await readdir(directory);
  return names.every((name)=>list.includes(name));
},'загрузка '+names.join(', '),15000);

async function seedClasses(page,base,counts) {
  await page.goto(base+'classes.html');
  await page.eval(async (counts)=>{
    const {openStorage,getOne,saveClass}=await import('./js/storage.js');
    const db=await openStorage();
    try {
      for (const [classId,count] of Object.entries(counts)) {
        const previous=await getOne(db,'classes',classId);
        const students=Array.from({length:count},(_,i)=>({id:classId+'-l'+i,
          fullName:'Фикстуров Ученик '+(i+1),displayName:'',active:true}));
        await saveClass(db,{...previous,students},previous.revision);
      }
    } finally {db.close();}
  },counts);
}
async function subject(page,name,keyboard=false) {
  const selector='input[type=radio][name=bank-subject][value="'+name+'"]';
  await page.eval((selector,keyboard)=>{
    const control=document.querySelector(selector);
    if (!control) throw new Error('В интерфейсе нет '+selector);
    if (keyboard) control.focus(); else control.click();
  },selector,keyboard);
  if (keyboard) await page.key(' ','Space');
  assert.equal(await page.eval((selector)=>document.querySelector(selector)?.checked,selector),true);
  if (keyboard) assert.ok(await page.eval((selector)=>document.activeElement?.matches(selector)&&
    getComputedStyle(document.activeElement).outlineStyle!=='none',selector));
}
async function chapter(page,label) {
  await page.eval((label)=>document.querySelector('[data-bank-control="chapter-'+label+'"]').click(),label);
}
const chosenChapters=(page)=>page.eval(()=>[...document.querySelectorAll('.choice-row input[type=checkbox]:checked')]
  .map((input)=>input.dataset.bankControl.split('-').at(-1)));

async function setup(chrome,base,screenshots) {
  const page=await chrome.tab(await chrome.context());
  try {
    await page.size(1366,768);
    await seedClasses(page,base,{'class-1':50,'class-2':32});
    await page.goto(base+'assessment.html');
    await page.value(selectClass,'class-1');
    await page.value('input[type=date]','2026-12-08');
    await page.value('input[maxlength="160"]',title);
    await page.value(reading,'5');
    await page.value(answer,'77');
    await page.eval(()=>document.querySelector('[data-student="class-1-l0"]').click());
    await visible(page,'49 из 50');
    await subject(page,lit,true);
    assert.deepEqual(await chosenChapters(page),books[0].chapters);
    await visible(page,'Уникальных билетов меньше');
    assert.equal(await byLabel(page,'Начать проверочную'),true);
    assert.equal(await val(page,selectClass),'class-1');
    assert.equal(await val(page,'input[type=date]'),'2026-12-08');
    assert.deepEqual([await val(page,reading),await val(page,answer)],['10','50']);
    await page.eval(()=>document.querySelector('[data-student="class-1-l1"]').click());
    await visible(page,'Резерв после первой выдачи каждому: 0');
    assert.equal(await byLabel(page,'Начать проверочную'),false);
    await page.value(answer,'55');

    for (const book of books) {
      await page.value(selectWork,book.id);
      assert.deepEqual(await chosenChapters(page),book.chapters);
      await visible(page,'Вопросов: 96 · Билетов: 48');
      await chapter(page,book.chapters[1]);
      await visible(page,'Для выбранных глав пока нет готового комплекта');
      assert.equal(await byLabel(page,'Начать проверочную'),true);
      await chapter(page,book.chapters[0]);
      assert.deepEqual(await chosenChapters(page),[]);
      assert.equal(await byLabel(page,'Начать проверочную'),true);
      await page.eval(()=>{document.querySelector('.chapter-options').open=true;});
      await visible(page,'Банк не подготовлен');
      assert.equal(await page.eval(()=>document.querySelector('.chapter-options input')),null);
      if (book===books[0]) await shot(page,screenshots,'36-multi-incomplete-chapters-1366');
      await page.click('Выбрать готовый комплект');
      assert.deepEqual(await chosenChapters(page),book.chapters);
      assert.equal(await val(page,answer),book===books[0]?'55':'50');
      assert.equal(await byLabel(page,'Начать проверочную'),false);
    }
    await subject(page,rus);
    assert.equal(await val(page,'input[maxlength="160"]'),title);
    assert.deepEqual([await val(page,reading),await val(page,answer)],['5','77']);
    assert.deepEqual(await chosenChapters(page),[]);
    assert.equal(await val(page,selectClass),'class-1');
    assert.equal(await page.eval(()=>document.querySelector('[data-student="class-1-l0"]').checked),false);
    await subject(page,lit);
    await page.value(selectClass,'class-2');
    await page.value(answer,'50');
    await visible(page,'Регламент — 10 + 50 с · 60 с на билет');
    await visible(page,'Резерв после первой выдачи каждому: 16');
    await shot(page,screenshots,'35-multi-setup-literature-1366');

    for (const [width,height,zoom] of [[1920,1080,1],[1280,720,1],[1024,768,1],[1366,768,1.25],[360,640,1]]) {
      await page.size(Math.floor(width/zoom),Math.floor(height/zoom),width===360);
      assert.ok(await fit(page),'настройка '+width+'×'+height+' @ '+zoom);
      assert.ok(await page.eval(()=>[...document.querySelectorAll('.choice-option, .bank-picker select, button.primary')]
        .every((item)=>item.getBoundingClientRect().height>=44)));
    }
    assert.deepEqual(page.issues,[]);
  } finally {await page.close();}
  console.log('PASS L02 L03 L04 L10: сохранены класс, посещаемость, дата и правки банка; проверены обе пары, запас, блокировка и размеры настройки');
}

async function projectorLayout(chrome,base,screenshots) {
  const page=await chrome.tab(await chrome.context());
  const viewports=[[1366,768],[1280,720],[1024,768],[1920,1080],[1092,614],[1024,768,true],[1366,768,true]];
  try {
    await page.goto(base+'assessment.html');
    const stats=[];
    for (const [width,height,full=false] of viewports) {
      await page.size(width,height);
      if (full) await page.eval(()=>document.documentElement.requestFullscreen());
      assert.equal(await page.eval(()=>!!document.fullscreenElement),full);
      const measured=await page.eval(async ()=>{
        const {loadBanks}=await import('./js/bank.js');
        const {createSession,transition}=await import('./js/session.js');
        const {projector}=await import('./js/projector.js');
        const {finalBankId}=await import('./js/final-bank.js');
        const banks=(await loadBanks()).filter((bank)=>bank.subject==='Литература'&&bank.id!==finalBankId);
        const root=document.querySelector('#app');
        const roster={id:'fixture',name:'7А',students:[{id:'p',fullName:'Фикстуров Ученик',active:true}]};
        const results=[];
        const mk=(bank,index)=>{
          const s=createSession(roster,bank,{present:['p'],topics:bank.topics,date:'2026-12-08',title:'Проба',
            settings:{delivery:'auto',reading:bank.reading,answer:bank.answer,planned:50,nameMode:'number'}});
          return projector(transition(s,{type:'begin'},bank,{rng:()=>(index+.5)/bank.tickets.length}),bank,{});
        };
        window.showLiterature=(id,number,version)=>{
          const bank=banks.find((item)=>item.id===id&&item.version===version);
          const screen=mk(bank,bank.tickets.findIndex((ticket)=>ticket.number===number));
          root.replaceChildren(screen.node);
          window.scrollTo(0,0);
          screen.measure();
        };
        for (const bank of banks) {
          let tallest={number:null,bottom:0}, over=0, min=Infinity, horizontal=0, invalid=0;
          for (const [i,ticket] of bank.tickets.entries()) {
            const screen=mk(bank,i);
            root.replaceChildren(screen.node);
            const prompts=[...root.querySelectorAll('.task-text')];
            const expected=ticket.blocks.map((block)=>block.items[0].prompt);
            const actual=prompts.map((node)=>node.textContent);
            if (actual.length!==2||actual.some((text,index)=>text!==expected[index])||
              root.querySelectorAll('.instruction').length!==1||
              root.querySelector('.key-card, [data-points], .grade, [aria-label^="Поставить"]')) invalid++;
            const bottom=root.querySelector('.ticket-body').getBoundingClientRect().bottom;
            if (bottom>tallest.bottom) tallest={number:ticket.number,bottom};
            if (bottom>innerHeight) over++;
            min=Math.min(min,...prompts.map((node)=>parseFloat(getComputedStyle(node).fontSize)));
            if (document.documentElement.scrollWidth>innerWidth) horizontal++;
          }
          results.push({id:bank.id,version:bank.version,count:bank.tickets.length,min,tallest,over,horizontal,invalid});
        }
        return results;
      });
      const continuations=[[tarasContinuation,'48-taras-vi-vii'],[kapitanskayaContinuation,'60-kd89'],
        [kapitanskayaBaseline,'57-kd89'],[tarasVIII_IX,'61-tb89'],[kapitanskayaX_XI,'62-kd1011']];
      assert.deepEqual(measured.map(({id,version})=>[id,version]),
        [...books,...continuations.map(([book])=>book)].map(({id,version='2.0.0'})=>[id,version]));
      for (const row of measured) {
        assert.equal(row.count,48);
        assert.equal(row.over,0,JSON.stringify(row));
        assert.equal(row.horizontal,0);
        assert.equal(row.invalid,0);
        assert.ok(row.min>=22);
      }
      stats.push({width,height,full,results:measured});
      if (full) {await page.eval(()=>document.exitFullscreen());continue;}
      if (width===1024||width===1366||width===1280||width===1920||width===1092) {
        for (const [index,book] of books.entries()) {
          if (width===1280&&index===0||width===1920&&index===1||width===1092&&index===0) continue;
          await page.eval((id,number)=>window.showLiterature(id,number,'2.0.0'),book.id,book.longest);
          await shot(page,screenshots,'37-multi-projector-'+(index===0?'taras':'kapitan')+'-'+width);
        }
      }
      if (width===1024||width===1366) {
        for (const [book,prefix] of continuations) {
          const {id,version,tallest}=measured.find((row)=>row.id===book.id&&row.version===(book.version??'2.0.0'));
          await page.eval((id,number,version)=>window.showLiterature(id,number,version),id,tallest.number,version);
          await shot(page,screenshots,prefix+'-projector-'+width);
        }
      }
    }
    assert.deepEqual(page.issues,[]);
    console.log('PASS L06 L10: '+JSON.stringify(stats));
  } finally {await page.close();}
}

async function openSelectors(page) {
  await page.eval(()=>{document.querySelector('.bank-disclosure').open=true;});
}
async function keyNumber(page,number,expected) {
  await page.value('#ticket-lookup',number);
  await visible(page,'Билет '+number);
  const blocks=await page.eval(()=>[...document.querySelectorAll('.key-block')].map((block)=>block.innerText));
  assert.ok(await fit(page),'ключ билета '+number+' помещается по ширине');
  assert.equal(blocks.length,expected.blocks.length);
  expected.blocks.forEach((block,index)=>block.items.forEach((item)=>assert.ok(blocks[index].includes(item.answer))));
}

async function mobileKeys(chrome,base,temp,screenshots) {
  const phone=await chrome.tab(await chrome.context());
  try {
    await phone.size(390,844,true);
    await phone.goto(base+'keys.html');
    await until(()=>phone.eval(()=>!!navigator.serviceWorker.controller),'SW страницы ключей');
    const russian=(await bankFixture('ru-7-participle')).bank;
    const series=await Promise.all(books.map(async (book)=>({book,bank:(await bankFixture(book.id)).bank})));
    await keyNumber(phone,'051',russian.tickets[50]);
    await shot(phone,screenshots,'38-multi-russian-keys-after-390');
    await keyNumber(phone,'001',russian.tickets[0]);

    for (const [i,{book,bank}] of series.entries()) {
      await phone.size(i===0?360:390,i===0?640:844,true);
      await openSelectors(phone);
      await subject(phone,lit);
      await phone.value(selectWork,book.id);
      await openSelectors(phone);
      assert.ok(await phone.eval(()=>[...document.querySelectorAll('.choice-option, .bank-picker select, .bank-disclosure summary')]
        .every((item)=>{const rect=item.getBoundingClientRect();return rect.width>=44&&rect.height>=44;})));
      assert.ok(await fit(phone));
      assert.equal(await val(phone,selectVersion),bank.key);
      if (i===1) await shot(phone,screenshots,'39-multi-mobile-bank-picker-390');
      await phone.eval(()=>{
        document.querySelector('.bank-disclosure').open=false;
        document.querySelector('.key-import').open=false;
      });
      await keyNumber(phone,'001',bank.tickets[0]);
      assert.ok(await phone.eval((name)=>document.querySelector('.key-heading').innerText.includes(name),book.name));
      assert.equal(await phone.eval(()=>document.querySelectorAll('.key-card [data-points="1"]').length),2);
      if (i===1) await visible(phone,'1 балл не предусмотрен');
      assert.equal(await phone.eval(()=>document.querySelectorAll('.key-card [data-points="0"]').length),0);
      await shot(phone,screenshots,i===0?'40-multi-taras-brief-360':'41-multi-kapitan-brief-390',true);
      await phone.click('Подробно');
      assert.equal(await phone.eval(()=>document.querySelectorAll('.key-card .key-prompt').length),2);
      assert.equal(await phone.eval(()=>document.querySelectorAll('.key-card [data-points="0"]').length),2);
      await visible(phone,'Варианты ответа');
      if (i===1) await shot(phone,screenshots,'42-multi-kapitan-detail-390',true);
      await phone.click('Кратко');
      await phone.click('Далее');
      assert.equal(await val(phone,'#ticket-lookup'),'002');
      await phone.click('Назад');
      assert.equal(await val(phone,'#ticket-lookup'),'001');
      await phone.value('#ticket-lookup','120');
      await visible(phone,'Номер не найден');
      assert.equal(await phone.eval(()=>document.querySelectorAll('.key-card').length),0);
      for (const ticket of bank.tickets) await keyNumber(phone,ticket.number,ticket);
      assert.equal(await byLabel(phone,'Далее'),true);
      const detailLength=(ticket)=>ticket.blocks.reduce((sum,{items:[item]})=>
        sum+item.prompt.length+item.answer.length+item.details.length,0);
      const longest=bank.tickets.reduce((max,ticket)=>detailLength(ticket)>detailLength(max)?ticket:max);
      await phone.click('Подробно');
      await keyNumber(phone,longest.number,longest);
      await shot(phone,screenshots,i===0?'46-multi-longest-key-taras-360':'46-multi-longest-key-kapitan-390',true);
      await phone.click('Кратко');

      await phone.eval(()=>{document.querySelector('.key-import').open=true;});
      await phone.upload('.key-import input[type=file]',sourceFile(book,'public'));
      await visible(phone,'Версия банка доступна на этом устройстве');
      assert.ok((await read(phone)).banks.some((item)=>item.snapshotHash===bank.snapshotHash));
    }

    const last=series.at(-1), original=JSON.parse(await readFile(sourceFile(last.book,'public'),'utf8'));
    await phone.eval(()=>{document.querySelector('.key-import').open=true;});
    const altered=structuredClone(original);
    altered.bank.tickets[0].blocks[0].items[0].answer+=' Подмена.';
    const bad=join(temp,'literature-conflict.json');
    await writeFile(bad,JSON.stringify(altered));
    await phone.upload('.key-import input[type=file]',bad);
    await visible(phone,'контрольная сумма снимка не совпадает');
    delete altered.bank.snapshotHash;
    delete altered.bank.snapshotVersion;
    altered.bank=await sealBank(altered.bank);
    await writeFile(bad,JSON.stringify(altered));
    await phone.upload('.key-import input[type=file]',bad);
    await visible(phone,'разные снимки для '+last.bank.id);
    const historical=structuredClone(original);
    historical.bank.version='1.0.0';
    historical.bank.hash='c'.repeat(64);
    historical.bank.key=historical.bank.id+'@1.0.0#'+historical.bank.hash;
    historical.bank.tickets[0].blocks[0].items[0].answer='Синтетический ключ прежней версии';
    delete historical.bank.snapshotHash;
    delete historical.bank.snapshotVersion;
    historical.bank=await sealBank(historical.bank);
    await writeFile(bad,JSON.stringify(historical));
    await phone.upload('.key-import input[type=file]',bad);
    await visible(phone,'Версия банка доступна на этом устройстве');
    await keyNumber(phone,'001',historical.bank.tickets[0]);
    await openSelectors(phone);
    await phone.value(selectVersion,last.bank.key);
    await keyNumber(phone,'001',last.bank.tickets[0]);
    assert.deepEqual((await read(phone)).sessions,[]);

    assert.ok(await phone.eval(async ()=>{
      const {loadBanks}=await import('./js/bank.js');
      const {keyBody}=await import('./js/tickets-ui.js');
      const bank=(await loadBanks()).find((item)=>item.subject==='Литература');
      const ticket=structuredClone(bank.tickets[0]);
      const item=ticket.blocks[0].items[0];
      item.details=item.details.replace(/0 баллов:.*/, '0 баллов: Перепутаны герои.');
      return keyBody(ticket,bank).querySelector('[data-points="0"]')?.textContent==='0 баллов — Перепутаны герои.';
    }));

    await phone.call('Network.emulateNetworkConditions',off);
    await phone.goto(base+'keys.html');
    assert.equal(await val(phone,selectVersion),last.bank.key);
    await keyNumber(phone,'001',last.bank.tickets[0]);
    await visible(phone,'Офлайн · готово');
    await shot(phone,screenshots,'47-multi-literature-keys-offline-390');
    await openSelectors(phone);
    await phone.value(selectWork,series[0].book.id);
    await keyNumber(phone,'001',series[0].bank.tickets[0]);
    await subject(phone,rus);
    await keyNumber(phone,'001',russian.tickets[0]);
    await phone.goto(base+'bank.html');
    await subject(phone,lit);
    await phone.value(selectWork,series[0].book.id);
    await phone.value('#ticket-lookup','001');
    await visible(phone,series[0].bank.tickets[0].blocks[0].items[0].prompt);
    assert.ok(await fit(phone));
    assert.deepEqual(phone.issues,[]);
    assert.equal(await phone.eval(()=>navigator.onLine),false);
  } finally {await phone.close();}
  console.log('PASS L07 L09 L10: 96 ключей, номер 001 в трёх банках, оба режима, точный импорт и отклонение конфликта, телефон и банк офлайн');
}

async function score(page,value) {
  await wait(435);
  await page.key(String(value),'Digit'+value);
}
const shownTicket=(page)=>page.eval(()=>document.querySelector('.projector .ticket-number')?.textContent);
async function newTicket(page,previous) {
  return until(async ()=>{
    const ticket=await shownTicket(page);
    return ticket&&ticket!==previous?ticket:null;
  },'выдача следующего билета');
}

async function selectContinuation(page,bank,book,previous) {
  await subject(page,lit);
  if (await val(page,selectWork)!==previous.id) await page.value(selectWork,previous.id);
  assert.deepEqual(await chosenChapters(page),previous.chapters);
  await chapter(page,book.chapters[0]);
  await visible(page,'Для выбранных глав пока нет готового комплекта');
  await page.click('Выбрать главы '+book.chapters.join('–'));
  assert.deepEqual(await chosenChapters(page),book.chapters);
  assert.equal(await val(page,selectVersion),bank.key);
}

async function continuationBrowser(chrome,base,temp,screenshots,{book,previous,classId,setupShot,detailShot,offlineShot}) {
  const {bank}=await bankFixture(book.id);
  const range=book.chapters.join('–');
  const previousRange=previous.chapters.join('–');
  const select=(page)=>selectContinuation(page,bank,book,previous);
  const context=await chrome.context();
  const page=await chrome.tab(context);
  const directory=join(temp,bank.id+'-downloads');
  let firstTicket;
  try {
    await page.size(1366,768);
    await seedClasses(page,base,{[classId]:2});
    await page.goto(base+'assessment.html');
    await page.value(selectClass,classId);
    await select(page);
    await visible(page,'Регламент — 10 + 60 с · 70 с на билет');
    await visible(page,'Вопросов: 96 · Билетов: 48');
    await shot(page,screenshots,setupShot);
    await chapter(page,previous.chapters[0]);
    assert.equal(await byLabel(page,'Начать проверочную'),true);
    await page.click('Выбрать главы '+previousRange);
    assert.deepEqual(await chosenChapters(page),previous.chapters);
    assert.equal(await val(page,answer),'50');
    await select(page);
    await page.value('input[maxlength="160"]','Синтетическая проверочная по главам '+range);
    await page.click('Сразу открыть билет');
    await page.click('Начать проверочную');
    await visible(page,'Вызвать первого ученика');
    const url=await page.eval(()=>location.href);
    const id=new URL(url).searchParams.get('id');
    const current=async ()=>(await read(page)).sessions.find((session)=>session.id===id);
    await page.click('Вызвать первого ученика');
    await visible(page,'Ознакомление');
    const number=await newTicket(page);
    firstTicket=bank.tickets.find((ticket)=>number==='Билет '+ticket.number+' · v'+bank.version);
    assert.ok(firstTicket,number);
    const first=await current();
    assert.deepEqual([first.bankId,first.bankVersion,first.bankKey,first.attempts[0].ticketId],
      [bank.id,bank.version,bank.key,firstTicket.id]);
    assert.deepEqual([first.attempts[0].clock.reading,first.attempts[0].clock.answer],[10000,60000]);
    assert.deepEqual(await page.eval(()=>[...document.querySelectorAll('.projector .task-text')].map((node)=>node.textContent)),
      firstTicket.blocks.map((block)=>block.items[0].prompt));
    assert.ok(await page.eval(()=>!document.querySelector('.key-card,.grade,[data-points],[aria-label^="Поставить"]')));
    assert.ok(firstTicket.blocks.every((block)=>block.items.every((item)=>item.answer!==item.prompt)));
    for (const {items} of firstTicket.blocks) assert.equal(await exists(page,items[0].answer),false);
    await until(()=>page.eval(()=>document.querySelector('.timer-phase')?.textContent==='Ответ'&&
      document.querySelector('.timer')?.textContent==='01:00'),'начало фазы ответа, 60 с',13000);
    assert.equal((await current()).results.length,0);

    await page.key(' ','Space');
    await visible(page,'Проверочная приостановлена');
    await page.goto(url);
    await visible(page,'Восстановление проверочной');
    await page.click('Продолжить ответ');
    assert.equal(await newTicket(page),number);
    assert.equal((await current()).currentAttemptId,first.currentAttemptId);
    await score(page,5);
    const second=await newTicket(page,number);
    assert.notEqual((await current()).currentStudentId,first.currentStudentId);
    await page.key('ы','KeyS');
    await newTicket(page,second);
    assert.equal((await current()).attempts[1].status,'deferred');
    assert.equal((await current()).results.length,1);
    await score(page,4);
    await visible(page,'Проверочная завершена');
    const finished=await current();
    assert.equal(new Set(finished.usedTicketIds).size,3);

    await mkdir(directory,{recursive:true});
    await chrome.api.call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:directory,browserContextId:context});
    await page.goto(base+'history.html?id='+id);
    await visible(page,'Литература · '+book.name+' · Главы '+range+' · v'+bank.version+' · 10 + 60 с');
    for (const label of ['XLSX','CSV','JSON','Скачать банк для ключей']) await page.click(label);
    const bankFile='oralis-bank-'+bank.id+'-v'+bank.version+'.json';
    await downloadsReady(directory,['oralis-vedomost.xlsx','oralis-vedomost.csv','oralis-session.json',bankFile]);
    const source=await readFile(join(directory,'oralis-session.json'),'utf8');
    const restored=await parseBackup(source,[bank]);
    assert.deepEqual(restored.sessions,[finished]);
    assert.deepEqual(restored.banks,[bank]);
    assert.deepEqual(await parsePublicBank(await readFile(join(directory,bankFile),'utf8')),bank);
    const csvRows=parseTable(await readFile(join(directory,'oralis-vedomost.csv'),'utf8'),';');
    const csv=Object.fromEntries(csvRows[0].map((label,i)=>[label,csvRows.find((row)=>row[1]==='5')[i]]));
    assert.deepEqual([csv.Произведение,csv.Главы,csv['Версия банка'],csv.Билет,csv['Лимит ответа, с']],
      [book.name,range,bank.version,firstTicket.number,'60']);
    const workbookContext={ArrayBuffer,Uint8Array};
    runInNewContext(await readFile('vendor/xlsx-0.20.3.js','utf8'),workbookContext);
    const api=workbookContext.XLSX;
    const workbook=readWorkbook(api,Uint8Array.from(await readFile(join(directory,'oralis-vedomost.xlsx'))).buffer);
    const summary=Object.fromEntries(api.utils.sheet_to_json(workbook.Sheets.Сводка,{header:1}));
    const gradeRow=api.utils.sheet_to_json(workbook.Sheets.Ведомость,{header:1}).find((row)=>row[1]===5);
    assert.deepEqual([summary.Главы,summary['Версия банка'],summary['Лимит ответа, с'],gradeRow[3]],
      [range,bank.version,60,firstTicket.number]);
    assert.deepEqual(page.issues,[]);
  } finally {await page.close();}

  const phone=await chrome.tab(await chrome.context());
  try {
    await phone.size(390,844,true);
    await phone.goto(base+'keys.html');
    await openSelectors(phone);
    await select(phone);
    await keyNumber(phone,firstTicket.number,firstTicket);
    await phone.click('Подробно');
    for (const {items:[item]} of firstTicket.blocks) {
      await visible(phone,item.prompt);
      await visible(phone,item.alternatives[0]);
    }
    await checkContinuationKeys(phone,bank,true);
    const indivisible=bank.tickets.find((ticket)=>ticket.blocks.some(({items:[item]})=>!literatureRubric(item.details,item.answer).partial));
    await keyNumber(phone,indivisible.number,indivisible);
    await visible(phone,'1 балл не предусмотрен');
    await shot(phone,screenshots,detailShot,true);
    await phone.eval(()=>{document.querySelector('.key-import').open=true;});
    await phone.upload('.key-import input[type=file]',join(directory,'oralis-bank-'+bank.id+'-v'+bank.version+'.json'));
    await visible(phone,'Версия банка доступна на этом устройстве');
    assert.deepEqual((await read(phone)).banks,[bank]);
    await until(()=>phone.eval(()=>!!navigator.serviceWorker.controller),'готовность к офлайн');
    await phone.call('Network.emulateNetworkConditions',off);
    await phone.size(360,640,true);
    await phone.goto(base+'keys.html');
    await visible(phone,'Офлайн · готово');
    assert.equal(await val(phone,selectVersion),bank.key);
    await phone.click('Кратко');
    await checkContinuationKeys(phone,bank,false);
    await keyNumber(phone,indivisible.number,indivisible);
    await shot(phone,screenshots,offlineShot,true);
    if (book===kapitanskayaContinuation) {
      const old=(await bankFixture(book.id,{version:kapitanskayaBaseline.version})).bank;
      await openSelectors(phone);
      assert.deepEqual(await phone.eval((selector)=>[...document.querySelector(selector).options].map(({value})=>value),selectVersion),
        [bank.key,old.key]);
      await phone.value(selectVersion,old.key);
      await checkContinuationKeys(phone,old,false);
      await keyNumber(phone,'001',old.tickets[0]);
      await phone.value(selectVersion,bank.key);
      await keyNumber(phone,'001',bank.tickets[0]);
      assert.equal(await exists(phone,old.tickets[0].blocks[0].items[0].answer),false);
    }
    assert.deepEqual(phone.issues,[]);
  } finally {await phone.close();}
  console.log('PASS «'+book.name+'» '+range+' v'+bank.version+': выбор пары, 10 → 60, оценка, отложение, восстановление, XLSX/CSV/JSON, импорт снимка и 96 отображений ключей');
}

export async function checkContinuationKeys(page,bank,detailed) {
  const failures=await page.eval(async(bank,detailed)=>{
    const {literatureRubric,standardZero}=await import('./js/bank-context.js');
    const input=document.querySelector('#ticket-lookup');
    const failures=[];
    for (const ticket of bank.tickets) {
      input.value=ticket.number;
      input.dispatchEvent(new Event('input',{bubbles:true}));
      const card=document.querySelector('.key-card');
      const rows=[...card.querySelectorAll('.literature-key')];
      const valid=rows.length===2&&rows.every((row,index)=>{
        const [item]=ticket.blocks[index].items;
        const rubric=literatureRubric(item.details,item.answer);
        const text=(points)=>row.querySelector('[data-points="'+points+'"]')?.textContent;
        const one=rubric.partial?'1 балл — '+rubric.partial:
          '1 балл не предусмотрен'+(detailed&&rubric.explanation?' — '+rubric.explanation:'');
        return text(2)?.includes(item.answer)&&text(1)===one&&
          text(0)===(detailed||rubric.zero!==standardZero?'0 баллов — '+rubric.zero:undefined)&&
          (detailed?row.querySelector('.key-prompt')?.textContent===item.prompt&&
            item.alternatives.every((alt)=>row.textContent.includes(alt)):!row.querySelector('.key-prompt'));
      });
      if (!valid||card.querySelector('.ticket-number').textContent!=='Билет '+ticket.number||
        card.querySelector('.pill').textContent!=='v'+bank.version||document.documentElement.scrollWidth>innerWidth) {
        failures.push(ticket.number);
      }
    }
    return failures;
  },bank,detailed);
  assert.deepEqual(failures,[]);
}

async function runClass(page,base,screenshots,{bank,count,classId,name},offline) {
  await page.goto(base+'assessment.html');
  if (bank.subject===lit) {
    await subject(page,lit);
    await page.value(selectWork,bank.id);
  }
  await page.value(selectClass,classId);
  await page.value('input[maxlength="160"]',name);
  await page.click('Сразу открыть билет');
  await page.click('Начать проверочную');
  if (bank.subject===lit) await page.click('Начать с этим резервом');
  await visible(page,'Вызвать первого ученика');
  const url=await page.eval(()=>location.href);
  const id=new URL(url).searchParams.get('id');
  const current=async ()=>(await read(page)).sessions.find((session)=>session.id===id);
  await page.click('Вызвать первого ученика');
  let ticket=await newTicket(page);
  let snapshot=await current();
  assert.equal(snapshot.bankKey,bank.key);
  assert.deepEqual([snapshot.settings.reading,snapshot.settings.answer],[bank.reading,bank.answer]);
  if (bank.subject===lit) await visible(page,bank.title.split(' · ')[0]);
  assert.ok(await page.eval(()=>!document.querySelector('.key-card,.grade,[data-points],[aria-label^="Поставить"]')));
  await score(page,5);
  ticket=await newTicket(page,ticket);
  const saved=await current();
  assert.equal(saved.results.length,1);
  for (let n=0;n<bank.tickets.length-count;n++) {
    await page.key('к','KeyR');
    ticket=await newTicket(page,ticket);
  }
  snapshot=await current();
  assert.deepEqual(snapshot.results,saved.results);
  assert.equal(snapshot.currentStudentId,saved.currentStudentId);
  assert.equal(snapshot.events.filter((event)=>event.type==='replace').length,bank.tickets.length-count);
  await page.key(' ','Space');
  await visible(page,'Проверочная приостановлена');
  assert.equal(await shownTicket(page),undefined);
  await page.goto(url);
  await visible(page,'Восстановление проверочной');
  assert.deepEqual((await current()).results,saved.results);
  await page.click('Продолжить ответ');
  assert.equal(await newTicket(page),ticket);
  assert.equal((await current()).currentAttemptId,snapshot.currentAttemptId);

  for (let n=1;n<count-1;n++) {
    await score(page,2+n%4);
    ticket=await newTicket(page,ticket);
  }
  await page.key('к','KeyR');
  await visible(page,'Билеты закончились');
  const exhausted=await current();
  assert.equal(exhausted.usedTicketIds.length,bank.tickets.length);
  assert.equal(exhausted.results.length,count-1);
  assert.equal(new Set(exhausted.usedTicketIds).size,bank.tickets.length);
  if (offline&&count===35) await shot(page,screenshots,'43-multi-exhaustion-offline-1280');
  await page.click('Отозвать запрос замены');
  await page.click('Продолжить с текущим билетом');
  assert.equal(await newTicket(page),ticket);
  await score(page,4);
  await visible(page,'Проверочная завершена');
  const finished=await current();
  assert.equal(finished.results.length,count);
  assert.equal(new Set(finished.results.map((result)=>result.studentId)).size,count);
  assert.deepEqual(finished.usedTicketIds,exhausted.usedTicketIds);
  assert.equal(finished.state,'completed');
  return finished;
}

async function exportAndRestore(chrome,page,base,temp,context,banks,done,screenshots) {
  const directory=join(temp,'literature-downloads');
  await mkdir(directory,{recursive:true});
  await chrome.api.call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:directory,browserContextId:context});
  const literary=done.at(-1), bank=banks.at(-1);
  await page.goto(base+'history.html');
  assert.equal(await page.eval(()=>document.querySelectorAll('.history-item').length),3);
  assert.equal(await val(page,'.history-subject select'),'');
  await page.value('.history-subject select',lit);
  assert.equal(await page.eval(()=>document.querySelectorAll('.history-item').length),2);
  assert.ok(!await exists(page,done[0].title));
  await shot(page,screenshots,'44-multi-history-subject-1366');
  await page.value('.history-subject select',rus);
  assert.equal(await page.eval(()=>document.querySelectorAll('.history-item').length),1);
  await visible(page,done[0].title);
  await page.goto(base+'history.html?id='+literary.id);
  await visible(page,'Литература · Капитанская дочка · Главы VI–VII · v2.0.0 · 10 + 50 с');
  await shot(page,screenshots,'45-multi-results-kapitan-1366');
  for (const label of ['XLSX','CSV','JSON','Скачать банк для ключей']) await page.click(label);
  const bankFile='oralis-bank-'+bank.id+'-v2.0.0.json';
  await downloadsReady(directory,['oralis-vedomost.xlsx','oralis-vedomost.csv','oralis-session.json',bankFile]);
  const packet=await readFile(join(directory,'oralis-session.json'),'utf8');
  assert.deepEqual((await parseBackup(packet,banks)).sessions,[literary]);
  assert.deepEqual(JSON.parse(packet).context.chapters,['VI','VII']);
  assert.deepEqual(await parsePublicBank(await readFile(join(directory,bankFile),'utf8')),bank);
  const rows=parseTable(await readFile(join(directory,'oralis-vedomost.csv'),'utf8'),';');
  const csv=Object.fromEntries(rows[0].map((label,i)=>[label,rows[1][i]]));
  assert.deepEqual([csv.Предмет,csv.Произведение,csv.Главы,csv['Лимит ответа, с']],[lit,'Капитанская дочка','VI–VII','50']);
  const workbookContext={ArrayBuffer,Uint8Array};
  runInNewContext(await readFile('vendor/xlsx-0.20.3.js','utf8'),workbookContext);
  const api=workbookContext.XLSX;
  const book=readWorkbook(api,Uint8Array.from(await readFile(join(directory,'oralis-vedomost.xlsx'))).buffer);
  const summary=Object.fromEntries(api.utils.sheet_to_json(book.Sheets.Сводка,{header:1}));
  assert.deepEqual([summary.Предмет,summary.Главы,summary['Версия банка'],summary['Лимит ответа, с']],
    [lit,'VI–VII','2.0.0',50]);
  await page.goto(base+'backup.html');
  await page.click('Скачать резервную копию JSON');
  await downloadsReady(directory,['oralis-backup.json']);
  const restoredContext=await chrome.context();
  const other=await chrome.tab(restoredContext);
  try {
    await chrome.api.call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:directory,browserContextId:restoredContext});
    await other.goto(base+'backup.html');
    await other.upload('input[type=file]',join(directory,'oralis-backup.json'));
    await visible(other,'Предпросмотр копии');
    await other.value('select','restore');
    await other.click('Применить копию');
    await other.click('Скачать текущую копию');
    await downloadsReady(directory,['oralis-before-restore.json']);
    await other.eval(()=>document.querySelector('dialog[open] input[type=checkbox]').click());
    await other.click('Подтвердить импорт');
    await visible(other,'Импорт завершён');
    assert.ok(isDeepStrictEqual(await read(other),await read(page)),'Резервная копия должна восстановить все три раздела базы');

    await other.goto(base+'history.html?id='+literary.id);
    await other.eval(()=>{document.querySelector('tbody details.result-actions').open=true;});
    await other.click('Удалить результат');
    await other.click('Удалить результат окончательно');
    await visible(other,'Результат удалён');
    const after=await read(other);
    assert.equal(after.sessions.find((session)=>session.id===literary.id).results.length,literary.results.length-1);
    assert.deepEqual(after.sessions.filter((session)=>session.id!==literary.id)
      .sort((a,b)=>a.id.localeCompare(b.id)),done.slice(0,-1).sort((a,b)=>a.id.localeCompare(b.id)));
    assert.deepEqual(after.classes,(await read(page)).classes);
    await other.goto(base+'history.html?id='+done[1].id);
    await other.eval(()=>{document.querySelector('.page-heading details.result-actions').open=true;});
    await other.click('Удалить проверочную');
    await other.click('Удалить проверочную окончательно');
    await visible(other,'История проверочных');
    const retained=await read(other);
    assert.deepEqual(retained.sessions.map((session)=>session.id).sort(),[done[0].id,literary.id].sort());

    await other.goto(base+'classes.html');
    await other.click('8А · 35');
    await other.click('Архивировать класс');
    await visible(other,'Класс в архиве');
    await other.eval(()=>[...document.querySelectorAll('label.check')].find((label)=>
      label.textContent==='Показать архив').querySelector('input').click());
    await other.click('Вернуть класс');
    await visible(other,'В списке 35');
    await other.click('Удалить класс');
    await other.eval(()=>document.querySelector('dialog[open] input[type=checkbox]').click());
    await other.click('Удалить окончательно');
    await visible(other,'Класс удалён из списка.');
    const deletedClass=await read(other);
    assert.equal(deletedClass.classes.some((group)=>group.id===literary.classId),false);
    assert.ok(isDeepStrictEqual(deletedClass.sessions,retained.sessions),'История сохраняется при удалении класса из списка');
  } finally {await other.close();}
}

async function classrooms(chrome,base,temp,screenshots) {
  const context=await chrome.context();
  const page=await chrome.tab(context);
  const banks=await Promise.all(['ru-7-participle',...books.map((book)=>book.id)].map(async (id)=>(await bankFixture(id)).bank));
  try {
    await page.size(1280,720);
    await seedClasses(page,base,{'class-0':32,'class-1':32,'class-2':35});
    await until(()=>page.eval(()=>!!navigator.serviceWorker.controller),'готовность к локальному проведению');
    const done=[];
    for (const [i,bank] of banks.entries()) {
      const offline=bank.subject===lit;
      if (i===1) await page.call('Network.emulateNetworkConditions',off);
      done.push(await runClass(page,base,screenshots,{
        bank,count:i===2?35:32,classId:'class-'+i,name:'Синтетическая работа '+(i+1)
      },offline));
      if (offline) assert.equal(await page.eval(()=>navigator.onLine),false);
    }
    console.log('PASS L05 L09: три завершённых сеанса '+done.map((s)=>s.results.length+' отметок / '+s.usedTicketIds.length+' выдач').join(', ')+
      '. Замены, пауза, перезагрузка, исчерпание и восстановление прежней попытки. Оба литературных сеанса целиком офлайн.');
    await page.size(1366,768);
    await exportAndRestore(chrome,page,base,temp,context,banks,done,screenshots);
    assert.deepEqual(page.issues,[]);
  } finally {await page.close();}
  console.log('PASS L08: история по предмету, ведомость, экспорт XLSX/CSV/JSON и публичный снимок, импорт полного набора и выборочное удаление, архивирование и удаление класса с сохранением ведомости');
}

export async function literatureBrowser(chrome,base,temp,screenshots,{uiOnly=false}={}) {
  await setup(chrome,base,screenshots);
  await projectorLayout(chrome,base,screenshots);
  await mobileKeys(chrome,base,temp,screenshots);
  await continuationBrowser(chrome,base,temp,screenshots,{book:tarasContinuation,previous:books[0],classId:'class-0',
    setupShot:'49-taras-vi-vii-setup',detailShot:'50-taras-vi-vii-keys-detail-390',offlineShot:'51-taras-vi-vii-keys-offline-360'});
  await continuationBrowser(chrome,base,temp,screenshots,{book:kapitanskayaContinuation,previous:books[1],classId:'class-2',
    setupShot:'60-kd89-setup',detailShot:'60-kd89-keys-detail-390',offlineShot:'60-kd89-keys-offline-360'});
  await continuationBrowser(chrome,base,temp,screenshots,{book:tarasVIII_IX,previous:books[0],classId:'class-0',
    setupShot:'61-tb89-setup',detailShot:'61-tb89-keys-detail-390',offlineShot:'61-tb89-keys-offline-360'});
  await continuationBrowser(chrome,base,temp,screenshots,{book:kapitanskayaX_XI,previous:books[1],classId:'class-2',
    setupShot:'62-kd1011-setup',detailShot:'62-kd1011-keys-detail-390',offlineShot:'62-kd1011-keys-offline-360'});
  if (!uiOnly) await classrooms(chrome,base,temp,screenshots);
}
