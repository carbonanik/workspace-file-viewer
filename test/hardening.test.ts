import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, posix} from 'node:path';
import {runInNewContext} from 'node:vm';
import {build} from 'esbuild';
import JSZip from 'jszip';
import {DatabaseSync} from 'node:sqlite';
import {checkZipDeclaredBudget, verifyZipStreamBudget} from '../src/core/zipBudget';
import {CancelToken, ParseCancelledError, parseInWorker} from '../src/core/parseWorker';
import {spreadsheetAdapter} from '../src/adapters/spreadsheets';
import {calendarAdapter, emailAdapter} from '../src/adapters/other';

test('zipBudget enforces declared and actual decompressed byte budgets', async () => {
  const many = new JSZip();
  for (let i = 0; i < 6; i++) many.file(`f${i}.txt`, 'ok');
  assert.throws(() => checkZipDeclaredBudget(many, {maxEntries: 5, label: 'Test'}), /too many ZIP entries/);

  const big = new JSZip();
  big.file('large.txt', 'A'.repeat(2048));
  await assert.rejects(
    verifyZipStreamBudget(big, {maxPartBytes: 1024, maxExpandedBytes: 4096, label: 'Workbook'}),
    /expanded preview budget or 0 MB part limit|part limit/i,
  );

  // Spoofed central-directory uncompressedSize is still caught when streaming.
  const spoofed = new JSZip();
  spoofed.file('payload.txt', 'B'.repeat(4096));
  const internal = spoofed.file('payload.txt') as unknown as {_data?: {uncompressedSize?: number}};
  if (internal._data) internal._data.uncompressedSize = 10;
  await assert.rejects(
    verifyZipStreamBudget(spoofed, {maxPartBytes: 1024, maxExpandedBytes: 4096, label: 'Workbook'}),
    /expanded preview budget/i,
  );
});

