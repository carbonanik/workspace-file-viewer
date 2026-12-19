import type JSZip from 'jszip';

export const MAX_ZIP_ENTRIES = 10_000;
export const MAX_ZIP_PART_BYTES = 32 * 1024 * 1024;
export const MAX_ZIP_EXPANDED_BYTES = 128 * 1024 * 1024;

export interface ZipBudgetOptions {
  maxEntries?: number;
  maxPartBytes?: number;
  maxExpandedBytes?: number;
  label?: string;
}

export interface ZipBudgetTracker {
  expanded: number;
}

function declaredSize(file: JSZip.JSZipObject): number {
  return (file as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0;
}

function budgetMessage(label: string, maxPartBytes: number, maxExpandedBytes: number): string {
  const partMB = Math.round(maxPartBytes / (1024 * 1024));
  const totalMB = Math.round(maxExpandedBytes / (1024 * 1024));
  return `${label} exceeds the ${totalMB} MB expanded preview budget or ${partMB} MB part limit.`;
}

/** Validate entry count and declared central-directory uncompressed sizes. */
export function checkZipDeclaredBudget(zip: JSZip, options: ZipBudgetOptions = {}): void {
  const maxEntries = options.maxEntries ?? MAX_ZIP_ENTRIES;
  const maxPartBytes = options.maxPartBytes ?? MAX_ZIP_PART_BYTES;
  const maxExpandedBytes = options.maxExpandedBytes ?? MAX_ZIP_EXPANDED_BYTES;
  const label = options.label ?? 'Archive';
  const files = Object.values(zip.files);
  if (files.length > maxEntries) {
    throw new Error(`${label} contains too many ZIP entries (limit: ${maxEntries.toLocaleString()}).`);
  }
  let expanded = 0;
  for (const file of files) {
    if (file.dir) continue;
    const size = declaredSize(file);
    if (size > maxPartBytes || expanded + size > maxExpandedBytes) {
      throw new Error(budgetMessage(label, maxPartBytes, maxExpandedBytes));
    }
    expanded += size;
  }
}

/** Read one ZIP entry while enforcing per-part and cumulative expanded byte limits. */
export async function readZipEntryBounded(
  file: JSZip.JSZipObject,
  tracker: ZipBudgetTracker,
  options: ZipBudgetOptions = {},
): Promise<Uint8Array> {
  const maxPartBytes = options.maxPartBytes ?? MAX_ZIP_PART_BYTES;
  const maxExpandedBytes = options.maxExpandedBytes ?? MAX_ZIP_EXPANDED_BYTES;
  const label = options.label ?? 'Archive';
  const declared = declaredSize(file);
  if (declared > maxPartBytes || tracker.expanded + declared > maxExpandedBytes) {
    throw new Error(budgetMessage(label, maxPartBytes, maxExpandedBytes));
  }
  const data = await file.async('uint8array');
  tracker.expanded += data.length;
  if (data.length > maxPartBytes || tracker.expanded > maxExpandedBytes) {
    throw new Error(budgetMessage(label, maxPartBytes, maxExpandedBytes));
  }
  return data;
}

/** Verify actual decompressed byte counts by streaming every ZIP entry in Node. */
export async function verifyZipStreamBudget(zip: JSZip, options: ZipBudgetOptions = {}): Promise<void> {
  checkZipDeclaredBudget(zip, options);
  const maxPartBytes = options.maxPartBytes ?? MAX_ZIP_PART_BYTES;
  const maxExpandedBytes = options.maxExpandedBytes ?? MAX_ZIP_EXPANDED_BYTES;
  const label = options.label ?? 'Archive';
  let expanded = 0;
  for (const file of Object.values(zip.files)) {
    if (file.dir) continue;
    await new Promise<void>((resolve, reject) => {
      const stream = file.nodeStream('nodebuffer') as NodeJS.ReadableStream & { destroy?(err?: Error): void };
      let partBytes = 0;
      let settled = false;
      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        stream.destroy?.();
        reject(err);
      };
      stream.on('data', (chunk: Uint8Array) => {
        partBytes += chunk.length;
        expanded += chunk.length;
        if (partBytes > maxPartBytes || expanded > maxExpandedBytes) {
          fail(new Error(budgetMessage(label, maxPartBytes, maxExpandedBytes)));
        }
      });
      stream.on('error', err => fail(err instanceof Error ? err : new Error(String(err))));
      stream.on('end', () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      });
    });
  }
}
