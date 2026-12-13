export interface PdfDefaults {
 scale:string;
 sidebar:boolean;
}

export function pdfDefaults(get:<T>(key:string,fallback:T)=>T):PdfDefaults {
 const scale=get<string>('pdf.default.scale','auto');
 return {
  scale:/^(auto|page-actual|page-fit|page-width)$/.test(scale)||(/^\d+(\.\d+)?$/.test(scale)&&Number(scale)>0)?scale:'auto',
  sidebar:get<boolean>('pdf.default.sidebar',false)===true,
 };
}
