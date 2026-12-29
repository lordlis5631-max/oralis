import {btn,field,h,input,row,today,formatDate,select} from './ui.js';
import {numberStudents,studentLabels,studentMatch} from './student-names.js';
import {rotationHistory,validDistribution,coverageRows,responseDate} from './rotation.js';

// Оба счётчика управляют одной сводкой. При закрытии убираем строки
// из DOM, в том числе при смене класса, предмета или режима.
function coveragePanel() {
  let scope,students,present,held,stats,names;
  const search=input('',{type:'search',placeholder:'Имя или №',autocomplete:'off',oninput:draw});
  const view=select([['missing','Без оценки'],['present','На уроке'],['class','Весь класс']],'missing',draw);
  const rows=h('tbody');
  const table=h('div',{class:'coverage-scroll',tabindex:'0',role:'region','aria-label':'Ответы за период'},
    h('table',{class:'numeric'},h('thead',{},h('tr',{},
      ['Ученик','Ответов','Последний вызов','Последний ответ'].map(t=>h('th',{scope:'col'},t)))),rows));
  const empty=h('p',{class:'muted small',role:'status'});
  const hint=h('p',{class:'small muted'},'Сначала те, кого не вызывали или вызывали давно.');
  const panel=h('div',{class:'coverage-panel',role:'region'},
    h('div',{class:'student-filter'},field('Поиск ученика',search),field('Показать',view)),hint,table,empty);
  const counters={};
  function metric(key,label) {
    const value=h('strong',{class:'numeric'});
    const button=btn([label+' ',value],()=>open(scope===key?null:key),'quiet',
      {'data-coverage':key,'aria-expanded':'false','aria-controls':'coverage-panel'});
    counters[key]={value,button};
    return button;
  }
  const bar=h('div',{class:'rotation-counts small','aria-live':'polite'},
    metric('subject','Без оценки по предмету'),metric('bank','Без оценки по банку'));
  const host=h('div',{id:'coverage-panel'});
  const node=h('div',{class:'coverage'},bar,host);
  function open(key) {
    scope=key;
    for (const [k,{button}] of Object.entries(counters)) button.setAttribute('aria-expanded',String(k===scope));
    search.value='';
    if (!scope) { host.replaceChildren();rows.replaceChildren();return; }
    host.replaceChildren(panel);
    view.value=counters[key].missing?'missing':present.size?'present':'class';
    panel.setAttribute('aria-label',scope==='bank'?'Ответы по банку':'Ответы по предмету');
    draw();
  }
  function draw() {
    const match=studentMatch(search.value);
    const entries=coverageRows(students,present,stats,scope,view.value).filter(r=>match(r.student));
    const cell=(at,label)=>{
      const date=responseDate(at);
      return h('td',{'data-label':label},date?h('time',{datetime:date},formatDate(date)):'—');
    };
    rows.replaceChildren(...entries.map(({student,count,call,answer})=>{
      const id=student.id;
      const status=!present.has(id)?'Отсутствует':held.has(id)?'Не сегодня':'';
      return h('tr',{'data-coverage-id':id},
        h('th',{scope:'row'},names.get(id),status&&h('span',{class:'muted'},status)),
        h('td',{'data-label':'Ответов'},String(count)),cell(call,'Вызов'),cell(answer,'Ответ'));
    }));
    table.scrollTop=0;
    table.hidden=hint.hidden=!entries.length;
    empty.hidden=!!entries.length;
    empty.textContent=search.value.trim()?'Совпадений нет.':view.value==='missing'&&present.size?
      'У всех присутствующих есть оценка.':'В списке нет учеников.';
  }
  function update(cache,attendance,notToday) {
    students=cache.students;
    names=cache.names;
    stats=cache.stats;
    present=attendance;
    held=notToday;
    for (const [key,metric] of Object.entries(counters)) {
      metric.missing=0;
      for (const id of present) if (!stats.counts.get(id)?.[key]) metric.missing++;
      metric.value.textContent=metric.missing+' из '+present.size;
    }
    if (scope) draw();
  }
  return {node,update,close:()=>open(null)};
}

export function rotationControls(history,change) {
  let roster,balanced=false,cache;
  const random=btn('Случайно',()=>choose(false),'',{'data-mode':'random'});
  const even=btn('Равномерно',()=>choose(true),'',{'data-mode':'balanced'});
  const date=input(today(),{id:'rotation-since',type:'date',max:today(),required:true,oninput:change});
  const period=field('Учитывать с',date);
  const options=h('fieldset',{class:'choice-field lesson-choices'},
    h('legend',{},'Распределение вызовов'),row(random,even));
  const coverage=coveragePanel();
  const explanation=h('details',{class:'rotation-help small muted'},h('summary',{},'Как формируется очередь'),
    h('p',{},'Учитываются короткие опросы с лимитом учеников или времени и все равномерные опросы этого класса.'),
    h('p',{},'На том же предмете сначала вызываем тех, кого в прошлый раз не вызывали. При смене предмета важнее, у кого меньше ответов по нему.'),
    h('p',{},'При равенстве учитываем банк и общее число ответов, затем решает жребий. Сами оценки на очередь не влияют.'));
  const node=h('div',{class:'rotation'},h('div',{class:'rotation-fields'},options,period),coverage.node,explanation);

  function choose(value) {
    balanced=value;
    if (value&&!date.value) date.value=roster?.distribution?.since??today();
    change();
  }
  function reset(value) {
    coverage.close();
    roster=value;
    balanced=roster?.distribution?.mode==='balanced';
    date.value=roster?.distribution?.since??today();
  }
  function settings() {
    if (!balanced&&!roster?.distribution) return {};
    return {distribution:{mode:balanced?'balanced':'random',
      since:balanced?date.value:roster.distribution.since}};
  }
  function error() {
    return balanced&&(!validDistribution(settings().distribution)||date.value>today())?
      'Выберите дату начала учёта не позднее сегодняшнего дня.':'';
  }
  function update(bank,present,held) {
    random.setAttribute('aria-pressed',String(!balanced));
    even.setAttribute('aria-pressed',String(balanced));
    date.disabled=period.hidden=explanation.hidden=!balanced;
    date.max=today();
    coverage.node.hidden=!balanced||!bank||!roster||!!error();
    if (coverage.node.hidden) { coverage.close();return; }
    if (cache?.roster!==roster||cache.bank!==bank||cache.since!==date.value) {
      if (cache?.bank!==bank) coverage.close();
      const students=numberStudents(roster.students).filter(p=>p.active);
      cache={roster,bank,since:date.value,students,names:studentLabels(students,'full',{includeShortMatches:true}),
        stats:rotationHistory(roster.id,bank,date.value,history)};
    }
    coverage.update(cache,present,held);
  }
  return {node,settings,reset,error,update};
}
