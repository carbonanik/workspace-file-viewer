import assert from 'node:assert/strict';
import test from 'node:test';
import {spreadsheetAdapter} from '../src/adapters/spreadsheets';

const context={maxRows:2,maxArchiveEntries:50};

test('renders CSV headers and multiline quoted fields while respecting the data row limit',async()=>{
  const data=new TextEncoder().encode('id,note\n001,"first, line\nsecond line"\n003,third\n004,fourth');
  const preview=await spreadsheetAdapter.parse(data,'sample.csv',context);
  const table=preview.tables?.[0];
  assert.equal(preview.kind,'table');
  assert.deepEqual(table?.columns,['id','note']);
  assert.deepEqual(table?.rows,[['001','first, line\nsecond line'],['003','third']]);
  assert.equal(table?.totalRows,3);
  assert.equal(table?.truncated,true);
});

test('renders TSV headers and values in the read-only delimited table',async()=>{
  const preview=await spreadsheetAdapter.parse(new TextEncoder().encode('left\tright\none\ttwo'),'sample.tsv',context);
  assert.equal(preview.format,'TSV');
  assert.deepEqual(preview.tables?.[0].columns,['left','right']);
  assert.deepEqual(preview.tables?.[0].rows,[['one','two']]);
  assert.equal(preview.tables?.[0].totalRows,1);
});
