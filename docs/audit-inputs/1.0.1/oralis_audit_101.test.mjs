// Copy to oralis/tests/ and run node --test tests/oralis_audit_101.test.mjs.
// Expected on 1.0.1: two failures exposing incomplete event journal validation.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync as file} from 'node:fs';
import {adaptBank,sealBank} from '../js/bank.js';
import {createSession,transition} from '../js/session.js';
import {backup,parseBackup} from '../js/results.js';
const original=adaptBank(JSON.parse(file(new URL('../data/catalog.json',import.meta.url)))[0],JSON.parse(file(new URL('../data/prichastie_7_bank_120_v2.json',import.meta.url))));
const id='audit-101',hash='b'.repeat(64);
const bank=await sealBank({...original,id,hash,key:id+'@'+original.version+'#'+hash,tickets:original.tickets.slice(0,5)});
const roster={id:'audit-class',name:'7А',students:[1,2].map(n=>({id:'s'+n,fullName:'Тестовый Ученик'+n,displayName:'',active:true})),revision:0,archived:false,updatedAt:1};
const cfg={present:['s1','s2'],title:'Причастие',date:'2026-12-07',topics:['Причастие'],settings:{reading:10,answer:80,nameMode:'number',planned:70}};
async function fixture(){
 let s=createSession(roster,bank,cfg,()=>.99,0);
 s=transition(s,{type:'begin'},bank,{now:1,rng:()=>0});
 s=transition(s,{type:'grade',grade:5},bank,{now:1001,elapsed:1000,rng:()=>0});
 const copy=await backup({classes:[roster],sessions:[s],banks:[bank]});
 await parseBackup(JSON.stringify(copy));
 return copy;
}
for(const type of ['grade','issue']) test('AUD-07: reject a backup missing '+type+' events',async()=>{
 const copy=await fixture();
 copy.sessions[0].events=copy.sessions[0].events.filter(e=>e.type!==type);
 await assert.rejects(parseBackup(JSON.stringify(copy)),/Копия/);
});
