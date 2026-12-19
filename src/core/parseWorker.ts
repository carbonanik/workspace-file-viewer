import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {Worker} from 'node:worker_threads';
import type {ParseContext, Preview} from './types';

export type WorkerParseKind = 'spreadsheet' | 'presentation';

export class ParseCancelledError extends Error {
  constructor() {
    super('Preview loading was cancelled.');
    this.name = 'ParseCancelledError';
  }
}

export class CancelToken {
  private cancelled = false;
  private listeners = new Set<() => void>();

  get aborted(): boolean {
    return this.cancelled;
  }

  abort(): void {
    if (this.cancelled) return;
    this.cancelled = true;
    for (const listener of this.listeners) listener();
    this.listeners.clear();
  }

  onAbort(listener: () => void): () => void {
    if (this.cancelled) {
      listener();
      return () => {};
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

/** Run an adapter parse inside a cancellable worker thread when the worker bundle exists. */
export function parseInWorker(
  kind: WorkerParseKind,
  data: Uint8Array,
  name: string,
  ctx: ParseContext,
  token: CancelToken,
  workerPath = join(__dirname, 'parseWorker.js'),
): Promise<Preview> | undefined {
  if (!existsSync(workerPath)) return undefined;
  return new Promise<Preview>((resolve, reject) => {
    if (token.aborted) {
      reject(new ParseCancelledError());
      return;
    }
    const worker = new Worker(workerPath, {
      workerData: {kind, data: Uint8Array.from(data), name, ctx},
    });
    let settled = false;
    let disposeAbort = () => {};
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      disposeAbort();
      fn();
    };
    disposeAbort = token.onAbort(() => finish(() => {
      void worker.terminate();
      reject(new ParseCancelledError());
    }));
    worker.on('message', (msg: {ok?: boolean; preview?: Preview; error?: string}) => {
      finish(() => {
        void worker.terminate();
        if (msg?.ok && msg.preview) resolve(msg.preview);
        else reject(new Error(msg?.error || 'Failed to parse document preview.'));
      });
    });
    worker.on('error', err => finish(() => reject(err)));
    worker.on('exit', code => finish(() => {
      if (code !== 0) reject(new Error(`Preview worker stopped (${code}). Reload to try again.`));
    }));
  });
}
