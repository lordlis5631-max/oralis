let library;
export function xlsx() {
  if (globalThis.XLSX?.version==='0.20.3') return Promise.resolve(globalThis.XLSX);
  if (!library) library=new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src=new URL('../vendor/xlsx-0.20.3.js',import.meta.url);
    script.onload=()=>globalThis.XLSX?.version==='0.20.3' ? resolve(globalThis.XLSX) : reject(new Error('Версия модуля XLSX не совпала.'));
    script.onerror=()=>reject(new Error('Не удалось открыть локальный модуль XLSX.'));
    document.head.append(script);
  }).catch((error)=>{library=undefined;throw error;});
  return library;
}
export function readWorkbook(api,buffer) {
  const bytes=new Uint8Array(buffer);
  if (bytes[0]!==80 || bytes[1]!==75 || bytes[2]!==3 || bytes[3]!==4) throw new Error('Файл не является книгой XLSX.');
  let book;
  try {book=api.read(buffer,{type:'array',cellFormula:true,cellHTML:false,sheetRows:2002,bookVBA:false});}
  catch {throw new Error('Не удалось прочитать книгу XLSX. Проверьте файл.');}
  if (!book.SheetNames.length) throw new Error('В книге нет листов.');
  return book;
}
export function workbookRows(api,book,sheet) {
  const data=book.Sheets[sheet];
  if (!data?.['!ref']) return [];
  const range=api.utils.decode_range(data['!ref']);
  if (range.e.c-range.s.c>=100 || range.e.r-range.s.r>=2001) throw new Error('Лист слишком большой. Скопируйте нужные данные в отдельный лист.');
  return Array.from({length:range.e.r-range.s.r+1},(_,r)=>
    Array.from({length:range.e.c-range.s.c+1},(_,c)=>{
      const cell=data[api.utils.encode_cell({r:r+range.s.r,c:c+range.s.c})];
      return cell?.f!==undefined||cell?.F!==undefined ? '=ФОРМУЛА' : cell?.v??'';
    }));
}
export function writeWorkbook(api,sheets) {
  const book=api.utils.book_new();
  for (const [name,rows] of Object.entries(sheets)) api.utils.book_append_sheet(book,api.utils.aoa_to_sheet(rows),name);
  return api.write(book,{type:'array',bookType:'xlsx',compression:true});
}

