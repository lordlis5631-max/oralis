import {h,btn,link,row,card,heading,field,select,notice,muted,formatDate,labels,today} from './ui.js';
import {localGet,localSet} from './storage.js';
import {isLive} from './session.js';
import {deliveryText,lessonPlan} from './lesson.js';
import {daySummary} from './journal.js';
import {backupReminder} from './backup-ui.js';
import {pupils} from './plan-ui.js';
import {homeClasses,homeProgress} from './home.js';

function dashboardDay(db,data) {
  const {works,classes,total,done,earlier}=daySummary(data.sessions,today(),data.since);
  const reminder=backupReminder(db,data);
  if (!total&&!earlier) return reminder;
  const plural=new Intl.PluralRules('ru');
  const count=(n,one,few,many)=>n+' '+({one,few,many})[plural.select(n)];
  const href='./history.html?journal=';
  const details=[count(works,'проверочная','проверочные','проверочных'),
    count(total,'оценка','оценки','оценок'),count(classes,'класс','класса','классов')];
  return h('section',{class:'card day-summary','aria-label':'Для журнала'},
    total>0&&h('div',{},h('h2',{},'Сегодня · Все классы'),
      h('p',{class:'small muted'},details.join(' · '),h('span',{class:'home-transferred'},'В журнале '+done+' из '+total))),
    h('div',{class:'day-links'},
      total>0&&link(total>done?'Перенести ещё '+(total-done)+' →':'Все оценки перенесены ✓',
        href+(total>done?'pending':'1'),'quiet'),
      earlier>0&&link('За прошлые дни осталось '+earlier+' →',href+'earlier','quiet')),reminder);
}

const when=date=>date===today()?'Сегодня':formatDate(date);
const sheet=s=>'./history.html?id='+encodeURIComponent(s.id);
const resume=s=>'./assessment.html?id='+encodeURIComponent(s.id);
const setup=g=>'./assessment.html?class='+encodeURIComponent(g.id);
const subject=(s,banks)=>banks.get(s.bankKey)?.subject??'';

// Не разрываем номер главы и диапазон при переносе названия на телефоне.
const title=s=>s.title.replace(/(Глав[аы]) ([IVX]+)–([IVX]+)/gu,'$1\u00a0$2\u2060–\u2060$3');

function workCard(s,g,banks,active) {
  const {done,present,waiting,today:held,left}=homeProgress(s);
  const status=['В очереди '+waiting,held&&'Не сегодня '+held,left&&'Ушли без оценки '+left].filter(Boolean);
  const blocked=active&&active.id!==s.id;
  const cardNode=card(
    h('div',{class:'home-meta small muted'},
      h('span',{},labels[s.state]+' · '+when(s.date)),
      h('span',{},[subject(s,banks),'v'+s.bankVersion].filter(Boolean).join(' · '))),
    h('h2',{},g.label+' · '+title(s)),
    s.correction&&notice('Нужно закончить исправление отметки.'),
    h('div',{class:'home-bottom'},
      h('div',{class:'home-progress numeric'},
        h('strong',{},'Опрошено '+done+' из '+present),
        present>0&&h('progress',{max:present,value:done,'aria-label':'Опрошено в проверочной'}),
        h('span',{class:'small muted'},status.join(' · '))),
      blocked?link('Ведомость',sheet(s),'quiet'):link('Продолжить',resume(s),isLive(s)||g.pending[0]===s?'primary':'')));
  cardNode.classList.add('home-work');
  cardNode.dataset.work=s.id;
  return cardNode;
}

function lastCard(g,banks) {
  const s=g.last;
  const plan=lessonPlan(s)??s.settings;
  const details=[deliveryText(s),plan.target?plan.target+' '+pupils(plan.target):'Весь класс',
    plan.minutes?plan.minutes+' мин':'Без лимита'];
  const c=card(h('div',{class:'home-meta small muted'},
      h('span',{},'Последняя проверочная · '+when(s.date)),
      h('span',{},[subject(s,banks),'v'+s.bankVersion].filter(Boolean).join(' · '))),
    h('h2',{},g.label+' · '+title(s)),
    h('div',{class:'home-bottom'},h('span',{class:'small muted'},details.join(' · ')),
      link('Повторить настройки',setup(g)+'&repeat='+encodeURIComponent(s.id))));
  c.classList.add('home-work');
  return c;
}

