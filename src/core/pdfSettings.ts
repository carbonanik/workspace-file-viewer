export interface PdfDefaults {
 cursor:'select'|'hand';
 scale:string;
 sidebar:boolean;
 scrollMode:'vertical'|'horizontal'|'wrapped'|'page';
 spreadMode:'none'|'odd'|'even';
}

export function pdfDefaults(get:<T>(key:string,fallback:T)=>T):PdfDefaults {
 const cursor=get<string>('pdf.default.cursor','select');
 const scale=get<string>('pdf.default.scale','auto');
 const scrollMode=get<string>('pdf.default.scrollMode','vertical');
 const spreadMode=get<string>('pdf.default.spreadMode','none');
 return {
  cursor:cursor==='hand'?'hand':'select',
  scale:/^(auto|page-actual|page-fit|page-width)$/.test(scale)||(/^\d+(\.\d+)?$/.test(scale)&&Number(scale)>0)?scale:'auto',
  sidebar:get<boolean>('pdf.default.sidebar',false)===true,
  scrollMode:['vertical','horizontal','wrapped','page'].includes(scrollMode)?scrollMode as PdfDefaults['scrollMode']:'vertical',
  spreadMode:['none','odd','even'].includes(spreadMode)?spreadMode as PdfDefaults['spreadMode']:'none',
 };
}
