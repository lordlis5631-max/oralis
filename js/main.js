import {h,btn,link,row,card,heading,frame,notice,muted,formatDate,labels,today} from './ui.js';
import {openStorage,readAll,localGet,localSet,listenForLocalReset,lastBackup,trackingStart} from './storage.js';
import {combineBanks,loadBanks,sealBank} from './bank.js';
import {lessonProgress,deliveryText} from './lesson.js';
import {canContinue,isLive} from './session.js';
import {offlineBadge,appVersion,updateReminder} from './offline.js';
import {lookup} from './tickets-ui.js';
import {classesPage} from './classes-ui.js';
import {setupPage} from './setup-ui.js';
import {assessmentPage} from './assessment-ui.js';
import {historyPage,historyList} from './history-ui.js';
import {backupPage,backupReminder} from './backup-ui.js';
import {daySummary} from './journal.js';
import {lockButton,securityGate,securitySettings} from './security-ui.js';

const root=document.querySelector('#app');
const page=document.body.dataset.page;
const update=updateReminder();
const badge=offlineBadge(update.notify);
const title=document.title;
listenForLocalReset(()=>location.reload());

async function activeAssessment() {
  const db=await openStorage();
  try {return (await readAll(db,['sessions'])).sessions.some((session)=>session.state==='active');}
  finally {db.close();}
}

function footer() {
  return h('footer',{class:'footer'},h('span',{'data-app-version':appVersion},'Oralis '+appVersion),badge,
    link('Резервное копирование','./backup.html','footer-action'),link('Безопасность','./backup.html#security','footer-action'),
    lockButton(gate,'footer-action'));
}
function dashboardDay(db,data) {
  const {works,classes,total,done,earlier}=daySummary(data.sessions,today(),data.since);
  const reminder=backupReminder(db,data);
  if (!total&&!earlier) return reminder;
  const plural=new Intl.PluralRules('ru');
  const count=(n,one,few,many)=>n+' '+({one,few,many})[plural.select(n)];
  const href='./history.html?journal=';
  const details=[count(works,'проверочная','проверочные','проверочных'),
    count(total,'оценка','оценки','оценок'),count(classes,'класс','класса','классов')];
  return h('section',{class:'card day-summary','aria-label':'Для журнала'},
    total>0&&h('div',{},h('h2',{},'Сегодня'),h('p',{class:'small muted'},details.join(' · '))),
    h('div',{class:'day-links'},
      total>0&&link('В журнале '+done+' из '+total+(total>done?' · Осталось '+(total-done)+' →':' ✓'),
        href+(total>done?'pending':'1'),'quiet'),
      earlier>0&&link('За прошлые дни осталось '+earlier+' →',href+'earlier','quiet')),reminder);
}
function dashboard(db,data) {
  const unfinished=data.sessions.filter(canContinue).sort((a,b)=>Number(isLive(b))-Number(isLive(a))||b.updatedAt-a.updatedAt);
  const recent=data.sessions.filter((s)=>!canContinue(s)).sort((a,b)=>b.updatedAt-a.updatedAt).slice(0,5);
  const noticeArea=h('div',{hidden:localGet('welcome')==='seen'});
  if (!noticeArea.hidden) {
    noticeArea.append(notice('Списки и оценки остаются в текущем профиле браузера. Сделайте резервную копию перед очисткой данных сайта.'),
      btn('Понятно',()=>{localSet('welcome','seen');noticeArea.remove();},'quiet'));
  }
  const continueCard=(s)=>{
    const section=card(h('div',{class:'row between'},h('span',{class:'pill warning'},labels[s.state]),h('span',{class:'muted small'},formatDate(s.date))),
      h('h2',{},s.classSnapshot.name+' · '+s.title),
      muted(deliveryText(s)+' · Банк v'+s.bankVersion),
      h('p',{},lessonProgress(s)),
      s.correction&&notice('Нужно закончить исправление отметки.'),
      row(link('Продолжить','./assessment.html?id='+encodeURIComponent(s.id),'primary')));
    section.classList.add('accent');
    return section;
  };
  return [heading('Проверочные','Система устного контроля знаний',
    link('Новая проверочная','./assessment.html',unfinished.length?'':'primary')),noticeArea,
    unfinished.length?h('div',{class:'continuations'},unfinished.map(continueCard)):
      card(h('h2',{},'Подготовьте устную проверочную'),muted('Выберите класс и банк, отметьте присутствующих и задайте регламент.'),
        row(link('К спискам классов','./classes.html'),link('Открыть банк','./bank.html','quiet'))),
    dashboardDay(db,data),
    h('div',{class:'split'},card(h('div',{class:'row between'},h('h2',{},'Последние проверочные'),link('Вся история','./history.html','quiet')),
      historyList(recent,data.banks)),
    card(h('h2',{},'Для урока'),muted('Откройте ключи на телефоне. Для работы без сети заранее дождитесь готовности на каждом устройстве.'),
      row(link('Открыть ключи','./keys.html'),link('Резервная копия','./backup.html','quiet'))))];
}

