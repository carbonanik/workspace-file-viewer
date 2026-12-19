import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {mkdtemp,rm,readFile,writeFile,stat,appendFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {build} from 'esbuild';
import {createSnapshot} from '../src/sqlite/snapshot';
import {SqliteDatabase} from '../src/sqlite/database';
import {SqliteClient} from '../src/sqlite/client';
import {validateQuery,quoteIdentifier} from '../src/core/sqlite';
import type {SqliteQuery,SqliteMetadata,SqlitePage} from '../src/core/sqlite';
import {createRegistry} from '../src/adapters';

const base:SqliteQuery={table:'records',page:0,size:25,search:'',descending:false};
async function fixture(fn:(path:string,dir:string,writer:DatabaseSync)=>Promise<void>){const dir=await mkdtemp(join(tmpdir(),'sqlite-viewer-test-'));const path=join(dir,'sample.db');const writer=new DatabaseSync(path);try{await fn(path,dir,writer);}finally{writer.close();await rm(dir,{recursive:true,force:true});}}
async function snapshot(path:string,fn:(db:SqliteDatabase)=>Promise<void>){const s=await createSnapshot(path);let db:SqliteDatabase|undefined;try{db=new SqliteDatabase(s.path);await fn(db);}finally{db?.close();await rm(s.directory,{recursive:true,force:true});}}

test('SQLite extensions use the existing registry and editor selector',async()=>{
 const registry=createRegistry();const manifest=JSON.parse(await readFile('package.json','utf8'));
 for(const ext of ['sqlite','sqlite3','db','db3']){assert.ok(registry.find(`database.${ext.toUpperCase()}`));assert.ok(manifest.contributes.customEditors[0].selector.some((s:any)=>s.filenamePattern===`*.${ext}`));}
 assert.equal(manifest.contributes.customEditors.length,2);
 assert.equal(manifest.contributes.customEditors[0].priority,'default');
 assert.equal(manifest.contributes.customEditors[1].priority,'option');
 assert.deepEqual(manifest.contributes.customEditors[1].selector.map((s:any)=>s.filenamePattern),['*.csv','*.tsv']);
});
test('file-backed queries paginate, sort, search and filter the entire table and protect identifiers',async()=>fixture(async(path,_dir,writer)=>{
 writer.exec('CREATE TABLE records(id INTEGER PRIMARY KEY, name TEXT, amount REAL); CREATE TABLE empty(id INTEGER PRIMARY KEY);');
 const insert=writer.prepare('INSERT INTO records VALUES(?,?,?)');for(let i=1;i<=301;i++)insert.run(i,i===300?'needle':`item ${i}`,i/2);
 await snapshot(path,async db=>{
  assert.equal(db.count('records'),301);assert.deepEqual(db.tables.map(t=>t.name),['empty','records']);assert.equal(db.tables[1].columns[0].primary,true);
  const p=db.page({...base,page:1,sort:'id'});assert.equal(p.rows.length,25);assert.equal(p.rows[0][0].value,'26');assert.equal(p.total,301);
  assert.equal(db.page({...base,search:'needle'}).rows[0][0].value,'300');
  assert.equal(db.page({...base,sort:'id',descending:true}).rows[0][0].value,'301');
  assert.equal(db.page({...base,filter:{column:'id',operator:'gte',value:'299'}}).total,3);
  assert.equal(db.page({...base,search:"' OR 1=1 --"}).total,0);
  assert.equal(db.page({...base,table:'empty'}).rows.length,0);
  assert.equal(db.page({...base,page:9999}).query.page,12);
  for(const q of [{...base,table:'records; DROP TABLE records'},{...base,sort:'name DESC;--'},{...base,size:500},{...base,page:-1},{...base,search:'a'.repeat(4097)},{...base,filter:{column:'name',operator:'= 1;--',value:''}}])assert.throws(()=>db.page(q));
  assert.throws(()=>db.connection.exec('DELETE FROM records'),/readonly|read.only/i);assert.equal(db.count('records'),301);
 });
}));
test('metadata, unusual names, foreign keys, NULL, empty text, NUL, int64 and BLOB types are preserved',async()=>fixture(async(path,_dir,w)=>{
 w.exec('CREATE TABLE records(id INTEGER PRIMARY KEY, parent INTEGER REFERENCES records(id), value TEXT, data BLOB, large INTEGER);');
 w.prepare('INSERT INTO records VALUES(?,?,?,?,?)').run(1,null,'',Buffer.from([0,255,1]),9223372036854775807n);
 w.prepare('INSERT INTO records VALUES(?,?,?,?,?)').run(2,1,'a\0b',Buffer.alloc(0),-9223372036854775808n);
 const odd='odd"; table';w.exec(`CREATE TABLE ${quoteIdentifier(odd)} (${quoteIdentifier('select " value')} TEXT)`);w.prepare(`INSERT INTO ${quoteIdentifier(odd)} VALUES(?)`).run('safe');
 await snapshot(path,async db=>{
  const table=db.tables.find(t=>t.name==='records')!;assert.equal(table.columns[1].foreign,'records.id');
  const p=db.page(base);assert.equal(p.rows[0][1].type,'null');assert.equal(p.rows[0][2].value,'');assert.equal(p.rows[0][3].type,'blob');assert.equal(p.rows[0][3].value,'00FF01');assert.equal(p.rows[0][4].value,'9223372036854775807');assert.equal(p.rows[1][4].value,'-9223372036854775808');assert.equal(p.rows[1][2].value,'a\0b');
  assert.equal(db.page({...base,table:odd}).rows[0][0].value,'safe');
  assert.equal(db.page({...base,filter:{column:'parent',operator:'isNull',value:''}}).total,1);
  assert.equal(db.page({...base,filter:{column:'parent',operator:'notNull',value:''}}).total,1);
 });
}));
test('large cells are bounded for pages, fetched individually for inspection, and exported without truncation',async()=>fixture(async(path,dir,w)=>{
 w.exec('CREATE TABLE records(id INTEGER PRIMARY KEY, value TEXT, data BLOB)');const value='x'.repeat(100_000)+'\0tail';const blob=Buffer.alloc(100_000,42);w.prepare('INSERT INTO records VALUES(?,?,?)').run(1,value,blob);
 await snapshot(path,async db=>{
  const p=db.page(base);assert.equal(p.rows[0][1].truncated,true);assert.equal(p.rows[0][2].truncated,true);assert.ok(p.rows[0][1].value.length<=4096);assert.equal(db.cell(base,0,1).value,value);assert.equal(db.cell(base,0,2).value,blob.toString('hex').toUpperCase());
  assert.throws(()=>db.cell(base,-1,0),/Invalid cell/);assert.throws(()=>db.cell(base,0,99),/Invalid cell/);
  const target=join(dir,'out.json');assert.equal(await db.export(base,'json',target),1);const rows=JSON.parse(await readFile(target,'utf8'));assert.equal(rows[0].value,value);assert.equal(rows[0].data.hex,blob.toString('hex'));
 });
}));
test('exports stream all filtered records in order and escape CSV; JSON retains types',async()=>fixture(async(path,dir,w)=>{
 w.exec('CREATE TABLE records(id INTEGER PRIMARY KEY, value TEXT)');const insert=w.prepare('INSERT INTO records VALUES(?,?)');for(let i=0;i<80;i++)insert.run(i,i===70?'comma, quote"\nline':`value ${i}`);
 await snapshot(path,async db=>{
  const q={...base,sort:'id',descending:true,filter:{column:'id',operator:'gte' as const,value:'70'}};
  const json=join(dir,'out.json');assert.equal(await db.export(q,'json',json),10);const rows=JSON.parse(await readFile(json,'utf8'));assert.equal(rows.length,10);assert.equal(rows[0].id,79);assert.equal(rows[9].value,'comma, quote"\nline');
  const csv=join(dir,'out.csv');await db.export(q,'csv',csv);const text=await readFile(csv,'utf8');assert.ok(text.startsWith('"id","value"\r\n"79"'));assert.ok(text.includes('"comma, quote""\nline"'));
 });
}));
test('WAL snapshots include committed pages, exclude uncommitted frames, and never change source bytes or timestamps',async()=>fixture(async(path,_dir,w)=>{
 w.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE records(id INTEGER PRIMARY KEY,value TEXT); INSERT INTO records VALUES(1,\'committed\');');
 w.exec('BEGIN; INSERT INTO records VALUES(2,\'uncommitted\');');
 const paths=[path,path+'-wal',path+'-shm'];const before=await Promise.all(paths.map(async p=>({bytes:await readFile(p),stat:await stat(p)})));
 await snapshot(path,async db=>{assert.equal(db.count('records'),1);assert.equal(db.page(base).rows[0][1].value,'committed');});
 for(let i=0;i<paths.length;i++){assert.deepEqual(await readFile(paths[i]),before[i].bytes);assert.equal((await stat(paths[i])).mtimeMs,before[i].stat.mtimeMs);}
 w.exec('COMMIT');await snapshot(path,async db=>{assert.equal(db.count('records'),2);});
}));
test('WAL replay handles repeated pages, large transactions, trailing partial frames and empty tables',async()=>fixture(async(path,_dir,w)=>{
 w.exec('PRAGMA page_size=512; VACUUM; PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE records(id INTEGER PRIMARY KEY,value TEXT); CREATE TABLE empty(id);');
 const insert=w.prepare('INSERT INTO records VALUES(?,?)');w.exec('BEGIN');for(let i=0;i<500;i++)insert.run(i,'original'.repeat(100));w.exec('COMMIT');w.exec("UPDATE records SET value='updated' WHERE id%2=0");
 await appendFile(path+'-wal',Buffer.from('partial frame'));
 await snapshot(path,async db=>{assert.equal(db.count('records'),500);assert.equal(db.page(base).rows[0][1].value,'updated');assert.equal(db.count('empty'),0);});
}));
test('invalid, truncated and encrypted-looking files and active rollback journals fail clearly',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'sqlite-invalid-'));try{
  const path=join(dir,'bad.db');for(const data of [Buffer.alloc(0),Buffer.from('not sqlite'),Buffer.concat([Buffer.from('SQLite format 3\0'),Buffer.alloc(85)])]){await writeFile(path,data);await assert.rejects(createSnapshot(path),/SQLite|page size/);}
 }finally{await rm(dir,{recursive:true,force:true});}
 await fixture(async(path,_dir,w)=>{w.exec('CREATE TABLE records(id); INSERT INTO records VALUES(1)');await writeFile(path+'-journal',Buffer.from([0xd9,0xd5,5,0xf9,0x20,0xa1,0x63,0xd7]));await assert.rejects(createSnapshot(path),/rollback journal/);await rm(path+'-journal');});
});
test('bundled worker opens on demand, queries in isolation, and cleans disk resources after termination',async()=>fixture(async(path,dir,w)=>{
 w.exec('CREATE TABLE records(id INTEGER PRIMARY KEY); INSERT INTO records VALUES(42)');
 const worker=join(dir,'sqliteWorker.js');await build({entryPoints:['src/sqlite/worker.ts'],outfile:worker,bundle:true,platform:'node',format:'cjs',plugins:[{name:'runtime',setup(b){b.onResolve({filter:/^node-sqlite3-wasm$/},()=>({path:require.resolve('node-sqlite3-wasm'),external:true}));}}]});
 const client=await SqliteClient.create(path,worker);const temporary=(client as any).directory;
 try{const m=await client.request<SqliteMetadata>('open');assert.equal(m.tables[0].name,'records');const page=await client.request<SqlitePage>('page',{query:base});assert.equal(page.rows[0][0].value,'42');assert.ok((await stat(temporary)).isDirectory());}finally{await client.dispose();}
 await assert.rejects(stat(temporary),{code:'ENOENT'});await assert.rejects(client.request('page',{query:base}),/closed/);
}));
