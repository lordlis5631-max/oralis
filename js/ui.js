export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key,value] of Object.entries(props)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2),value);
    else if (['checked','disabled','selected','value','hidden'].includes(key)) node[key] = value;
    else if (value !== null && value !== undefined) node.setAttribute(key,value);
  }
  node.append(...children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}
export const btn = (label, action, kind = '', props = {}) =>
  h('button',{type:'button',class:'button '+kind,onclick:action,...props},label);
export const link = (label,href,kind='') => h('a',{class:'button '+kind,href},label);
export const row = (...children) => h('div',{class:'row'},children);
export const card = (...children) => h('section',{class:'card'},children);
export const muted = (text) => h('p',{class:'muted'},text);
export const notice = (text,kind='warning') => h('p',{class:'notice '+kind,role:kind==='danger'?'alert':'status'},text);
export const heading = (title,context,...actions) => h('div',{class:'page-heading'},
  h('div',{},context && h('p',{class:'context'},context),h('h1',{},title)),row(actions));
export const field = (label,node) => h('label',{class:'field'},h('span',{},label),node);
export const input = (value = '',props = {}) => h('input',{value,...props});
export const select = (options, value, change, props={}) => h('select',{onchange:(e)=>change?.(e.target.value),...props},
  options.map(([key,label]) => h('option',{value:key,selected:key===value},label)));
export const check = (label,checked,change,props={}) => h('label',{class:'check'},
  h('input',{type:'checkbox',checked,onchange:(e)=>change(e.target.checked),...props}),label);
export const nav = [['index.html','Проверочные'],['classes.html','Классы'],['bank.html','Банк'],['keys.html','Ключи'],['history.html','История']];
export function logo(href='./index.html') {
  return h('a',{class:'logo',href},h('img',{src:'./oralis.svg',alt:'',width:32,height:32}),'Oralis');
}
export function frame(page,main,footer) {
  const links = () => nav.map(([href,label])=>h('a',{href:'./'+href,'aria-current':(page==='assessment.html'?'index.html':page)===href?'page':null},label));
  return [h('header',{class:'topbar'},h('div',{class:'top-inner'},logo(),
    h('nav',{class:'desktop-nav','aria-label':'Разделы'},links()),
    h('details',{class:'mobile-nav'},h('summary',{},'Разделы'),h('nav',{},links())))),
    h('main',{class:'container',id:'main'},main),footer];
}
export function modal(title,content,actions,dismiss='Отмена') {
  const previous = document.activeElement;
  const dialog = h('dialog',{'aria-label':title},h('h2',{},title),content);
  const close = () => dialog.close();
  dialog.append(row(btn(dismiss,close),actions(close,dialog)));
  dialog.addEventListener('keydown',(event)=>{
    if(event.key==='Escape') {event.preventDefault();close();}
  });
  dialog.addEventListener('close',()=>{dialog.remove();if(!document.querySelector('dialog[open]'))previous?.focus();},{once:true});
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}
export const formatDate = (d) => d ? d.split('-').reverse().join('.') : '';
export const today = () => new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10);
export const labels = {
  calling:'Вызов ученика',stopped:'Остановка',today:'Не сегодня',unasked:'Не опрошен',
  draft:'Готова к началу',active:'Идёт проверочная',paused:'Пауза',unfinished:'Незавершённая',
  completed:'Завершена',cancelled:'Отменена',waiting:'Ожидает',answering:'Отвечает',deferred:'Отложен',
  graded:'Оценён',absent:'Отсутствовал',left_ungraded:'Ушёл без оценки',correction:'Исправление',
  replaced:'Заменён',interrupted:'Прерван',graded_attempt:'Оценён',annulled_attempt:'Аннулирована',
  annulled:'Ответ аннулирован',ungraded:'Без результата'
};
