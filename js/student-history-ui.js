import {skillPanel} from './oge9-review-ui.js';
import {h,btn,select,field,input,notice,muted,formatDate} from './ui.js';
import {readAll} from './storage.js';
import {studentHistory,studentSummary} from './student-history.js';

const score=new Intl.NumberFormat('ru',{maximumFractionDigits:2});
const when=d=>d?formatDate(d):'Дата неизвестна';
const relative=new Intl.RelativeTimeFormat('ru',{numeric:'auto'});
const trends={up:'Рост',down:'Снижение',steady:'Стабильно',few:'Мало данных',mixed:'Колебания'};

function topicLine({name,count,mean,recent,lastDay,age,trend,review}) {
  const label=trends[trend]+(trend==='mixed'?' '+Math.min(...recent)+'–'+Math.max(...recent):'');
  const date=age===null?when(lastDay):relative.format(-age,'day');
  return h('div',{class:'student-topic-line numeric'},
    h('div',{},name,
      h('div',{class:'student-trend small muted'},
        h('span',{'data-trend':trend},label),
        h('time',{datetime:lastDay||null,title:'Последний ответ · '+when(lastDay)},date),
        review&&h('span',{class:'student-review'},'Проверить ещё раз'))),
    h('span',{},String(count)),h('strong',{},score.format(mean)),
    h('div',{class:'student-scores','aria-label':'От старой к новой'},recent.map(n=>h('span',{},n))));
}

function guide() {
  return h('details',{class:'student-guide small muted'},h('summary',{},'Как читать динамику'),
    h('p',{},'Средний балл учитывает все оценки за выбранный период. Динамика учитывает от трёх до пяти последних оценок. Самая новая стоит справа.'),
    h('p',{},'Если оценки менялись в одну сторону, вы увидите «Рост» или «Снижение». Если они одинаковы — «Стабильно». Если росли и снижались — «Колебания» и диапазон оценок.'),
    h('p',{},'«Проверить ещё раз» появится, если две последние оценки не выше тройки или последняя упала на два балла и более. Для прошлого периода вместо давности показана дата ответа. Подсказок о повторении за этот период нет.'));
}

export function studentButton(db,classId,className,student,name=student.fullName) {
  const identity=className+' · № '+student.number;
  const trigger=h('button',{type:'button',class:'student-name','aria-haspopup':'dialog',
    'aria-label':'История ученика · '+student.fullName+' · '+identity,title:'История ученика',
    onclick:()=>openHistory(db,classId,identity,student,trigger)},name);
  return trigger;
}

async function openHistory(db,classId,identity,student,trigger) {
  const body=h('div',{class:'student-body'},muted('Загрузка истории…'));
  const dialog=h('dialog',{class:'student-history','aria-labelledby':'student-title','aria-describedby':'student-context'},
    h('header',{},h('div',{},h('p',{id:'student-context',class:'context'},'История ученика · ',h('span',{},identity)),
      h('h2',{id:'student-title'},student.fullName)),btn('Закрыть',()=>dialog.close(),'quiet')),body);
  dialog.addEventListener('close',()=>{dialog.remove();trigger.focus({preventScroll:true});},{once:true});
  document.body.append(dialog);
  dialog.showModal();
  try {
    // Берём свежие работы и полные снимки банков только при открытии карточки.
    const data=await readAll(db,['sessions','banks']);
    if (!dialog.open) return;
    const rows=studentHistory(data,classId,student.id);
    body.replaceChildren(rows.length?profile(rows):muted('В истории пока нет ответов или пропущенных вызовов.'));
  } catch {
    body.replaceChildren(notice('Не удалось прочитать историю. Закройте карточку и обновите страницу.','danger'));
  }
}

