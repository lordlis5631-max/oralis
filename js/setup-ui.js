import {numberStudents,studentLabels} from './student-names.js';
import {h,btn,link,row,card,heading,field,input,select,check,notice,muted,modal,formatDate,today} from './ui.js';
import {matchingBanks,verifiedTiming} from './bank.js';
import {estimate,isLive,selection,createSession} from './session.js';
import {localGet,localSet,saveSession} from './storage.js';

export function keyboardHelp() {
  const keys=[['2–5','Поставить отметку'],['R','Заменить билет'],['S','Отложить ответ'],['Пробел','Пауза / продолжить'],
    ['Ctrl+Z','Отменить оценивание'],['B','Скрыть / вернуть экран'],['Esc','Меню учителя'],['F','Полный экран']];
  return h('details',{},h('summary',{},'Клавиши управления'),
    h('div',{class:'grid'},keys.map(([key,text])=>h('p',{},h('kbd',{},key),' ',text))));
}
const metric=(title,value,detail)=>h('div',{class:'metric'},h('span',{},title),h('strong',{},value),detail&&h('small',{},detail));
const mins=(value)=>new Intl.NumberFormat('ru',{maximumFractionDigits:1}).format(value)+' мин';
const nameModes=[['number','Номер ученика'],['short','Краткое имя'],['full','Полное ФИ']];
const projectorMode=(session)=>nameModes.find(([value])=>value===session.settings.nameMode)?.[1]??'Режим не задан';
const resumeLink=(session,label='Продолжить')=>link(label,'./assessment.html?id='+encodeURIComponent(session.id),'primary');

