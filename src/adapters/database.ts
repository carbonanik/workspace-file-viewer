import type {Adapter,Preview,ParseContext} from '../core/types';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
const initSqlJs = require('./sql-wasm.js') as typeof import('sql.js');
let engine:Promise<Awaited<ReturnType<typeof initSqlJs>>>|undefined;
function sqlEngine(){return engine??=initSqlJs({wasmBinary:new Uint8Array(readFileSync(join(__dirname,'sql-wasm.wasm'))).buffer});}
export const databaseAdapter:Adapter={extensions:['.sqlite','.sqlite3','.db'],async parse(data,name,ctx){
 if(Buffer.from(data.slice(0,16)).toString('utf8')!=='SQLite format 3\0')throw new Error('This .db file is not a SQLite database.');
 const SQL=await sqlEngine();const db=new SQL.Database(data);
 try{
  const found=db.exec("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
  const names=(found[0]?.values??[]).map(r=>String(r[0]));
  const tables=[];
  for(const table of names.slice(0,30)){
   const safe='"'+table.replace(/"/g,'""')+'"';
   const result=db.exec(`SELECT * FROM ${safe} LIMIT ${Math.floor(ctx.maxRows)}`)[0];
   const count=db.exec(`SELECT COUNT(*) FROM ${safe}`)[0]?.values[0]?.[0];
   tables.push({name:table,columns:result?.columns??[],rows:(result?.values??[]).map(row=>row.map(v=>v instanceof Uint8Array?`[BLOB ${v.byteLength} bytes]`:String(v??''))),totalRows:Number(count??0),truncated:Number(count??0)>ctx.maxRows});
  }
  return {kind:'database',title:name,format:'SQLite',tables,notice:'Database is loaded in memory and queried read-only. Preview is limited to the first 30 tables.'};
 }finally{db.close();}
}};