async function start() {
  const params=new URLSearchParams(location.search);
  const id=params.get('id');
  const bankPages=['assessment.html','keys.html','bank.html'];
  const needsCatalog=bankPages.includes(page)&&!(page==='assessment.html'&&id);
  const catalog=needsCatalog?loadBanks().then((banks)=>({banks}),error=>({banks:[],error})):Promise.resolve({banks:[]});
  let db, data;
  try {
    db=await openStorage();
    const sections={
      'classes.html':['classes'],'keys.html':['banks'],'bank.html':['banks'],
      'assessment.html':id?['sessions','banks']:['classes','sessions','banks']
    };
    data=await readAll(db,sections[page]);
    if (page==='index.html'||page==='backup.html') data.lastBackup=await lastBackup(db);
    if (!['keys.html','bank.html'].includes(page)) {
      data.since=await trackingStart(db,today()).catch(()=>today());
    }
  } catch(e) {
    if (!['keys.html','bank.html'].includes(page)) throw e;
    data={banks:[]};
  }
  if (page==='assessment.html'&&id) {
    const s=data.sessions.find((item)=>item.id===id);
    if (!s) throw new Error('Проверочная не найдена в этом браузере.');
    const saved=data.banks.find((b)=>b.key===s.bankKey);
    await assessmentPage(root,db,s,saved?await sealBank(saved):null,gate,update.node);
    return;
  }
  const {banks,error}=await catalog;
  if (page==='keys.html'||page==='bank.html') {
    const all=combineBanks(banks,await Promise.all(data.banks.map((bank)=>sealBank(bank))));
    if (page==='keys.html') {
      root.className='key-page';
      root.replaceChildren(...lookup(all,true,db),update.node,footer());
    } else root.replaceChildren(...frame(page,[update.node,error&&notice(error.message,'danger'),lookup(all,false)],footer()));
    return;
  }
  let content;
  switch(page) {
    case 'classes.html':content=classesPage(db,data.classes);break;
    case 'assessment.html':{
      combineBanks(banks,data.banks);
      content=setupPage(db,data,banks,error);
      break;
    }
    case 'history.html':{
      const saved=data.sessions.find((session)=>session.id===id);
      const bank=data.banks.find((item)=>item.key===saved?.bankKey);
      if (bank) data.banks=[await sealBank(bank)];
      content=historyPage(db,data,id);
      break;
    }
    case 'backup.html':content=[...backupPage(db,data),securitySettings(gate)];break;
    default:content=dashboard(db,data);
  }
  root.replaceChildren(...frame(page,[update.node,content],footer()));
  if (page==='backup.html'&&location.hash==='#security') document.querySelector('#security').scrollIntoView();
}
const gate=securityGate(root,badge,{activeAssessment,start:()=>void start().catch((error)=>{
  root.replaceChildren(...frame(page,[heading(title,'Oralis'),
    notice('Не удалось открыть данные. '+error.message,'danger'),
    row(btn('Повторить загрузку',()=>location.reload(),'primary'),link('На главную','./index.html'))],footer()));
})});
void gate.boot();
