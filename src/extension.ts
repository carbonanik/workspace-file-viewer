import * as vscode from 'vscode';
import {basename} from 'node:path';
import {createRegistry} from './adapters';
import {extensionOf,previewLimit} from './core/types';
import {html} from './core/html';
import {pdfDefaults} from './core/pdfSettings';
import {CancelToken,ParseCancelledError,parseInWorker} from './core/parseWorker';
import {SQLITE_EXTENSIONS} from './core/sqlite';
import {resolveSqlite} from './sqlite/provider';
const VIEW='workspaceViewer.preview';
const DELIMITED_VIEW='workspaceViewer.delimitedPreview';
const DELIMITED_EXTENSIONS=new Set(['.csv','.tsv']);
class Document implements vscode.CustomDocument {constructor(public readonly uri:vscode.Uri){}dispose(){} }
class Provider implements vscode.CustomReadonlyEditorProvider<Document>{
 private readonly registry=createRegistry();
 constructor(private readonly context:vscode.ExtensionContext){}
 openCustomDocument(uri:vscode.Uri):Document{return new Document(uri);}
 async resolveCustomEditor(doc:Document,panel:vscode.WebviewPanel):Promise<void>{
  const ext=extensionOf(doc.uri.path);
  const isPdf=ext==='.pdf';
  const isDocx=ext==='.docx';
  const isPresentation=['.pptx','.ppsx','.pptm','.ppsm','.potx','.potm'].includes(ext);
  const isSpreadsheet=['.xlsx','.xls','.xlsm'].includes(ext);
  const isDelimited=DELIMITED_EXTENSIONS.has(ext);
  const useWorker=isSpreadsheet||isDelimited||isPresentation;
  panel.iconPath=vscode.Uri.joinPath(this.context.extensionUri,'resources','icon-small.png');
  // VS Code authorizes descendants of resource roots, not the root URI itself.
  panel.webview.options={enableScripts:true,localResourceRoots:[vscode.Uri.joinPath(this.context.extensionUri,'dist'),...(isPdf?[vscode.Uri.joinPath(doc.uri,'..')]:[])]};
  if(SQLITE_EXTENSIONS.includes(ext)){resolveSqlite(doc.uri,panel);panel.webview.html=html(panel.webview,this.context.extensionUri);return;}
  let ready=false;let closed=false;let sequence=0;let activeLoad:CancelToken|undefined;
  panel.onDidDispose(()=>{closed=true;activeLoad?.abort();activeLoad=undefined;});
  const send=async()=>{
   if(closed||!ready)return;
   activeLoad?.abort();
   const token=new CancelToken();
   activeLoad=token;
   const request=++sequence;
   const name=basename(doc.uri.path);
   const adapter=this.registry.find(name);
   if(!adapter){await panel.webview.postMessage({type:'error',message:`Unsupported format: ${name}`});return;}
   let stage=`Reading ${name}…`;
   let loadingShown=false;
   const loadingTimer=!isPdf?setTimeout(()=>{
    if(!closed&&!token.aborted&&request===sequence){
     loadingShown=true;
     void panel.webview.postMessage({type:'loading',stage,cancellable:useWorker});
    }
   },60):undefined;
   try{
    const stat=await vscode.workspace.fs.stat(doc.uri);
    if(closed||token.aborted||request!==sequence)return;
    const cfg=vscode.workspace.getConfiguration('workspaceViewer');
    previewLimit(stat.size,cfg.get<number>('maxFileMB',25));
    if(isPdf){if(!closed&&request===sequence)await panel.webview.postMessage({type:'pdfOpen',name,resource:String(doc.uri),url:String(panel.webview.asWebviewUri(doc.uri)),defaults:pdfDefaults((key,fallback)=>cfg.get(key,fallback))});return;}
    const data=await vscode.workspace.fs.readFile(doc.uri);
    if(closed||token.aborted||request!==sequence)return;
    stage=isPresentation?'Parsing presentation…':(isSpreadsheet||isDelimited)?'Parsing spreadsheet…':'Preparing preview…';
    if(loadingShown)void panel.webview.postMessage({type:'loading',stage,cancellable:useWorker});
    const ctx={maxRows:cfg.get('maxRows',1500),maxArchiveEntries:cfg.get('maxArchiveEntries',2000)};
    const parseTask=async()=>{
     if(useWorker){
      const workerResult=parseInWorker(isPresentation?'presentation':'spreadsheet',data,name,ctx,token);
      if(workerResult)return workerResult;
     }
     return adapter.parse(data,name,ctx);
    };
    const preview=typeof vscode.window.withProgress==='function'&&vscode.ProgressLocation
     ?await vscode.window.withProgress({location:vscode.ProgressLocation.Window,title:`Workspace Viewer: ${stage}`},parseTask)
     :await parseTask();
    if(!closed&&!token.aborted&&request===sequence)await panel.webview.postMessage({type:'preview',preview:{...preview,resource:String(doc.uri)}});
   }catch(err){
    if(err instanceof ParseCancelledError||token.aborted){
     if(!closed&&request===sequence)await panel.webview.postMessage({type:'cancelled',message:'Preview loading cancelled.'});
    }else if(!closed&&request===sequence){
     await panel.webview.postMessage({type:'error',message:err instanceof Error?err.message:String(err)});
    }
   }finally{
    if(loadingTimer)clearTimeout(loadingTimer);
    if(activeLoad===token)activeLoad=undefined;
   }
  };
  const dispose=panel.webview.onDidReceiveMessage(async message=>{
   if(message?.type==='ready'){ready=true;await send();}
   if(message?.type==='reload')await send();
   if(message?.type==='cancelLoad'){
    activeLoad?.abort();activeLoad=undefined;
    if(!closed)await panel.webview.postMessage({type:'cancelled',message:'Preview loading cancelled.'});
    return;
   }
   if(message?.type==='reopenAsText'&&!closed){
    await vscode.commands.executeCommand('vscode.openWith',doc.uri,'default',panel.viewColumn);
    return;
   }
   if(isDocx&&!closed){
    try{
     if(message?.type==='docxLink'&&typeof message.url==='string'&&message.url.length<8192&&/^(https?:\/\/|mailto:)/i.test(message.url))await vscode.env.openExternal(vscode.Uri.parse(message.url));
     if(message?.type==='docxSaveCopy'){
      const name=basename(doc.uri.path).replace(/\.docx$/i,'-copy.docx');
      const target=await vscode.window.showSaveDialog({defaultUri:vscode.Uri.joinPath(doc.uri,'..',name),filters:{'Word document':['docx']},saveLabel:'Save Copy'});
      if(target){
       if(String(target)===String(doc.uri))throw new Error('Choose a different file to preserve the source document.');
       const data=await vscode.workspace.fs.readFile(doc.uri);await vscode.workspace.fs.writeFile(target,data);
      }
     }
    }catch(err){void vscode.window.showErrorMessage(err instanceof Error?err.message:String(err));}
   }
   if(isPresentation&&!closed){
    try{
     if(message?.type==='presentationLink'&&typeof message.url==='string'&&message.url.length<8192&&/^https?:\/\//i.test(message.url))await vscode.env.openExternal(vscode.Uri.parse(message.url));
     if(message?.type==='presentationSavePng'){
      if(typeof message.data!=='string'||message.data.length>32*1024*1024||message.data.length%4!==0||/[^A-Za-z0-9+/=]/.test(message.data))throw new Error('Invalid or oversized slide PNG.');
      const data=Buffer.from(message.data,'base64');
      if(data.toString('base64')!==message.data||!data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw new Error('Invalid slide PNG.');
      const slide=Number.isSafeInteger(message.slide)&&message.slide>0&&message.slide<=300?message.slide:1;
      const filename=basename(doc.uri.path).replace(/\.[^.]+$/,'')+`-slide-${slide}.png`;
      const target=await vscode.window.showSaveDialog({defaultUri:vscode.Uri.joinPath(doc.uri,'..',filename),filters:{'PNG image':['png']},saveLabel:'Save Slide PNG'});
      if(target){if(String(target)===String(doc.uri))throw new Error('Choose a different file to preserve the source presentation.');await vscode.workspace.fs.writeFile(target,data);}
     }
    }catch(err){void vscode.window.showErrorMessage(err instanceof Error?err.message:String(err));}
   }
   if(isSpreadsheet&&!closed){
    try{
     if(message?.type==='sheetLink'&&typeof message.url==='string'&&message.url.length<8192&&/^(https?:\/\/|mailto:)/i.test(message.url))await vscode.env.openExternal(vscode.Uri.parse(message.url));
     if(message?.type==='sheetCopy'&&typeof message.text==='string'&&message.text.length<=8*1024*1024){
      await vscode.env.clipboard.writeText(message.text);
      if(!closed)await panel.webview.postMessage({type:'sheetNotice',message:'Copied to clipboard.'});
     }
     if(message?.type==='sheetExport'){
      const format=message.format==='json'?'json':message.format==='csv'?'csv':undefined;
      if(!format)throw new Error('Unsupported export format.');
      if(typeof message.content!=='string'||message.content.length>32*1024*1024)throw new Error('Export content is invalid or too large.');
      const base=basename(doc.uri.path).replace(/\.[^.]+$/,'');
      const rawSheet=typeof message.sheetName==='string'?message.sheetName.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').trim():'sheet';
      const filename=`${base}-${rawSheet||'sheet'}.${format}`;
      const target=await vscode.window.showSaveDialog({defaultUri:vscode.Uri.joinPath(doc.uri,'..',filename),filters:format==='csv'?{CSV:['csv']}:{JSON:['json']},saveLabel:`Export ${format.toUpperCase()}`});
      if(target){
       if(String(target)===String(doc.uri))throw new Error('Choose a different file to preserve the source workbook.');
       await vscode.workspace.fs.writeFile(target,Buffer.from(message.content,'utf8'));
       if(!closed)await panel.webview.postMessage({type:'sheetNotice',message:`Exported ${basename(target.path)}.`});
      }
     }
    }catch(err){
     const msg=err instanceof Error?err.message:String(err);
     if(!closed)await panel.webview.postMessage({type:'sheetNotice',message:msg,error:true});
    }
   }
   if(isPdf&&!closed){
    try{
     if(message?.type==='pdfReopenAsText')await vscode.commands.executeCommand('vscode.openWith',doc.uri,'default',panel.viewColumn);
     if(message?.type==='pdfOpenFile'){
      const selected=await vscode.window.showOpenDialog({canSelectMany:false,filters:{PDF:['pdf']}});
      if(selected?.[0])await vscode.commands.executeCommand('vscode.openWith',selected[0],VIEW);
     }
     if(message?.type==='pdfSave'){
      const maxBytes=vscode.workspace.getConfiguration('workspaceViewer').get<number>('maxFileMB',25)*1024*1024;
      if(typeof message.data!=='string'||message.data.length>Math.ceil(maxBytes/3)*4||message.data.length%4!==0||/[^A-Za-z0-9+/=]/.test(message.data))throw new Error('Invalid or oversized PDF download.');
      const data=Buffer.from(message.data,'base64');
      if(data.length>maxBytes||data.toString('base64')!==message.data)throw new Error('Invalid or oversized PDF download.');
      const filename=basename(typeof message.name==='string'?message.name.replaceAll('\\','/'):'document.pdf').replace(/[\x00-\x1f]/g,'_')||'document.pdf';
      const target=await vscode.window.showSaveDialog({defaultUri:vscode.Uri.joinPath(doc.uri,'..',filename===basename(doc.uri.path)?filename.replace(/\.pdf$/i,'-copy.pdf'):filename),saveLabel:'Save Copy'});
      if(target){
       if(String(target)===String(doc.uri))throw new Error('Choose a different file name to keep the source PDF unchanged.');
       await vscode.workspace.fs.writeFile(target,data);
      }
     }
    }catch(err){void vscode.window.showErrorMessage(err instanceof Error?err.message:String(err));}
   }
  });
  panel.onDidDispose(()=>dispose.dispose());
  if(isPdf||isPresentation||isDocx||isSpreadsheet||isDelimited){
   // RelativePattern supports remote/virtual workspaces and treats file names
   // containing glob characters literally by filtering events by URI.
   const watcher=vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.joinPath(doc.uri,'..'),'*'));
   let timer:ReturnType<typeof setTimeout>|undefined;
   const changed=(uri:vscode.Uri)=>{
    if(String(uri)!==String(doc.uri))return;
    if(isPresentation&&!vscode.workspace.getConfiguration('workspaceViewer').get('pptx.autoReload',true))return;
    clearTimeout(timer);timer=setTimeout(()=>{void send();},150);
   };
   const subscriptions=[watcher,watcher.onDidChange(changed),watcher.onDidCreate(changed),watcher.onDidDelete(changed)];
   const settings=vscode.workspace.onDidChangeConfiguration(event=>{
    if((isPdf&&event.affectsConfiguration('workspaceViewer.pdf'))||((isSpreadsheet||isDelimited)&&event.affectsConfiguration('workspaceViewer.maxRows')))void send();
   });
   panel.onDidDispose(()=>{clearTimeout(timer);settings.dispose();subscriptions.forEach(item=>item.dispose());});
  }
  panel.webview.html=html(panel.webview,this.context.extensionUri,isPdf,isDocx);
 }
}
export function activate(context:vscode.ExtensionContext){
 const registry=createRegistry();
 const provider=new Provider(context);
 context.subscriptions.push(vscode.window.registerCustomEditorProvider(VIEW,provider,{supportsMultipleEditorsPerDocument:true,webviewOptions:{retainContextWhenHidden:true}}));
 context.subscriptions.push(vscode.window.registerCustomEditorProvider(DELIMITED_VIEW,provider,{supportsMultipleEditorsPerDocument:true,webviewOptions:{retainContextWhenHidden:true}}));
 context.subscriptions.push(vscode.commands.registerCommand('workspaceViewer.openPreview',async(uri?:vscode.Uri)=>{
  const target=uri??vscode.window.activeTextEditor?.document.uri;
  if(!target){vscode.window.showInformationMessage('Right-click a supported file and choose Workspace Viewer: Open Preview.');return;}
  if(!registry.find(basename(target.path))&& !target.path.toLowerCase().endsWith('.pdf')){vscode.window.showWarningMessage(`Workspace Viewer cannot preview ${basename(target.path)} yet.`);return;}
  const viewType=DELIMITED_EXTENSIONS.has(extensionOf(target.path))?DELIMITED_VIEW:VIEW;
  await vscode.commands.executeCommand('vscode.openWith',target,viewType);
 }));
}
export function deactivate(){}
