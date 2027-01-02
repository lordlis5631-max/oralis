import {setupSource} from './home.js';
import {studentFilter,attendanceGroups} from './student-filter.js';
import {rotationControls} from './rotation-ui.js';
import {planControls,paceNote} from './plan-ui.js';
import {forecast,duration,lessonProgress,deliveryText,lessonPlan} from './lesson.js';
import {numberStudents,studentLabels} from './student-names.js';
import {h,btn,link,row,card,heading,field,input,select,check,notice,muted,modal,formatDate,today} from './ui.js';
import {verifiedTiming} from './bank.js';
import {bankContext,contextCaption,literatureSubject} from './bank-context.js';
import {bankPicker} from './bank-picker.js';
import {estimate,isLive,selection,createSession} from './session.js';
import {localGet,localSet,saveSession} from './storage.js';
import {finalBankId} from './final-bank.js';

export function keyboardHelp() {
  const keys=[['Enter','Открыть вызванному'],['A','Отсутствует'],['S','Отложить вызов или ответ'],
    ['D / N','Не сегодня'],['Backspace','Вернуть предыдущего до открытия билета'],['2–5','Поставить отметку'],['L','Последний ответ / снять выбор'],['R','Заменить билет'],['Пробел','Пауза / продолжить'],
    ['Ctrl+Z','Отменить последнюю отметку в этой части опроса'],['B','Скрыть / вернуть экран'],['Esc','Меню учителя'],['F','Полный экран']];
  return h('details',{},h('summary',{},'Клавиши управления'),
    h('div',{class:'grid'},keys.map(([key,text])=>h('p',{},h('kbd',{},key),' ',text))));
}
const metric=(title,value,detail)=>h('div',{class:'metric'},h('span',{},title),h('strong',{},value),detail&&h('small',{},detail));
const mins=(value)=>new Intl.NumberFormat('ru',{maximumFractionDigits:1}).format(value)+' мин';
const nameModes=[['number','Номер ученика'],['short','Краткое имя'],['full','Полное ФИ']];
const projectorMode=(session)=>nameModes.find(([value])=>value===session.settings.nameMode)?.[1]??'Режим не задан';
const resumeLink=(session,label='Продолжить')=>link(label,'./assessment.html?id='+encodeURIComponent(session.id),'primary');

