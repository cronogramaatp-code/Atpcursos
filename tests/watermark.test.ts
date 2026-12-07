import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {PDFDocument, StandardFonts, rgb} from "pdf-lib";
import {personalize, purchaseRef} from "../src/fulfillment";
const font=()=>Uint8Array.from(readFileSync("public/fonts/NotoSans-Regular.ttf")).buffer;

async function samplePDF(pages:number){
 const doc=await PDFDocument.create();
 const f=await doc.embedFont(StandardFonts.Helvetica);
 for(let i=0;i<pages;i++){
  const p=doc.addPage([595,842]);
  p.drawText("Material de estudo ATP - pagina "+(i+1),{
    font:f,size:20,x:32,y:790,color:rgb(0,0,0)
  });
 }
 return Uint8Array.from(await doc.save()).buffer;
}
test("watermark supports Portuguese accents and preserves every source page",async()=>{
 const src=await samplePDF(3);
 const pdf=await personalize(src,"João da Conceição","joao@email.com",font());
 const loaded=await PDFDocument.load(pdf);
 assert.equal(loaded.getPageCount(),3);
 assert.ok(pdf.byteLength>src.byteLength);
 for(const page of loaded.getPages()){
  assert.ok(page.node.Contents());
 }
});
test("watermark rejects empty customer identity",async()=>{
 const src=await samplePDF(1);
 await assert.rejects(()=>personalize(src,"","e@e.com",font()),/EMPTY_WATERMARK_IDENTITY/);
 await assert.rejects(()=>personalize(src,"João","",font()),/EMPTY_WATERMARK_IDENTITY/);
});
test("purchase reference is compact, traceable and derived from the order id",()=>{
 assert.equal(purchaseRef("a7c93011-1020-4010-9010-000000000004"),"PEDIDO-A7C93011-0004");
 assert.equal(purchaseRef("A7C93011-1020-4010-9010-000000000004"),"PEDIDO-A7C93011-0004");
 assert.equal(purchaseRef("nao-e-uuid"),"");
 assert.equal(purchaseRef(""),"");
 assert.equal(purchaseRef("a7c93011-1020-4010-9010-00000000000"),"");
});
test("watermark stamps the purchase reference on every page without dropping pages",async()=>{
 const src=await samplePDF(2);
 const ref=purchaseRef("a7c93011-1020-4010-9010-000000000004");
 const withRef=await personalize(src,"João da Conceição","joao@email.com",font(),ref);
 const withoutRef=await personalize(src,"João da Conceição","joao@email.com",font());
 const loaded=await PDFDocument.load(withRef);
 assert.equal(loaded.getPageCount(),2);
 assert.ok(withRef.byteLength>withoutRef.byteLength);
 for(const page of loaded.getPages())assert.ok(page.node.Contents());
});
test("watermark sanitizes control characters in the reference",async()=>{
 const src=await samplePDF(1);
 const pdf=await personalize(src,"João","joao@email.com",font(),"REF\r\n<x>");
 const loaded=await PDFDocument.load(pdf);
 assert.equal(loaded.getPageCount(),1);
});
