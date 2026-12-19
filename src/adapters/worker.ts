import {parentPort, workerData} from 'node:worker_threads';
import type {ParseContext} from '../core/types';

interface WorkerInput {
  kind: 'spreadsheet' | 'presentation';
  data: Uint8Array;
  name: string;
  ctx: ParseContext;
}

async function run(): Promise<void> {
  const {kind, data, name, ctx} = workerData as WorkerInput;
  const adapter = kind === 'spreadsheet'
    ? (await import('./spreadsheets')).spreadsheetAdapter
    : (await import('./documents')).pptxAdapter;
  const preview = await adapter.parse(data, name, ctx);
  parentPort?.postMessage({ok: true, preview});
}

run().catch(error => {
  parentPort?.postMessage({ok: false, error: error instanceof Error ? error.message : String(error)});
});
