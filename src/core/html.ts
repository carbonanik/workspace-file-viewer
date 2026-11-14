import * as vscode from 'vscode';
import {randomBytes} from 'node:crypto';
export function html(webview:vscode.Webview, extensionUri:vscode.Uri):string {
 const nonce=randomBytes(16).toString('base64');
 const script=webview.asWebviewUri(vscode.Uri.joinPath(extensionUri,'dist','viewer.js'));
 const style=webview.asWebviewUri(vscode.Uri.joinPath(extensionUri,'dist','styles.css'));
 const worker=webview.asWebviewUri(vscode.Uri.joinPath(extensionUri,'dist','pdf.worker.min.mjs'));
 return `<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data: blob:; style-src ${webview.cspSource}; script-src 'nonce-${nonce}' ${webview.cspSource}; worker-src blob: ${webview.cspSource}; connect-src ${webview.cspSource}; font-src ${webview.cspSource};"><link rel="stylesheet" href="${style}"><title>Workspace File Viewer</title></head><body><div id="app"><div class="loading">Preparing preview…</div></div><script nonce="${nonce}">window.__PDF_WORKER__=${JSON.stringify(String(worker))};</script><script nonce="${nonce}" src="${script}"></script></body></html>`;
}
