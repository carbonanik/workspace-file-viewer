import {parentPort,workerData} from 'node:worker_threads';
import {createSnapshot} from './snapshot';
import {SqliteDatabase} from './database';
import type {SqliteMetadata} from '../core/sqlite';
let database:SqliteDatabase|undefined;
let chain=Promise.resolve();
parentPort!.on('message',message=>{
 chain=chain.then(async()=>{
  try{
   let result:unknown;
   if(message.operation==='open'){
    const snapshot=await createSnapshot(workerData.source,workerData.directory);
    database=new SqliteDatabase(snapshot.path);
    result={tables:database.tables,size:snapshot.size,modified:snapshot.modified,refreshed:Date.now()} satisfies SqliteMetadata;
   }else if(!database)throw new Error('Open a database first.');
   else if(message.operation==='page')result=database.page(message.query);
   else if(message.operation==='cell')result=database.cell(message.query,message.row,message.column);
   else if(message.operation==='count')result=database.count(message.table);
   else if(message.operation==='export')result=await database.export(message.query,message.format,message.target,path=>parentPort!.postMessage({temporary:path}));
   else throw new Error('Unsupported database operation.');
   parentPort!.postMessage({id:message.id,result});
  }catch(e){parentPort!.postMessage({id:message.id,error:e instanceof Error?e.message:String(e)});}
 });
});
parentPort!.on('close',()=>database?.close());
