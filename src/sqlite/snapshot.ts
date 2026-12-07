import {open,stat,copyFile,mkdtemp,rm,truncate} from 'node:fs/promises';
import type {FileHandle} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

const MAGIC=Buffer.from('SQLite format 3\0');
async function signature(path:string):Promise<string>{try{const s=await stat(path,{bigint:true});return `${s.dev}:${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`;}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return 'missing';throw e;}}
async function read(handle:FileHandle,length:number,offset:number):Promise<Buffer>{const b=Buffer.alloc(length);const r=await handle.read(b,0,length,offset);return b.subarray(0,r.bytesRead);}
function checksum(b:Buffer,bigEndian:boolean,seed:[number,number]):[number,number]{let [a,c]=seed;for(let i=0;i<b.length;i+=8){a=(a+(bigEndian?b.readUInt32BE(i):b.readUInt32LE(i))+c)>>>0;c=(c+(bigEndian?b.readUInt32BE(i+4):b.readUInt32LE(i+4))+a)>>>0;}return [a,c];}

/** Replay committed WAL frames on a private disk copy. Never open the source for writing.
 * Validate the complete rolling checksum and salts; ignore incomplete/uncommitted tails.
 * Stat signatures around the copy detect checkpoint/writer races and trigger a retry.
 */
async function applyWal(path:string,target:string,pageSize:number):Promise<void>{
 let wal:FileHandle;try{wal=await open(path,'r');}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return;throw e;}
 try{
  const length=(await wal.stat()).size;if(length===0)return;
  const header=await read(wal,32,0);if(header.length<32)throw new Error('WAL header is incomplete. Retry after the writer finishes.');
  const magic=header.readUInt32BE(0);if(![0x377f0682,0x377f0683].includes(magic)||header.readUInt32BE(4)!==3007000||header.readUInt32BE(8)!==pageSize)throw new Error('Unsupported or invalid SQLite WAL file.');
  const bigEndian=magic===0x377f0683;let sum=checksum(header.subarray(0,24),bigEndian,[0,0]);
  if(sum[0]!==header.readUInt32BE(24)||sum[1]!==header.readUInt32BE(28))throw new Error('Invalid SQLite WAL header checksum.');
  let committed=0;let pages=0;
  for(let offset=32;offset+24+pageSize<=length;offset+=24+pageSize){
   const frame=await read(wal,24+pageSize,offset);
   if(frame.length!==24+pageSize||!frame.subarray(8,16).equals(header.subarray(16,24))||frame.readUInt32BE(0)===0)break;
   sum=checksum(frame.subarray(0,8),bigEndian,sum);sum=checksum(frame.subarray(24),bigEndian,sum);
   if(sum[0]!==frame.readUInt32BE(16)||sum[1]!==frame.readUInt32BE(20))break;
   if(frame.readUInt32BE(4)){committed=offset+24+pageSize;pages=frame.readUInt32BE(4);}
  }
  if(!committed)return;
  const output=await open(target,'r+');try{
   for(let offset=32;offset<committed;offset+=24+pageSize){const frame=await read(wal,24+pageSize,offset);const page=frame.readUInt32BE(0);if(page<=pages)await output.write(frame.subarray(24),0,pageSize,(page-1)*pageSize);}
  }finally{await output.close();}
  await truncate(target,pages*pageSize);
 }finally{await wal.close();}
}

export async function createSnapshot(source:string,ownedDirectory?:string):Promise<{path:string;directory:string;size:number;modified:number}> {
 const directory=ownedDirectory??await mkdtemp(join(tmpdir(),'workspace-sqlite-'));const path=join(directory,'snapshot.sqlite');
 try{
  for(let attempt=0;attempt<3;attempt++){
   const sources=[source,source+'-wal',source+'-journal'];
   const before=await Promise.all(sources.map(signature));
   const input=await open(source,'r');let header:Buffer;let info;try{header=await read(input,100,0);info=await input.stat();}finally{await input.close();}
   if(header.length<100||!header.subarray(0,16).equals(MAGIC))throw new Error('Unsupported file: this is not a valid SQLite 3 database.');
   const pageSize=header.readUInt16BE(16)===1?65536:header.readUInt16BE(16);
   if(pageSize<512||pageSize>65536||(pageSize&(pageSize-1)))throw new Error('Invalid SQLite page size.');
   if(before[2]!=='missing'){
    const journal=await open(source+'-journal','r').catch(()=>undefined);
    if(journal)try{const magic=await read(journal,8,0);if(magic.equals(Buffer.from([0xd9,0xd5,0x05,0xf9,0x20,0xa1,0x63,0xd7])))throw new Error('A rollback journal is active. Finish the writing transaction or recover the database with SQLite, then refresh.');}finally{await journal.close();}
   }
   await copyFile(source,path);
   try{if(header[18]===2||header[19]===2)await applyWal(source+'-wal',path,pageSize);}catch(e){const after=await Promise.all(sources.map(signature));if(before.some((s,i)=>s!==after[i]))continue;throw e;}
   const after=await Promise.all(sources.map(signature));if(before.some((s,i)=>s!==after[i]))continue;
   // The snapshot contains all committed WAL pages and is independent of sidecars.
   const output=await open(path,'r+');try{await output.write(Buffer.from([1,1]),0,2,18);}finally{await output.close();}
   return {path,directory,size:info.size,modified:info.mtimeMs};
  }
  throw new Error('The database is changing too quickly to take a consistent snapshot. Pause the writer and refresh.');
 }catch(e){await rm(directory,{recursive:true,force:true});throw e;}
}
