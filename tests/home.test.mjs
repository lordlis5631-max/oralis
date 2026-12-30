import test from 'node:test';
import assert from 'node:assert/strict';
import {homeClasses,homeProgress,setupSource} from '../js/home.js';

const roster=(id,name,active=true,archived=false)=>({id,name,archived,students:[{active}]});
const classes=[roster('a','7А',false),roster('b','10А'),roster('c','8Б'),roster('d','8Б',true,true)];
const work=(classId,state,t)=>({id:String(t),state,classId,updatedAt:t,createdAt:t,classSnapshot:{name:'Снимок '+classId}});
const eq=assert.deepEqual;

test('CL01 Пустые классы, числовая сортировка, старый выбор и стабильный ID',()=>{
  const data={classes,sessions:[]};
  eq(homeClasses(data).choices.map(g=>g.id),['a','c','b']);
  eq(homeClasses(data,'d').selected.id,'c');
  eq(homeClasses(data,'a').selected.id,'a');
  eq(homeClasses({classes:[],sessions:[]}).selected,undefined);
});

test('CL02 Снимки, архив, одноимённые классы, несколько очередей и приоритет живого ответа',()=>{
  const sessions=[work('d','unfinished',2),work('c','unfinished',3),work('e','unfinished',4),
    work('a','cancelled',8),work('c','unfinished',5),work('c','completed',6)];
  const data={classes,sessions},copy=structuredClone(data);
  const {selected,choices}=homeClasses(data,'missing');
  eq(selected.pending.map(s=>s.id),['5','3']);
  eq(selected.last.id,'6');
  eq(choices.find(g=>g.id==='a').last,undefined);
  eq(new Set(choices.map(g=>g.label)).size,5);
  assert.match(choices.find(g=>g.id==='d').label,/Архив/);
  assert.match(choices.find(g=>g.id==='e').label,/Снимок/);
  eq(homeClasses(data,'b').selected.id,'b');
  eq(data,copy);
  for(const state of ['draft','paused','calling','stopped','active']){
    const {selected,active}=homeClasses({classes,sessions:[...sessions,work('d',state,1)]},'c');
    eq(selected.id,'d');eq(selected.pending[0],active);eq(active.state,state);
  }
});

test('CL03 Опрошены только по действующим ответам, очередь и исключения — независимо',()=>{
  eq(homeProgress({attendance:{a:'absent',b:'today',c:'left_ungraded',d:'graded',e:'waiting',f:'deferred'},
    queue:['e','f'],results:[{supersededAt:15},{supersededAt:null}]}),{present:5,done:1,today:1,left:1,waiting:2});
});

test('CL04 Новая или повтор конкретного класса. Устаревшую и чужую ссылку не подменяем',()=>{
  const sessions=[work('c','completed',3),work('c','cancelled',4),work('b','unfinished',5)];
  const select=(id,repeat=null)=>setupSource(classes,sessions,id,repeat,'b');
  eq(select(null).roster.id,'b');
  eq(select('c').roster.id,'c');
  eq(select('c','3').source,sessions[0]);
  for(const pair of [['missing'],['d'],['c','4'],['b','3'],['c','99'],[null,'3'],['b','5']]) assert.ok(select(...pair).error);
});