function profile(rows) {
  const subjects=[...new Set(rows.map(r=>r.subject))].sort((a,b)=>a.localeCompare(b,'ru'));
  const subject=select([['','Все предметы'],...subjects.map(x=>[x,x])],'',()=>{topics();draw();},{id:'student-subject'});
  const topic=select([], '',draw,{id:'student-topic'});
  function topics() {
    const names=new Map();
    for (const r of rows) if (!subject.value||subject.value===r.subject) {
      if (!names.has(r.bankId)) names.set(r.bankId,r.topic);
    }
    topic.replaceChildren(h('option',{value:''},'Все темы'),...[...names].sort((a,b)=>a[1].localeCompare(b[1],'ru',{numeric:true}))
      .map(([id,name])=>h('option',{value:id},name)));
  }
  topics();
  const from=input('',{type:'date',id:'student-from',oninput:draw});
  const to=input('',{type:'date',id:'student-to',oninput:draw});
  const reset=btn('Сбросить',()=>{subject.value=from.value=to.value='';topics();draw();subject.focus();},'quiet');
  const filters=h('div',{class:'student-filters'},field('Предмет',subject),field('Тема',topic),field('С',from),field('По',to));
  const output=h('div',{class:'student-view'});
  const status=h('span',{role:'status',class:'small muted'});
  function draw() {
    const view=studentSummary(rows,{subject:subject.value,bankId:topic.value,from:from.value,to:to.value});
    reset.hidden=!(subject.value||topic.value||from.value||to.value||from.validity.badInput||to.validity.badInput);
    status.textContent='';
    if (view.invalid||from.validity.badInput||to.validity.badInput) {
      output.replaceChildren(notice(view.invalid?'Проверьте начало и конец периода.':'Укажите полную дату.'));
      return;
    }
    const {answers,other,topics,mean,done}=view;
    if (!answers.length&&!other.length) {
      status.textContent='По выбранным условиям записей нет.';
      output.replaceChildren();
      return;
    }
    const total=answers.length;
    status.textContent=total?'Оценок за выбранный период — '+total:'За этот период оценок нет.';
    const metric=(title,value)=>h('div',{},h('span',{class:'muted small'},title),h('strong',{},value));
    const overview=total?h('div',{class:'student-overview numeric'},
      metric('Средний балл',score.format(mean)),metric('Последний ответ',when(answers[0].day)),
      metric('В журнале',done+' из '+total)):null;
    const breakdown=total?h('section',{class:'student-topics'},
      h('div',{class:'student-topic-line muted small'},h('h3',{},'По темам'),h('span',{},'Оценок'),
        h('span',{},'Средняя'),h('span',{title:'До пяти оценок, от старой к новой'},'Последние →')),
      topics.map(g=>[topicLine(g),skillPanel(g)]),guide()):null;
    const events=other.length?h('details',{class:'student-other'},h('summary',{},'Без оценки · '+other.length),timeline(other)):null;
    output.replaceChildren(...[overview,breakdown,total?h('section',{},h('h3',{},'Ответы'),timeline(answers)):null,events].filter(Boolean));
  }
  draw();
  return h('div',{},filters,h('div',{class:'student-filter-status'},status,reset),output);
}

function timeline(rows) {
  const list=h('div',{class:'student-timeline'});
  let offset=0;
  function more() {
    const start=offset;
    for (const item of rows.slice(start,start+12)) {
      const {day,work,title,subject,topic,ticket,version,grade,transfer,corrected,status,previous,reason}=item;
      const detail=[subject,title&&title!==topic&&!title.startsWith(topic)?topic:'',ticket&&'Билет '+ticket,'v'+version,corrected&&'Исправлено '+when(corrected),reason].filter(Boolean);
      const state=transfer==='done'?'В журнале':transfer==='changed'?
        'Сверить'+(previous!==grade?' · '+previous+' → '+grade:''):grade?'Не перенесено':status;
      const ref=h('a',{href:'./history.html?id='+encodeURIComponent(work),title:'Открыть ведомость · '+title},
        title||topic);
      const line=h('div',{class:'student-answer numeric'},h('span',{class:'small muted'},when(day)),
        h('div',{},ref,h('p',{class:'small muted'},detail.join(' · '))),
        h('span',{class:'small '+(transfer==='changed'?'pill warning':'muted')},state),
        h('strong',{class:'grade'},grade??'—'));
      list.append(line);
      if (start&&offset===start) ref.focus();
      offset++;
    }
    if (offset<rows.length) {
      const button=btn('Показать ещё',()=>{button.remove();more();},'quiet');
      list.append(button);
    }
  }
  more();
  return list;
}
