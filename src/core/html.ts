import * as vscode from 'vscode';
import {randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
export function html(webview:vscode.Webview, extensionUri:vscode.Uri,isPdf=false,isDocx=false):string {
 if(isPdf)return pdfHtml(webview,extensionUri);
 if(isDocx)return docxHtml(webview,extensionUri);
 const nonce=randomBytes(16).toString('base64');
 const script=webview.asWebviewUri(vscode.Uri.joinPath(extensionUri,'dist',isPdf?'pdfViewer.js':'viewer.js'));
 const style=webview.asWebviewUri(vscode.Uri.joinPath(extensionUri,'dist','styles.css'));
 const assets=webview.asWebviewUri(vscode.Uri.joinPath(extensionUri,'dist','pdfjs')).toString()+'/';
 const worker=webview.asWebviewUri(vscode.Uri.joinPath(extensionUri,'dist','pdf.worker.min.mjs'));
 return `<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data: blob:; style-src ${webview.cspSource}; style-src-attr 'unsafe-inline'; script-src 'nonce-${nonce}' 'wasm-unsafe-eval' ${webview.cspSource}; worker-src blob: ${webview.cspSource}; connect-src ${webview.cspSource}; font-src ${webview.cspSource} blob: data:;"><link rel="stylesheet" href="${style}"><title>Workspace File Viewer</title></head><body><div id="app"><div class="loading">Preparing preview…</div></div><script nonce="${nonce}">window.__PDF_WORKER__=${JSON.stringify(String(worker))};window.__PDF_ASSETS__=${JSON.stringify(assets)};</script><script nonce="${nonce}" src="${script}"></script></body></html>`;
}

function docxHtml(webview:vscode.Webview,extensionUri:vscode.Uri):string {
 const nonce=randomBytes(16).toString('base64');
 const resource=(name:string)=>webview.asWebviewUri(vscode.Uri.joinPath(extensionUri,'dist',name));
 return `<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}' ${webview.cspSource}; style-src 'nonce-${nonce}' ${webview.cspSource}; style-src-attr 'unsafe-inline'; frame-src 'self'; img-src ${webview.cspSource} data: blob:; font-src data: blob:;">
 <link rel="stylesheet" href="${resource('docx.css')}"><title>Workspace File Viewer · DOCX</title></head><body><div id="app"><p class="docx-loading">Preparing document…</p></div><script nonce="${nonce}" src="${resource('docxViewer.js')}"></script></body></html>`;
}

function pdfHtml(webview:vscode.Webview,extensionUri:vscode.Uri):string {
 const nonce=randomBytes(16).toString('base64');
 const resource=(...parts:string[])=>String(webview.asWebviewUri(vscode.Uri.joinPath(extensionUri,'dist',...parts)));
 const base=resource('pdfjs','web')+'/';
 const template=readFileSync(join(extensionUri.fsPath,'dist','pdfjs','web','viewer.html'),'utf8');
 // Keep Mozilla's complete, version-matched viewer DOM, including dialogs.
 const body=template.slice(template.indexOf('<body'),template.lastIndexOf('</html>'));
 const config=JSON.stringify({worker:resource('pdf.worker.min.mjs'),assets:resource('pdfjs')+'/'}).replaceAll('<','\\u003c');
 return `<!doctype html><html lang="en" dir="ltr" mozdisallowselectionprint><head>
 <meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data: blob:; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}' 'wasm-unsafe-eval' ${webview.cspSource}; worker-src blob:; connect-src ${webview.cspSource} blob:; font-src ${webview.cspSource} blob: data:;">
 <base href="${base}"><title>Workspace File Viewer · PDF</title>
 <link rel="resource" type="application/l10n" href="locale/locale.json">
 <link rel="stylesheet" href="viewer.css"><link rel="stylesheet" href="${resource('pdf.css')}">
 <script nonce="${nonce}">window.__PDF_CONFIG__=${config};</script>
 <script nonce="${nonce}" src="${resource('pdfViewer.js')}"></script>
 <script nonce="${nonce}" type="module" src="viewer.mjs"></script>
 </head>${body}</html>`;
}