test('spreadsheetAdapter enforces expanded ZIP budget and OOXML shared formulas / 1904 dates', async () => {
  const zip = new JSZip();
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  zip.file('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr date1904="1"/><sheets><sheet name="One" sheetId="1" r:id="rId1"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
  zip.file('xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14" applyNumberFormat="1"/></cellXfs></styleSheet>');
  zip.file('xl/worksheets/sheet1.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1"><v>1</v></c><c r="B1"><f t="shared" ref="B1:B2" si="0">A1*2</f><v>2</v></c><c r="C1" s="1"><v>0</v></c></row><row r="2"><c r="A2"><v>5</v></c><c r="B2"><f t="shared" si="0"/><v>10</v></c></row></sheetData></worksheet>');
  const okBytes = await zip.generateAsync({type: 'uint8array'});
  const preview = await spreadsheetAdapter.parse(okBytes, 'ok.xlsx', {maxRows: 100, maxArchiveEntries: 100});
  assert.equal(preview.kind, 'spreadsheet');
  const cells = preview.workbook!.sheets[0].cells;
  assert.equal(cells.find(c => c.r === 1 && c.c === 1)?.f, 'A2*2');
  assert.equal(cells.find(c => c.r === 0 && c.c === 2)?.t, 'date');
  assert.match(String(cells.find(c => c.r === 0 && c.c === 2)?.raw), /^1904-01-01/);
});

test('parseInWorker executes spreadsheet and presentation parsers and supports cancellation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wv-parse-worker-'));
  try {
    await build({
      entryPoints: {
        parseWorker: 'src/adapters/worker.ts',
        spreadsheets: 'src/adapters/spreadsheets.ts',
        documents: 'src/adapters/documents.ts',
      },
      outdir: dir,
      bundle: true,
      platform: 'node',
      format: 'cjs',
      plugins: [{
        name: 'external-adapters',
        setup(b) {
          b.onResolve({filter: /^\.\/(spreadsheets|documents)$/}, args => {
            if (args.kind === 'dynamic-import' && /[/\\]adapters[/\\]worker\.ts$/.test(args.importer)) {
              return {path: `${args.path}.js`, external: true};
            }
          });
        },
      }],
    });

    const workerPath = join(dir, 'parseWorker.js');
    const wbZip = new JSZip();
    wbZip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
    wbZip.file('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>');
    wbZip.file('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>');
    wbZip.file('xl/worksheets/sheet1.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>worker-ok</t></is></c></row></sheetData></worksheet>');
    const xlsxBytes = await wbZip.generateAsync({type: 'uint8array'});
    const token = new CancelToken();
    const sheetPreview = await parseInWorker(
      'spreadsheet',
      xlsxBytes,
      'book.xlsx',
      {maxRows: 100, maxArchiveEntries: 100},
      token,
      workerPath,
    );
    assert.equal(sheetPreview?.kind, 'spreadsheet');
    assert.equal(sheetPreview?.workbook?.sheets[0].cells[0].v, 'worker-ok');

    const deckZip = new JSZip();
    deckZip.file('ppt/presentation.xml', '<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldIdLst/></p:presentation>');
    const deckBytes = await deckZip.generateAsync({type: 'uint8array'});
    const slidePreview = await parseInWorker(
      'presentation',
      deckBytes,
      'deck.pptx',
      {maxRows: 100, maxArchiveEntries: 100},
      new CancelToken(),
      workerPath,
    );
    assert.equal(slidePreview?.kind, 'slides');

    // Immediate cancellation rejects with ParseCancelledError.
    const cancelToken = new CancelToken();
    const pending = parseInWorker(
      'spreadsheet',
      xlsxBytes,
      'book.xlsx',
      {maxRows: 100, maxArchiveEntries: 100},
      cancelToken,
      workerPath,
    );
    cancelToken.abort();
    await assert.rejects(pending!, err => err instanceof ParseCancelledError);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('SQLite provider enforces configurable sqlite.maxFileMB limit and supports reopenAsText', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wv-sqlite-limit-'));
  try {
    const dbPath = join(dir, 'big.sqlite');
    const db = new DatabaseSync(dbPath);
    db.exec('CREATE TABLE t(id INTEGER PRIMARY KEY, body TEXT);');
    db.prepare('INSERT INTO t VALUES(1, ?)').run('x'.repeat(2 * 1024 * 1024));
    db.close();

    const bundle = await build({
      entryPoints: ['src/sqlite/provider.ts'],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      write: false,
      external: ['vscode'],
    });
    const sent: any[] = [];
    const commands: any[] = [];
    let receive: (msg: any) => Promise<void> = async () => {};
    let maxMB = 1;
    const uri = (p: string) => ({scheme: 'file', path: p, fsPath: p, toString: () => `file://${p}`});
    const vscode = {
      Uri: {joinPath: (base: {path: string}, ...parts: string[]) => uri(join(base.path, ...parts))},
      RelativePattern: class {},
      commands: {executeCommand: async (...args: any[]) => commands.push(args)},
      window: {showSaveDialog: async () => undefined},
      env: {clipboard: {writeText: async () => {}}},
      workspace: {
        getConfiguration: () => ({get: (_key: string, fallback: unknown) => maxMB ?? fallback}),
        onDidChangeConfiguration: () => ({dispose() {}}),
        createFileSystemWatcher: () => ({dispose() {}, onDidChange: () => ({dispose() {}}), onDidCreate: () => ({dispose() {}}), onDidDelete: () => ({dispose() {}})}),
      },
    };
    const mod = {exports: {} as any};
    runInNewContext(bundle.outputFiles[0].text, {
      module: mod,
      exports: mod.exports,
      require: (id: string) => (id === 'vscode' ? vscode : require(id)),
      __dirname: dir,
      console,
      process,
      Buffer,
      setTimeout,
      clearTimeout,
    });
    const disposals: (() => void)[] = [];
    mod.exports.resolveSqlite(uri(dbPath), {
      viewColumn: 2,
      webview: {
        postMessage: async (m: any) => { sent.push(m); return true; },
        onDidReceiveMessage: (cb: typeof receive) => { receive = cb; return {dispose() {}}; },
      },
      onDidDispose: (fn: () => void) => disposals.push(fn),
    });

    await receive({type: 'ready'});
    await new Promise(r => setTimeout(r, 40));
    const errMsg = sent.find(m => m.type === 'sqliteError');
    assert.ok(errMsg, JSON.stringify(sent));
    assert.match(errMsg.message, /workspaceViewer\.sqlite\.maxFileMB/);

    await receive({type: 'reopenAsText'});
    assert.equal(commands.at(-1)?.[0], 'vscode.openWith');
    assert.equal(commands.at(-1)?.[1]?.path, dbPath);
    assert.equal(commands.at(-1)?.[2], 'default');
    assert.equal(commands.at(-1)?.[3], 2);
    disposals.forEach(fn => fn());
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('extension host supports reopenAsText, cancelLoad, and delimited opt-in openPreview routing', async () => {
  const result = await build({
    entryPoints: ['src/extension.ts'],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    write: false,
    external: ['vscode'],
  });
  let provider: any;
  const commands: any[] = [];
  const registeredCommands = new Map<string, (...args: any[]) => Promise<void>>();
  const sent: any[] = [];
  let receive: (m: any) => Promise<void> = async () => {};
  const uri = (path: string) => ({path, fsPath: path, toString: () => `file://${path}`});
  const vscode = {
    env: {openExternal: async () => true, clipboard: {writeText: async () => {}}},
    Uri: {parse: (v: string) => uri(v), joinPath: (base: {path: string}, ...parts: string[]) => uri(posix.join(base.path, ...parts))},
    RelativePattern: class {},
    workspace: {
      createFileSystemWatcher: () => ({dispose() {}, onDidChange: () => ({dispose() {}}), onDidCreate: () => ({dispose() {}}), onDidDelete: () => ({dispose() {}})}),
      onDidChangeConfiguration: () => ({dispose() {}}),
      fs: {
        stat: async () => ({size: 16}),
        readFile: async () => new TextEncoder().encode('a,b\n1,2'),
        writeFile: async () => {},
      },
      getConfiguration: () => ({get: (_k: string, fallback: unknown) => fallback}),
    },
    window: {
      registerCustomEditorProvider: (_view: string, value: any) => { provider = value; return {dispose() {}}; },
      showSaveDialog: async () => undefined,
      showOpenDialog: async () => undefined,
      showErrorMessage: () => {},
      showInformationMessage: () => {},
      showWarningMessage: () => {},
    },
    commands: {
      registerCommand: (name: string, fn: (...args: any[]) => Promise<void>) => {
        registeredCommands.set(name, fn);
        return {dispose() {}};
      },
      executeCommand: async (...args: any[]) => { commands.push(args); },
    },
  };
  const mod = {exports: {} as any};
  runInNewContext(result.outputFiles[0].text, {
    module: mod,
    exports: mod.exports,
    require: (id: string) => (id === 'vscode' ? vscode : require(id)),
    __dirname: '/extension/dist',
    global: globalThis,
    Buffer,
    TextDecoder,
    TextEncoder,
    console,
    process,
    setTimeout,
    clearTimeout,
    setImmediate,
    clearImmediate,
  });
  mod.exports.activate({extensionUri: {...uri('/extension'), fsPath: process.cwd()}, subscriptions: []});

  const openPreview = registeredCommands.get('workspaceViewer.openPreview')!;
  await openPreview(uri('/workspace/data.csv'));
  await openPreview(uri('/workspace/report.xlsx'));
  assert.equal(commands[0][2], 'workspaceViewer.delimitedPreview');
  assert.equal(commands[1][2], 'workspaceViewer.preview');

  const panel = {
    viewColumn: 1,
    webview: {
      options: {},
      html: '',
      cspSource: 'https://webview.example',
      asWebviewUri: (r: {path: string}) => `https://webview.example${r.path}`,
      postMessage: async (m: any) => { sent.push(m); return true; },
      onDidReceiveMessage: (cb: typeof receive) => { receive = cb; return {dispose() {}}; },
    },
    onDidDispose: () => {},
  };
  await provider.resolveCustomEditor(provider.openCustomDocument(uri('/workspace/data.csv')), panel);
  await receive({type: 'cancelLoad'});
  assert.equal(sent.at(-1)?.type, 'cancelled');
  await receive({type: 'reopenAsText'});
  assert.equal(commands.at(-1)?.[0], 'vscode.openWith');
  assert.equal(commands.at(-1)?.[2], 'default');
});

test('email and calendar adapters report truncation notices clearly', async () => {
  const largeEml = `Subject: Test\r\n\r\n${'x'.repeat(500050)}`;
  const email = await emailAdapter.parse(new TextEncoder().encode(largeEml), 'big.eml', {maxRows: 100, maxArchiveEntries: 100});
  assert.match(email.notice ?? '', /truncated to 500,000 characters/i);

  const events = Array.from({length: 1005}, (_, i) => `BEGIN:VEVENT\nSUMMARY:Event ${i}\nDTSTART:20260101T000000Z\nEND:VEVENT`).join('\n');
  const cal = await calendarAdapter.parse(new TextEncoder().encode(`BEGIN:VCALENDAR\n${events}\nEND:VCALENDAR`), 'big.ics', {maxRows: 100, maxArchiveEntries: 100});
  assert.equal(cal.events?.length, 1000);
  assert.match(cal.notice ?? '', /Showing first 1,000 of 1,005 events/i);
});
