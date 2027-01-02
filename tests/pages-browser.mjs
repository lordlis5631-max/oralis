import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {mkdir,mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {browser,enterPin,fixturePin,until,unlockFixture} from './chromium.mjs';
import {checkContinuationKeys} from './literature-browser.mjs';
import {finalKeysBrowser} from './final-browser.mjs';
import {bankFixture,books,kapitanskayaBaseline,kapitanskayaContinuation,tarasVIII_IX,kapitanskayaX_XI} from './literature-fixtures.mjs';
import {siteServer} from '../tools/serve.mjs';
import {files} from '../tools/runtime-files.mjs';
import {parseBackup} from '../js/results.js';

const version=JSON.parse(await readFile('package.json','utf8')).version;
const previousReleases=[
  {version:'1.0.2',revision:'318edcc145f5204772b13afb139cdabb9d687cad'},
  {version:'1.0.3',revision:'078753792d3d3f8226dea6532168772a7a09cc15',active:true},
  {version:'1.1.0',revision:'1fdcf0ae2b052daa989e4bdd0fe65a216fce7f60',active:true,bankId:'lit-7-taras-bulba-iv-v'},
  {version:'1.1.1',revision:'9673a468b240db23515bd184f85bdb99d63a68a4',active:true,bankId:'lit-7-taras-bulba-vi-vii'},
  {version:'1.1.2',revision:'26af8771f63c4e8e8318cbda487e996779999ca6',active:true,bankId:'ru-8-oge-2'},
  {version:'1.1.3',revision:'7b680073179ff7504574e4d71edb0d73ff5a2d05',active:true,bankId:'ru-8-oge-2'},
  {version:'1.1.4',revision:'91fc0437bbd9121e190f6319a8954324e08cb031',active:true,bankId:'ru-8-oge-9'},
  {version:'1.1.5',revision:'cb67731a6d17c5b50739dcab21ebd846242b0d25',active:true,bankId:'lit-8-kapitanskaya-dochka-vi-vii'},
  {version:'1.1.6',revision:'036748818f594591e6c0812e9faa76a576c9368d',active:true,bankId:'lit-8-kapitanskaya-dochka-viii-ix'}
];
const pages=[
  ['', 'Проверочные'],['classes.html','Классы'],['assessment.html','Новая проверочная'],
  ['bank.html','Банк билетов'],['history.html','История проверочных'],
  ['backup.html','Резервное копирование'],['keys.html','Ключи к билетам']
];
const offline={offline:true,latency:0,downloadThroughput:0,uploadThroughput:0};
const evidence=process.env.ORALIS_PAGES_EVIDENCE;
const runtimePaths=await files();
const readData=(page)=>page.eval(async ()=>{
  const {openStorage,readAll}=await import('./js/storage.js');
  const db=await openStorage();
  try {return await readAll(db);} finally {db.close();}
});
const clientVersion=(page)=>page.eval(()=>document.querySelector('[data-app-version],.footer>span')?.textContent);
const controlsPage=(page)=>page.eval(()=>!!navigator.serviceWorker.controller);
const contains=(page,value)=>until(()=>page.eval((value)=>document.body.innerText.includes(value),value),value);
async function screenshot(page,name) {
  if (evidence) await page.screenshot(join(evidence,name+'.png'));
}

async function verifyPage(page,base,path,title) {
  await page.goto(base+path);
  assert.equal(await page.eval(()=>document.querySelector('#app h1').textContent),title);
  assert.equal(await clientVersion(page),'Oralis '+version);
  const links=await page.eval(()=>[...document.querySelectorAll('a[href]')].map((link)=>link.href));
  assert.ok(links.length);
  assert.ok(links.every((link)=>link.startsWith(base)),links.join('\n'));
}

async function verifyCatalog(page) {
  const localCatalog=JSON.parse(await readFile('data/catalog.json','utf8'));
  const published=await page.eval(async ()=>{
    const response=await fetch('./data/catalog.json');
    if (!response.ok) throw new Error('HTTP '+response.status+' for catalog');
    const catalog=await response.json();
    const hashes=await Promise.all(catalog.map(async (bank)=>{
      const r=await fetch(bank.path);
      if (!r.ok) throw new Error('HTTP '+r.status+' for '+bank.path);
      const hash=await crypto.subtle.digest('SHA-256',await r.arrayBuffer());
      return [...new Uint8Array(hash)].map((byte)=>byte.toString(16).padStart(2,'0')).join('');
    }));
    return {catalog,hashes};
  });
  assert.deepEqual(published.catalog,localCatalog);
  const expected=await Promise.all(localCatalog.map(async (bank)=>
    createHash('sha256').update(await readFile(bank.path)).digest('hex')));
  assert.deepEqual(published.hashes,expected);
}

async function verifyKeys(page,base) {
  await page.size(390,844,true);
  await verifyPage(page,base,'keys.html','Ключи к билетам');
  assert.equal(await page.eval(()=>document.querySelector('#ticket-lookup').inputMode),'numeric');
  await page.value('#ticket-lookup','051');
  await contains(page,'Билет 051');
  assert.ok(await page.eval(()=>document.querySelector('.key-card[data-key-mode="brief"]')));
  await page.click('Подробно');
  assert.ok(await page.eval(()=>document.querySelector('.key-card[data-key-mode="detail"] .key-prompt')));
  assert.ok(await page.eval(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.click('Кратко');
}

async function verifyLiteratureKeys(page,base) {
  const series=await Promise.all([
    [books[1].id,[kapitanskayaContinuation,kapitanskayaBaseline]],
    [books[0].id,[tarasVIII_IX]],[books[1].id,[kapitanskayaX_XI]]
  ].map(async ([work,versions])=>({work,chapters:versions[0].chapters,banks:await Promise.all(versions.map(async ({id,version})=>(await bankFixture(id,{version})).bank))})));
  const selector='[data-bank-control="version"]';
  for (const [width,disconnected] of [[360,true],[390,false]]) {
    await page.call('Network.emulateNetworkConditions',{...offline,offline:disconnected});
    await page.size(width,844,true);
    await verifyPage(page,base,'keys.html','Ключи к билетам');
    await contains(page,disconnected?'Офлайн · готово':'Готово офлайн');
    assert.equal(await page.eval(()=>navigator.onLine),!disconnected);
    for (const {work,chapters,banks} of series) {
      await page.eval(()=>{
        document.querySelector('.bank-disclosure').open=true;
        document.querySelector('[name="bank-subject"][value="Литература"]').click();
      });
      await page.value('[data-bank-control="work"]',work);
      await page.eval((chapter)=>document.querySelector('[data-bank-control="chapter-'+chapter+'"]').click(),chapters[0]);
      await page.click('Выбрать главы '+chapters.join('–'));
      assert.deepEqual(await page.eval((selector)=>[...document.querySelector(selector).options].map(({value})=>value),selector),
        banks.map(({key})=>key));
      assert.equal(await page.eval((selector)=>document.querySelector(selector).value,selector),banks[0].key);
      await page.eval(()=>{document.querySelector('.bank-disclosure').open=false;});
      for (const bank of banks) {
        await page.value(selector,bank.key);
        for (const [label,detailed] of [['Кратко',false],['Подробно',true]]) {
          await page.click(label);
          await checkContinuationKeys(page,bank,detailed);
        }
        await page.value('#ticket-lookup','001');
        await screenshot(page,'pages-'+bank.id+'-'+bank.version+'-'+width);
      }
    }
  }
  console.log('PASS VIII–IX и X–XI: «Капитанская дочка» и «Тарас Бульба», 768 отображений ключей онлайн и офлайн');
}

async function verifySite(chrome,base) {
  const live=await fetch(base,{cache:'no-store'});
  assert.equal(live.status,200);
  assert.ok(live.headers.get('content-type').includes('text/html'));
  const worker=await fetch(base+'sw.js',{cache:'no-store'});
  assert.equal(worker.status,200);
  assert.match(worker.headers.get('content-type'),/javascript/);
  const release=(await worker.text()).match(/^const RELEASE = "([a-f0-9]{20})";/);
  assert.ok(release,'В ответе сервера отсутствует версия кэша.');

  const page=await chrome.tab(await chrome.context());
  try {
    await page.size(1366,768);
    await verifyPage(page,base,...pages[0]);
    await until(()=>controlsPage(page),'первичная активация Service Worker');
    await contains(page,'Готово офлайн');
    const clean=await readData(page);
    assert.deepEqual(clean.sessions,[]);
    assert.deepEqual(clean.banks,[]);
    assert.ok(clean.classes.every((group)=>group.students.length===0));
    await screenshot(page,'pages-home');

    const workerState=await page.eval(async ()=>{
      const reg=await navigator.serviceWorker.getRegistration();
      const names=(await caches.keys()).filter((name)=>name.startsWith('oralis-static:'+reg.scope+':'));
      const cache=await caches.open(names[0]);
      const requests=await cache.keys();
      return {scope:reg.scope,script:reg.active.scriptURL,names,requests:requests.map((request)=>request.url).sort()};
    });
    assert.equal(workerState.scope,base);
    assert.equal(workerState.script,base+'sw.js');
    assert.deepEqual(workerState.names,['oralis-static:'+base+':'+release[1]]);
    assert.deepEqual(workerState.requests,runtimePaths.map((file)=>base+file).sort());

    for (const [path,title] of pages.slice(1,-1)) await verifyPage(page,base,path,title);
    await verifyCatalog(page);
    await verifyKeys(page,base);
    await page.call('Network.emulateNetworkConditions',offline);
    for (const [path,title] of pages.slice(0,-1)) await verifyPage(page,base,path,title);
    await verifyCatalog(page);
    await verifyKeys(page,base);
    await contains(page,'Офлайн · готово');
    assert.equal(await page.eval(()=>navigator.onLine),false);
    await screenshot(page,'pages-mobile-keys-offline');
    await verifyLiteratureKeys(page,base);
    await finalKeysBrowser(page,base,390);
    await page.call('Network.emulateNetworkConditions',offline);
    await finalKeysBrowser(page,base,360);
    await contains(page,'Офлайн · готово');
    console.log('PASS итоговый банк: все ключи онлайн и офлайн под /oralis/');
    assert.deepEqual(page.issues,[]);
    assert.ok(page.requests.filter((request)=>/^https?:/.test(request.url)).every((request)=>request.url.startsWith(base)));
    console.log('PASS AUD-13: 7 страниц под /oralis/ онлайн и офлайн, версия '+version+', область SW, SHA-256 банка и мобильные ключи');
  } finally {await page.close();}
}

const withDistribution=version=>['1.3.0','1.3.1','1.3.2','1.3.3','1.3.4','1.3.5','1.3.6','1.4.0','1.4.1','1.4.2'].includes(version);

async function seedPrevious(page,{active:includeActive=false,bankId='ru-7-participle',version,rehearse=false}) {
  return page.eval(async ({includeActive,bankId,rotation,rehearse})=>{
    const {openStorage,getOne,saveClass,saveSession,localSet}=await import('./js/storage.js');
    const {createSession,transition}=await import('./js/session.js');
    const {loadBanks}=await import('./js/bank.js');
    const bank=(await loadBanks()).find(({id})=>id===bankId);
    const db=await openStorage();
    try {
      const current=await getOne(db,'classes','class-0');
      const classRecord=await saveClass(db,{...current,students:[
        {id:'audit13-1',fullName:'Фикстуров Первый',displayName:'Первый',active:true},
        {id:'audit13-2',fullName:'Фикстуров Второй',displayName:'Второй',active:true},
        ...(rotation?[3,4].map(n=>({id:'audit13-'+n,fullName:'Ученик '+n,displayName:'',active:true})):[])
      ]},current.revision);
      // Шаги фикстуры прибавляют миллисекунды. Оставляем их в прошлом,
      // чтобы при быстром обновлении последний ответ не оказался в будущем.
      let recorded=Date.now()-60000;
      async function save(title,commands,balanced=false,plan={}) {
        recorded+=10000;
        const present=classRecord.students.slice(0,balanced?4:2).map(s=>s.id);
        let session=createSession(classRecord,bank,{title,date:'2026-12-07',present,
          ...(balanced?{notToday:['audit13-3'],history:{sessions:[],banks:[bank]}}:{}),
          topics:bank.topics,settings:{reading:bank.reading,answer:bank.answer,planned:70,nameMode:'number',...plan,
            ...(balanced?{distribution:{mode:'balanced',since:'2024-01-01'}}:{})}},()=>.999,rotation?recorded:undefined);
        for (const command of commands) {
          if(command.type==='grade'&&session.state==='calling')session=transition(session,{type:'open'},bank,{now:session.updatedAt+100,rng:()=>0});
          session=transition(session,command,bank,{now:session.updatedAt+500,elapsed:100,rng:()=>0});
        }
        if(includeActive&&session.state==='calling')session=transition(session,{type:'open'},bank,{now:session.updatedAt+100,rng:()=>0});
        await saveSession(db,session,undefined,bank,balanced?classRecord.revision:undefined);
        return session.id;
      }
      const closed=await save('Проверка обновления, завершённая',[{type:'begin'},{type:'grade',grade:5},{type:'grade',grade:4}]);
      const pending=await save('Проверка обновления, незавершённая',[{type:'begin'},{type:'grade',grade:3},{type:'unfinished'}],false,rehearse?{target:1,minutes:7}:{});
      const active=includeActive?await save('Проверка обновления, в процессе',[{type:'begin'},{type:'grade',grade:5}],rotation):null;
      localSet('welcome','seen');
      localSet('class',classRecord.id);
      localSet('keys-mode','detail');
      if (['ru-8-oge-2','ru-8-oge-9'].includes(bank.id)) localSet('key-bank',bank.key);
      return {closed,pending,active};
    } finally {db.close();}
  },{includeActive,bankId,rotation:withDistribution(version),rehearse});
}

async function verifyOge2Upgrade(page,base,prior,oldCopy,previousVersion) {
  const [legacy]=prior.banks;
  const updated=await page.eval(async()=>(await import('./js/bank.js')).loadBanks());
  const oge2=updated.filter(({id})=>id==='ru-8-oge-2');
  const oge9=updated.find(({id})=>id==='ru-8-oge-9');
  assert.deepEqual(oge2.map(({version})=>version),['1.1.0']);
  assert.equal(oge9.version,'1.0.0');
  const oldEdition=previousVersion==='1.1.2';
  assert.equal(legacy.version,oldEdition?'1.0.0':'1.1.0');
  if (!oldEdition) assert.deepEqual(legacy,oge2[0]);
  const {sessions,banks}=await parseBackup(oldCopy,updated);
  assert.deepEqual([sessions,banks],[prior.sessions,prior.banks]);

  await page.size(390,844,true);
  await page.goto(base+'keys.html');
  await contains(page,'Офлайн · готово');
  const selector='[data-bank-control="version"]';
  assert.equal(await page.eval((selector)=>document.querySelector(selector).value,selector),legacy.key);
  await page.value('#ticket-lookup','049');
  if (oldEdition) {
    await contains(page,'не решился задать');
    await page.value(selector,oge2[0].key);
  }
  await contains(page,'не был бы готов отвечать');
  await page.value(selector,oge9.key);
  assert.equal(await page.eval(()=>document.querySelector('#ticket-lookup').value),'');
  await page.value('#ticket-lookup','049');
  await contains(page,oge9.tickets[48].blocks[0].items[0].answer);
  assert.equal(await page.eval(()=>document.querySelectorAll('.oge2-key-card').length),0);
  await page.value(selector,legacy.key);
  assert.equal(await page.eval(()=>document.querySelector('#ticket-lookup').value),'');
  await page.value('#ticket-lookup','049');
  await contains(page,oldEdition?'не решился задать':'не был бы готов отвечать');
  console.log('PASS ОГЭ № 2: копия '+legacy.version+' и выбор ключей сохранены, переключение на ОГЭ № 9 и обратно работает офлайн');
}

async function verifyOge9Upgrade(page,base,prior,oldCopy) {
  const [saved]=prior.banks;
  const updated=await page.eval(async()=>(await import('./js/bank.js')).loadBanks());
  assert.deepEqual(updated.find(({id})=>id===saved.id),saved);
  const {sessions,banks}=await parseBackup(oldCopy,updated);
  assert.deepEqual([sessions,banks],[prior.sessions,prior.banks]);
  const nn=updated.find(({id})=>id==='ru-7-n-nn');
  assert.equal(nn.version,'1.0.0');
  await page.size(390,844,true);
  await page.goto(base+'keys.html');
  await contains(page,'Офлайн · готово');
  const selector='[data-bank-control="version"]';
  assert.equal(await page.eval((selector)=>document.querySelector(selector).value,selector),saved.key);
  await page.value('#ticket-lookup','001');
  await contains(page,saved.tickets[0].blocks[0].items[0].answer);
  await page.value(selector,nn.key);
  assert.equal(await page.eval(()=>document.querySelector('#ticket-lookup').value),'');
  await page.value('#ticket-lookup','001');
  await contains(page,nn.tickets[0].blocks[0].items[0].answer);
  assert.deepEqual(page.issues,[]);
  console.log('PASS: после обновления с 1.1.4 офлайн доступны сохранённые ключи ОГЭ № 9 и новый банк Н/НН');
}

async function verifyUpgrade(chrome,base,previous,publish) {
  const context=await chrome.context();
  const old=await chrome.tab(context);
  let next;
  try {
    await old.goto(base);
    await until(()=>controlsPage(old),'SW версии '+previous.version);
    assert.equal(await clientVersion(old),'Oralis '+previous.version);
    assert.equal(await old.eval(()=>localStorage.getItem('oralis-security-v1')),null);
    const ids=await seedPrevious(old,previous);
    const prior=await readData(old);
    assert.equal(prior.sessions.length,previous.active?3:2);
    assert.equal(prior.banks.length,1);
    const oldCopy=await old.eval(async ()=>{
      const {backup}=await import('./js/results.js');
      const {openStorage,readAll}=await import('./js/storage.js');
      const db=await openStorage();
      try {return JSON.stringify(await backup(await readAll(db)));} finally {db.close();}
    });
    const {classes,sessions,banks}=await parseBackup(oldCopy);
    assert.deepEqual({classes,sessions,banks},prior);
    const preferences=(page)=>page.eval(()=>['welcome','class','keys-mode','key-bank'].map((name)=>localStorage.getItem('oralis-'+name)));
    const priorPrefs=await preferences(old);
    await old.goto(base);
    await contains(old,'Проверка обновления, незавершённая');
    const priorCache=await old.eval(()=>caches.keys());
    assert.equal(priorCache.length,1);

    publish();
    await old.eval(async ()=>{await (await navigator.serviceWorker.getRegistration()).update();});
    await until(()=>old.eval(async ()=>!!(await navigator.serviceWorker.getRegistration()).waiting),'новая версия ожидает закрытия старой вкладки');
    assert.equal(await clientVersion(old),'Oralis '+previous.version);
    assert.deepEqual(await readData(old),prior);
    await old.close();

    await until(async ()=>{
      const probe=await chrome.tab(context);
      try {
        await probe.goto(base,true,false);
        const cache=await probe.eval(()=>caches.keys());
        if (await probe.eval(()=>!!document.querySelector('#unlock-pin'))&&cache.length===1&&cache[0]!==priorCache[0]) {
          next=probe;
          return true;
        }
      } finally {if (probe!==next) await probe.close();}
      return false;
    },'активация версии '+version,15000);
    await until(()=>controlsPage(next),'контроллер новой версии');
    assert.equal(await next.eval(()=>localStorage.getItem('oralis-security-v1')),null);
    await next.goto(base+'history.html?id='+ids.closed,true,false);
    assert.ok(await next.eval(()=>!!document.querySelector('#unlock-pin')&&!document.querySelector('.history-list,table,nav')));
    await unlockFixture(next);
    await contains(next,'Проверка обновления, завершённая');
    assert.equal(await clientVersion(next),'Oralis '+version);
    assert.deepEqual(await readData(next),prior);
    console.log('PASS PIN: после обновления с '+previous.version+' первый вход обязателен, классы и опросы сохранены');
    await next.goto(base);
    await contains(next,'Проверка обновления, незавершённая');
    await next.goto(base+'history.html?id='+ids.closed);
    await contains(next,'Проверка обновления, завершённая');
    assert.deepEqual(await next.eval(()=>[...document.querySelectorAll('td.grade')].map((cell)=>cell.textContent).sort()),['4','5']);
    assert.deepEqual(await readData(next),prior);
    assert.deepEqual(await preferences(next),priorPrefs);
    const savedKey=['ru-8-oge-2','ru-8-oge-9'].includes(previous.bankId)?prior.banks[0].key:null;
    assert.deepEqual(priorPrefs,['seen','class-0','detail',savedKey]);
    const activeCache=await next.eval(()=>caches.keys());
    assert.equal(activeCache.length,1);
    assert.notEqual(activeCache[0],priorCache[0]);
    await next.call('Network.emulateNetworkConditions',offline);
    await next.goto(base+'assessment.html?id='+ids.pending);
    await contains(next,'Продолжить');
    assert.deepEqual(await readData(next),prior);
    assert.deepEqual(next.issues,[]);
    if (ids.active) {
      const expected=prior.sessions.find((session)=>session.id===ids.active);
      await next.goto(base+'assessment.html?id='+ids.active);
      await contains(next,'Восстановление проверочной');
      const resumed=(await readData(next)).sessions.find((session)=>session.id===ids.active);
      for (const field of ['results','bankKey','queue','usedTicketIds','currentAttemptId','settings']) {
        assert.deepEqual(resumed[field],expected[field]);
      }
      await next.click('Продолжить ответ');
      await until(()=>next.eval(()=>!!document.querySelector('.projector .ticket-number')),'билет действующей проверочной офлайн');
      const ticketId=expected.attempts.find(({id})=>id===expected.currentAttemptId).ticketId;
      const ticket=prior.banks[0].tickets.find(({id})=>id===ticketId);
      const label='Билет '+ticket.number+' · v'+prior.banks[0].version;
      assert.equal(await next.eval(()=>document.querySelector('.projector .ticket-number').textContent),label);
      if (savedKey) {
        assert.deepEqual(await next.eval(()=>[...document.querySelectorAll('.ticket-body li')].map((node)=>node.textContent)),
          ticket.blocks[0].items.map(({prompt,request})=>request?prompt+' — '+request:prompt));
      }
      if (previous.bankId==='ru-8-oge-2') {
        await verifyOge2Upgrade(next,base,prior,oldCopy,previous.version);
      } else if (previous.bankId==='ru-8-oge-9') {
        await verifyOge9Upgrade(next,base,prior,oldCopy);
      } else if (previous.bankId?.startsWith('lit-8-kapitanskaya-dochka-')) {
        assert.deepEqual(await next.eval(()=>[...document.querySelectorAll('.ticket-body .task-text')].map((node)=>node.textContent)),
          ticket.blocks.map(({items})=>items[0].prompt));
        const updated=await next.eval(async()=>(await import('./js/bank.js')).loadBanks());
        assert.deepEqual(updated.find(({key})=>key===prior.banks[0].key),prior.banks[0]);
        assert.ok(updated.some(({id})=>id==='lit-8-kapitanskaya-dochka-viii-ix'));
        const {sessions,banks}=await parseBackup(oldCopy,updated);
        assert.deepEqual([sessions,banks],[prior.sessions,prior.banks]);
      }
    }
    console.log('PASS AUD-13 L09: обновление '+previous.version+' → '+version+
      ' сохранило IndexedDB, настройки, совместимость копии и продолжение проверочных офлайн'+(ids.active?', включая активный сеанс':''));
  } finally {
    await next?.close();
  }
}

async function previousBuild(temp,previous) {
  const source=join(temp,'previous-'+previous.version+'-'+previous.revision.slice(0,7)),archive=source+'.tar';
  await mkdir(source);
  execFileSync('git',['archive','--format=tar','--output='+archive,previous.revision]);
  execFileSync('tar',['-xf',archive,'-C',source]);
  execFileSync(process.execPath,['tools/build.mjs'],{cwd:source,stdio:'inherit'});
  return join(source,'dist');
}

async function verifySecurityUpgrade(chrome,base,previous,publish) {
  const context=await chrome.context();
  const old=await chrome.tab(context);
  let next;
  const securityRecord=(page)=>page.eval(()=>localStorage.getItem('oralis-security-v1'));
  const personalPin='50241673';
  try {
    await old.goto(base+'backup.html#security');
    await until(()=>controlsPage(old),'контроллер до обновления');
    assert.equal(await clientVersion(old),'Oralis '+previous.version);
    await old.eval(()=>{document.querySelector('#security details').open=true;});
    await old.value('#current-pin',fixturePin);
    await old.value('#new-pin',personalPin);
    await old.value('#confirm-pin',personalPin);
    await old.click('Изменить PIN-код');
    await contains(old,'PIN-код обновлён');
    await old.eval(()=>{document.querySelector('#remember-option').checked=true;});
    await old.value('#idle-lock','60');
    await old.click('Сохранить настройки входа');
    await contains(old,'Настройки входа сохранены');
    const priorSecurity=await securityRecord(old);
    assert.equal(JSON.parse(priorSecurity).idle,60);
    assert.equal(JSON.parse(priorSecurity).remember,true);
    const ids=await seedPrevious(old,previous);
    if(['1.3.6','1.4.0','1.4.1','1.4.2'].includes(previous.version)) ids.skills=await old.eval(async detailed=>{
      const {openStorage,getOne,saveSession}=await import('./js/storage.js');
      const {createSession,transition}=await import('./js/session.js');
      const bank=(await (await import('./js/bank.js')).loadBanks()).find(b=>b.id==='ru-8-oge-9');
      const db=await openStorage(),group=await getOne(db,'classes','class-0');
      let s=createSession(group,bank,{title:'Практика',date:'2026-12-06',present:['audit13-2'],topics:bank.topics,
        settings:{reading:10,answer:60,nameMode:'number'}},()=>.999,Date.now()-120000);
      for (const cmd of [{type:'begin'},{type:'open'},{type:'grade',grade:4}])
        s=transition(s,cmd,bank,{now:s.updatedAt+1000,elapsed:500,rng:()=>.999});
      if(detailed) s=(await import('./js/oge9-review.js')).setReview(s,bank,s.results[0].id,[[1,null],[0,null],[1,1]]);
      await saveSession(db,s,undefined,bank);db.close();
      return s.id;
    },['1.4.0','1.4.1','1.4.2'].includes(previous.version));
    if(['1.3.3','1.3.4','1.3.5','1.3.6','1.4.0','1.4.1','1.4.2'].includes(previous.version)) {
      await old.eval(async id=>{
        const {openStorage,getOne,saveTransfer}=await import('./js/storage.js');
        const {journalEntries}=await import('./js/journal.js');
        const db=await openStorage();
        const s=await getOne(db,'sessions',id);
        await saveTransfer(db,journalEntries(s).find(entry=>entry.student.id==='audit13-1'),true);
        db.close();
      },ids.closed);
    }
    if(['1.3.4','1.3.5','1.3.6','1.4.0','1.4.1','1.4.2'].includes(previous.version)) await old.eval(async()=>{
      const {openStorage,readAll,trackingStart,rememberBackup}=await import('./js/storage.js');
      const {backupIndex}=await import('./js/backup-status.js');
      const db=await openStorage();
      await trackingStart(db,'2025-09-01',true);
      await rememberBackup(db,backupIndex(await readAll(db),1700000000000));
      db.close();
    });
    if(previous.version==='1.4.1') await old.eval(()=>localStorage.setItem('oralis-history-density','compact'));
    const priorData=await readData(old);
    assert.equal(priorData.sessions.length,ids.skills?4:3);
    const oldBank=priorData.banks.find(b=>b.id===previous.bankId);
    assert.equal(oldBank.version,previous.bankVersion??'2.0.0');
    await old.eval(async (key)=>(await import('./js/storage.js')).localSet('key-bank',key),oldBank.key);
    const [priorCache]=await old.eval(()=>caches.keys());
    publish();
    await old.eval(async()=>{await (await navigator.serviceWorker.getRegistration()).update();});
    await until(()=>old.eval(async()=>!!(await navigator.serviceWorker.getRegistration()).waiting),'обновление ожидает закрытия прежней версии');
    await old.close();
    await until(async()=>{
      const probe=await chrome.tab(context);
      try {
        await probe.goto(base+'backup.html#security',true,false);
        const cache=await probe.eval(()=>caches.keys());
        if (await clientVersion(probe)==='Oralis '+version&&cache.length===1&&cache[0]!==priorCache) {
          next=probe;
          return true;
        }
        return false;
      } finally {if (probe!==next) await probe.close();}
    },'запомненный вход после замены кэша '+previous.version+' → '+version,15000);
    await until(()=>controlsPage(next),'новый контроллер');
    assert.equal(await securityRecord(next),priorSecurity);
    assert.equal(await next.eval(()=>!!document.querySelector('#remember-option:checked')),true);
    assert.equal(await next.eval(()=>document.querySelector('#idle-lock').value),'60');
    assert.deepEqual(await readData(next),priorData);
    await next.call('Network.emulateNetworkConditions',offline);
    await next.goto(base+'history.html?id='+ids.closed,true,false);
    if(['1.3.4','1.3.5','1.3.6','1.4.0','1.4.1','1.4.2'].includes(previous.version)){
      const metadata=await next.eval(async()=>{
        const {openStorage,readAll,lastBackup,trackingStart}=await import('./js/storage.js');
        const {backupStatus}=await import('./js/backup-status.js');
        const db=await openStorage(),copy=await lastBackup(db);
        const info=[await trackingStart(db,'2026-12-07'),copy.at,backupStatus(await readAll(db),copy).dirty];
        db.close();
        return info;
      });
      assert.deepEqual(metadata,['2025-09-01',1700000000000,false]);
      await next.eval(()=>document.querySelector('[data-result-row="audit13-1"] .student-name').click());
      await until(()=>next.eval(()=>!!document.querySelector('.student-overview')),'история после обновления');
      assert.deepEqual(priorData.sessions.flatMap(s=>s.results.filter(r=>r.inJournal).map(r=>r.studentId)),['audit13-1']);
      const expected=priorData.sessions.flatMap(s=>s.results.filter(r=>r.studentId==='audit13-1'&&r.supersededAt===null))
        .map(r=>r.grade).sort();
      assert.deepEqual(await next.eval(()=>[...document.querySelectorAll('.student-view section .grade')].map(n=>+n.textContent).sort()),expected);
      assert.equal(await next.eval(()=>document.querySelector('.student-overview>div:last-child strong').textContent),'1 из '+expected.length);
      if(['1.3.5','1.3.6','1.4.0','1.4.1','1.4.2'].includes(previous.version)){
        assert.deepEqual(await next.eval(()=>[...document.querySelectorAll('.student-scores span')].map(n=>+n.textContent)),[5,3,5]);
        assert.equal(await next.eval(()=>document.querySelector('[data-trend]').textContent),'Колебания 3–5');
        assert.equal(await next.eval(()=>document.querySelectorAll('.student-review').length),0);
        await next.size(1366,768);
        assert.ok(await next.eval(()=>{
          const box=document.querySelector('.student-trend').getBoundingClientRect();
          return box.top>=0&&box.bottom<=innerHeight;
        }));
        await screenshot(next,'73-upgrade');
        console.log('PASS M09: динамика 5 → 3 → 5 из старых оценок без повторного ввода после '+previous.version);
      } else await screenshot(next,'72-upgrade');
      await next.key('Escape');
      assert.deepEqual(await readData(next),priorData);
      console.log('PASS P09: после '+previous.version+' сохранены флажок, дата учёта и индекс копии, карточка совпала с ведомостями, просмотр без записи офлайн');
    }
    const grades=await next.eval(()=>[...document.querySelectorAll('td.grade')].map(cell=>cell.textContent).sort());
    assert.deepEqual(grades,withDistribution(previous.version)?['','','4','5']:['4','5']);
    await contains(next,'Главы VIII–IX · v'+oldBank.version);
    await next.goto(base+'keys.html',true,false);
    await contains(next,'Офлайн · готово');
    assert.equal(await next.eval(()=>document.querySelector('[data-bank-control="version"]').value),oldBank.key);
    await next.value('#ticket-lookup','001');
    await contains(next,oldBank.tickets[0].blocks[0].items[0].answer);
    await next.click('Заблокировать');
    await until(()=>next.eval(()=>!!document.querySelector('#unlock-pin')),'блокировка с новым кэшем');
    assert.equal(await next.eval(()=>document.querySelector('.pin-screen details')),null);
    await enterPin(next,fixturePin,false);
    await contains(next,'Неверный PIN-код');
    await enterPin(next,personalPin,true);
    await contains(next,'Ключи к билетам');
    assert.deepEqual(await readData(next),priorData);
    await next.goto(base+'assessment.html?id='+ids.active,true,false);
    await contains(next,'Восстановление проверочной');
    await next.click('Продолжить ответ');
    const session=priorData.sessions.find(({id})=>id===ids.active);
    const ticket=oldBank.tickets.find(({id})=>id===session.attempts.find(({id})=>id===session.currentAttemptId).ticketId);
    await contains(next,'Билет '+ticket.number+' · v'+oldBank.version);
    assert.deepEqual(await next.eval(()=>[...document.querySelectorAll('.projector .task-text')].map((node)=>node.textContent)),
      ticket.blocks.map((block)=>block.items[0].prompt));
    const resumed=(await readData(next)).sessions.find(({id})=>id===ids.active);
    assert.equal(resumed.currentAttemptId,session.currentAttemptId);
    assert.deepEqual(resumed.results,session.results);
    assert.deepEqual(resumed.queue,session.queue);
    assert.deepEqual(resumed.usedTicketIds,session.usedTicketIds);
    if (withDistribution(previous.version)) {
      assert.deepEqual(priorData.classes.find(c=>c.id==='class-0').distribution,{mode:'balanced',since:'2024-01-01'});
      assert.deepEqual(resumed.settings.distribution,{mode:'balanced',since:'2024-01-01'});
      assert.equal(resumed.attendance['audit13-3'],'today');
      assert.deepEqual(resumed.queue,['audit13-4']);
      const packet=await next.eval(async data=>JSON.stringify(await (await import('./js/results.js')).backup(data)),priorData);
      const restored=await parseBackup(packet);
      assert.equal(restored.version,['1.4.0','1.4.1','1.4.2'].includes(previous.version)?6:5);
      assert.deepEqual(restored.sessions,priorData.sessions);
      console.log('PASS U07: настройки класса, равномерная очередь, «Не сегодня» и JSON v'+restored.version+' после '+previous.version);
    }
    if (['1.3.1','1.3.2','1.3.3','1.3.4','1.3.5','1.3.6','1.4.0','1.4.1','1.4.2'].includes(previous.version)) {
      await next.click('Управление');
      await next.click('Меню учителя');
      await contains(next,'Открыть меню учителя');
      await next.click('Открыть меню учителя');
      await next.click('Сохранить и закончить урок');
      await contains(next,'Проверочная сохранена');
      await next.goto(base+'assessment.html',true,false);
      await next.click('Повторить настройки');
      assert.equal(await next.eval(()=>document.querySelector('[data-coverage=bank] strong').textContent),'3 из 4');
      await next.eval(()=>document.querySelector('[data-coverage=bank]').click());
      await next.value('.coverage-panel select','class');
      const snapshot=await next.eval(()=>[...document.querySelectorAll('[data-coverage-id]')].map(row=>
        [row.dataset.coverageId,row.cells[1].textContent,row.cells[2].textContent!=='—',row.cells[3].textContent!=='—']).sort());
      // У сохранённой работы с планом 1/7 есть ещё один ответ, учитываемый в охвате.
      assert.deepEqual(snapshot,[['audit13-1',previous.rehearse?'2':'1',true,true],['audit13-2','0',true,false],
        ['audit13-3','0',false,false],['audit13-4','0',false,false]]);
      await next.eval(()=>document.querySelector('.rotation').scrollIntoView({block:'center'}));
      await screenshot(next,'69-upgrade');
      await next.goto(base+'history.html',true,false);
      await next.value('#history-class','class-0');
      await next.value('#history-subject','Литература');
      await next.value('#history-from','2026-12-07');
      await next.value('#history-to','2026-12-07');
      assert.equal(await next.eval(()=>document.querySelectorAll('.history-item').length),3);
      if(['1.4.0','1.4.1','1.4.2'].includes(previous.version)){
        await next.goto(base,true,false);
        await contains(next,'Продолжить');
        assert.equal(await next.eval(()=>document.querySelector('[aria-pressed=true][data-home-class]').dataset.homeClass),'class-0');
        assert.equal(await next.eval(id=>[...document.querySelectorAll('.home-work')].some(c=>c.dataset.work===id),ids.active),true);
        await next.goto(base+'history.html?id='+ids.skills,true,false);
        await contains(next,'Разобрано 4/6');
        const prior=priorData.sessions.find(s=>s.id===ids.skills);
        assert.deepEqual((await readData(next)).sessions.find(s=>s.id===ids.skills),prior);
        if(previous.version==='1.4.1'){
          assert.deepEqual(await next.eval(()=>[localStorage.getItem('oralis-history-density'),
            !!document.querySelector('.sheet .result-attempts'),!!document.querySelector('.history-compact')]),['compact',true,false]);
          console.log('PASS UI07: переход с 1.4.1 ('+previous.revision.slice(0,7)+') с прежним выбором плотности, новый кэш, доступна единая ведомость');
        }
        console.log('PASS CL08: '+previous.version+' → '+version+' офлайн, главная, незавершённая работа и существующий разбор ОГЭ № 9 без изменений');
      } else if(ids.skills){
        const prior=priorData.sessions.find(s=>s.id===ids.skills);
        assert.equal(prior.state,'completed');
        await next.goto(base+'history.html?id='+ids.skills,true,false);
        await next.eval(()=>document.querySelector('[data-result-row="audit13-2"] .student-name').click());
        await until(()=>next.eval(()=>!!document.querySelector('.student-overview')),'старый ответ ОГЭ № 9');
        assert.equal(await next.eval(()=>!!document.querySelector('.student-skills')),false);
        await next.key('Escape');
        await next.eval(()=>document.querySelector('[data-result-row="audit13-2"] .result-actions summary').click());
        await next.click('Разобрать ответ');
        assert.equal(await next.eval(()=>document.querySelectorAll('.review-choice[aria-pressed=true]').length),0);
        await next.eval(()=>document.querySelector('.review-choice').click());
        await next.click('Сохранить');await contains(next,'Разобрано 1/6');
        const updated=await readData(next),s=updated.sessions.find(s=>s.id===ids.skills);
        assert.deepEqual(s.attempts[0].oge9.marks,[[1,null],[null,null],[null,null]]);
        assert.deepEqual(s.results,prior.results);assert.deepEqual(s.events,prior.events);
        assert.equal(await next.eval(async()=>{
          const {openStorage,readAll,lastBackup}=await import('./js/storage.js');
          const db=await openStorage(),old=await lastBackup(db);
          const {backupStatus}=await import('./js/backup-status.js');
          const dirty=backupStatus(await readAll(db),old).dirty;
          db.close();return dirty;
        }),true);
        const packet=await next.eval(async data=>JSON.stringify(await (await import('./js/results.js')).backup(data)),updated);
        const restored=await parseBackup(packet);
        assert.equal(restored.version,6);
        assert.deepEqual(restored.sessions,updated.sessions);
        console.log('PASS SK11: 1.3.6 → '+version+' офлайн, прежняя четвёрка без догадок, разбор 1/6, журнал событий сохранён, JSON v6 вместе с «Не сегодня»');
      }
      if(previous.version==='1.3.3'){
        const prior=priorData.sessions.find(s=>s.id===ids.closed);
        const day=await next.eval(async ts=>(await import('./js/rotation.js')).responseDate(ts),prior.attempts[0].endedAt);
        await next.goto(base+'history.html?journal=1',true,false);
        await next.value('#journal-date',day);
        assert.equal(await next.eval(()=>document.querySelectorAll('.journal-row input:checked').length),1);
        await next.value('#journal-mode','period');
        const start=await next.eval(()=>document.querySelector('#journal-from').value);
        assert.equal(start,await next.eval(async()=>(await import('./js/ui.js')).today()));
        await next.value('#journal-from',day);
        const selector='.journal-head a[href$="'+ids.closed+'"]';
        const count=()=>next.eval(q=>document.querySelector(q)?.closest('section').querySelectorAll('.journal-row').length??0,selector);
        assert.equal(await count(),1);
        await next.eval(q=>document.querySelector(q).closest('section').querySelector('input').click(),selector);
        await until(async()=>await count()===0,'вторая отметка перенесена');
        await next.click('Отменить перенос');
        await until(async()=>await count()===1,'отмена переноса');
        const after=(await readData(next)).sessions.find(s=>s.id===ids.closed);
        assert.deepEqual({...after,revision:after.revision-2},prior);
        await next.goto(base+'backup.html',true,false);
        await contains(next,'Нет сведений о создании полной копии');
        await next.goto(base,true,false);
        await screenshot(next,'71-upgrade');
        console.log('PASS K13: после 1.3.3 сохранены прежний флажок, классы и оценки, доступны период и отмена офлайн, дата копии не выдумана');
      }
      if(previous.version==='1.3.2'){
        await next.goto(base+'history.html?journal=1',true,false);
        const day=await next.eval(async ts=>(await import('./js/rotation.js')).responseDate(ts),
          priorData.sessions.find(s=>s.id===ids.closed).attempts[0].endedAt);
        await next.value('#journal-date',day);
        const q='.journal-work a[href$="'+ids.closed+'"]';
        assert.equal(await next.eval(()=>document.querySelectorAll('.journal-row :checked').length),0);
        await next.eval(q=>document.querySelector(q).closest('section').querySelector('input').click(),q);
        await until(()=>next.eval(()=>document.querySelectorAll('.journal-row :checked').length===1),'перенос после обновления');
        await next.goto(base+'history.html?journal=1',true,false);
        await next.value('#journal-date',day);
        assert.equal(await next.eval(()=>document.querySelectorAll('.journal-row :checked').length),1);
        const closed=(await readData(next)).sessions.find(s=>s.id===ids.closed);
        assert.equal(closed.results.filter(r=>r.inJournal).length,1);
        closed.revision--;
        for(const result of closed.results) delete result.inJournal;
        delete closed.lastOperation;
        const original=structuredClone(priorData.sessions.find(s=>s.id===ids.closed));
        delete original.lastOperation;
        assert.deepEqual(closed,original);
        await screenshot(next,'70-upgrade');
        console.log('PASS J09: прежние отметки 1.3.2 без флажков, перенос офлайн и повторное открытие, исходная работа сохранена');
      }
      if(previous.rehearse){
        const original=priorData.sessions.find(s=>s.id===ids.pending);
        await next.goto(base+'assessment.html?id='+ids.pending,true,false);
        await next.click('Следующий урок');
        await contains(next,'1 ученик · 7 мин');
        await next.click('Выбрать учеников');
        await next.eval(()=>document.querySelector('[data-lesson-student="audit13-4"]').click());
        await next.click('Начать опрос');
        await contains(next,'Открыть билет');
        const continued=(await readData(next)).sessions.find(s=>s.id===ids.pending);
        assert.deepEqual(continued.queue,[...original.queue,'audit13-4']);
        assert.deepEqual(continued.results,original.results);
        assert.deepEqual(continued.usedTicketIds,original.usedTicketIds);
        assert.equal(continued.segments.length,2);
        assert.equal(continued.segments[1].target,1);
        assert.equal(continued.segments[1].minutes,7);
        if (previous.version==='1.4.2') {
          await next.key('Enter');
          await until(()=>next.eval(()=>!!document.querySelector('.projector')),'билет после обновления');
          await next.key('д','KeyL');
          await contains(next,'Последний ответ');
          await next.key(' ','Space');await contains(next,'Проверочная приостановлена');
          await next.click('Сохранить и закончить урок');await contains(next,'Проверочная сохранена');
          const saved=(await readData(next)).sessions.find(s=>s.id===ids.pending);
          assert.equal(saved.state,'unfinished');
          assert.equal(saved.attempts.at(-1).lastAnswer,true);
          assert.deepEqual(saved.results,original.results);
          await next.goto(base+'assessment.html?id='+ids.pending,true,false);
          await next.click('Продолжить ответ');await contains(next,'Последний ответ');
          await new Promise(r=>setTimeout(r,500));
          await next.key('4','Digit4');await contains(next,'Проверочная сохранена');
          const final=(await readData(next)).sessions.find(s=>s.id===ids.pending);
          assert.equal(final.results.length,original.results.length+1);
          assert.deepEqual(final.queue,saved.queue);
          assert.deepEqual(final.usedTicketIds,saved.usedTicketIds);
          assert.equal(final.results.at(-1).attemptId,saved.currentAttemptId);
          console.log('PASS END10: обновление 1.4.2 → '+version+', L, пауза, повторное открытие и остановка без лишней выдачи офлайн');
        }
        console.log('PASS NL08: следующий урок офлайн после '+previous.version+' '+previous.revision.slice(0,7)+', план, очередь, оценки, билеты');
      }
      console.log('PASS R09: новые фильтры и сводка после перехода с '+previous.version+' офлайн, активный ответ отличён от завершённого');
    }
    assert.deepEqual(next.issues,[]);
  } finally {
    await old.close().catch(()=>{});
    await next?.close();
  }
  console.log('PASS PIN и VIII–IX: миграция с '+previous.version+' сохранила вход, изменённый PIN, классы, оценки, выбранные ключи и попытку офлайн');
}

const [mode,rawUrl]=process.argv.slice(2);
if (mode!==undefined && (mode!=='--url'||!rawUrl)) throw new Error('Использование: node tests/pages-browser.mjs [--url https://HOST/oralis/]');
const url=rawUrl?new URL(rawUrl):null;
if (url&&(url.protocol!=='https:'||url.pathname!=='/oralis/'||url.search||url.hash||url.username||url.password)) {
  throw new Error('Укажите HTTPS-адрес GitHub Pages с путём /oralis/.');
}
const temp=await mkdtemp(join(tmpdir(),'oralis-pages-'));
let chrome,server;
try {
  chrome=await browser(join(temp,'profile'));
  console.log((await chrome.api.call('Browser.getVersion')).product,'Node',process.version);
  if (url) await verifySite(chrome,url.href);
  else {
    execFileSync(process.execPath,['tools/build.mjs'],{stdio:'inherit'});
    const current=resolve('dist');
    let root=current;
    server=siteServer(()=>root);
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    const base='http://127.0.0.1:'+server.address().port+'/oralis/';
    for (const previous of previousReleases) {
      root=await previousBuild(temp,previous);
      await verifyUpgrade(chrome,base,previous,()=>{root=current;});
    }
    await verifySite(chrome,base);
    for (const previous of [
      {version:'1.1.7',revision:'7bd8450ad11fd3528adaf343816bb252c28daeae'},
      {version:'1.1.8',revision:'01c907ad1683388cda3d205871f556736b44b09b'},
      {version:'1.1.9',revision:'433add4f2d7864dd382b3092f7843cc6c24ad3f3',bankVersion:'2.1.0'},
      {version:'1.1.10',revision:'895d0a04ad4efaac6aa92e6337a115a026b00c8b',bankVersion:'2.1.0'},
      {version:'1.1.11',revision:'a0b46bfb4654e3d530e846c98ef6b9f8c54bc6bc',bankVersion:'2.1.0'},
      {version:'1.1.12',revision:'ee69942fb86c4b68ad4ec9d21741baff07e0b855',bankVersion:'2.1.0'},
      {version:'1.2.0',revision:'c87ca0e130f4d5105fa294aa262b84905ed80ce3',bankVersion:'2.1.0'},
      {version:'1.2.3',revision:'83f5cc015ab7c31740e9a77453f7b94023597325',bankVersion:'2.1.0'},
      {version:'1.3.0',revision:'e446cae2918902bd631279e560a9a15d001b4eec',bankVersion:'2.1.0'},
      {version:'1.3.1',revision:'3b420bbceb326f12b6398869b614e922a2bc06d6',bankVersion:'2.1.0'},
      {version:'1.3.2',revision:'08c86d4bc8da14fedeb5a3e82aef838556191e82',bankVersion:'2.1.0'},
      {version:'1.3.3',revision:'7db105362a4335dad42426726421acb4c41a384a',bankVersion:'2.1.0'},
      {version:'1.3.4',revision:'883cb5a58a628b2b438898214396919a2ab19362',bankVersion:'2.1.0'},
      {version:'1.3.5',revision:'8d99bf564397baa3c68e5e2898d77a443253c786',bankVersion:'2.1.0'},
      {version:'1.3.6',revision:'bb0ba4a199e20d81c2833d80724f0be495c4dd79',bankVersion:'2.1.0'},
      {version:'1.4.0',revision:'340d16a8fae24087d8fd69e504aa9f33e7dc55ef',bankVersion:'2.1.0'},
      {version:'1.4.1',revision:'905bee89f8962301982a096f7a86b54f5de3968d',bankVersion:'2.1.0'},
      {version:'1.4.1',rehearse:true,revision:'c2711742618eb469af48dd1d63b18ec2ddb0fceb',bankVersion:'2.1.0'},
      {version:'1.4.2',rehearse:true,revision:'2714073a014091216016851ac1dbad849b88bd96',bankVersion:'2.1.0'}
    ]) {
      const secured={...previous,active:true,bankId:'lit-8-kapitanskaya-dochka-viii-ix'};
      root=await previousBuild(temp,secured);
      await verifySecurityUpgrade(chrome,base,secured,()=>{root=current;});
    }
  }
} finally {
  await chrome?.stop();
  if (server) await new Promise((done)=>server.close(done));
  await rm(temp,{recursive:true,force:true,maxRetries:4,retryDelay:200});
}
