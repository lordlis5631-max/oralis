import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import {join} from 'node:path';
import {until} from './chromium.mjs';

const eq=assert.deepEqual;
const text=(p,q)=>p.eval(q=>document.querySelector(q)?.innerText,q);
const see=(p,q)=>until(()=>p.eval(q=>!!document.querySelector(q),q),q);
const state=p=>p.eval(async()=>{
  const {openStorage,readAll}=await import('./js/storage.js');
  const db=await openStorage();
  try{return await readAll(db,['classes','sessions']);}finally{db.close();}
});
const selected=p=>p.eval(()=>document.querySelector('.home-classes [aria-pressed=true]')?.dataset.homeClass);
const go=async(p,label,q)=>{await p.click(label);await see(p,q);};

async function seed(p,extra=false){
  return p.eval(async extra=>{
    const {openStorage,getOne,saveClass,saveSession,saveTransfer,readAll,rememberBackup,localSet}=await import('./js/storage.js');
    const {journalEntries}=await import('./js/journal.js');
    const {backupIndex}=await import('./js/backup-status.js');
    const {createSession,transition}=await import('./js/session.js');
    const {loadBanks}=await import('./js/bank.js');
    const {today}=await import('./js/ui.js');
    const db=await openStorage(),banks=await loadBanks(),ids=[];
    try{
      const now=new Date();now.setHours(9,0,0,0);
      async function session(n,b,count,done,kind,transferred=0,title=b.topics[0]){
        const roster=await getOne(db,'classes','class-'+n);
        const students=Array.from({length:count},(_,i)=>({id:'r'+n+'-'+i,fullName:'Пример Ученик '+(i+1),
          displayName:'',number:i+1,active:true}));
        const group=roster.students.length?roster:await saveClass(db,{...roster,students},roster.revision);
        const rng=()=>.999;
        let s=createSession(group,b,{date:today(),topics:b.topics,title,present:students.map(x=>x.id),
          notToday:[students.at(-1).id],settings:{reading:b.reading,answer:b.answer,nameMode:'full',
            delivery:'call',target:5,minutes:7,planned:70}},rng,+now+(ids.length+(extra?5:0))*60000);
        function step(type,fields={}){s=transition(s,{type,...fields},b,{now:s.updatedAt+1000,elapsed:300,rng});}
        if(kind!=='draft'){
          step('begin');
          for(let i=0;i<done;i++){step('open');step('grade',{grade:4});}
          step(kind);
        }
        await saveSession(db,s,undefined,b);
        for(let i=0;i<transferred;i++)s=await saveTransfer(db,journalEntries(s)[i],true);
        ids.push(s.id);
      }
      if(extra){
        await session(0,banks[0],30,1,'unfinished',0,'<b>Сложная тема</b> '+'А'.repeat(100));
        await session(3,banks[4],25,0,'draft');
      } else {
        await session(2,banks.find(b=>b.id.endsWith('-viii-ix')&&b.version==='2.0.0'),28,3,'completed',3);
        await session(1,banks[6],27,3,'unfinished',3);
        await session(0,banks[1],30,4,'unfinished',1);
        localSet('class','class-0');
        await rememberBackup(db,backupIndex(await readAll(db),Date.now()));
      }
      return ids;
    } finally{db.close();}
  },extra);
}

async function layout(p,dir,name,widths) {
  for (const w of widths) {
    await p.size(w,w===320?568:w<660?800:768,w<660);
    eq(await p.eval(()=>[document.documentElement,...document.querySelectorAll('.home,.home-work,.home-classes,.home-bottom,.home-item,.home .button')]
      .filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className)),[],name+' '+w);
    eq(await p.eval(()=>[...document.querySelectorAll('.home .button')].filter(el=>el.getClientRects().length).every(el=>el.offsetHeight>=44)),true);
    if (name==='home'){
      eq(await p.eval(()=>document.querySelector('.home-work .primary').getBoundingClientRect().bottom<=innerHeight),true,'продолжить '+w);
    }
    if ([1366,360,320].includes(w))await p.screenshot(join(dir,'75-'+name+'-'+w+'.png'),w<660);
  }
}

