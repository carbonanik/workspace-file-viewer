/** The only operations accepted by the SQLite worker. SQL never crosses the webview boundary. */
export const SQLITE_EXTENSIONS=['.sqlite','.sqlite3','.db','.db3'];
export interface SqliteColumn {name:string;type:string;primary:boolean;foreign?:string;}
export interface SqliteTable {name:string;columns:SqliteColumn[];count?:number;error?:string;}
export type FilterOperator='contains'|'equals'|'notEquals'|'gt'|'gte'|'lt'|'lte'|'isNull'|'notNull';
export interface SqliteFilter {column:string;operator:FilterOperator;value:string;}
export interface SqliteQuery {table:string;page:number;size:number;search:string;sort?:string;descending:boolean;filter?:SqliteFilter;}
export interface SqliteCell {type:'null'|'text'|'integer'|'real'|'blob';value:string;bytes?:number;truncated?:boolean;}
export interface SqlitePage {query:SqliteQuery;rows:SqliteCell[][];total:number;}
export interface SqliteMetadata {tables:SqliteTable[];size:number;modified:number;refreshed:number;}
export function quoteIdentifier(name:string):string {return '"'+name.replaceAll('"','""')+'"';}
export function validateQuery(input:unknown,tables:SqliteTable[]):SqliteQuery {
 if(!input||typeof input!=='object')throw new Error('Invalid table request.');
 const q=input as SqliteQuery;const table=tables.find(t=>t.name===q.table);
 if(!table)throw new Error('The selected table no longer exists. Refresh the database.');
 if(![25,50,100,250].includes(q.size)||!Number.isSafeInteger(q.page)||q.page<0||q.page>Number.MAX_SAFE_INTEGER/q.size)throw new Error('Invalid page.');
 if(typeof q.search!=='string'||q.search.length>4096)throw new Error('Search is too long (maximum 4096 characters).');
 const columns=new Set(table.columns.map(c=>c.name));
 if(q.sort!==undefined&&!columns.has(q.sort))throw new Error('Invalid sort column.');
 let filter:SqliteFilter|undefined;
 if(q.filter){const f=q.filter;if(!columns.has(f.column)||!['contains','equals','notEquals','gt','gte','lt','lte','isNull','notNull'].includes(f.operator)||typeof f.value!=='string'||f.value.length>4096)throw new Error('Invalid filter.');filter={column:f.column,operator:f.operator,value:f.value};}
 return {table:q.table,page:q.page,size:q.size,search:q.search,sort:q.sort,descending:q.descending===true,filter};
}
export function queryParts(q:SqliteQuery,columns:SqliteColumn[]):{where:string;order:string;values:(string|number)[]} {
 const conditions:string[]=[];const values:(string|number)[]=[];
 if(q.search){conditions.push('('+columns.map(c=>`instr(lower(CAST(${quoteIdentifier(c.name)} AS TEXT)), lower(?)) > 0`).join(' OR ')+')');columns.forEach(()=>values.push(q.search));}
 if(q.filter){const f=q.filter;const column=quoteIdentifier(f.column);
  if(f.operator==='isNull'||f.operator==='notNull')conditions.push(`${column} IS ${f.operator==='notNull'?'NOT ':''}NULL`);
  else if(f.operator==='contains'){conditions.push(`instr(lower(CAST(${column} AS TEXT)), lower(?)) > 0`);values.push(f.value);}
  else {const ops={equals:'=',notEquals:'<>',gt:'>',gte:'>=',lt:'<',lte:'<='};conditions.push(`${column} ${ops[f.operator]} ?`);values.push(f.value);}
 }
 const primary=columns.filter(c=>c.primary).map(c=>quoteIdentifier(c.name));
 const ordering=q.sort?[`${quoteIdentifier(q.sort)} ${q.descending?'DESC':'ASC'}`,...primary.filter(c=>c!==quoteIdentifier(q.sort!))]:primary;
 return {where:conditions.length?' WHERE '+conditions.join(' AND '):'',order:ordering.length?' ORDER BY '+ordering.join(', '):'',values};
}
