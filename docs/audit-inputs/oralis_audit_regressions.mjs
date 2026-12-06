// Run from project root: node /path/to/oralis_audit_regressions.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync as file} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
const mod=(name)=>import(pathToFileURL(resolve('js',name)).href);
const {adaptBank}=await mod('bank.js');
const {createSession,transition}=await mod('session.js');
const {backup,parseBackup}=await mod('results.js');
const bytes=file('data/prichastie_7_bank_120_v2.json');
const original=adaptBank(JSON.parse(file('data/catalog.json'))[0],JSON.parse(bytes));
const hash=createHash('sha256').update(bytes).digest('hex');
const bank={...original,hash,key:original.id+'@'+original.version+'#'+hash};
const roster={id:'audit-class',name:'7А',students:[1,2].map(n=>({id:'s'+n,fullName:'Тест '+n,displayName:'',active:true})),revision:0,archived:false,updatedAt:1};
const cfg={present:['s1','s2'],title:'Причастие',date:'2026-12-07',topics:['Причастие'],settings:{reading:10,answer:80,nameMode:'short',planned:70}};
const create=(b=bank)=>createSession(roster,b,cfg,()=>0.99999,0);
const run=(s,type,opts={},b=bank)=>transition(s,{type,...opts},b,{now:s.updatedAt+1000,elapsed:1000,rng:()=>0});
const pack=(s,b=bank)=>backup({classes:[roster],sessions:[s],banks:[b]});
const active=()=>run(run(create(),'begin'),'grade',{grade:5});
test('AUD-01: own backup roundtrip after exhaustion between students',()=>{
 const small={...bank,tickets:bank.tickets.slice(0,2)};
 let s=run(create(small),'begin',{},small);s=run(s,'replace',{reason:'interference'},small);s=run(s,'grade',{grade:5},small);s=run(s,'unfinished',{},small);
 assert.equal(s.blocked,true);assert.equal(s.queue.length,1);
 assert.doesNotThrow(()=>parseBackup(JSON.stringify(pack(s,small))));
});
test('AUD-02a: completed cannot contain answering attempt',()=>{
 const x=pack(active());x.sessions[0].state='completed';x.sessions[0].endedAt=3000;
 assert.throws(()=>parseBackup(JSON.stringify(x)));
});
test('AUD-02b: active cannot have no current attempt',()=>{
 const x=pack(active());const s=x.sessions[0];const a=s.attempts.at(-1);
 Object.assign(a,{status:'interrupted',endedAt:3000,readingMs:0,answerMs:0,pausedMs:0,remainingMs:10000});
 s.attendance[s.currentStudentId]='waiting';s.queue.push(s.currentStudentId);s.currentStudentId=null;s.currentAttemptId=null;
 assert.throws(()=>parseBackup(JSON.stringify(x)));
});
test('AUD-03: altered bank answer cannot masquerade as original snapshot',()=>{
 const x=structuredClone(pack(active()));x.banks[0].tickets[0].blocks[0].items[0].answer='Заменённый ключ';
 assert.throws(()=>parseBackup(JSON.stringify(x)));
});
test('AUD-05: auto finish after final ungraded pupil leaves',()=>{
 let s=run(active(),'pause',{reason:'audit'});s=run(s,'leave',{studentId:s.currentStudentId});
 assert.equal(s.results.length,1);assert.equal(s.queue.length,0);assert.equal(s.currentStudentId,null);assert.equal(s.state,'completed');
});
