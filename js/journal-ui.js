import {h,btn,link,heading,field,input,select,muted,notice,today,formatDate} from './ui.js';
import {historyClasses} from './results.js';
import {journalEntries,journalSelection} from './journal.js';
import {saveTransfer} from './storage.js';

export function correctionNotice(sessions) {
  const count=sessions.reduce((n,s)=>s.results.some(r=>r.inJournal)?
    n+journalEntries(s).filter(e=>e.status==='changed').length:n,0);
  return count?h('div',{class:'notice journal-warning'},
    'После переноса в журнал изменены отметки · '+count,
    h('a',{href:'./history.html?journal=changes'},'Сверить')):null;
}

export function journalPage(db,data,changes) {
  const classes=historyClasses(data.sessions,data.classes);
  const names=new Map(classes);
  const banks=new Map(data.banks.map(b=>[b.key,b.subject]));
  const ordered=[...data.sessions].sort((a,b)=>a.createdAt-b.createdAt);
  const byWork=new Map(ordered.map(s=>[s.id,journalEntries(s)]));
  const saved=history.state?.oralisJournal;
  let classId=saved?.classId??'',busy=false;
  const date=input(saved?.day??today(),{type:'date',id:'journal-date',oninput:draw});
  const anyDay=input('Все даты',{disabled:true,hidden:true,'aria-label':'Дата ответа'});
  const mode=select([['all','Все отметки'],['pending','Не перенесены'],['changed','Исправленные']],
    saved?.mode??(changes?'changed':'all'),draw,{id:'journal-mode'});
  const group=select([],classId,id=>{classId=id;draw();},{id:'journal-class','aria-label':'Класс'});
  const arrow=(label,step)=>btn(step<0?'‹':'›',()=>{
    const focused=document.activeElement;
    group.selectedIndex+=step;
    classId=group.value;
    draw();
    if (focused?.disabled) group.focus();
  },'journal-arrow',{'aria-label':label,title:label});
  const prev=arrow('Предыдущий класс',-1),next=arrow('Следующий класс',1);
  const progress=h('strong',{class:'numeric',role:'status'});
  const warning=h('div',{class:'notice journal-warning',role:'status'});
  const list=h('div',{class:'stack journal-list'});
  const filters=h('div',{class:'journal-filters'},h('div',{class:'field'},h('label',{for:date.id},'Дата ответа'),date,anyDay),
    h('div',{class:'field journal-classes'},h('span',{},'Класс'),h('div',{},prev,group,next)),field('Показать',mode));

  async function toggle(entry,box) {
    const checked=box.checked;
    box.checked=entry.status==='done';
    if (busy) return;
    busy=true;
    const line=box.closest('.journal-row');
    line.setAttribute('aria-busy','true');
    const index=Array.from(list.querySelectorAll('input:enabled')).indexOf(box);
    try {
      const updated=await saveTransfer(db,entry,checked);
      byWork.set(updated.id,journalEntries(updated));
      const focus=document.activeElement===box;
      draw();
      if (focus) {
        const boxes=list.querySelectorAll('input:enabled');
        (boxes[index]??boxes[index-1]??(!next.disabled?next:mode)).focus({preventScroll:true});
      }
    } catch (error) {
      line.removeAttribute('aria-busy');
      line.querySelector('.notice')?.remove();
      line.append(notice('Перенос не сохранён. '+error.message,'danger'));
    } finally {busy=false;}
  }

  function renderRow(entry) {
    const {result,previous,status,name,locked}=entry;
    const change=status==='changed';
    const before=change&&(previous.grade===result.grade?'Новый ответ':previous.grade+' →');
    const hint=locked?'Сначала сохраните проверочную':change?'Подтвердить исправление в журнале':'Перенесено в журнал';
    const box=h('input',{type:'checkbox',checked:status==='done',disabled:locked,
      'aria-label':hint+' · '+name+' · '+result.grade,onchange:e=>toggle(entry,e.target)});
    return h('div',{class:'journal-row','data-transfer':status},
      h('span',{},name),
      h('span',{class:'journal-grade numeric'},change&&h('span',{class:'small'},before),h('strong',{},result.grade)),
      h('label',{title:hint},box));
  }

  function work(rows,allDates) {
    const {session:s,day,locked}=rows[0];
    const time=new Date(s.createdAt).toLocaleTimeString('ru',{hour:'2-digit',minute:'2-digit'});
    const start=day===s.date?time:'Начало '+formatDate(s.date)+' в '+time;
    const details=[allDates&&('Ответ '+formatDate(day)),banks.get(s.bankKey),start].filter(Boolean);
    return h('section',{class:'card journal-work'},
      h('div',{class:'journal-head'},h('div',{},
        h('h2',{},h('a',{href:'./history.html?id='+encodeURIComponent(s.id)},names.get(s.classId)+' · '+s.title)),
        h('p',{class:'small muted'},details.join(' · '))),h('span',{class:'small muted'},'В журнале')),
      locked&&muted('Чтобы отмечать перенос, сохраните или завершите проверочную.'),
      rows.map(renderRow));
  }

  function draw() {
    const allDates=mode.value==='changed';
    date.disabled=date.hidden=allDates;
    anyDay.hidden=!allDates;
    const entries=Array.from(byWork.values()).flat();
    const filters={day:date.value,mode:mode.value,classId};
    let state=journalSelection(entries,filters);
    if (classId&&!state.available.has(classId)) {
      classId='';
      state=journalSelection(entries,{...filters,classId});
    }
    const options=[['','Все классы'],...classes.filter(([id])=>state.available.has(id))];
    group.replaceChildren(...options.map(([id,name])=>h('option',{value:id,selected:classId===id},name)));
    prev.disabled=group.selectedIndex<=1;
    next.disabled=group.selectedIndex===options.length-1;
    try {history.replaceState({...history.state,oralisJournal:{...filters,classId}},'');}
    catch { /* Фильтры не требуют разрешения на сохранение истории. */ }
    const {total,done,rows,changes}=state;
    progress.textContent=allDates?'К сверке за все даты · '+total:'Перенесено '+done+' из '+total;
    warning.hidden=!changes||allDates;
    if (!warning.hidden) warning.replaceChildren('После переноса исправлено · '+changes,
      btn('Сверить',()=>{mode.value='changed';classId='';draw();mode.focus();},'quiet'));
    if (!rows.length) {
      const empty=allDates?'Все исправления сверены.':!date.value?'Выберите дату ответа.':
        total?'Все отметки перенесены.':'За этот день нет действующих отметок.';
      list.replaceChildren(muted(empty));
      return;
    }
    // Внутри одной работы сохраняем алфавитный порядок даже после фильтрации.
    const groups=new Map();
    for (const entry of rows) {
      const key=entry.session.id+'|'+entry.day;
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(entry);
    }
    const rank=new Map(options.map(([id],i)=>[id,i]));
    const sorted=Array.from(groups.values()).sort(([a],[b])=>
      rank.get(a.session.classId)-rank.get(b.session.classId)||a.day.localeCompare(b.day));
    list.replaceChildren(...sorted.map(group=>work(group,allDates)));
  }
  draw();
  return h('div',{class:'stack journal'},heading('Для журнала','История проверочных',link('К истории','./history.html','quiet')),
    filters,h('div',{class:'row between small'},progress,muted('Ставьте галочку после записи в журнал.')),
    warning,list);
}
