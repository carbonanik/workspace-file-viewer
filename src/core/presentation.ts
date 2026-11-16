/** A deliberately data-only scene graph. No document-supplied HTML or SVG executes. */
export interface SlideRun {
 text:string; size:number; font:string; color:string; bold?:boolean; italic?:boolean;
 underline?:boolean; strike?:boolean; spacing?:number; baseline?:number; link?:string;
}
export interface SlideParagraph {
 runs:SlideRun[]; align:string; before:number; after:number; lineHeight:number;
 margin:number; indent:number; bullet?:string;
}
export interface SlideText {
 paragraphs:SlideParagraph[]; inset:[number,number,number,number]; anchor:string;
 wrap:boolean; vertical?:boolean;
}
export type SlideFill = string | {stops:{offset:number;color:string}[];angle:number};
export interface SlideNode {
 kind:'shape'|'image'|'group'|'unsupported'; name:string;
 x:number;y:number;width:number;height:number;rotation:number;flipH?:boolean;flipV?:boolean;
 geometry?:string;path?:string;fill?:SlideFill;stroke?:string;strokeWidth?:number;dash?:boolean;
 head?:boolean;tail?:boolean;shadow?:{color:string;blur:number;x:number;y:number};
 text?:SlideText;image?:string;crop?:[number,number,number,number];opacity?:number;
 children?:SlideNode[];viewBox?:[number,number,number,number];link?:string;
}
export interface PresentationSlide {
 number:number;text:string;title:string;notes:string;hidden:boolean;
 background:SlideFill;nodes:SlideNode[];warnings:string[];
}
export interface Presentation {
 width:number;height:number;slides:PresentationSlide[];images:Record<string,string>;
}
