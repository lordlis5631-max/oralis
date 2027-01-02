import {isLive} from './session.js';
import {setTransferred,undoTransfer,validDay} from './journal.js';
import {combineBanks,sealBank} from './bank.js';
import {numberStudents} from './student-names.js';
import {checkSession} from './session-validation.js';
import {planRosterDeletion} from './roster.js';

export const schema = 2;
export const dbName = 'oralis-workspace';
export const storeNames = ['classes','sessions','banks'];
const defaults = ['7А','7Г','8А','8Б','8Г'];
const defaultClass=(name,index)=>({id:'class-'+index,name,students:[],archived:false,revision:0,updatedAt:Date.now()});
const generations=new WeakMap();
const preferenceKeys=['welcome','class','key-bank','keys-mode','history-density'];
let resetChannel;
const localResetChannel=()=>globalThis.BroadcastChannel?(resetChannel??=new BroadcastChannel('oralis-local-data')):null;
const request = (r) => new Promise((resolve,reject) => {
  r.onsuccess=()=>resolve(r.result);
  r.onerror=()=>reject(r.error);
});
export function openStorage() {
  if (!globalThis.indexedDB) return Promise.reject(new Error('Браузер не предоставляет IndexedDB. Откройте Oralis в современном браузере.'));
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(dbName,schema);
    req.onupgradeneeded=(event)=>{
      const db=req.result;
      if (event.oldVersion===0) {
        const classes=db.createObjectStore('classes',{keyPath:'id'});
        defaults.forEach((name,index)=>classes.add(defaultClass(name,index)));
        db.createObjectStore('sessions',{keyPath:'id'});
        db.createObjectStore('banks',{keyPath:'key'});
      }
      if (event.oldVersion<2) db.createObjectStore('meta').add(0,'generation');
    };
    req.onblocked=()=>reject(new Error('Закройте другие вкладки Oralis и перезагрузите страницу.'));
    req.onerror=()=>reject(req.error);
    req.onsuccess=async ()=>{
      const db=req.result;
      db.onversionchange=()=>db.close();
      try {
        generations.set(db,await request(db.transaction('meta').objectStore('meta').get('generation')));
        resolve(db);
      } catch (e) {db.close();reject(e);}
    };
  });
}
async function run(db,names,write,action) {
  const tx=db.transaction([...names,'meta'],write?'readwrite':'readonly',write?{durability:'strict'}:undefined);
  const completed=new Promise((resolve,reject)=>{
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(tx.error ?? new Error('Транзакция отменена.'));
    tx.onerror=()=>reject(tx.error ?? new Error('Не удалось записать данные.'));
  });
  const result=Promise.resolve().then(async ()=>{
    const meta=tx.objectStore('meta');
    const generation=await request(meta.get('generation'));
    if (generation!==generations.get(db)) throw new Error('Локальные данные сброшены в другой вкладке. Перезагрузите страницу.');
    return action(Object.fromEntries(names.map((name)=>[name,tx.objectStore(name)])),meta,generation);
  }).catch((error)=>{
    try { tx.abort(); } catch {}
    throw error;
  });
  const [value]=await Promise.all([result,completed]);
  return value;
}
export function readAll(db,names=storeNames) {
  return run(db,names,false,async (stores)=>Object.fromEntries(await Promise.all(
    names.map(async (name)=>[name,await request(stores[name].getAll())]))));
}
export function getOne(db,name,id) {
  return run(db,[name],false,(stores)=>request(stores[name].get(id)));
}
export async function saveClass(db,roster,revision) {
  return run(db,['classes'],true,async ({classes})=>{
    const saved=await request(classes.get(roster.id));
    if (saved?.revision!==revision) throw new Error('Список изменился в другой вкладке. Откройте его заново.');
    const next={...roster,students:numberStudents(roster.students),updatedAt:Date.now(),revision:(revision??-1)+1};
    await request(classes.put(next));
    return next;
  });
}
export async function saveSession(db,next,expected,bank,rosterRevision,history) {
  if (bank) bank=await sealBank(bank);
  const names=['sessions',...(bank?['banks']:[]),...(rosterRevision!==undefined?['classes']:[])];
  return run(db,names,true,async ({sessions,banks,classes})=>{
    const roster=classes&&await request(classes.get(next.classId));
    if (classes) {
      if (roster?.revision!==rosterRevision) throw new Error('Список класса изменился. Откройте настройки проверочной заново.');
    }
    const saved=await request(sessions.get(next.id));
    if (saved?.revision!==expected) {
      if (saved && saved.revision===next.revision && saved.lastOperation===next.lastOperation &&
        typeof next.lastOperation==='string') return saved;
      throw new Error('Проверочная изменилась в другой вкладке. Перезагрузите страницу для восстановления.');
    }
    if (isLive(next) && (!saved || !isLive(saved))) {
      const cursor=await request(sessions.getAll());
      if (history&&next.settings.distribution?.mode==='balanced') {
        const related=list=>list.filter(s=>s.classId===next.classId);
        if (JSON.stringify(related(history))!==JSON.stringify(related(cursor)))
          throw new Error('История изменилась в другой вкладке. Обновите страницу и проверьте очередь.');
      }
      if (cursor.some((s)=>s.id!==next.id && isLive(s))) throw new Error('Сначала закончите или сохраните текущую проверочную.');
    }
    if (bank) await storeBank(banks,bank);
    const prefs=next.settings.distribution;
    if (roster&&!saved&&prefs&&(prefs.mode!==roster.distribution?.mode||prefs.since!==roster.distribution?.since)) {
      await request(classes.put({...roster,distribution:prefs,revision:roster.revision+1,updatedAt:Date.now()}));
    }
    await request(sessions.put(next));
    return next;
  });
}
// Рабочие предпочтения относятся только к этому профилю браузера.
export function trackingStart(db,day,replace=false) {
  if (!validDay(day)) throw new Error('Укажите корректную дату начала учёта.');
  return run(db,[],true,async (_,meta)=>{
    const since=await request(meta.get('journalSince'));
    if (!replace&&validDay(since)) return since;
    await request(meta.put(day,'journalSince'));
    return day;
  });
}

