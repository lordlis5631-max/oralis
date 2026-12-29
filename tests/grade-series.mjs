// Полная сверка коротких серий. Независимая проверка через сортировку и
// перечисление всех пар последних отметок, при которых полезно повторение.
import assert from 'node:assert/strict';
import {studentSummary} from '../js/student-history.js';

let total=0;
for(let length=1;length<=7;length++) {
  for(let code=0;code<4**length;code++) {
    const grades=Array.from({length},(_,i)=>2+(code>>2*i&3));
    const recent=grades.slice(-5);
    const sorted=[...recent].sort();
    const trend=length<3?'few':sorted[0]===sorted.at(-1)?'steady':
      sorted.join()===recent.join()?'up':sorted.reverse().join()===recent.join()?'down':'mixed';
    const rows=grades.map(grade=>({bankId:'topic',day:'2024-02-29',grade})).reverse();
    const [g]=studentSummary(rows,{},'2024-03-01').topics;
    assert.deepEqual(g.recent,recent);
    assert.equal(g.trend,trend);
    assert.equal(g.age,1);
    assert.equal(g.review,length>=3&&['22','23','32','33','42','52','53'].includes(recent.slice(-2).join('')));
    assert.equal(g.mean,grades.reduce((a,b)=>a+b)/length);
    total++;
  }
}
assert.equal(total,21844);
console.log('PASS M01–M03: '+total+' серий из 1–7 оценок. Совпали среднее, последние оценки, динамика, давность и подсказка.');