export function setupPage(db,data,banks,loadError,params=new URLSearchParams()) {
  const active=data.sessions.find(isLive);
  if (active) return [heading('Новая проверочная','Проведение'),card(h('h2',{},'Есть активная проверочная'),
    h('p',{},active.classSnapshot.name+' · '+active.title+' · '+projectorMode(active)),
    muted('Продолжите её или сохраните как незавершённую через меню учителя.'),
    row(resumeLink(active),link('На главную','./index.html')))];
  const unfinished=data.sessions.filter((session)=>session.state==='unfinished').sort((a,b)=>b.updatedAt-a.updatedAt);
  const classes=data.classes.filter((c)=>!c.archived);
  const initial=setupSource(classes,data.sessions,params.get('class'),params.get('repeat'),localGet('class'));
  if (initial.error) return [heading('Новая проверочная','Подготовка к уроку'),notice(initial.error),
    row(link('К выбору класса','./index.html','primary'))];
  let roster=initial.roster;
  const picker=bankPicker(banks,{setup:true,change:changeBank});
  let bank=picker.current.bank;
  const drafts=new Map();
  let present=new Set();
  const held=new Set();
  const eligible=()=>present.size-held.size;
  const heldText=h('span',{class:'small muted','aria-live':'polite'});
  let saving=false;
  const error=h('div');
  const attendance=h('div',{class:'list attendance-list'});
  const all=btn('Отметить всех',()=>attendanceRows(true),'quiet');
  const none=btn('Снять отметки',()=>{present.clear();held.clear();attendanceRows();},'quiet');
  const filter=studentFilter({groups:attendanceGroups,
    status:id=>!present.has(id)?'absent':held.has(id)?'today':'waiting',
    change:filtered=>{
      for (const action of [all,none]) {
        action.disabled=filtered;
        action.title=filtered?'Для всего класса очистите поиск и выберите «Все»':'';
      }
    }});
  const continuation=h('div');
  const description=h('p',{class:'muted'});
  const summary=h('div',{class:'bank-summary muted'});
  const caption=h('strong',{class:'plan-caption'});
  const overview=h('div',{class:'setup-metrics'});
  const selected=h('strong',{class:'numeric'});
  const title=input(bank?.topics.join(', ')??'',{maxlength:160,required:true});
  const date=input(today(),{type:'date',required:true});
  const reading=input(bank?.reading??10,{type:'number',min:0,max:60,step:1,required:true});
  const answer=input(bank?.answer??80,{type:'number',min:10,max:300,step:1,required:true});
  const mean=input(plannedTime(bank),{type:'number',min:10,max:360,step:1});
  const nameMode=select(nameModes,'number');
  const plan=planControls(update);
  const rotation=rotationControls(data,update);
  rotation.reset(roster);
  const quick=h('div',{class:'quick-start'});
  const repeatMessage=h('div',{'aria-live':'polite'});
  let missing=false;
  function repeatSettings(last) {
    const chosen=banks.find(b=>b.key===last.bankKey&&last.topics.every(t=>b.topics.includes(t)));
    if (!chosen) {
      missing=true;
      repeatMessage.replaceChildren(notice('Банк v'+last.bankVersion+' недоступен. Выберите банк и версию вручную.',
        'warning'),btn('Выбрать текущий банк',()=>changeBank(picker.current)));
      update();
      return;
    }
    picker.openBank(banks,chosen,last.topics);
    title.value=last.topics.join(', ');
    date.value=today();
    nameMode.value='number';
    reading.value=last.settings.reading;
    answer.value=last.settings.answer;
    mean.value=last.settings.planned??plannedTime(chosen);
    plan.set({...last.settings,...lessonPlan(last)});
    attendanceRows();
    repeatMessage.replaceChildren(muted('Настройки восстановлены. Сверьте присутствующих и план перед запуском.'));
  }
  function quickStart() {
    const last=data.sessions.filter(s=>s.classId===roster?.id&&s.state!=='cancelled').sort((a,b)=>b.createdAt-a.createdAt)[0];
    quick.hidden=!last;
    missing=false;
    repeatMessage.replaceChildren();
    if (!last) return;
    const pending=unfinished.find(item=>item.classId===roster.id&&item.bankKey===last.bankKey);
    quick.replaceChildren(row(h('strong',{},'Быстрый старт · '+roster.name),
      btn('Повторить настройки',()=>repeatSettings(last))),h('p',{class:'muted small'},last.topics.join(', ')+' · v'+last.bankVersion+' · '+deliveryText(last)),
      ...(pending?[row(resumeLink(pending,'Продолжить очередь'),muted(formatDate(pending.date)+' · '+pending.title)),
        muted('Повтор настроек создаёт новую очередь.')]:[]),repeatMessage);
  }
  const preview=h('div',{class:'setup-preview','aria-live':'polite'});
  nameMode.addEventListener('change',update);
  const start=btn('Начать проверочную',startSession,'primary');
  function settings() {
    return {...plan.value,...rotation.settings(),reading:reading.valueAsNumber,answer:answer.valueAsNumber,nameMode:nameMode.value,planned:mean.valueAsNumber};
  }
  function attendanceRows(reset=false) {
    const students=numberStudents(roster?.students??[]).filter((p)=>p.active);
    const names=studentLabels(students,'full',{includeShortMatches:true});
    if (reset) {
      quickStart();
      present=new Set(students.map((p)=>p.id));
      const saved=unfinished.filter((session)=>session.classId===roster?.id);
      continuation.replaceChildren(...(saved.length?[card(h('h2',{},'Незавершённые проверочные'),
        h('div',{class:'list'},saved.map((session)=>h('article',{class:'resume-item'},h('div',{},h('strong',{},session.title),
          muted(formatDate(session.date)+' · На проекторе — '+projectorMode(session)),
          muted(deliveryText(session)+' · '+lessonProgress(session)),
          session.correction&&notice('Нужно закончить исправление отметки.')),
          resumeLink(session,'Продолжить проверочную')))))]:[]));
      continuation.hidden=!saved.length;
    }
    attendance.replaceChildren(...(students.length?students.map(p=>{
      const toggle=btn('Не сегодня',()=>{
        if (held.has(p.id)) held.delete(p.id);else held.add(p.id);
        refresh();
      },'quiet',{'data-preset-today':p.id,'aria-label':'Не сегодня · '+names.get(p.id)});
      const mark=check(names.get(p.id),present.has(p.id),value=>{
        if (value) present.add(p.id);
        else {present.delete(p.id);held.delete(p.id);}
        refresh();
      },{'data-student':p.id});
      function refresh(redraw=true) {
        toggle.disabled=!present.has(p.id);
        toggle.setAttribute('aria-pressed',String(held.has(p.id)));
        toggle.textContent=held.has(p.id)?'✓ Не сегодня':'Не сегодня';
        if (redraw) {filter.refresh();update();}
      }
      refresh(false);
      return h('div',{class:'attendance-row'},mark,toggle);
    }): [muted('В выбранном классе пока нет учеников.')]));
    filter.bind(students,attendance.children);
    update();
  }
  function plannedTime(bank) {
    return bank?.subject===literatureSubject?bank.answer:70;
  }
  function changeBank({bank:next}) {
    missing=false;
    repeatMessage.replaceChildren();
    if (bank?.key!==next?.key) {
      if (bank) drafts.set(bank.key,[title.value,reading.value,answer.value,mean.value]);
      if (next) {
        const [name,read,respond,planned]=drafts.get(next.key)??[next.topics.join(', '),next.reading,next.answer,plannedTime(next)];
        title.value=name;
        reading.value=read;
        answer.value=respond;
        mean.value=planned;
      }
    }
    bank=next;
    update();
  }
  function reason() {
    const timing=settings();
    return loadError?.message || (missing?'Подтвердите выбор доступной версии банка.':'') || picker.current.issue || (!roster?'Создайте класс, чтобы начать проверочную.':'') ||
      (!title.value.trim()||!date.value?'Заполните название и дату.':'') ||
      rotation.error() || (present.size&&!eligible()?'Все присутствующие отмечены «Не сегодня». Верните хотя бы одного в очередь.':'') ||
      selection(bank,picker.current.topics,timing,eligible()) ||
      (!Number.isInteger(timing.planned)||timing.planned<10||timing.planned>360?'Укажите 10–360 секунд для планового времени.':'');
  }
  function update() {
    selected.textContent=present.size+' из '+(roster?.students.filter((p)=>p.active).length??0);
    const timing=settings();
    const count=eligible();
    heldText.hidden=!held.size;
    heldText.textContent='Не сегодня '+held.size+' · В очереди '+count;
    rotation.update(bank,present,held);
    const issue=reason();
    start.disabled=!!issue||saving;
    summary.hidden=!bank;
    if (bank) summary.replaceChildren(
      h('p',{},contextCaption(bankContext(bank,picker.current.topics))+' · v'+bank.version),
      verifiedTiming(timing.reading,timing.answer)&&h('p',{class:'small numeric'},
        'Регламент — '+timing.reading+' + '+timing.answer+' с · '+(timing.reading+timing.answer)+' с на билет'));
    description.hidden=bank?.subject!==literatureSubject||bank.id===finalBankId;
    if (!description.hidden) {
      const questions=bank.tickets.reduce((total,ticket)=>total+ticket.blocks.reduce((n,block)=>n+block.items.length,0),0);
      description.textContent='Готовый комплект · Вопросов: '+questions+' · Билетов: '+bank.tickets.length;
    }
    plan.capacity(count);
    const n=timing.target??count;
    const valid=n>0&&Number.isInteger(n)&&n<=count;
    const pace=valid&&bank&&verifiedTiming(timing.reading,timing.answer)?
      forecast(data.sessions,roster?.id,bank.key,timing,n):null;
    const size=bank?.tickets.length;
    const year=Number(roster?.name.trim().match(/^\d{1,2}(?!\d)/)?.[0]);
    const mismatch=year&&bank?.grade&&year!==Number(bank.grade);
    preview.replaceChildren(...(roster&&bank?[
      h('p',{},h('strong',{},roster.name),' · '+bank.topics.join(', ')+' · '+nameMode.selectedOptions[0].textContent+
        (timing.distribution?.mode==='balanced'?' · Равномерно':'')),
      ...(mismatch?[h('p',{class:'setup-mismatch'},'Банк для '+bank.grade+' класса. Проверьте выбор перед стартом.')]:[])
    ]:[]));
    preview.hidden=!preview.childElementCount;
    caption.textContent='В очереди '+count+' · План '+(valid?n:'—')+
      (timing.minutes?' · '+timing.minutes+' мин':'')+(held.size?' · Не сегодня '+held.size:'');
    overview.replaceChildren(...[
      metric('Билеты',size??'—',bank&&valid?(timing.target?'Для плана '+n+' · В запасе ':
        'После опроса всех останется ')+Math.max(0,size-n):null),
      metric('По регламенту',pace?duration(pace.base):'—','Смена ученика — 10 с'),
      pace&&h('p',{class:'small muted'},'С организацией (+5 мин) — '+mins(estimate(n,timing.reading+timing.answer))+
        (Number.isFinite(timing.planned)?' · По среднему вручную — '+mins(estimate(n,timing.planned)):'')+'.'),
      pace?.expected&&h('p',{class:'small'},'По истории — '+duration(pace.expected)+'. Медиана времени открытого билета с обсуждением — '+
        duration(pace.median)+' ('+pace.n+' ответов).'),
      issue?(issue!==picker.current.issue?notice(issue,loadError?'danger':'warning'):null):
        size<n*3?notice('Билетов меньше трёх на ученика. Понадобится подтверждение.'):null,
      !issue&&paceNote(pace,timing.minutes)
    ].filter(Boolean));
  }
  async function save() {
    if (saving||reason()) return;
    saving=true;
    update();
    try {
      const session=createSession(roster,bank,{present:[...present],notToday:[...held],history:data,
        title:title.value.trim(),date:date.value,topics:picker.current.topics,settings:settings()});
      session.lastOperation=session.id;
      await saveSession(db,session,undefined,bank,roster.revision,data.sessions);
      localSet('class',session.classId);
      location.assign('./assessment.html?id='+encodeURIComponent(session.id));
    } catch(e) {error.replaceChildren(notice('Проверочная не создана. '+e.message,'danger'));saving=false;update();}
  }
  function startSession() {
    if (reason()) return;
    if (bank.tickets.length>=(settings().target??eligible())*3) {void save();return;}
    modal('Малый резерв билетов',muted('При заменах банк может закончиться до завершения работы. Продолжить с текущим запасом?'),(close)=>
      btn('Начать с этим резервом',()=>{close();void save();},'primary'));
  }
  for (const element of [date,title,reading,answer,mean]) element.addEventListener('input',update);
  attendanceRows(true);
  if (initial.source) repeatSettings(initial.source);
  return [heading('Новая проверочная','Подготовка к уроку',link('На главную','./index.html')),error,continuation,
    h('div',{class:'split setup-layout'},h('div',{class:'stack'},
      card(h('div',{class:'grid'},
        classes.length?field('Класс',select(classes.map((c)=>[c.id,c.name]),roster.id,(id)=>{
          roster=classes.find((c)=>c.id===id);
          held.clear();
          filter.reset();
          rotation.reset(roster);
          nameMode.value='number';
          attendanceRows(true);
        })):link('Создать класс','./classes.html'),field('Дата',date)),rotation.node,quick),
      card(h('h2',{},'Банк билетов'),picker.node,description),
      card(h('div',{class:'row between'},h('div',{},h('h2',{},'Присутствуют ',selected),heldText),h('div',{class:'row attendance-bulk'},all,none)),
        h('p',{class:'small muted'},'Снимите галочку у отсутствующих. «Не сегодня» — ученик присутствует, но в очередь не попадёт.'),
        filter.node,attendance),
      card(h('h2',{},'Название и регламент'),field('Название проверочной',title),
        h('div',{class:'grid'},field('Ознакомление, с',reading),field('Ответ, с',answer),field('Плановое среднее, с',mean),
        field('Имя на проекторе',nameMode)),muted('Очередь формируется при старте. Следующего ученика можно выбрать вручную в меню учителя.'))),
      h('aside',{class:'card setup-review'},h('h2',{},'План опроса'),summary,plan.node,caption,preview,start,overview,keyboardHelp()))];
}

