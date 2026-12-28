import {h,btn,field,input,row} from './ui.js';

function choices(label,items,change,custom) {
  let value;
  const buttons=items.map(([key,name])=>btn(name,()=>{
    select(key);
    if (key==='custom') custom.focus();
    change();
  }));
  const numeric=custom&&field(label==='Объём'?'Число учеников':'Минуты',custom);
  custom?.addEventListener('input',change);
  const node=h('fieldset',{class:'choice-field lesson-choices'},h('legend',{},label),row(buttons),numeric);
  function select(next) {
    value=items.some(([key])=>key===next)?next:'custom';
    if (numeric) {
      numeric.hidden=value!=='custom';
      if (value==='custom'&&next!=='custom') custom.value=next;
    }
    buttons.forEach((b,i)=>b.setAttribute('aria-pressed',String(items[i][0]===value)));
  }
  select(items[0][0]);
  return {node,select,get value(){return value==='custom'?custom.valueAsNumber:value;}};
}
export function planControls(change,extension=false) {
  const mode=!extension&&choices('Выдача',[['call','Сначала вызвать'],['auto','Сразу открыть билет']],change);
  const count=input('1',{type:'number',min:1,step:1,id:'plan-target'});
  const limit=input('5',{type:'number',min:1,max:120,step:1,id:'plan-minutes'});
  const target=choices('Объём',[[null,'Весь класс'],...(extension?[[1,'Ещё один']]:[]),
    [5,'5 учеников'],[6,'6 учеников'],['custom','Другое число']],change,count);
  const minutes=choices('Время на опрос',[[null,'Без лимита'],[5,'5 мин'],[7,'7 мин'],[10,'10 мин'],['custom','Другое время']],change,limit);
  return {
    node:h('div',{class:'plan-controls'},mode&&mode.node,target.node,minutes.node),
    get value(){return {target:target.value,minutes:minutes.value,...(mode?{delivery:mode.value}:{})};},
    set(settings) {
      if (mode) mode.select(settings.delivery??'auto');
      target.select(settings.target??null);
      minutes.select(settings.minutes??null);
    },
    capacity(n){count.max=n;}
  };
}
