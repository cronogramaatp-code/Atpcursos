export const PAGE_SIZE=50;
export function pageOffset(raw:unknown):number {
 const n=typeof raw==="number"?raw:typeof raw==="string"&&/^\d+$/.test(raw)?Number(raw):0;
 return Number.isSafeInteger(n)&&n>=0?n:0;
}
export function pageOf<T>(rows:T[],offset:number){
 return {rows:rows.slice(0,PAGE_SIZE),nextOffset:rows.length>PAGE_SIZE?offset+PAGE_SIZE:null};
}
