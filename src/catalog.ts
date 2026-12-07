import { Env, json } from "./infra";
import { PAGE_SIZE,pageOf,pageOffset } from "./domain/pagination";
import { releaseOffsetSeconds,DAY_SECONDS } from "./domain/release-policy";

type PublicProduct={
 id:string;slug:string;title:string;category:string;discipline:string|null;
 contest:string|null;description:string|null;price_cents:number;file_count:number;page_count:number|null;
};
const sharedSql=`
 SELECT p.id,p.slug,p.title,p.category,p.discipline,p.contest,p.description,p.price_cents,
  COUNT(f.id) AS file_count,
  CASE WHEN COUNT(f.id)>0 AND SUM(CASE WHEN f.page_count>0 THEN 1 ELSE 0 END)=COUNT(f.id)
   THEN SUM(f.page_count) ELSE NULL END AS page_count
 FROM products p LEFT JOIN product_files f ON f.product_id=p.id
`;
export async function listPublishedProducts(env:Env,offset=0,q="",category=""){
 offset=pageOffset(offset);
 q=q.trim().slice(0,140);category=category.trim().slice(0,40);
 const products=await env.DB.prepare(sharedSql+`
 WHERE p.status='published'
 AND (?='' OR p.category=?)
 AND (?='' OR instr(lower(p.title||' '||COALESCE(p.contest,'')||' '||COALESCE(p.discipline,'')),lower(?))>0)
 GROUP BY p.id ORDER BY p.created_at DESC,p.id DESC LIMIT ? OFFSET ?
 `).bind(category,category,q,q,PAGE_SIZE+1,offset).all<PublicProduct>();
 const page=pageOf(products.results,offset);
 return json({products:page.rows,nextOffset:page.nextOffset});
}
export async function getPublishedProduct(env:Env,slug:string,offset=0){
 offset=pageOffset(offset);
 const product=await env.DB.prepare(sharedSql+`
 WHERE p.slug=? AND p.status='published' GROUP BY p.id
 `).bind(slug).first<PublicProduct>();
 if(!product)return json({error:"Produto não encontrado"},404);
 // Public metadata only: never return original_key, R2 paths or unpublished files.
 const files=await env.DB.prepare(`
 SELECT title,CASE WHEN page_count>0 THEN page_count ELSE NULL END AS page_count
 FROM product_files WHERE product_id=? ORDER BY position,created_at,id LIMIT ? OFFSET ?
 `).bind(product.id,PAGE_SIZE+1,offset).all<{title:string;page_count:number|null}>();
 const page=pageOf(files.results,offset);
 return json({product,files:page.rows.map((file,i)=>({...file,release_day:releaseOffsetSeconds(offset+i,product.file_count)/DAY_SECONDS})),nextFileOffset:page.nextOffset});
}