export function lastBackup(db) {
  return run(db,[],false,(_,meta)=>request(meta.get('backupIndex')));
}

export function rememberBackup(db,index) {
  return run(db,[],true,async (_,meta)=>{
    const saved=await request(meta.get('backupIndex'));
    if (!saved||saved.at<=index.at) await request(meta.put(index,'backupIndex'));
  });
}

function updateTransfer(db,entry,apply) {
  return run(db,['sessions'],true,async ({sessions})=>{
    const current=await request(sessions.get(entry.session.id));
    const next=apply(current);
    if (next!==current) await request(sessions.put(next));
    return next;
  });
}

export function saveTransfer(db,entry,checked) {
  return updateTransfer(db,entry,current=>setTransferred(current,entry,checked));
}

export function undoLastTransfer(db,entry,priorId) {
  return updateTransfer(db,entry,current=>undoTransfer(current,entry,priorId));
}

export function deleteRosterData(db,{classId,studentId,mode,revision}) {
  return run(db,['classes','sessions'],true,async ({classes,sessions})=>{
    const roster=await request(classes.get(classId));
    if (!roster||roster.revision!==revision) throw new Error('Список класса изменился. Откройте классы заново.');
    const plan=planRosterDeletion(roster,await request(sessions.getAll()),{studentId,mode});
    for (const id of plan.removeSessions) await request(sessions.delete(id));
    for (const session of plan.updateSessions) await request(sessions.put(session));
    if (plan.roster) await request(classes.put(plan.roster));
    else await request(classes.delete(classId));
    return request(classes.getAll());
  });
}

export function deleteSession(db,id,expected) {
  return run(db,['sessions'],true,async ({sessions})=>{
    const saved=await request(sessions.get(id));
    if (!saved||saved.revision!==expected) throw new Error('Проверочная изменилась. Откройте историю заново.');
    await request(sessions.delete(id));
  });
}

export function listenForLocalReset(onReset) {
  localResetChannel()?.addEventListener('message',(event)=>{
    if (event.data==='reset') {
      try {sessionStorage.removeItem('oralis-update-later');} catch {}
      onReset();
    }
  });
}

export async function clearLocalData(db) {
  const next=await run(db,storeNames,true,async (stores,meta,generation)=>{
    for (const name of storeNames) await request(stores[name].clear());
    for (const [index,name] of defaults.entries()) await request(stores.classes.add(defaultClass(name,index)));
    await request(meta.delete('journalSince'));
    await request(meta.delete('backupIndex'));
    await request(meta.put(generation+1,'generation'));
    return generation+1;
  });
  generations.set(db,next);
  try {
    for (const key of preferenceKeys) localStorage.removeItem('oralis-'+key);
  } catch {}
  try {sessionStorage.removeItem('oralis-update-later');} catch {}
  localResetChannel()?.postMessage('reset');
}

async function storeBank(store,bank) {
  const existing=await request(store.getAll());
  combineBanks(existing,[bank]);
  if (!existing.some((b)=>b.key===bank.key&&b.snapshotHash===bank.snapshotHash)) {
    await request(store.put(bank));
  }
}

export async function saveBank(db,bank) {
  const verified=await sealBank(bank,{allowLegacy:false});
  return run(db,['banks'],true,({banks})=>storeBank(banks,verified));
}

export async function importStorage(db,payload,mode,recovery) {
  const verified=await Promise.all(payload.banks.map((bank)=>sealBank(bank,{allowLegacy:false})));
  combineBanks(verified);
  const byKey=new Map(verified.map((bank)=>[bank.key,bank]));
  for (const s of payload.sessions) checkSession(s,byKey.get(s.bankKey));
  if (payload.sessions.filter(isLive).length>1) throw new Error('В копии несколько активных проверочных.');
  return run(db,storeNames,true,async (stores)=>{
    const existingSessions=await request(stores.sessions.getAll());
    if (existingSessions.some(isLive)) throw new Error('В текущих данных есть активная проверочная.');
    const existingBanks=await request(stores.banks.getAll());
    combineBanks(existingBanks,verified);
    if (mode==='restore') {
      const current={classes:await request(stores.classes.getAll()),sessions:existingSessions,banks:existingBanks};
      if (!recovery||storeNames.some((name)=>JSON.stringify(current[name])!==JSON.stringify(recovery[name]))) {
        throw new Error('Данные изменились после скачивания копии. Сохраните новую копию перед восстановлением.');
      }
      for (const name of storeNames) await request(stores[name].clear());
    }
    for (const bank of verified) await request(stores.banks.put(bank));
    for (const name of ['classes','sessions']) for (const record of payload[name]) {
      if (!(await request(stores[name].getKey(record.id)))) await request(stores[name].add(record));
    }
  });
}
export function localGet(key) {
  try { return localStorage.getItem('oralis-'+key); } catch { return null; }
}
export function localSet(key,value) {
  try { localStorage.setItem('oralis-'+key,value); } catch {}
}

