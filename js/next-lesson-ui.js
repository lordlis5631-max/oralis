import {h,btn,check,notice,modal,formatDate} from './ui.js';
import {studentLabels,numberStudents} from './student-names.js';
import {planControls,pupils,paceNote} from './plan-ui.js';
import {delivery,planError,lessonPlan,attendanceCounts,forecast,duration,lessonDay,lessonQueue} from './lesson.js';

const note=text=>h('p',{class:'small muted'},text);
const planText=({target,minutes})=>[
  target===null?'Все в очереди':target+' '+pupils(target),minutes===null?'Без лимита':minutes+' мин'
].join(' · ');

// В диалоге хранится только черновик. Фамилии и порядок вызова на общий экран не выводим.
function attendance(s,update) {
  const {left,absent,today}=attendanceCounts(s);
  const students=numberStudents(s.classSnapshot.students);
  const queued=new Set(s.queue);
  const selected=new Set(s.queue);
  const held=students.filter(p=>s.attendance[p.id]==='today');
  const choices=()=>({
    returnIds:students.filter(p=>!queued.has(p.id)&&selected.has(p.id)).map(p=>p.id),
    absentIds:s.queue.filter(id=>!selected.has(id))
  });
  const list=h('div',{class:'lesson-roster',id:'lesson-roster',hidden:true});
  const summary=h('span',{class:'small muted'});
  const all=today?check('Вернуть всех «Не сегодня» · '+today,false,value=>{
    for(const {id} of held) value?selected.add(id):selected.delete(id);
    if(!list.hidden)renderList();
    sync();
  },{id:'lesson-all-today'}):null;
  function sync(){
    if(all){
      const n=held.filter(p=>selected.has(p.id)).length;
      const box=all.querySelector('input');
      box.checked=n===today;
      box.indeterminate=n>0&&n<today;
    }
    const changes=choices();
    summary.textContent=[changes.returnIds.length&&'В очередь +'+changes.returnIds.length,
      changes.absentIds.length&&'Из очереди −'+changes.absentIds.length].filter(Boolean).join(' · ');
    update();
  }
  function renderList(){
    const labels=studentLabels(students,'full',{includeShortMatches:true});
    const groups=[['today','Не сегодня'],['absent','Отсутствовали'],['left_ungraded','Ушли без оценки'],['queue','В очереди']];
    list.replaceChildren(note('Отметьте тех, кто участвует. Снимите галочку, если ученика сегодня нет.'),
      ...groups.flatMap(([key,title])=>{
        const members=students.filter(p=>key==='queue'?queued.has(p.id):s.attendance[p.id]===key);
        if(!members.length)return [];
        return [h('fieldset',{class:'choice-field'},h('legend',{},title+' · '+members.length),
          members.map(({id})=>check(labels.get(id),selected.has(id),value=>{
            value?selected.add(id):selected.delete(id);
            sync();
          },{'data-lesson-student':id})))];
      }));
  }
  const privacy=note('Перед показом имён отключите проектор.');
  const toggle=btn('Выбрать учеников',()=>{
    list.hidden=!list.hidden;
    privacy.hidden=!list.hidden;
    toggle.setAttribute('aria-expanded',String(!list.hidden));
    toggle.textContent=list.hidden?'Выбрать учеников':'Скрыть список';
    if(list.hidden)list.replaceChildren();
    else renderList();
  },'quiet',{'aria-expanded':'false','aria-controls':list.id});
  const counts=[absent&&'Отсутствовали '+absent,left&&'Ушли без оценки '+left].filter(Boolean);
  return {choices,node:h('section',{class:'lesson-attendance'},
    h('div',{class:'row between'},h('h3',{},'Участники'),toggle),
    counts.length?note(counts.join(' · ')):null,all,
    privacy,summary,list)};
}

export function newLesson(s,bank,act,continuing=false) {
  const prior=lessonPlan(s);
  const left=bank.tickets.length-s.usedTicketIds.length;
  const people=attendance(s,update);
  const plan=planControls(()=>{edited=true;update();},true);
  const planSummary=h('strong');
  const details=h('div',{id:'lesson-edit',hidden:true},plan.node);
  const change=btn('Изменить план',()=>{
    details.hidden=!details.hidden;
    change.setAttribute('aria-expanded',String(!details.hidden));
    change.textContent=details.hidden?'Изменить план':'Свернуть';
  },'quiet',{'aria-expanded':'false','aria-controls':details.id});
  const info=h('div',{class:'lesson-estimate'});
  const status=h('div',{class:'lesson-capacity small',role:'status'});
  let edited=false;
  const confirm=btn('Начать опрос',()=>{
    if(confirm.disabled)return;
    confirm.disabled=true;
    dialog.close();
    void act({type:'extend',continuation:continuing,...plan.value,...people.choices()},'ticket');
  },'primary');
  function update(){
    const count=lessonQueue(s,people.choices()).queue.length;
    const shrink=!edited&&count>0&&prior?.target>count;
    if(!edited)plan.set({target:shrink?count:prior?.target??null,minutes:prior?.minutes??null});
    plan.capacity(count);
    const {target,minutes}=plan.value;
    const n=target??count;
    const issue=!left?'Все билеты уже использованы.':!count?'Выберите хотя бы одного ученика.':
      planError(plan.value,count,left);
    confirm.disabled=!!issue;
    planSummary.textContent=issue&&edited?'Проверьте план':planText(plan.value);
    status.replaceChildren(h('strong',{},'В очереди '+count),h('span',{class:'muted'},'Осталось билетов '+left));
    if(issue){
      info.replaceChildren(notice(issue));
      return;
    }
    const pace=forecast([s],s.classId,s.bankKey,s.settings,n);
    const estimate='По регламенту со сменой — '+duration(pace.base)+
      (pace.expected?' · По темпу класса — '+duration(pace.expected):'');
    const lines=[note(estimate)];
    if(delivery(s)==='auto')lines.push(note('При старте сразу откроется билет.'));
    if(shrink)lines.push(note('В прошлом плане — '+prior.target+'. Выбраны все оставшиеся ученики.'));
    if(minutes)lines.push(paceNote(pace,minutes));
    if(left<3*n)lines.push(notice('Запас меньше трёх билетов на ученика. Нажмите «Начать опрос», чтобы подтвердить.'));
    info.replaceChildren(...lines);
  }
  const day=lessonDay(s);
  const done=s.results.filter(r=>r.supersededAt===null).length;
  const main=h('div',{class:'lesson-body'},
    h('div',{},h('strong',{},s.classSnapshot.name+' · '+s.title),
      h('p',{class:'lesson-meta small muted'},day&&h('span',{},'Последний опрос '+formatDate(day)),
        h('span',{},'Опрошено '+done+' из '+s.classSnapshot.students.length))),
    people.node,
    h('section',{class:'lesson-plan'},h('div',{class:'row between'},planSummary,change),details,info));
  const dialog=modal(continuing?'Продолжить опрос':'Следующий урок',main,()=>confirm);
  dialog.classList.add('next-lesson');
  dialog.lastElementChild.prepend(status);
  const heading=dialog.querySelector('h2');
  heading.tabIndex=-1;
  heading.focus();
  update();
}