export async function homeBrowser(chrome,base,dir) {
  const p=await chrome.tab(await chrome.context());
  try {
    await p.size(1366,768);await p.goto(base);
    await until(()=>p.eval(()=>!!navigator.serviceWorker.controller),'SW');
    await p.click('Понятно');await p.click('8Г');
    await go(p,'К списку класса','.roster-layout');
    eq(await text(p,'.roster-layout [aria-pressed=true]'),'8Г · 0');
    await p.goto(base+'classes.html?class=gone');
    assert.match(await text(p,'.roster-layout'),/Класс по ссылке недоступен/);
    eq(await p.eval(()=>!!document.querySelector('.roster-layout [aria-pressed=true]')),false);
    await p.click('8Г · 0');
    const [completed,second,first]=await seed(p);
    const before=await state(p);
    await p.call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
    await p.goto(base);
    eq(await selected(p),'class-0');
    eq(await p.eval(()=>[...document.querySelectorAll('[data-pending]')].map(x=>x.textContent)),['7А','7Г']);
    eq(await p.eval(()=>[document.querySelector('progress').value,document.querySelector('progress').max]),[4,30]);
    assert.match(await text(p,'.home-work'),/В очереди 25 · Не сегодня 1/);
    assert.doesNotMatch(await text(p,'.home'),/Пример Ученик/);
    const day=await text(p,'.day-summary');
    assert.match(day,/Резервная копия/);
    assert.match(day,/В журнале 7 из 10/);assert.match(day,/Перенести ещё 3/);
    await layout(p,dir,'home',[1366,1024,768,640,390,360,320]);
    eq(await p.eval(()=>document.querySelectorAll('.home .button.primary').length),1);
    await p.eval(()=>document.querySelector('.home-recent summary').click());
    eq(await p.eval(()=>document.querySelector('.home-item a').search),'?id='+completed);
    await layout(p,dir,'recent',[320,1366]);
    await p.eval(()=>document.querySelector('[data-home-class="class-1"]').focus());await p.key(' ','Space');
    eq(await p.eval(()=>document.activeElement.getAttribute('aria-pressed')),'true');
    eq(await selected(p),'class-1');
    eq(await p.eval(()=>document.querySelector('[data-work]').dataset.work),second);
    eq(await text(p,'.day-summary'),day);
    await p.goto(base);eq(await selected(p),'class-1');
    await go(p,'Новая проверочная','.setup-layout');
    eq(await p.eval(()=>document.querySelector('.setup-layout select').value),'class-1');
    console.log('PASS CL05: пустой список, офлайн, прогресс, очередь, общий журнал, клавиатура, выбор, новая работа, 320–1366');
    await p.goto(base);await p.click('8А');
    await layout(p,dir,'repeat',[1366,360]);
    await go(p,'Повторить настройки','.setup-layout');
    assert.match(await text(p,'.bank-summary'),/VIII.*IX.*v2\.0\.0/);
    eq(await p.eval(()=>[document.querySelector('.setup-layout select').value,document.querySelector('#plan-target').value,
      document.querySelector('#plan-minutes').value,
      document.querySelector('#plan-target').disabled,document.querySelector('#plan-minutes').disabled,document.querySelectorAll('.attendance-row input:checked').length,
      document.querySelectorAll('[data-preset-today][aria-pressed=true]').length,
      document.querySelector('option[value=number]').parentNode.value]),['class-2','5','7',false,false,28,0,'number']);
    assert.match(await text(p,'.quick-start'),/Настройки восстановлены/);
    for(const query of ['class=class-1&repeat='+completed,'class=class-0&repeat='+first,'class=gone']){
      await p.goto(base+'assessment.html?'+query);
      eq(await p.eval(()=>!!document.querySelector('.setup-layout')),false);
      assert.match(await text(p,'main'),/К выбору класса/);
    }
    await p.goto(base);await p.click('7А');
    await p.click('Продолжить');
    await until(()=>p.eval(id=>location.search==='?id='+id&&document.body.innerText.includes('Продолжить текущий отрезок'),first),'сохранённый отрезок');
    eq(await state(p),before);
    console.log('PASS CL06: точная редакция 2.0.0, план 5/7, новый список и номер на проекторе, чужая и недоступная работа, продолжение по ID без записи');
    const [later,draft]=await seed(p,true);await p.goto(base);
    eq(await selected(p),'class-3');await p.click('7А');
    eq(await p.eval(()=>[...document.querySelectorAll('[data-work]')].map(x=>x.dataset.work)),[later,first]);
    eq(await p.eval(()=>document.querySelectorAll('.home-new,.home-work b,.home-work .primary').length),0);
    eq(await p.eval(()=>document.querySelector('.home-blocked a').search),'?id='+draft);
    await layout(p,dir,'blocked',[1024,320]);
    await p.eval(async()=>{
      const {openStorage,saveClass}=await import('./js/storage.js');
      const db=await openStorage();
      for(let i=5;i<10;i++)await saveClass(db,{id:'new-'+i,name:'9'+i+'А'.repeat(60),students:[],archived:false});
      db.close();
    });
    await p.goto(base);
    await p.value('#home-class','new-6');
    assert.match(await text(p,'.home-current'),/Список пуст/);
    await layout(p,dir,'many',[320,1024]);
    await p.value('#home-class','class-0');
    eq(await p.eval(()=>document.querySelectorAll('.home-work').length),2);
    await p.goto(base+'assessment.html?class=class-2&repeat='+completed);
    assert.match(await text(p,'main'),/Есть активная проверочная/);
    eq(await p.eval(()=>!!document.querySelector('.setup-layout')),false);
    eq(p.issues,[]);
    console.log('PASS CL07: активный черновик, две очереди в одном классе, нет второго старта, 10 классов, длинные строки и безопасный вывод');
  }finally{await p.close();}
  await repeatLesson(chrome,base);
}

