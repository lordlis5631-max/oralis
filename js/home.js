import {canContinue,isLive} from './session.js';
import {attendanceCounts} from './lesson.js';

// Данные для главной. Одноимённые классы и работы из старых снимков не объединяем.
export function homeClasses({classes,sessions},remembered) {
  const groups=new Map(classes.map(roster=>[roster.id,{id:roster.id,name:roster.name,roster,pending:[]}]));
  let active=null;
  for (const s of sessions) {
    let group=groups.get(s.classId);
    if (canContinue(s)) {
      if (!group) {
        // Отдельный JSON сеанса может не содержать текущего списка класса.
        group={id:s.classId,name:s.classSnapshot.name,pending:[]};
        groups.set(s.classId,group);
      }
      group.pending.push(s);
      if (isLive(s)) active=s;
    }
    if (group&&s.state==='completed'&&(!group.last||group.last.createdAt<s.createdAt)) group.last=s;
  }
  const choices=[...groups.values()].filter(g=>g.pending.length||(g.roster&&!g.roster.archived))
    .sort((a,b)=>a.name.localeCompare(b.name,'ru',{numeric:true}));
  const totals=new Map(),seen=new Map();
  for (const g of choices) totals.set(g.name,(totals.get(g.name)??0)+1);
  let latest=null;
  for (const g of choices) {
    g.pending.sort((a,b)=>Number(isLive(b))-Number(isLive(a))||b.updatedAt-a.updatedAt);
    if (g.pending.length&&(!latest||latest.pending[0].updatedAt<g.pending[0].updatedAt)) latest=g;
    seen.set(g.name,(seen.get(g.name)??0)+1);
    g.label=g.name+(totals.get(g.name)>1?' · № '+seen.get(g.name):'')+
      (!g.roster?' · Снимок':g.roster.archived?' · Архив':'');
    g.size=g.roster?.students.filter(p=>p.active).length??0;
  }
  const selected=choices.find(g=>g.id===active?.classId)??choices.find(g=>g.id===remembered)??
    latest??choices.find(g=>g.size)??choices[0];
  return {choices,selected,active};
}

export function homeProgress(s) {
  const {present,waiting,today,left}=attendanceCounts(s);
  const done=s.results.filter(r=>r.supersededAt===null).length;
  return {done,present,waiting,today,left};
}

// Нельзя подменять запрошенный класс или работу, если ссылка устарела.
export function setupSource(classes,sessions,requested,repeat,remembered) {
  const available=classes.filter(c=>!c.archived);
  const roster=requested===null?available.find(c=>c.id===remembered)??available[0]:available.find(c=>c.id===requested);
  if (requested!==null&&!roster) return {error:'Выбранный класс удалён или в архиве. Выберите другой класс.'};
  if (repeat===null) return {roster};
  const source=sessions.find(s=>s.id===repeat&&s.classId===requested&&s.state==='completed');
  if (!source||!roster) return {error:'Эта проверочная недоступна для повтора. Выберите работу заново.'};
  return {roster,source};
}
