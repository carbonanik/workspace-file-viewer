import type { Adapter } from './types';
import { extensionOf } from './types';
export class AdapterRegistry {
  private readonly lookup=new Map<string,Adapter>();
  register(adapter:Adapter):void { for(const ext of adapter.extensions) {if(this.lookup.has(ext))throw new Error(`Duplicate format: ${ext}`);this.lookup.set(ext,adapter);} }
  find(filename:string):Adapter|undefined { return this.lookup.get(extensionOf(filename)); }
  supported():string[]{return [...this.lookup.keys()].sort();}
}
