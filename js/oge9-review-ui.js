import {h,btn,modal,formatDate} from './ui.js';
import {emptyMarks,skills,scoreMarks} from './oge9-review.js';

export function editReview(row,{ticket,review,pending},submit) {
  const marks=review?structuredClone(review.marks):emptyMarks();
  const toggles=[];
  const summary=h('p',{class:'review-summary small numeric','aria-live':'polite'});
  const message=h('div',{'aria-live':'assertive'});
  const reset=btn('Сбросить',()=>fill(null),'quiet');
  const all=btn('Всё верно',()=>fill(1),'quiet');
  const save=btn('Сохранить',()=>submit(marks,()=>dialog.close(),message),'primary');
  function draw() {
    for (const {button,i,j,value} of toggles) button.setAttribute('aria-pressed',marks[i][j]===value);
    const {checked,points,grade}=scoreMarks(marks);
    const removing=!checked&&!!review;
    reset.disabled=!checked;
    all.disabled=points===6;
    const unchanged=review&&marks.every((pair,i)=>pair.every((n,j)=>n===review.marks[i][j]));
    save.disabled=review?unchanged&&!pending:!checked;
    save.className='button '+(removing?'danger':'primary');
    save.textContent=removing?'Удалить разбор':pending?'Подтвердить':'Сохранить';
    summary.textContent=removing?'Разбор будет удалён. Отметка сохранится.':
      grade?'Баллы — '+points+' из 6 · По шкале — '+grade+' · В ведомости — '+row.result.grade:
        'Проверено '+checked+' из 6 · В ведомости — '+row.result.grade;
  }
  function fill(value) {
    for (const pair of marks) pair.fill(value);
    draw();
  }
  function cell(item,i,j) {
    const label=(i+1)+'. '+item.prompt+' · '+skills[j];
    return h('div',{class:'review-pair',role:'group','aria-label':label},[1,0].map(value=>{
      const title=value?'Верно':'Ошибка';
      const button=btn(value?'✓':'×',()=>{
        marks[i][j]=marks[i][j]===value?null:value;
        draw();
      },'review-choice',{'aria-label':label+' · '+title,title,'data-value':value});
      toggles.push({button,i,j,value});
      return button;
    }));
  }
  const grid=h('div',{class:'review-grid'},
    h('span',{class:'review-heading muted small'},'Словосочетание'),
    ['Исходная связь','Преобразование'].map(label=>h('span',{class:'muted small'},label)),
    ticket.blocks[0].items.map((item,i)=>[
      h('div',{class:'review-prompt'},(i+1)+'. '+item.prompt,h('span',{class:'muted small'},' → '+item.request)),
      cell(item,i,0),cell(item,i,1)]));
  draw();
  const content=h('div',{class:'review-body'},
    h('p',{class:'small'},h('strong',{},row.name),' · Билет '+ticket.number),
    pending&&h('p',{class:'small muted'},'Отметку исправили. Сверьте разбор, чтобы он снова учитывался в карточке.'),
    h('p',{class:'small muted'},'✓ Верно · × Ошибка · Повторное нажатие снимает выбор. Пустые ячейки не учитываются.'),
    grid,h('div',{class:'row between'},all,reset),summary,message);
  const dialog=modal('Разбор ответа · ОГЭ № 9',content,(_,d)=>{
    d.classList.add('review-dialog');
    return save;
  });
}

const fraction=r=>r.correct+'/'+r.total;
const when=day=>day?formatDate(day):'Дата неизвестна';
const link=r=>h('a',{href:'./history.html?id='+encodeURIComponent(r.work)},when(r.day)+' · Билет '+r.ticket);

function skillLine({name,correct,total,works}) {
  if (!total) return h('p',{class:'skill-empty'},name,h('span',{class:'muted'},'Нет наблюдений'));
  const recent=works.slice(0,3).reverse().map(fraction).join(' → ');
  return h('details',{class:'skill-line'},
    h('summary',{},h('strong',{},name),
      h('span',{class:'skill-value'},correct+' из '+total+' · '+Math.round(100*correct/total)+'%'),
      h('span',{class:'skill-detail muted'},(works.length===1?'Один опрос':'Опросов — '+works.length)+
        ' · '+when(works[0].day),works.length>1&&h('span',{class:'skill-recent'},'Последние '+recent))),
    h('ul',{},works.map(r=>h('li',{},link(r),' · Верно '+r.correct+' из '+r.total))));
}

export function skillPanel({skills:stats,count}) {
  if (!stats) return null;
  const {items,pending}=stats;
  return h('details',{class:'student-skills small numeric'},
    h('summary',{},'По навыкам · Разобрано '+stats.count+' из '+count+
      (pending.length?' · Сверить '+pending.length:'')),
    h('p',{class:'muted'},'Доля верных действий среди проверенных примеров. Раскройте навык, чтобы увидеть работы.'),
    items.map(skillLine),
    pending.length>0&&h('div',{class:'skill-pending'},'После исправления оценки нужно сверить разбор в ведомости.',
      pending.map(r=>link(r))));
}
