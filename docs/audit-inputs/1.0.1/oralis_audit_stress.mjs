import {readFileSync as file} from 'node:fs';
import {adaptBank,sealBank} from '../js/bank.js';
import {createSession,transition,currentAttempt,currentResult} from '../js/session.js';
import {checkSession} from '../js/session-validation.js';
const original=adaptBank(JSON.parse(file('data/catalog.json'))[0],JSON.parse(file('data/prichastie_7_bank_120_v2.json')));
const hash='b'.repeat(64),id='test'; const bank=await sealBank({...original,id,hash,key:id+'@'+original.version+'#'+hash,tickets:original.tickets.slice(0,5)});
const roster={id:'audit-class',name:'7А',students:[1,2,3].map(n=>({id:'s'+n,fullName:'Тест '+n,displayName:'',active:true})),revision:0,archived:false,updatedAt:1};
const cfg={present:['s1','s2'],title:'Причастие',date:'2026-12-07',topics:['Причастие'],settings:{reading:10,answer:80,nameMode:'short',planned:70}};
let seed=123456;const rng=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;};
let count=0;const issues=new Map();
for(let i=0;i<3000;i++){
 let s=createSession(roster,bank,cfg,rng,0),path=[];
 for(let j=0;j<70;j++){
 const commands=[{type:'begin'},{type:'pause',reason:'test'},{type:'recover'},{type:'grade',grade:4},{type:'replace',reason:'technical',fromPause:true},{type:'withdrawReplacement',confirmed:true},{type:'defer'},{type:'extra',seconds:10,reason:'test'},{type:'undo'},{type:'retryAnswer'},{type:'unfinished'},{type:'completed'},{type:'cancelled'},...roster.students.flatMap(p=>['order','arrive','leave','correct'].map(type=>({type,studentId:p.id,grade:5,reason:'test'})))];
 const c=commands[Math.floor(rng()*commands.length)];let n;try{n=transition(s,c,bank,{now:s.updatedAt+1000,elapsed:1000,rng});}catch{continue;}if(n===s)continue;
 path.push(c);count++;try{checkSession(n,bank);}catch(e){if(!issues.has(e.message))issues.set(e.message,{path,state:n.state,blocked:n.blocked,current:n.currentStudentId,queue:n.queue});break;}s=n;
 }
}
console.log(count,JSON.stringify([...issues],null,2));
