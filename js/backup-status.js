import {isLive} from './session.js';

// Снимок хранит только технические идентификаторы и редакции. У одного
// результата с несколькими правками ключом остаётся его первая редакция.
export function backupIndex(data,at) {
  const rows=new Map();
  const sessions=[];
  for (const s of data.sessions) {
    sessions.push([s.id,s.revision]);
    if (s.state==='cancelled'||s.state==='draft') continue;
    const first=new Map(),confirmed=new Map();
    for (const r of s.results) {
      if (!first.has(r.studentId)) first.set(r.studentId,r.id);
      if (r.inJournal) confirmed.set(r.studentId,r.id);
    }
    for (const r of s.results) if (r.supersededAt===null) {
      const key=JSON.stringify([s.id,first.get(r.studentId)]);
      rows.set(key,[r.id,confirmed.get(r.studentId)]);
    }
  }
  const revisions=JSON.stringify([sessions,data.classes.map(c=>[c.id,c.revision]),
    data.banks.map(b=>[b.key,b.snapshotHash])]);
  return {at,rows,revisions};
}

export function backupStatus(data,prior,now=Date.now()) {
  const current=backupIndex(data,now);
  const saved=prior?.rows instanceof Map&&Number.isFinite(prior.at)?prior:null;
  let added=0,edited=0,removed=saved?.rows.size??0,transfers=0;
  for (const [key,[id,confirmed]] of current.rows) {
    const before=saved?.rows.get(key);
    if (!before) {added++;continue;}
    removed--;
    if (before[0]!==id) edited++;
    if (before[1]!==confirmed) transfers++;
  }
  const meaningful=data.sessions.length||data.banks.length||data.classes.some(c=>c.students.length||c.revision);
  const dirty=saved?!!(added||edited||removed||transfers||saved.revisions!==current.revisions):!!meaningful;
  const remind=dirty&&(!saved||now-saved.at>=7*86400000)&&!data.sessions.some(isLive);
  return {at:saved?.at??null,added,edited,removed,transfers,dirty,remind};
}
