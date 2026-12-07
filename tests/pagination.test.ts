import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,readdirSync} from "node:fs";
import {listPublishedProducts,getPublishedProduct} from "../src/catalog";
import {adminProducts} from "../src/admin";
import {productFiles} from "../src/product-files";
test("catalog, admin and PDF list have no overall 50/100 item ceiling",async()=>{
 const db=new DatabaseSync(":memory:");
 try{
  for(const file of readdirSync("migrations").filter(x=>x.endsWith(".sql")).sort())db.exec(readFileSync("migrations/"+file,"utf8"));
  for(let i=0;i<125;i++){
   const id="p"+String(i).padStart(3,"0");
   db.prepare("INSERT INTO products(id,slug,title,category,price_cents) VALUES(?,?,?,?,?)").run(id,id,i===0?"Cronograma exclusivo":"PDF "+i,"Combos",3700);
   const n=i===0?120:1;
   for(let j=0;j<n;j++)db.prepare("INSERT INTO product_files(id,product_id,title,original_key,position,size_bytes,page_count) VALUES(?,?,?,?,?,?,?)").run(id+"-"+j,id,"Arquivo "+j,"private/"+id+"-"+j,j,1024,1);
   db.prepare("UPDATE products SET status='published' WHERE id=?").run(id);
  }
  const env:any={DB:{prepare(sql:string){const stmt=db.prepare(sql);const wrap=(args:any[])=>({async first(){return stmt.get(...args)},async all(){return {results:stmt.all(...args)}}});return {...wrap([]),bind(...args:any[]){return wrap(args)}}}}};
  let offset:number|null=0,ids:string[]=[];
  do{const d=await (await listPublishedProducts(env,offset)).json() as any;ids.push(...d.products.map((p:any)=>p.id));offset=d.nextOffset}while(offset!==null);
  assert.equal(new Set(ids).size,125);
  const search=await (await listPublishedProducts(env,0,"Cronograma")).json() as any;assert.equal(search.products[0].id,"p000");
  const page=await (await getPublishedProduct(env,"p000",100)).json() as any;assert.equal(page.files.length,20);assert.equal(page.files.at(-1).release_day,7);assert.equal(page.nextFileOffset,null);assert.ok(!JSON.stringify(page).includes("private/"));
  const admin=await (await adminProducts(new Request("https://example.test/api/admin/products?offset=100"),env)).json() as any;assert.equal(admin.products.length,25);
  const internal=await (await productFiles(env,"p000",100)).json() as any;assert.equal(internal.files.length,20);
 }finally{db.close();}
});
