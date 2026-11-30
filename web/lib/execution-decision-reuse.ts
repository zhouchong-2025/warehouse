import {createHash} from 'node:crypto';
type ReuseCounts={hits:number;misses:number};
export type ExecutionReuseContext={owner:object;releaseId:string;namespace:string;enabled:boolean;signal?:AbortSignal;metrics?:ReuseCounts & {candidateReview?:ReuseCounts}};
type Entry={expires:number;value:unknown};
const buckets=new WeakMap<object,Map<string,Entry>>();
const TTL=600_000,MAX_ENTRIES=32,MAX_BYTES=64_000;
export function completedDecisionSlot<T>(context:ExecutionReuseContext|undefined,input:unknown,valid:(value:T)=>boolean,now=Date.now){
 if(!context?.enabled||!context.releaseId||!context.namespace)return;
 const key=createHash('sha256').update(JSON.stringify(['mapping-conflicts-v1',context.releaseId,context.namespace,input])).digest('hex');
 let bucket=buckets.get(context.owner);if(!bucket){bucket=new Map();buckets.set(context.owner,bucket);}
 for(const[k,e]of bucket)if(e.expires<=now())bucket.delete(k);
 const entries=bucket;
 return {
  read():T|undefined {
   context.signal?.throwIfAborted();
   const entry=entries.get(key);
   if(!entry)return;
   const value=structuredClone(entry.value) as T;
   if(entry.expires>now()&&valid(value))return value;
   entries.delete(key);
  },
  remember(value:T) {
   context.signal?.throwIfAborted();
   if(!valid(value)||Buffer.byteLength(JSON.stringify(value),'utf8')>MAX_BYTES)return;
   if(entries.size>=MAX_ENTRIES&&!entries.has(key))entries.delete(entries.keys().next().value!);
   entries.set(key,{expires:now()+TTL,value:structuredClone(value)});
  },
 };
}

/** Completed semantic decisions only. Do not share pending calls across requests. */
export async function reuseCompletedDecision<T>(context:ExecutionReuseContext|undefined,input:unknown,run:()=>Promise<T>,valid:(value:T)=>boolean,now=Date.now):Promise<{value:T;status:'hit'|'miss'}>{
 context?.signal?.throwIfAborted();
 const slot=completedDecisionSlot(context,input,valid,now);
 if(!slot)return {value:await run(),status:'miss'};
 const cached=slot.read();
 if(cached!==undefined){if(context?.metrics)context.metrics.hits++;return {value:cached,status:'hit'};}
 if(context?.metrics)context.metrics.misses++;
 const value=await run();slot.remember(value);
 return{value,status:'miss'};
}