function picker(choices,selected,choose) {
  if (choices.length>8) {
    return field('Класс',select(choices.map(g=>[g.id,g.label+(g.pending.length?' · Есть проверочная':'')]),
      selected.id,id=>choose(choices.find(g=>g.id===id)),{id:'home-class'}));
  }
  const group=h('div',{class:'home-classes',role:'group','aria-label':'Класс'});
  for (const g of choices) {
    const control=btn(g.label,()=>{
      for (const b of group.children) b.setAttribute('aria-pressed',String(b===control));
      choose(g);
    },'',{'aria-pressed':g===selected,'data-home-class':g.id});
    if (g.pending.length) {
      control.dataset.pending=g.pending.length;
      control.title='Можно продолжить · '+g.pending.length;
      control.setAttribute('aria-label',g.label+' · '+control.title);
    }
    group.append(control);
  }
  return group;
}

function classPanel(data,banks) {
  const {choices,selected,active}=homeClasses(data,localGet('class'));
  const head=heading('Проверочные','Система устного контроля знаний');
  const actions=head.lastElementChild;
  const body=h('div',{class:'home-current','aria-live':'polite'});
  function draw(g) {
    actions.replaceChildren();
    body.replaceChildren();
    if (!g) {
      body.append(card(h('h2',{},'Нет открытых классов'),muted('Создайте класс или верните его из архива.'),
        row(link('К спискам классов','./classes.html','primary'))));
      return;
    }
    const editable=g.roster&&!g.roster.archived;
    if (!active&&editable) {
      const add=link('Новая проверочная',setup(g),g.pending.length||!g.size?'home-new':'home-new primary');
      add.prepend(h('span',{'aria-hidden':'true',class:'home-add'}));
      actions.append(add);
    }
    if (active&&active.classId!==g.id) {
      body.append(h('div',{class:'notice home-blocked'},h('span',{},'Сначала продолжите или сохраните опрос · ',
        h('strong',{},active.classSnapshot.name+' · '+active.title)),link('Продолжить',resume(active),'primary')));
    }
    if (g.pending.length) {
      for (const s of g.pending) body.append(workCard(s,g,banks,active));
    } else if (!g.size) {
      body.append(card(h('h2',{},g.label+' · Список пуст'),muted('Импортируйте список или добавьте учеников вручную.'),
        row(link('К списку класса','./classes.html?class='+encodeURIComponent(g.id),active?'':'primary'))));
    } else if (!active&&g.last) {
      body.append(lastCard(g,banks));
    } else if (!active) {
      body.append(card(h('h2',{},g.label+' · '+g.size+' '+pupils(g.size)),
        muted('Для первого опроса выберите банк билетов и отметьте присутствующих.')));
    }
  }
  const switcher=choices.length?picker(choices,selected,g=>{localSet('class',g.id);draw(g);}):null;
  draw(selected);
  return {head,switcher,body};
}

function recentWorks(sessions) {
  const list=sessions.filter(s=>s.state==='completed'||s.state==='cancelled')
    .sort((a,b)=>b.updatedAt-a.updatedAt).slice(0,5);
  if (!list.length) return null;
  return h('details',{class:'home-recent'},
    h('summary',{},'Последние проверочные'),
    list.map(s=>{
      const {done,present}=homeProgress(s);
      return h('article',{class:'home-item'},h('div',{},h('h3',{},s.classSnapshot.name+' · '+title(s)),
        h('p',{class:'muted small'},when(s.date),' · ',s.state==='cancelled'?labels[s.state]:'Опрошено '+done+' из '+present)),
        link('Ведомость',sheet(s),'quiet'));
    }),link('Вся история','./history.html','quiet'));
}

export function dashboard(db,data) {
  const banks=new Map(data.banks.map(b=>[b.key,b]));
  const {head,switcher,body}=classPanel(data,banks);
  const welcome=localGet('welcome')!=='seen'&&h('div',{class:'home-welcome'},
    notice('Списки и оценки остаются в текущем профиле браузера. Сделайте резервную копию перед очисткой данных сайта.'),
    btn('Понятно',()=>{localSet('welcome','seen');welcome.remove();},'quiet'));
  return h('div',{class:'home'},head,welcome,switcher,body,dashboardDay(db,data),recentWorks(data.sessions));
}