export function setupPage(db,data,banks,loadError) {
  const active=data.sessions.find(isLive);
  if (active) return [heading('Новая проверочная','Проведение'),card(h('h2',{},'Есть активная проверочная'),
    h('p',{},active.classSnapshot.name+' · '+active.title+' · '+projectorMode(active)),
    muted('Продолжите её или сохраните как незавершённую через меню учителя.'),
    row(resumeLink(active),link('На главную','./index.html')))];
  const unfinished=data.sessions.filter((session)=>session.state==='unfinished').sort((a,b)=>b.updatedAt-a.updatedAt);
  const classes=data.classes.filter((c)=>!c.archived);
  let roster=classes.find((c)=>c.id===localGet('class'))??classes[0];
  const choices=[...new Set(banks.flatMap((b)=>b.topics))];
  const topics=new Set(choices.slice(0,1));
  let bank=matchingBanks(banks,[...topics])[0];
  let present=new Set();
  let saving=false;
  const error=h('div');
  const attendance=h('div',{class:'list attendance-list'});
  const continuation=h('div');
  const bankField=h('div',{class:'stack'});
  const overview=h('div',{class:'setup-metrics'});
  const selected=h('strong',{class:'numeric'});
  const title=input(bank?.topics.join(', ')??'',{maxlength:160,required:true});
  const date=input(today(),{type:'date',required:true});
  const reading=input(bank?.reading??10,{type:'number',min:0,max:60,step:1,required:true});
  const answer=input(bank?.answer??80,{type:'number',min:10,max:300,step:1,required:true});
  const mean=input('70',{type:'number',min:10,max:360,step:1});
  const nameMode=select(nameModes,'number');
  const start=btn('Начать проверочную',startSession,'primary');
  function settings() {
    return {reading:reading.valueAsNumber,answer:answer.valueAsNumber,nameMode:nameMode.value,planned:mean.valueAsNumber};
  }
  function attendanceRows(reset=false) {
    const students=numberStudents(roster?.students??[]).filter((p)=>p.active);
    const names=studentLabels(students,'full',{includeShortMatches:true});
    if (reset) {
      present=new Set(students.map((p)=>p.id));
      const saved=unfinished.filter((session)=>session.classId===roster?.id);
      continuation.replaceChildren(...(saved.length?[card(h('h2',{},'Незавершённые проверочные'),
        h('div',{class:'list'},saved.map((session)=>row(h('div',{},h('strong',{},session.title),
          muted(formatDate(session.date)+' · На проекторе — '+projectorMode(session))),
          resumeLink(session,'Продолжить проверочную')))))]:[]));
      continuation.hidden=!saved.length;
    }
    attendance.replaceChildren(...(students.length?students.map((p)=>check(names.get(p.id),present.has(p.id),(value)=>{
      if (value) present.add(p.id);else present.delete(p.id);
      update();
    },{'data-student':p.id})): [muted('В выбранном классе пока нет учеников.')]));
    update();
  }
  function changeBank(next) {
    if (bank?.key!==next?.key && next) {
      title.value=next.topics.join(', ');
      reading.value=next.reading;
      answer.value=next.answer;
    }
    bank=next;
    update();
  }
  function listBanks() {
    const matched=matchingBanks(banks,[...topics]);
    changeBank(matched.find((b)=>b.key===bank?.key)??matched[0]);
    bankField.replaceChildren(...(matched.length?
      [field('Банк и версия',select(matched.map((b)=>[b.key,b.title+' · v'+b.version]),bank.key,(value)=>changeBank(matched.find((b)=>b.key===value))))]:
      [notice('Нет готового банка, одинаково покрывающего эти темы. Выберите тему с доступным банком.')]));
  }
  function reason() {
    const timing=settings();
    return loadError?.message || (!roster?'Создайте класс, чтобы начать проверочную.':'') ||
      (!title.value.trim()||!date.value?'Заполните название и дату.':'') ||
      selection(bank,[...topics],timing,present.size) ||
      (!Number.isInteger(timing.planned)||timing.planned<10||timing.planned>360?'Укажите 10–360 секунд для планового времени.':'');
  }
  function update() {
    selected.textContent=present.size+' из '+(roster?.students.filter((p)=>p.active).length??0);
    const timing=settings();
    const issue=reason();
    start.disabled=!!issue||saving;
    overview.replaceChildren(...[
      metric('Участники',selected.textContent,'Присутствующие / списочный состав'),
      metric('Билеты',bank?.tickets.length??0,bank?'Резерв после первой выдачи каждому: '+Math.max(0,bank.tickets.length-present.size):null),
      metric('Максимум',verifiedTiming(timing.reading,timing.answer)?mins(estimate(present.size,timing.reading+timing.answer)):'—','Без замен и пауз'),
      metric('План',Number.isFinite(timing.planned)?mins(estimate(present.size,timing.planned)):'—','По среднему времени ответа'),
      issue?notice(issue,loadError?'danger':'warning'):
        bank.tickets.length<present.size*3?notice('Резерв меньше трёх билетов на ученика. Понадобится подтверждение.'):null].filter(Boolean));
  }
  async function save() {
    if (saving||reason()) return;
    saving=true;
    update();
    try {
      const session=createSession(roster,bank,{present:[...present],title:title.value.trim(),date:date.value,topics:[...topics],settings:settings()});
      session.lastOperation=session.id;
      await saveSession(db,session,undefined,bank,roster.revision);
      localSet('class',roster.id);
      location.assign('./assessment.html?id='+encodeURIComponent(session.id));
    } catch(e) {error.replaceChildren(notice('Проверочная не создана. '+e.message,'danger'));saving=false;update();}
  }
  function startSession() {
    if (reason()) return;
    if (bank.tickets.length>=present.size*3) {void save();return;}
    modal('Малый резерв билетов',muted('При заменах банк может закончиться до завершения работы. Продолжить с текущим запасом?'),(close)=>
      btn('Начать с этим резервом',()=>{close();void save();},'primary'));
  }
  for (const element of [date,title,reading,answer,mean]) element.addEventListener('input',update);
  attendanceRows(true);
  listBanks();
  return [heading('Новая проверочная','Настройка сеанса',link('На главную','./index.html')),error,continuation,
    h('div',{class:'split'},h('div',{class:'stack'},
      card(h('h2',{},'Класс и посещаемость'),h('div',{class:'grid'},
        classes.length?field('Класс',select(classes.map((c)=>[c.id,c.name]),roster.id,(id)=>{
          roster=classes.find((c)=>c.id===id);attendanceRows(true);
        })):link('Создать класс','./classes.html'),field('Дата',date)),
        h('div',{class:'row between'},h('p',{},'Присутствуют ',selected),row(
          btn('Отметить всех',()=>attendanceRows(true),'quiet'),btn('Снять отметки',()=>{present.clear();attendanceRows();},'quiet'))),
        attendance),
      card(h('h2',{},'Тема и регламент'),field('Название проверочной',title),
        choices.map((topic)=>check(topic,topics.has(topic),(set)=>{if(set)topics.add(topic);else topics.delete(topic);listBanks();})),
        bankField,h('div',{class:'grid'},field('Ознакомление, с',reading),field('Ответ, с',answer),field('Плановое среднее, с',mean),
        field('Имя на проекторе',nameMode)),muted('Очередь перемешивается при старте. Следующего ученика можно выбрать вручную в меню учителя.'))),
      card(h('h2',{},'Перед началом'),overview,muted('В расчёт входят 10 с на смену и 5 мин на организацию. Замены и паузы увеличивают время.'),
        start,keyboardHelp()))];
}

