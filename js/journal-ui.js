import {h,btn,link,heading,field,input,select,muted,notice,today,formatDate} from './ui.js';
import {historyClasses} from './results.js';
import {journalEntries,journalSelection,adjacentDays,validDay} from './journal.js';
import {saveTransfer,undoLastTransfer,trackingStart} from './storage.js';

export function correctionNotice(sessions) {
  const count=sessions.reduce((n,s)=>s.results.some(r=>r.inJournal)?
    n+journalEntries(s).filter(e=>e.status==='changed').length:n,0);
  return count?h('div',{class:'notice journal-warning'},
    'После переноса в журнал изменены отметки · '+count,
    h('a',{href:'./history.html?journal=changes'},'Сверить')):null;
}

export function journalPage(db,data,view) {
  const classes=historyClasses(data.sessions,data.classes);
  const names=new Map(classes);
  const banks=new Map(data.banks.map(b=>[b.key,b.subject]));
  const ordered=[...data.sessions].sort((a,b)=>a.createdAt-b.createdAt);
  const byWork=new Map(ordered.map(s=>[s.id,journalEntries(s)]));
  const params=new URLSearchParams(location.search);
  const source=byWork.get(params.get('work'))?.find(e=>e.day&&e.day===params.get('day'));
  const saved=history.state?.oralisJournal??(source?{classId:source.session.classId,day:source.day}:null);
  const yesterday=new Date(today()+'T00:00:00Z');
  yesterday.setUTCDate(yesterday.getUTCDate()-1);
  const initial={changes:'changed',pending:'pending',earlier:'period'}[view]??'all';
  let classId=saved?.classId??'',busy=false,since=data.since,last=null,cursor=null;
  const date=input(saved?.day??today(),{type:'date',id:'journal-date',oninput:change});
  const anyDay=input('Все даты',{disabled:true,hidden:true,'aria-label':'Дата ответа'});
  const from=input(saved?.from??since,{type:'date',id:'journal-from',oninput:change});
  const to=input(saved?.to??(view==='earlier'?yesterday.toISOString().slice(0,10):today()),
    {type:'date',id:'journal-to',oninput:change});
  const mode=select([['all','Все отметки'],['pending','Не перенесены'],['period','Не перенесены за период'],
    ['changed','Исправленные']],saved?.mode??initial,change,{id:'journal-mode'});
  const group=select([],classId,id=>{classId=id;change();},{id:'journal-class','aria-label':'Класс'});
  const arrow=(label,step,control)=>btn(step<0?'‹':'›',()=>{
    const focused=document.activeElement;
    if (control===group) {
      group.selectedIndex+=step;
      classId=group.value;
    } else date.value=step<0?before.dataset.day:after.dataset.day;
    change();
    if (focused?.disabled) control.focus();
  },'journal-arrow',{'aria-label':label,title:label});
  const prev=arrow('Предыдущий класс',-1,group),next=arrow('Следующий класс',1,group);
  const before=arrow('Предыдущая дата',-1,date),after=arrow('Следующая дата',1,date);
  const progress=h('strong',{class:'numeric',role:'status'});
  const warning=h('div',{class:'notice journal-warning',role:'status'});
  const list=h('div',{class:'stack journal-list'});
  const message=h('div',{'aria-live':'polite',hidden:true});
  const dayField=h('div',{class:'field journal-day'},h('label',{for:date.id},'Дата ответа'),
    h('div',{class:'journal-switch'},before,date,after),anyDay);
  const periodFields=h('div',{class:'journal-period'},field('С',from),field('По',to));
  const filters=h('div',{class:'journal-filters'},dayField,periodFields,
    h('div',{class:'field journal-classes'},h('span',{},'Класс'),h('div',{class:'journal-switch'},prev,group,next)),
    field('Показать',mode));
  const sinceLabel=h('span',{role:'status'});
  const start=btn('',async()=>{
    const day=from.value;
    if (!validDay(day)||day>today()||start.disabled) return;
    start.disabled=true;
    try {
      since=await trackingStart(db,day,true);
      message.hidden=true;
      draw();
    } catch {error('Начало учёта не сохранено. Повторите попытку.');}
    finally {start.disabled=false;}
  },'quiet',{id:'journal-start'});
  const tracking=h('div',{class:'journal-tracking small muted'},sinceLabel,start);
  const jump=btn('К следующей',()=>{
    const boxes=[...list.querySelectorAll('input:enabled')];
    const offset=boxes.indexOf(cursor)+1;
    const target=boxes.slice(offset).find(box=>!box.checked)??boxes.find(box=>!box.checked);
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:'center'});
  },'quiet',{title:'К следующей неперенесённой оценке',id:'journal-jump'});
  const undo=btn('Отменить перенос',()=>{if (last) void save(last.entry,null);},'quiet',{id:'journal-undo'});
  const actions=h('div',{class:'journal-actions'},undo,jump);
  function change() {
    cursor=null;
    message.hidden=true;
    draw();
  }
  function error(text) {
    message.hidden=false;
    message.replaceChildren(notice(text,'danger'));
    message.scrollIntoView({block:'nearest'});
  }

  async function save(entry,box) {
    const checked=box?.checked;
    if (box) box.checked=entry.status==='done';
    if (busy) return;
    busy=true;
    const line=box?.closest('.journal-row');
    line?.setAttribute('aria-busy','true');
    const index=Array.from(list.querySelectorAll('input:enabled')).indexOf(box);
    try {
      const updated=box?await saveTransfer(db,entry,checked):await undoLastTransfer(db,entry,last.priorId);
      const entries=journalEntries(updated);
      byWork.set(updated.id,entries);
      const focus=document.activeElement===(box??undo);
      const fresh=entries.find(row=>row.result.id===entry.result.id);
      last=checked?{entry:fresh,priorId:entry.previous?.id}:null;
      message.hidden=true;
      draw();
      if (focus) {
        const boxes=[...list.querySelectorAll('input:enabled')];
        const same=boxes.find(el=>el.dataset.result===entry.result.id&&el.dataset.work===updated.id);
        const target=same??boxes[index]??boxes[index-1]??(!next.disabled?next:mode);
        target.focus({preventScroll:true});
        if (!box||!same) target.scrollIntoView({block:'nearest'});
      }
    } catch (err) {
      const detail=(box?'Перенос не сохранён. ':'Перенос не отменён. ')+err.message;
      if (!line?.isConnected) error(detail);
      else {
        line.querySelector('.notice')?.remove();
        line.append(notice(detail,'danger'));
      }
    } finally {line?.removeAttribute('aria-busy');busy=false;}
  }

  function renderRow(entry) {
    const {result,previous,status,name,locked}=entry;
    const change=status==='changed';
    const before=change&&(previous.grade===result.grade?'Новый ответ':previous.grade+' →');
    const hint=locked?'Сначала сохраните проверочную':change?'Подтвердить исправление в журнале':'Перенесено в журнал';
    const box=h('input',{type:'checkbox',checked:status==='done',disabled:locked,
      'aria-label':hint+' · '+name+' · '+result.grade,'data-result':result.id,'data-work':entry.session.id,
      onfocus:e=>{cursor=e.target;},onchange:e=>save(entry,e.target)});
    return h('div',{class:'journal-row','data-transfer':status},
      h('span',{class:'journal-grade numeric'},change&&h('span',{class:'small'},before),h('strong',{},result.grade)),
      h('span',{},name),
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
    const allDates=mode.value==='changed',period=mode.value==='period';
    date.disabled=date.hidden=allDates;
    date.parentElement.hidden=allDates;
    anyDay.hidden=!allDates;
    dayField.hidden=period;
    filters.classList.toggle('is-period',period);
    tracking.hidden=periodFields.hidden=!period;
    sinceLabel.textContent='Начало учёта на главной · '+formatDate(since);
    start.hidden=from.value===since||!validDay(from.value)||from.value>today()||!validDay(to.value)||from.value>to.value;
    start.textContent='Учитывать с '+formatDate(from.value);
    const entries=Array.from(byWork.values()).flat();
    const filtersState={day:date.value,mode:mode.value,classId,from:from.value,to:to.value};
    let state=journalSelection(entries,filtersState);
    const invalid=state.invalid||(!period&&!allDates&&!date.value);
    if (!invalid&&classId&&!state.available.has(classId)) {
      classId='';
      state=journalSelection(entries,{...filtersState,classId});
    }
    const days=adjacentDays(entries,date.value,classId);
    before.disabled=!days.before;
    before.dataset.day=days.before;
    after.disabled=!days.after;
    after.dataset.day=days.after;
    const options=[['','Все классы'],...classes.filter(([id])=>state.available.has(id)||id===classId)];
    group.replaceChildren(...options.map(([id,name])=>h('option',{value:id,selected:classId===id},name)));
    prev.disabled=group.selectedIndex<=1;
    next.disabled=group.selectedIndex===options.length-1;
    try {history.replaceState({...history.state,oralisJournal:{...filtersState,classId}},'');}
    catch { /* Фильтры не требуют разрешения на сохранение истории. */ }
    const {total,done,rows,changes}=state;
    progress.textContent=allDates?'К сверке за все даты · '+total:'Перенесено '+done+' из '+total;
    progress.hidden=invalid;
    jump.hidden=!rows.some(e=>!e.locked&&e.status!=='done');
    const lastDay=last?.entry.day;
    undo.hidden=!last||invalid||!!(classId&&classId!==last.entry.session.classId)||
      (period?(lastDay<from.value||lastDay>to.value):!allDates&&lastDay!==date.value);
    undo.title=last?last.entry.name+' · '+formatDate(last.entry.day)+' · '+last.entry.session.title:'';
    actions.hidden=jump.hidden&&undo.hidden;
    warning.hidden=!changes||allDates;
    if (!warning.hidden) warning.replaceChildren('После переноса исправлено · '+changes,
      btn('Сверить',()=>{mode.value='changed';classId='';change();mode.focus();},'quiet'));
    if (!rows.length) {
      const empty=allDates?'Все исправления сверены.':state.invalid?
        (!validDay(from.value)||!validDay(to.value)?'Укажите обе даты.':'Начало периода позже его окончания.'):
        !period&&!date.value?'Выберите дату ответа.':total?'Все отметки перенесены.':
        period?'За этот период нет действующих отметок.':'За этот день нет действующих отметок.';
      list.replaceChildren(state.invalid?notice(empty):muted(empty));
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
    list.replaceChildren(...sorted.map(group=>work(group,allDates||period)));
  }
  draw();
  return h('div',{class:'stack journal'},heading('Для журнала','История проверочных',link('К истории','./history.html','quiet')),
    filters,tracking,h('div',{class:'journal-tools small'},progress,actions),
    message,warning,list);
}
