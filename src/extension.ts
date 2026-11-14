import * as vscode from 'vscode';
import {basename} from 'node:path';
import {createRegistry} from './adapters';
import {previewLimit} from './core/types';
import {html} from './core/html';
const VIEW='workspaceViewer.preview';
class Document implements vscode.CustomDocument {constructor(public readonly uri:vscode.Uri){}dispose(){} }
class Provider implements vscode.CustomReadonlyEditorProvider<Document>{
 private readonly registry=createRegistry();
 constructor(private readonly context:vscode.ExtensionContext){}
 openCustomDocument(uri:vscode.Uri):Document{return new Document(uri);}
 async resolveCustomEditor(doc:Document,panel:vscode.WebviewPanel):Promise<void>{
  panel.webview.options={enableScripts:true,localResourceRoots:[vscode.Uri.joinPath(this.context.extensionUri,'dist')]};
  panel.webview.html=html(panel.webview,this.context.extensionUri);
  let ready=false;let closed=false;
  panel.onDidDispose(()=>{closed=true;});
  const send=async()=>{
   if(closed||!ready)return;
   const name=basename(doc.uri.path);
   const adapter=this.registry.find(name);
   if(!adapter){await panel.webview.postMessage({type:'error',message:`Unsupported format: ${name}`});return;}
   try{
    const stat=await vscode.workspace.fs.stat(doc.uri);
    const cfg=vscode.workspace.getConfiguration('workspaceViewer');
    previewLimit(stat.size,cfg.get<number>('maxFileMB',25));
    if(adapter.extensions.includes('.pdf')){await panel.webview.postMessage({type:'pdfInit',name});return;}
    const data=await vscode.workspace.fs.readFile(doc.uri);
    const preview=await adapter.parse(data,name,{maxRows:cfg.get('maxRows',1500),maxArchiveEntries:cfg.get('maxArchiveEntries',2000)});
    if(!closed)await panel.webview.postMessage({type:'preview',preview});
   }catch(err){if(!closed)await panel.webview.postMessage({type:'error',message:err instanceof Error?err.message:String(err)});}
  };
  const dispose=panel.webview.onDidReceiveMessage(async message=>{
   if(message?.type==='ready'){ready=true;await send();}
   if(message?.type==='reload')await send();
   if(message?.type==='pdfRequest'&&ready){
    try{
     const cfg=vscode.workspace.getConfiguration('workspaceViewer');
     const stat=await vscode.workspace.fs.stat(doc.uri);previewLimit(stat.size,cfg.get('maxFileMB',25));
     const bytes=await vscode.workspace.fs.readFile(doc.uri);
     await panel.webview.postMessage({type:'pdfData',name:basename(doc.uri.path),data:Buffer.from(bytes).toString('base64')});
    }catch(err){await panel.webview.postMessage({type:'error',message:String(err)});}
   }
  });
  panel.onDidDispose(()=>dispose.dispose());
 }
}
export function activate(context:vscode.ExtensionContext){
 const registry=createRegistry();
 context.subscriptions.push(vscode.window.registerCustomEditorProvider(VIEW,new Provider(context),{supportsMultipleEditorsPerDocument:true,webviewOptions:{retainContextWhenHidden:false}}));
 context.subscriptions.push(vscode.commands.registerCommand('workspaceViewer.openPreview',async(uri?:vscode.Uri)=>{
  const target=uri??vscode.window.activeTextEditor?.document.uri;
  if(!target){vscode.window.showInformationMessage('Right-click a supported file and choose Workspace Viewer: Open Preview.');return;}
  if(!registry.find(basename(target.path))&& !target.path.toLowerCase().endsWith('.pdf')){vscode.window.showWarningMessage(`Workspace Viewer cannot preview ${basename(target.path)} yet.`);return;}
  await vscode.commands.executeCommand('vscode.openWith',target,VIEW);
 }));
}
export function deactivate(){}
