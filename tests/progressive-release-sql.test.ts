import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,readdirSync} from "node:fs";
import {releaseOffsetSeconds} from "../src/domain/release-policy";
test("database release schedule matches policy for small and large bundles",()=>{
 const db=new DatabaseSync(":memory:");
 try{
  for(const file of readdirSync("migrations").filter(x=>x.endsWith(".sql")).sort()) db.exec(readFileSync("migrations/"+file,"utf8"));
  db.exec("INSERT INTO products(id,slug,title,category,price_cents) VALUES('p','p','PDF','Combos',3700); INSERT INTO orders(id,buyer_name,buyer_email,buyer_email_hash,status,total_cents,full_cents,provider_order_nsu,paid_at) VALUES('o','Aluno','a@example.test','hash','paid',3700,3700,'o','2026-12-07 12:00:00')");
  const base=Date.parse("2026-12-07T12:00:00Z")/1000;
  for(const count of [1,2,30,1000]){
   const item="item"+count;
   const product="p"+count;
   db.prepare("INSERT INTO products(id,slug,title,category,price_cents) VALUES(?,?,?,?,?)").run(product,product,"PDF","Combos",3700);
   db.prepare("INSERT INTO order_items(id,order_id,product_id,title_snapshot,price_snapshot_cents,original_key_snapshot) VALUES(?,?,?,?,?,?)").run(item,"o",product,"PDF",3700,"original.pdf");
   for(let i=0;i<count;i++)db.prepare("INSERT INTO order_item_files(id,order_item_id,title_snapshot,original_key_snapshot,position) VALUES(?,?,?,?,?)").run(item+"-"+i,item,"PDF","original.pdf",i);
   const rows=db.prepare("SELECT f.position,s.release_at FROM order_item_files f JOIN bundle_release_schedule s ON s.file_id=f.id WHERE f.order_item_id=? ORDER BY f.position").all(item) as {position:number;release_at:number}[];
   assert.equal(rows.length,count);
   for(const row of rows)assert.equal(row.release_at,base+releaseOffsetSeconds(row.position,count));
   if(count>1){assert.equal(rows.at(-1)!.release_at,base+7*86400);assert.equal(rows.filter(x=>x.release_at<=base+7*86400-1).length<count,true);}
  }
  db.exec("UPDATE orders SET paid_at=NULL");
  assert.equal((db.prepare("SELECT COUNT(*) n FROM bundle_release_schedule WHERE release_at IS NOT NULL").get() as {n:number}).n,0);
 }finally{db.close();}
});
