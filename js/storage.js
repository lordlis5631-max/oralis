import {isLive} from './session.js';

export const schema = 1;
export const dbName = 'oralis-workspace';
export const storeNames = ['classes','sessions','banks'];
const defaults = ['7А','7Г','8А','8Б','8Г'];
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
        defaults.forEach((name,index)=>classes.add({id:'class-'+index,name,students:[],archived:false,revision:0,updatedAt:Date.now()}));
        db.createObjectStore('sessions',{keyPath:'id'});
        db.createObjectStore('banks',{keyPath:'key'});
      }
    };
    req.onblocked=()=>reject(new Error('Закройте другие вкладки Oralis и перезагрузите страницу.'));
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      req.result.onversionchange=()=>req.result.close();
      resolve(req.result);
    };
  });
}
async function run(db,names,write,action) {
  const tx=db.transaction(names,write?'readwrite':'readonly',write?{durability:'strict'}:undefined);
  const completed=new Promise((resolve,reject)=>{
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(tx.error ?? new Error('Транзакция отменена.'));
    tx.onerror=()=>reject(tx.error ?? new Error('Не удалось записать данные.'));
  });
  const result=Promise.resolve().then(()=>action(Object.fromEntries(names.map((name)=>[name,tx.objectStore(name)])))).catch((error)=>{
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
    const next={...roster,updatedAt:Date.now(),revision:(revision??-1)+1};
    await request(classes.put(next));
    return next;
  });
}
export async function saveSession(db,next,expected,bank) {
  const names=bank?['sessions','banks']:['sessions'];
  return run(db,names,true,async ({sessions,banks})=>{
    const saved=await request(sessions.get(next.id));
    if (saved?.revision!==expected) {
      if (saved && saved.revision===next.revision && saved.lastOperation===next.lastOperation &&
        typeof next.lastOperation==='string') return saved;
      throw new Error('Сеанс изменился в другой вкладке. Перезагрузите страницу для восстановления.');
    }
    if (isLive(next) && (!saved || !isLive(saved))) {
      const cursor=await request(sessions.getAll());
      if (cursor.some((s)=>s.id!==next.id && isLive(s))) throw new Error('Сначала закончите или сохраните текущую проверочную.');
    }
    if (bank && !(await request(banks.getKey(bank.key)))) await request(banks.add(bank));
    await request(sessions.put(next));
    return next;
  });
}
export function importStorage(db,payload,mode) {
  return run(db,storeNames,true,async (stores)=>{
    const existing=await request(stores.sessions.getAll());
    if (existing.some(isLive)) throw new Error('В текущих данных есть активная проверочная.');
    if (mode==='restore') for (const name of storeNames) await request(stores[name].clear());
    const live=(await request(stores.sessions.getAll())).find(isLive);
    for (const name of ['banks','classes','sessions']) {
      const store=stores[name];
      for (const record of payload[name]) {
        const key=record[name==='banks'?'key':'id'];
        if (await request(store.getKey(key))) continue;
        if (name==='sessions' && live && isLive(record)) {
          throw new Error('В текущих данных уже есть активный сеанс. Сохраните его как незавершённый или выберите восстановление.');
        }
        await request(store.add(record));
      }
    }
  });
}
export function localGet(key) {
  try { return localStorage.getItem('oralis-'+key); } catch { return null; }
}
export function localSet(key,value) {
  try { localStorage.setItem('oralis-'+key,value); } catch {}
}

