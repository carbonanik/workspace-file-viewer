import type {Adapter} from '../core/types';
import JSZip from 'jszip';
import PostalMime from 'postal-mime';
export const zipAdapter:Adapter={extensions:['.zip'],async parse(data,name,ctx){
 const zip=await JSZip.loadAsync(data);
 const names=Object.keys(zip.files);
 const entries=names.slice(0,ctx.maxArchiveEntries).map(n=>({name:n,size:((zip.files[n] as unknown as {_data?:{uncompressedSize?:number}})._data?.uncompressedSize)||0,directory:zip.files[n].dir}));
 return {kind:'archive',title:name,format:'ZIP',entries,notice:names.length>entries.length?`Showing ${entries.length} of ${names.length} entries. Archive contents are never executed or automatically extracted.`:'Archive contents are never executed or automatically extracted.'};
}};
export const emailAdapter:Adapter={extensions:['.eml'],async parse(data,name){
 const email=await new PostalMime().parse(data);
 const fields=[['From',email.from?.address??''],['To',(email.to??[]).map(x=>x.address).join(', ')],['Subject',email.subject??''],['Date',email.date??''],['Attachments',String(email.attachments.length)]].map(([label,value])=>({label,value}));
 const rawText=email.text??'[No plain-text body; HTML is intentionally not rendered]';
 const truncated=rawText.length>500000;
 return {kind:'email',title:name,format:'EML',fields,text:rawText.slice(0,500000),notice:truncated?'Body preview truncated to 500,000 characters. Remote content and embedded HTML are disabled for privacy.':'Remote content and embedded HTML are disabled for privacy.'};
}};
function unfold(v:string):string[]{return v.replace(/\r\n/g,'\n').replace(/\n[ \t]/g,'').split('\n');}
function valueOf(lines:string[],key:string):string{const line=lines.find(x=>x.split(':')[0].split(';')[0].toUpperCase()===key);return line?line.slice(line.indexOf(':')+1).replace(/\\n/gi,'\n').replace(/\\,/g,',').replace(/\\;/g,';'):'';}
export const calendarAdapter:Adapter={extensions:['.ics'],async parse(data,name){
 const lines=unfold(new TextDecoder().decode(data));const events=[];let block:string[]|null=null;
 for(const line of lines){if(line==='BEGIN:VEVENT'){block=[];continue;}if(line==='END:VEVENT'&&block){events.push({summary:valueOf(block,'SUMMARY'),start:valueOf(block,'DTSTART'),end:valueOf(block,'DTEND'),location:valueOf(block,'LOCATION')});block=null;continue;}if(block)block.push(line);}
 const limited=events.slice(0,1000);
 return {kind:'calendar',title:name,format:'ICS',events:limited,notice:events.length>limited.length?`Showing first ${limited.length.toLocaleString()} of ${events.length.toLocaleString()} events. Raw iCalendar date/time values are displayed; recurrence expansion and timezone conversion are not implemented.`:'Shows raw iCalendar date/time values. Recurrence expansion and timezone conversion are not implemented.'};
}};
