export function numberStudents(students) {
  let next=students.reduce((max,student)=>Math.max(max,student.number??0),0);
  return students.map((student)=>student.number===undefined?{...student,number:++next}:student);
}

const numberLabel=(student)=>'Ученик № '+student.number;
const shortName=(student)=>student.displayName?.trim()||numberLabel(student);
const nameKey=(name)=>name.normalize('NFC').trim().replace(/\s+/gu,' ').toLocaleLowerCase('ru');

export function studentLabels(students,mode='full',{includeShortMatches=false}={}) {
  const numbered=numberStudents(students);
  const names=numbered.map(mode==='short'?shortName:(student)=>student.fullName);
  const counts=(values)=>{
    const tally=new Map();
    for (const name of values) {
      const key=nameKey(name);
      tally.set(key,(tally.get(key)??0)+1);
    }
    return tally;
  };
  const shared=counts(names);
  const short=includeShortMatches?counts(numbered.map(shortName)):new Map();
  return new Map(numbered.map((student,index)=>{
    const name=names[index];
    const ambiguous=shared.get(nameKey(name))>1||short.get(nameKey(shortName(student)))>1;
    return [student.id,mode==='number'?numberLabel(student):
      name+(ambiguous?' · № '+student.number:'')];
  }));
}

// Номер в списке стабилен даже после сортировки и архивации одноклассников.
const searchKey=value=>nameKey(value).replaceAll('ё','е');
export function studentMatch(query) {
  const text=searchKey(query);
  if (!text) return ()=>true;
  const numeric=/^(?:№\s*)?(\d+)$/.exec(text);
  if (numeric) return student=>student.number===Number(numeric[1]);
  const words=text.split(' ');
  return student=>{
    const name=searchKey(student.fullName+' '+(student.displayName??''));
    return words.every(word=>name.includes(word));
  };
}
