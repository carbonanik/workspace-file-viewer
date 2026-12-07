import {Database} from 'node-sqlite3-wasm';
import {open,rename,rm} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {quoteIdentifier as ident,queryParts,validateQuery} from '../core/sqlite';
import type {SqliteTable,SqlitePage,SqliteCell,SqliteQuery} from '../core/sqlite';

export class SqliteDatabase {
 readonly connection:Database;
 readonly tables:SqliteTable[];
 constructor(path:string){
  this.connection=new Database(path,{readOnly:true});
  try{
   this.connection.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA cache_size=-4096; PRAGMA temp_store=FILE;');
   const names=this.connection.all("SELECT name FROM sqlite_schema WHERE type='table' AND substr(name,1,7)<>'sqlite_' ORDER BY name COLLATE NOCASE");
   this.tables=names.map(row=>{
    const name=String(row.name);
    try{
     const foreign=this.connection.all(`PRAGMA foreign_key_list(${ident(name)})`);
     const columns=this.connection.all(`PRAGMA table_xinfo(${ident(name)})`).filter(c=>Number(c.hidden)!==1).map(c=>({name:String(c.name),type:String(c.type||'ANY'),primary:Number(c.pk)>0,foreign:foreign.filter(f=>f.from===c.name).map(f=>`${f.table}.${f.to??'(primary key)'}`).join(', ')||undefined}));
     return {name,columns};
    }catch(e){return {name,columns:[],error:String(e)};}
   });
  }catch(e){this.connection.close();throw e;}
 }
 close(){this.connection.close();}
 count(table:string):number {return Number(this.connection.get(`SELECT count(*) AS n FROM ${ident(table)}`)?.n??0);}
 private parts(input:unknown){const query=validateQuery(input,this.tables);const columns=this.tables.find(t=>t.name===query.table)!.columns;if(!columns.length)throw new Error('This table cannot be read by the bundled SQLite engine.');return {query,columns,...queryParts(query,columns)};}
 private cells(q:SqliteQuery,limit:number,offset:number,maxLength=4096,onlyColumn?:number):SqliteCell[][] {
  const parts=this.parts(q);const {where,order,values}=parts;const columns=onlyColumn===undefined?parts.columns:[parts.columns[onlyColumn]];
  // Bound every cell before it crosses the WASM/worker boundary, including very large BLOBs.
  const expressions=columns.flatMap((c,i)=>{const n=ident(c.name);return [`typeof(${n}) AS t${i}`,`CASE typeof(${n}) WHEN 'blob' THEN hex(substr(${n},1,${maxLength})) WHEN 'text' THEN hex(substr(CAST(${n} AS BLOB),1,${maxLength})) ELSE CAST(${n} AS TEXT) END AS v${i}`,`CASE WHEN typeof(${n}) IN ('blob','text') THEN length(CAST(${n} AS BLOB)) ELSE 0 END AS l${i}`];});
  return this.connection.all(`SELECT ${expressions.join(',')} FROM ${ident(q.table)}${where}${order} LIMIT ? OFFSET ?`,[...values,limit,offset]).map(row=>columns.map((_,i)=>{const type=String(row['t'+i]) as SqliteCell['type'];const length=Number(row['l'+i]);const raw=String(row['v'+i]??'');const value=type==='text'?Buffer.from(raw,'hex').toString('utf8'):raw;return {type,value,bytes:type==='blob'?length:undefined,truncated:(type==='blob'||type==='text')&&length>maxLength};}));
 }
 page(input:unknown):SqlitePage {
  const {query,where,values}=this.parts(input);
  const total=Number(this.connection.get(`SELECT count(*) AS n FROM ${ident(query.table)}${where}`,values)?.n??0);
  query.page=Math.min(query.page,Math.max(0,Math.ceil(total/query.size)-1));
  const maxLength=Math.max(32,Math.min(4096,Math.floor(2*1024*1024/(query.size*this.tables.find(t=>t.name===query.table)!.columns.length))));
  return {query,rows:this.cells(query,query.size,query.page*query.size,maxLength),total};
 }
 cell(input:unknown,row:number,column:number):SqliteCell {
  const {query,columns}=this.parts(input);
  if(!Number.isSafeInteger(row)||row<0||row>=query.size||!Number.isSafeInteger(column)||column<0||column>=columns.length)throw new Error('Invalid cell.');
  const value=this.cells(query,1,query.page*query.size+row,1024*1024,column)[0]?.[0];if(!value)throw new Error('This row no longer exists.');return value;
 }
 async export(input:unknown,format:'csv'|'json',target:string,onTemporary?:(path:string)=>void):Promise<number>{
  const {query,columns,where,order,values}=this.parts(input);
  const temporary=target+'.'+randomBytes(8).toString('hex')+'.tmp';
  onTemporary?.(temporary);
  const file=await open(temporary,'wx',0o600);let statement;let count=0;
  const write=async(s:string)=>{await file.writeFile(s,'utf8');};
  try{
   const csv=(value:unknown)=>'"'+String(value??'').replaceAll('"','""')+'"';
   if(format==='csv')await write(columns.map(c=>csv(c.name)).join(',')+'\r\n');else await write('[\n');
   statement=this.connection.prepare(`SELECT ${columns.flatMap((c,i)=>{const n=ident(c.name);return [`typeof(${n}) AS t${i}`,`CASE WHEN typeof(${n}) IN ('blob','text') THEN hex(CAST(${n} AS BLOB)) ELSE ${n} END AS v${i}`];}).join(',')} FROM ${ident(query.table)}${where}${order}`);
   for(const row of statement.iterate(values)){
    const entries=columns.map((c,i)=>{const v=row['v'+i];const type=row['t'+i];return [c.name,type==='blob'?{type:'blob',hex:String(v).toLowerCase()}:type==='text'?Buffer.from(String(v),'hex').toString('utf8'):typeof v==='bigint'?v.toString():v] as const;});
    if(format==='json')await write((count?',\n':'')+JSON.stringify(Object.fromEntries(entries)));
    else await write(entries.map(([,v])=>csv(typeof v==='object'&&v!==null?JSON.stringify(v):v)).join(',')+'\r\n');
    count++;
   }
   if(format==='json')await write('\n]\n');await file.close();await rename(temporary,target);return count;
  }catch(e){await file.close().catch(()=>{});throw e;}finally{statement?.finalize();await rm(temporary,{force:true});}
 }
}
