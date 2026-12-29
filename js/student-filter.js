import {h,input,select,field} from './ui.js';
import {studentMatch} from './student-names.js';

export const attendanceGroups=[['all','Все'],['waiting','В очереди'],['absent','Отсутствуют'],['today','Не сегодня']];
export const menuGroups=[...attendanceGroups,['graded','Ответили'],['left_ungraded','Ушли']];

// Строки остаются привязаны к исходным ученикам, фильтр не меняет данные.
export function studentFilter({groups,status,change,state={}}={}) {
  const search=input(state.query??'',{type:'search',placeholder:'Имя или №',
    'aria-label':'Найти ученика по имени или номеру',autocomplete:'off',spellcheck:'false',oninput:apply});
  const picker=groups&&select(groups,state.group??'all',apply,{'aria-label':'Статус ученика'});
  const empty=h('p',{class:'small muted',role:'status',hidden:true},'Совпадений нет. Измените условия поиска.');
  const node=h('div',{class:'student-filter',hidden:true},
    field('Поиск ученика',search),picker&&field('Статус',picker),empty);
  let entries=[];
  function refresh() {
    const match=studentMatch(search.value);
    const group=picker?.value??'all';
    const counts=new Map();
    let shown=0,found=0;
    for (const [student,element] of entries) {
      const value=status?.(student.id);
      const matches=match(student);
      if (matches) {
        found++;
        counts.set(value,(counts.get(value)??0)+1);
      }
      element.hidden=!matches||group!=='all'&&group!==value;
      if (!element.hidden) shown++;
    }
    if (picker) groups.forEach(([key,label],i)=>{
      const n=key==='all'?found:counts.get(key)??0;
      picker.options[i].textContent=label+' · '+n;
    });
    empty.hidden=shown!==0;
    change?.(group!=='all'||!!search.value.trim());
  }
  function apply() {
    state.query=search.value;
    state.group=picker?.value;
    refresh();
    const scroller=entries[0]?.[1].closest('.list,.table-scroll');
    if (scroller) scroller.scrollTop=0;
  }
  function bind(students,rows) {
    entries=students.map((p,i)=>[p,rows[i]]);
    node.hidden=!entries.length;
    refresh();
  }
  function reset() {
    search.value=state.query='';
    if (picker) picker.value=state.group='all';
  }
  return {node,bind,reset,refresh};
}
