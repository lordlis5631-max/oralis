import {h,btn,link,row,heading,frame,notice,today} from './ui.js';
import {openStorage,readAll,listenForLocalReset,lastBackup,trackingStart} from './storage.js';
import {combineBanks,loadBanks,sealBank} from './bank.js';
import {dashboard} from './home-ui.js';
import {offlineBadge,appVersion,updateReminder} from './offline.js';
import {lookup} from './tickets-ui.js';
import {classesPage} from './classes-ui.js';
import {setupPage} from './setup-ui.js';
import {assessmentPage} from './assessment-ui.js';
import {historyPage} from './history-ui.js';
import {backupPage} from './backup-ui.js';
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
    case 'classes.html':content=classesPage(db,data.classes,params.get('class'));break;
    case 'assessment.html':{
      combineBanks(banks,data.banks);
      content=setupPage(db,data,banks,error,params);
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
