import * as vscode from 'vscode';
import {basename,resolve} from 'node:path';
import {stat,realpath} from 'node:fs/promises';
import {SqliteClient} from './client';
import {validateQuery} from '../core/sqlite';
import {previewLimit} from '../core/types';
import type {SqliteMetadata,SqlitePage,SqliteCell} from '../core/sqlite';

export function resolveSqlite(uri:vscode.Uri,panel:vscode.WebviewPanel):void {
 let closed=false;let client:SqliteClient|undefined;let generation=0;let metadata:SqliteMetadata|undefined;let latest=0;let exporting=false;
 const post=(message:unknown)=>{if(!closed)void panel.webview.postMessage(message);};
 const open=async()=>{
  const current=++generation;latest++;metadata=undefined;const old=client;client=undefined;await old?.dispose();
  post({type:'sqliteLoading'});
  try{
   if(uri.scheme!=='file'&&uri.scheme!=='vscode-remote')throw new Error('SQLite requires a filesystem-backed file. Open the database in a local, SSH, WSL, or container workspace. Virtual filesystem providers are not supported.');
   const maxMB=vscode.workspace.getConfiguration?.('workspaceViewer').get<number>('sqlite.maxFileMB',100)??100;
   const dbStat=await stat(uri.fsPath);
   const walStat=await stat(uri.fsPath+'-wal').catch(()=>undefined);
   previewLimit(dbStat.size+(walStat?.size??0),maxMB,'workspaceViewer.sqlite.maxFileMB');
   const next=await SqliteClient.create(uri.fsPath);
   if(closed||generation!==current){await next.dispose();return;}client=next;
   const result=await next.request<SqliteMetadata>('open');
   if(closed||generation!==current)return;metadata=result;post({type:'sqliteOpen',metadata:result,resource:String(uri)});
   for(const table of result.tables){
    await new Promise<void>(r=>setTimeout(r,10));if(closed||generation!==current)return;
    try{table.count=await next.request<number>('count',{table:table.name});post({type:'sqliteCount',table:table.name,count:table.count});}
    catch(e){post({type:'sqliteCount',table:table.name,error:e instanceof Error?e.message:String(e)});}
   }
  }catch(e){if(!closed&&generation===current){post({type:'sqliteError',message:e instanceof Error?e.message:String(e)});const failed=client;client=undefined;await failed?.dispose();}}
 };
 const receive=panel.webview.onDidReceiveMessage(async message=>{
  if(closed)return;
  if(message?.type==='ready'||message?.type==='reload'){void open();return;}
  if(message?.type==='reopenAsText'){void vscode.commands?.executeCommand('vscode.openWith',uri,'default',panel.viewColumn);return;}
  if(!['sqlitePage','sqliteCell','sqliteExport','sqliteCopy'].includes(message?.type))return;
  const active=client;const current=generation;const id=message.id;
  try{
   if(!active||!metadata)throw new Error('The database is still loading.');
   const query=validateQuery(message.query,metadata.tables);
   if(message.type==='sqlitePage'){
    const ticket=++latest;const page=await active.request<SqlitePage>('page',{query});
    if(!closed&&current===generation&&ticket===latest)post({type:'sqlitePage',id,page});
   }
   if(message.type==='sqliteCell'){
    const cell=await active.request<SqliteCell>('cell',{query,row:message.row,column:message.column});if(current===generation)post({type:'sqliteCell',id,cell});
   }
   if(message.type==='sqliteCopy'){
    if(typeof message.text!=='string'||message.text.length>4*1024*1024)throw new Error('The selected value is too large to copy. Export the table instead.');
    await vscode.env.clipboard.writeText(message.text);post({type:'sqliteNotice',message:'Copied to clipboard.'});
   }
   if(message.type==='sqliteExport'){
    if(exporting)throw new Error('An export is already running.');
    const format=message.format;if(format!=='csv'&&format!=='json')throw new Error('Invalid export format.');
    exporting=true;
    try{
     const filename=query.table.replace(/[\x00-\x1f<>:"/\\|?*]/g,'_')+'.'+format;
     const target=await vscode.window.showSaveDialog({defaultUri:vscode.Uri.joinPath(uri,'..',filename),filters:{[format.toUpperCase()]:[format]},saveLabel:'Export matching records'});
     if(!target)return;if(closed||current!==generation)return;
     if(target.scheme!=='file'&&target.scheme!=='vscode-remote')throw new Error('Choose a filesystem-backed export destination.');
     const destination=resolve(target.fsPath);const canonical=await realpath(destination).catch(()=>destination);const destinationStat=await stat(destination).catch(()=>undefined);
     for(const protectedPath of [uri.fsPath,uri.fsPath+'-wal',uri.fsPath+'-shm',uri.fsPath+'-journal']){
      const original=resolve(protectedPath);const originalStat=await stat(original).catch(()=>undefined);
      if(destination===original||canonical===await realpath(original).catch(()=>original)||(destinationStat&&originalStat&&destinationStat.dev===originalStat.dev&&destinationStat.ino===originalStat.ino))throw new Error('Choose a different export file to preserve the source database and its sidecars.');
     }
     const count=await active.request<number>('export',{query,format,target:destination});post({type:'sqliteNotice',message:`Exported ${count.toLocaleString()} records to ${basename(destination)}.`});
    }finally{exporting=false;}
   }
  }catch(e){if(!closed&&current===generation)post({type:'sqliteError',id,operation:message.type,message:e instanceof Error?e.message:String(e)});}
 });
 const watcher=vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.joinPath(uri,'..'),'*'));
 let timer:ReturnType<typeof setTimeout>|undefined;
 const changed=(file:vscode.Uri)=>{if(![String(uri),String(uri)+'-wal',String(uri)+'-shm',String(uri)+'-journal'].includes(String(file)))return;clearTimeout(timer);timer=setTimeout(()=>post({type:'sqliteChanged'}),200);};
 const settings=vscode.workspace.onDidChangeConfiguration?.(event=>{if(event.affectsConfiguration('workspaceViewer.sqlite'))void open();});
 const subscriptions=[watcher,watcher.onDidChange(changed),watcher.onDidCreate(changed),watcher.onDidDelete(changed),receive,...(settings?[settings]:[])];
 panel.onDidDispose(()=>{closed=true;generation++;clearTimeout(timer);subscriptions.forEach(s=>s.dispose());void client?.dispose();});
}
