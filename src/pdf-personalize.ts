import { PDFDocument, degrees, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";

/** Compact purchase reference stamped on every page. Traceable back to orders.id. */
export function purchaseRef(orderId:string):string{
 const v=typeof orderId==="string"?orderId.trim().toLowerCase():"";
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v))return "";
 return "PEDIDO-"+v.slice(0,8).toUpperCase()+"-"+v.slice(-4).toUpperCase();
}

const stamp=((value:string)=>value.replace(/[<>\x00-\x1f]/g," ").replace(/\s+/g," ").trim().slice(0,48));

/**
 * Stamp the exact buyer identity plus a traceable purchase reference using an
 * OFL-licensed Unicode font. Never normalize, transliterate or strip buyer names.
 */
export async function personalize(source:ArrayBuffer,name:string,email:string,fontBytes:ArrayBuffer,reference="") {
 const doc=await PDFDocument.load(source,{ignoreEncryption:false});
 doc.registerFontkit(fontkit);
 const font=await doc.embedFont(fontBytes,{subset:true});
 const buyer=name.trim();
 const recipient=email.trim();
 if(!buyer||!recipient)throw Error("EMPTY_WATERMARK_IDENTITY");
 const ref=stamp(reference);
 const suffix=ref?" | "+ref:"";
 const centered="EXCLUSIVO: "+buyer+" | "+recipient+suffix;
 const footer="ATPCursos | "+buyer+" | "+recipient+suffix;
 const pages=doc.getPages();
 if(!pages.length)throw Error("PDF_WITHOUT_PAGES");
 for(const page of pages){
  const {width,height}=page.getSize();
  const size=Math.max(6,Math.min(16,(width*0.69)/Math.max(1,font.widthOfTextAtSize(centered,1))));
  page.drawText(centered,{
   x:width*0.09,y:height*0.51,size,font,rotate:degrees(25),
   color:rgb(.24,.36,.58),opacity:.16
  });
  const fs=Math.max(5,Math.min(8,(width-32)/Math.max(1,font.widthOfTextAtSize(footer,1))));
  page.drawText(footer,{
   x:16,y:Math.min(17,height*.027),size:fs,font,
   color:rgb(.22,.32,.47),opacity:.58
  });
 }
 return doc.save();
}