async function repeatLesson(chrome,base) {
  const p=await chrome.tab(await chrome.context());
  const shown=t=>until(()=>p.eval(t=>document.body.innerText.includes(t),t),t);
  try{
    await p.size(1024,768);await p.goto(base);
    await until(()=>p.eval(()=>!!navigator.serviceWorker.controller),'SW');
    await p.click('Понятно');await seed(p);
    await p.call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
    await p.goto(base);
    await p.click('8А');
    // Имитируем изменение состава класса между показом карточки и открытием настроек.
    await p.eval(async()=>{
      const {openStorage,getOne,saveClass}=await import('./js/storage.js');
      const db=await openStorage(),r=await getOne(db,'classes','class-2');
      r.students[0].active=false;
      await saveClass(db,r,r.revision);db.close();
    });
    const before=await state(p);
    await go(p,'Повторить настройки','.setup-layout');
    eq(await p.eval(()=>document.querySelectorAll('.attendance-row input:checked').length),27);
    await p.click('Начать проверочную');await shown('Вызвать первого ученика');
    await go(p,'Вызвать первого ученика','.call-screen');
    const id=await p.eval(()=>new URL(location.href).searchParams.get('id'));
    const saved=async()=> (await state(p)).sessions.find(s=>s.id===id);
    const first=await saved();
    eq([first.classId,first.bankVersion,first.settings.nameMode,first.settings.target,first.settings.minutes,
      first.queue.length,first.queue.includes('r2-0'),first.queue.includes('r2-27')],['class-2','2.0.0','number',5,7,27,false,true]);
    await p.key('Enter');await see(p,'.ticket-number');await wait(500);
    await p.key('5','Digit5');await see(p,'.call-screen');
    await p.key('Escape');await shown('Открыть меню учителя');
    await p.click('Открыть меню учителя');await p.click('Сохранить и закончить урок');
    await shown('Проверочная сохранена');await go(p,'На главную','.home');
    eq(await selected(p),'class-2');
    assert.match(await text(p,'.home-work'),/Опрошено 1 из 27/);
    const paused=await saved();
    eq([paused.state,paused.queue.length,paused.results[0].grade],['unfinished',26,5]);
    await p.click('7Г');await p.click('8А');await p.click('Продолжить');
    await shown('Продолжить текущий отрезок');
    await go(p,'Продолжить текущий отрезок','.call-screen');
    const restored=await saved();
    eq(restored.state,'calling');eq(restored.candidateId,paused.queue[0]);
    for(const k of ['queue','attempts','usedTicketIds','results'])eq(restored[k],paused[k]);
    eq((await state(p)).sessions.filter(s=>s.id!==id),before.sessions);
    eq(p.issues,[]);
    console.log('PASS CL09: офлайн из карточки после правки списка, 27 в очереди, оценка 5, возврат через другой класс, 26 в очереди, попытка одна, исходные ведомости неизменны');
  }finally{await p.close();}
}
