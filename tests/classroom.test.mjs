import test from 'node:test';
import assert from 'node:assert/strict';
import {studentMatch,numberStudents} from '../js/student-names.js';

const people=numberStudents([
  {id:'a',number:17,fullName:'Фёдоров  Артём',displayName:'Ученик А'},
  {id:'b',number:7,fullName:'Федоров Антон',displayName:'Другой'},
  {id:'c',number:1,fullName:'Фёдоров  Артём',displayName:''},
  {id:'d',fullName:'Имя-Дефис Тест',displayName:'И. Т.'}
]);
const find=query=>people.filter(studentMatch(query)).map(p=>p.id);
test('U01: ФИ, фрагменты, краткие имена, пробелы, ё, тёзки и обычный текст',()=>{
  assert.deepEqual(find('  фЕдОр '),['a','b','c']);
  assert.deepEqual(find(' АрТем   ФЁД '),['a','c']);
  assert.deepEqual(find('УчеНИК а'),['a']);
  assert.deepEqual(find('и. Т.'),['d']);
  assert.deepEqual(find('.*'),[]);
  assert.deepEqual(find('['),[]);
  assert.deepEqual(find(' '),['a','b','c','d']);
});
test('U02: точные номера при смене порядка, пропусках и старых данных',()=>{
  for(const query of ['17','№ 17','017',' №017 '])assert.deepEqual(find(query),['a']);
  assert.deepEqual(find('1'),['c']);
  assert.deepEqual(find('7'),['b']);
  assert.deepEqual(find('18'),['d']);
  assert.deepEqual(find('0'),[]);
  assert.deepEqual(find('2'),[]);
  assert.equal([...people].reverse().find(studentMatch('№17')).id,'a');
});
