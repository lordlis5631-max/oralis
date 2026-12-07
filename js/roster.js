import {canContinue,removeStudentFromSession,uid} from './session.js';
import {numberStudents} from './student-names.js';

export const cleanName=(value)=>String(value??'').normalize('NFC').replace(/\s+/gu,' ').trim();
export const nameKey=(name)=>cleanName(name).toLocaleLowerCase('ru');
export const sortNames=(a,b)=>a.fullName.localeCompare(b.fullName,'ru');
export const validName=(value)=>value.length>0 && value.length<=300 && !/^[=+@-]|[<>\p{Cc}]/u.test(value);

export function parseTable(source,delimiter) {
  source=source.replace(/^\uFEFF/,'');
  const rows=[];
  let row=[], value='', quoted=false, closed=false;
  for (let index=0;index<source.length;index++) {
    const char=source[index];
    if (quoted) {
      if (char==='"' && source[index+1]==='"') {value+='"';index++;}
      else if (char==='"') {quoted=false;closed=true;}
      else value+=char;
      continue;
    }
    if (char===delimiter || char==='\r' || char==='\n') {
      row.push(value);
      value='';
      closed=false;
      if (char!==delimiter) {
        rows.push(row);
        row=[];
        if (char==='\r' && source[index+1]==='\n') index++;
      }
    } else if (char==='"' && value==='' && !closed) {
      quoted=true;
    } else {
      if (closed && !/\s/.test(char)) throw new Error('В таблице нарушено экранирование кавычек.');
      if (!closed) value+=char;
    }
  }
  if (quoted) throw new Error('В таблице осталась незакрытая кавычка.');
  if (value || row.length || closed) rows.push([...row,value]);
  return rows;
}

export function textTable(text,clipboard=false) {
  const lines=text.split(/\r\n|\r|\n/);
  const nonempty=lines.filter((line)=>line.trim());
  const tabular=nonempty.length>0&&nonempty.every((line)=>line.trim().includes('\t'));
  if (clipboard && !tabular) return lines.map((name)=>[name]);
  const first=text.split(/\r?\n/,1)[0].replace(/"(?:[^"]|"")*"/g,'');
  const delimiter=clipboard||first.includes('\t')?'\t':first.includes(';')&&!first.includes(',')?';':',';
  return parseTable(text,delimiter);
}

export function rosterJson(text) {
  const data=JSON.parse(text);
  if (data?.format!=='oralis-roster' || data.version!==1 || !Array.isArray(data.students) ||
    !data.students.every((s)=>s && typeof s.fullName==='string' &&
      (s.displayName==null || typeof s.displayName==='string'))) {
    throw new Error('Ожидается список Oralis формата oralis-roster версии 1. Полную копию откройте в разделе резервного копирования.');
  }
  return data.students.map((s)=>[s.fullName,s.displayName||'']);
}

export function previewNames(rows,column,header,displayColumn) {
  const students=rows.slice(header?1:0).map((line)=>({fullName:cleanName(line[column]),
    displayName:displayColumn===undefined?'':cleanName(line[displayColumn])})).filter((s)=>s.fullName);
  if (!students.length) throw new Error('В выбранном столбце нет имён.');
  if (students.length>2000 || students.some((s)=>!validName(s.fullName)||(s.displayName&&!validName(s.displayName)))) {
    throw new Error('Список содержит недопустимые или слишком длинные строки. Используйте обычный текст без формул и HTML.');
  }
  return students;
}
export function duplicates(incoming,existing=[]) {
  const seen=new Set(existing.filter((s)=>s.active).map((s)=>nameKey(s.fullName)));
  const matches=new Set();
  for (const student of incoming) {
    const key=nameKey(student.fullName);
    if (seen.has(key)) matches.add(student.fullName);
    seen.add(key);
  }
  return [...matches];
}
export function planRosterDeletion(roster,sessions,{studentId,mode},now=Date.now()) {
  if (!['keep','erase'].includes(mode)) throw new Error('Выберите режим удаления.');
  const pupil=studentId!==undefined;
  if (pupil&&!roster.students.some((student)=>student.id===studentId)) throw new Error('Ученик уже удалён из списка.');
  const related=sessions.filter((s)=>s.classId===roster.id&&
    (!pupil||s.classSnapshot.students.some((student)=>student.id===studentId)));
  const unfinished=related.find(canContinue);
  if (unfinished) throw new Error('Сначала завершите связанную проверочную «'+unfinished.title+'».');

  return {
    roster:pupil?{...roster,students:numberStudents(roster.students).filter((student)=>student.id!==studentId),
      revision:roster.revision+1,updatedAt:now}:null,
    removeSessions:mode==='erase'&&!pupil?related.map((s)=>s.id):[],
    updateSessions:mode==='erase'&&pupil?related.map((s)=>removeStudentFromSession(s,studentId,now)):[]
  };
}

export function applyRoster(old,incoming,mode) {
  if (mode==='add') return [...old,...incoming.map((s)=>({...s,id:uid(),active:true}))];
  const byName=new Map();
  for (const student of old.filter((s)=>s.active)) {
    const key=nameKey(student.fullName);
    if (!byName.has(key)) byName.set(key,[]);
    byName.get(key).push(student);
  }
  const current=incoming.map((s)=>{
    const original=byName.get(nameKey(s.fullName))?.shift();
    return {...original,...s,displayName:s.displayName||original?.displayName||'',id:original?.id??uid(),active:true};
  });
  const retained=new Set(current.map((s)=>s.id));
  return [...current,...old.filter((s)=>!retained.has(s.id)).map((s)=>({...s,active:false}))];
}

