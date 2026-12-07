import {Worker} from 'node:worker_threads';
import {rm,mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

/** Own a worker and its temporary directory together, even when initialization fails. */
export class SqliteClient {
 private next=0;
 private pending=new Map<number,{resolve:(value:any)=>void;reject:(error:Error)=>void}>();
 private worker:Worker;
 private disposed=false;
 private temporaryFiles=new Set<string>();
 private constructor(private readonly directory:string,source:string,workerPath:string){
  this.worker=new Worker(workerPath,{workerData:{source,directory}});
  this.worker.on('message',m=>{if(m.temporary){this.temporaryFiles.add(m.temporary);return;}const request=this.pending.get(m.id);if(!request)return;this.pending.delete(m.id);if(m.error)request.reject(new Error(m.error));else request.resolve(m.result);});
  this.worker.on('error',e=>this.fail(e));
  this.worker.on('exit',code=>{this.disposed=true;this.fail(new Error(`SQLite worker stopped (${code}). Refresh to try again.`));void this.cleanup();});
 }
 static async create(source:string,workerPath=join(__dirname,'sqliteWorker.js')):Promise<SqliteClient>{const directory=await mkdtemp(join(tmpdir(),'workspace-sqlite-'));try{return new SqliteClient(directory,source,workerPath);}catch(e){await rm(directory,{recursive:true,force:true});throw e;}}
 request<T>(operation:string,args:Record<string,unknown>={}):Promise<T>{if(this.disposed)return Promise.reject(new Error('Database viewer closed.'));const id=++this.next;return new Promise((resolve,reject)=>{this.pending.set(id,{resolve,reject});this.worker.postMessage({id,operation,...args});});}
 private fail(error:Error){for(const p of this.pending.values())p.reject(error);this.pending.clear();}
 private async cleanup(){await Promise.all([...this.temporaryFiles].map(path=>rm(path,{force:true})));await rm(this.directory,{recursive:true,force:true});}
 async dispose(){if(this.disposed)return;this.disposed=true;this.fail(new Error('Database viewer closed.'));await this.worker.terminate();await this.cleanup();}
}
