import {catalogRowChecks} from './catalog-row-checks';
import {coverGroups,manufacturerGroup,manufacturerScopeAllows} from './candidate-coverage';
import {catalogProvesPrimaryClass,matchesMainDeviceIdentity} from './device-identity';
import {searchFieldRoleIssue,type EngineeringRequirement,type EngineeringUnderstanding} from './engineering-understanding';
import type {EngineeringReview} from './engineering-review';
import {requirementOptional,type ExecutionAudit} from './execution-contract';
import type {FaeResearch} from './fae-research';
import {searchProductKnowledge,type ProductKnowledgeIndex} from './product-knowledge';
import type {LedgerEntry,RequirementLedger} from './requirement-ledger';
import {requirementScope,restrictUnscopedBinding,scopedFieldAllowed} from './requirement-scope';
import {PARAMETERS,evaluateRequirement,parseParameterRequirements,type FactProduct,type ParameterId} from './selection-spec';
import {sourceFactsForProduct,type VerifiedSource} from './source-facts';
import {compileBoundScalar,validParameter,type PlannedParameter,type WholeQueryPlan} from './whole-query-plan';

type Model={pn:string;vendor:string};
type Row=Model&{branch?:number;tier?:number;requirementLedger?:RequirementLedger};
type Gap={branch:number;requirementId:string;kind:'execution_failed'|'evidence_conflict'|'candidate_not_screened'|'evidence_not_applied'|'evidence_insufficient';models:Model[]};
type Diagnosis={branch:number;requirementId:string;source:string;kind:Gap['kind'];reason:string;models:Model[]};
type Attempt={kind:Gap['kind'];branch:number;requirementId:string;source:string;mappingRecovered:boolean;
  reads:(Model&{pages:{document:string;page:number}[];verdict:'supported'|'contradicted'|'pending';evidence:VerifiedSource[]})[]};
export type RecoveryAudit={releaseId:string;diagnoses:Diagnosis[];attempts:Attempt[];unvisited:number;passes:0|1;
  status:'no_local_proof'|'applied'|'kept_original';providerCalls:0;reason:string};
const key=(row:Model)=>`${row.vendor}:${row.pn}`;
const sourceKey=(source:VerifiedSource)=>JSON.stringify([source.factId,source.documentSha256,source.factsSha256,source.page,source.locator,source.originalHeader,source.originalValue,source.scope,source.rating]);
const reason:Record<Gap['kind'],string>={
  execution_failed:'必需条件未进入筛选，复查原条件绑定',
  evidence_conflict:'同一条件出现冲突，按型号重核来源和口径',
  candidate_not_screened:'资料读到的型号未进入结果，核对该型号能否按原条件筛选',
  evidence_not_applied:'已有该型号的原厂线索，但尚未成为可执行结论，复查字段和工况',
  evidence_insufficient:'本次已查证据不足以覆盖原条件，仍需核对对应工况或原厂字段',
};
const diagnosisOrder:Gap['kind'][]=['execution_failed','evidence_conflict','candidate_not_screened','evidence_not_applied','evidence_insufficient'];
const ownFacts=(knowledge:ProductKnowledgeIndex,model:Model)=>knowledge.packets.get(key(model))?.facts
  .filter(f=>f.scope==='self'&&!f.applicability&&f.source.scope==='catalog_model')||[];

function readEvidence(entry:LedgerEntry,knowledge:ProductKnowledgeIndex,model:Model){
  const cited=[...entry.evidence,...(entry.review?.status==='supported'?entry.review.evidence||[]:[])];
  if(!cited.length)return false;
  const owned=new Set(ownFacts(knowledge,model).map(f=>sourceKey(f.source)));
  return cited.some(s=>owned.has(sourceKey(s)));
}

function possibleMapping(query:string,r:EngineeringRequirement,categories:string[]):PlannedParameter|undefined {
  if(r.verification!=='parameter'||r.knowledgeBasis==='uncertain'||r.comparisonMetric||r.bindingDeferral
    ||r.rejectedSearchFields?.length||r.bindingFailures?.length||r.evidenceQuery||r.searchFields.length!==1)return;
  const field=r.searchFields[0] as ParameterId;
  const scope=requirementScope(r);
  if(!Object.hasOwn(PARAMETERS,field)||searchFieldRoleIssue(r.role,field)
    ||restrictUnscopedBinding(scope)&&!scopedFieldAllowed(scope,field))return;
  const scalar=compileBoundScalar(query,r.source,field,categories);
  if(scalar)return {...scalar,requirementId:r.id};
  // This fallback accepts only a complete, single typed range or an exact
  // directional allocation. A numeric fragment cannot stand in for a clause.
  const parsed=parseParameterRequirements(r.source).requirements;
  if(parsed.length!==1)return;
  const [q]=parsed;
  if(q.field!==field||!q.operator||!q.values||!q.unit||q.source?.text!==r.source||
    !(q.values.length===2&&['covers','between'].includes(q.operator)||field==='channelDirections'&&q.operator==='eq'))return;
  const mapping:PlannedParameter={requirementId:r.id,field,operator:q.operator,values:q.values,unit:q.unit,source:r.source,strength:'must'};
  return validParameter(query,mapping,categories)?mapping:undefined;
}

export function planPostScreenRecovery(args:{
  query:string;releaseId:string;vendor:string|null;understanding:EngineeringUnderstanding;plan:WholeQueryPlan;
  execution:ExecutionAudit;rows:Row[];leads:Model[];excluded?:Model[];products:Map<string,FactProduct>;knowledge:ProductKnowledgeIndex;research?:FaeResearch;
}){
  const {query,releaseId,vendor,understanding:u,execution,rows,leads,products,knowledge,research}=args;
  if(knowledge.releaseId!==releaseId)return;
  const gaps=new Map<string,Gap>();
  const completeBranches=new Set(rows.filter(r=>r.tier===1).map(r=>r.branch??0));
  const unexecuted=new Set(execution.items.filter(i=>i.required&&i.status==='execution_failed')
    .map(i=>`${i.branch}:${i.requirementId}`));
  const add=(branch:number,requirementId:string,kind:Gap['kind'],model?:Model)=>{
    const r=u.requirements.find(r=>r.id===requirementId);
    if(!args.plan.branches[branch]||!r||requirementOptional(r)||r.verification==='clarification')return;
    const id=`${branch}:${requirementId}:${kind}`;
    const gap=gaps.get(id)||{branch,requirementId,kind,models:[]};
    if(model&&!gap.models.some(p=>key(p)===key(model)))gap.models.push({pn:model.pn,vendor:model.vendor});
    gaps.set(id,gap);
  };
  for(const item of execution.items){
    if(item.required&&item.status==='execution_failed'&&!completeBranches.has(item.branch))
      add(item.branch,item.requirementId,'execution_failed');
  }
  for(const row of rows){
    const branch=row.branch??0;
    for(const e of row.requirementLedger?.entries||[]){
      if(e.status==='conflict')add(branch,e.requirementId,'evidence_conflict',row);
      if(e.status!=='unknown'||!e.required||completeBranches.has(branch)||unexecuted.has(`${branch}:${e.requirementId}`))continue;
      add(branch,e.requirementId,readEvidence(e,knowledge,row)?'evidence_not_applied':'evidence_insufficient',row);
    }
    if(research?.findingsReview==='reviewed')for(const f of research.findings)
      if(f.status==='source_conflict'&&f.pn===row.pn&&f.vendor===row.vendor)add(branch,f.requirementId,'evidence_conflict',row);
  }
  const accounted=new Set([...rows,...(args.excluded||[])].map(key));
  if(research?.findingsReview==='reviewed')for(const f of research.findings){
    if(f.status!=='source_support'||!f.pn||!f.vendor)continue;
    const model={pn:f.pn,vendor:f.vendor};
    if(accounted.has(key(model)))continue;
    const owned=ownFacts(knowledge,model);
    if(!f.references.some(ref=>!ref.explorationOnly&&!ref.truncated&&ref.kind==='model_fact'
      &&ref.pn===model.pn&&ref.vendor===model.vendor&&owned.some(fact=>fact.id===ref.sourceId&&fact.source.documentSha256===ref.sha256)))continue;
    const product=products.get(key(model));
    if(!product)continue;
    for(const [branch,contract] of args.plan.branches.entries()){
      if(!completeBranches.has(branch)&&matchesMainDeviceIdentity(product,contract.must.map(t=>t.tag)))
        add(branch,f.requirementId,'candidate_not_screened',model);
    }
  }
  if(!gaps.size)return;

  const plan=structuredClone(args.plan);
  const prioritized=new Set<string>();
  const mechanicalSupport=new Map<string,Set<string>>();
  const attempts:Attempt[]=[];
  const ordered=[...gaps.values()].sort((a,b)=>diagnosisOrder.indexOf(a.kind)-diagnosisOrder.indexOf(b.kind));
  const actionable=ordered.filter(g=>g.kind!=='evidence_insufficient');
  for(const gap of actionable.slice(0,3)){
    const r=u.requirements.find(r=>r.id===gap.requirementId)!;
    const branch=plan.branches[gap.branch];
    const categories=branch.must.map(t=>t.tag);
    const lookup=[...gap.models,...(gap.kind==='execution_failed'?[...leads,...searchProductKnowledge(knowledge,
      [categories.join(' '),r.source,...r.searchFields.map(f=>PARAMETERS[f as ParameterId]?.label||f)].join(' '),8).map(x=>x.packet)]:[])];
    const mapping=gap.kind==='execution_failed'&&!(branch.parameters||[]).some(p=>p.requirementId===r.id)
      ? possibleMapping(query,r,categories):undefined;
    let qualifiedMapping=false;
    const attempt:Attempt={kind:gap.kind,branch:gap.branch,requirementId:r.id,source:r.source,mappingRecovered:false,reads:[]};
    const distinct=[...new Map(lookup.map(row=>[key(row),row])).values()];
    for(const model of coverGroups(distinct,distinct.length,m=>manufacturerGroup(m.vendor))){
      const product=products.get(key(model));
      if(!product||product._selection_status==='identity_unverified'||vendor&&vendor!==model.vendor&&vendor!==manufacturerGroup(model.vendor)
        ||!manufacturerScopeAllows(model.vendor,u)||!matchesMainDeviceIdentity(product,categories))continue;
      if(categories.some(tag=>['降压','升压'].includes(tag))&&!categories.some(tag=>['降压','升压'].includes(tag)&&catalogProvesPrimaryClass(product,tag)))continue;
      const exact=ownFacts(knowledge,model);
      if(!exact.length)continue;
      const owned=new Set(exact.map(f=>sourceKey(f.source)));
      const valid=(evidence:VerifiedSource[])=>evidence.length>0&&evidence.every(s=>owned.has(sourceKey(s)));
      const row=catalogRowChecks(product,u).find(c=>c.requirementId===r.id&&c.proofKey==='catalog.completeClause'
        &&c.status!=='unknown'&&valid(c.evidence));
      const numeric=mapping&&evaluateRequirement(product,{field:mapping.field,operator:mapping.operator,values:mapping.values,unit:mapping.unit,
        strength:mapping.strength,id:r.id,tag:r.source,kind:'parameter',
        source:{text:r.source,start:0,end:r.source.length,origin:'rule'}});
      const refs=numeric?.evidence.flatMap(e=>e.source.verified?[e.source.verified]:[])||[];
      const usableNumeric=!!numeric&&numeric.status!=='unknown'&&refs.length===numeric.evidence.length&&valid(refs);
      if(usableNumeric)qualifiedMapping=true;
      const verdict=row?.status==='supported'||row?.status==='contradicted'?row.status
        :usableNumeric?(numeric.status==='matched'?'supported':'contradicted'):'pending';
      const evidence=row?.evidence||(usableNumeric?refs:[]);
      if(verdict==='supported'){
        prioritized.add(key(model));
        if(gap.kind==='evidence_conflict'&&row)mechanicalSupport.set(key(model)+'\0'+r.id,new Set(evidence.map(sourceKey)));
      }
      attempt.reads.push({pn:model.pn,vendor:model.vendor,verdict,evidence,
        pages:[...new Map(exact.map(f=>[`${f.source.document}:${f.source.page}`,{document:f.source.document,page:f.source.page}])).values()].slice(0,8)});
      if(attempt.reads.length===8)break;
    }
    if(mapping&&qualifiedMapping){
      branch.parameters=[...(branch.parameters||[]),mapping];
      attempt.mappingRecovered=true;
    }
    attempts.push(attempt);
  }
  const repaired=new Set(attempts.filter(a=>a.mappingRecovered
    &&plan.branches.every(branch=>branch.parameters?.some(p=>p.requirementId===a.requirementId&&p.source===a.source)))
    .map(a=>a.requirementId));
  plan.unresolved=plan.unresolved.filter(item=>!item.requirementId||!repaired.has(item.requirementId)
    ||!attempts.some(a=>a.requirementId===item.requirementId&&a.source===item.source&&a.mappingRecovered));
  const diagnoses=ordered.slice(0,12).map(g=>({branch:g.branch,requirementId:g.requirementId,
    source:u.requirements.find(r=>r.id===g.requirementId)!.source,kind:g.kind,reason:reason[g.kind],models:g.models.slice(0,4)}));
  const trace:RecoveryAudit={releaseId,diagnoses,attempts,unvisited:actionable.length-attempts.length,passes:0,status:'no_local_proof',providerCalls:0,
    reason:'同库补查未得到足以重筛的逐型号原厂证据，原条件继续待核'};
  return {plan,trace,prioritized,mechanicalSupport,shouldRerun:attempts.some(a=>a.mappingRecovered||a.reads.some(r=>r.verdict!=='pending')||a.kind==='evidence_conflict'&&a.reads.length)};
}

/** A reviewer interpretation can be cleared only when it cited the exact same
 * original cells as a complete executable proof. Other conflicts stay open. */
export function reuseReviewsAfterExactCheck(review:EngineeringReview|undefined,support:Map<string,Set<string>>):EngineeringReview|undefined{
  if(!review||!support.size)return review;
  return {...review,candidates:review.candidates.map(model=>({...model,requirements:model.requirements.map(r=>{
    const verified=support.get(key(model)+'\0'+r.id);
    if(r.status!=='contradicted'||!verified||!r.evidence?.length||!r.evidence.every(s=>verified.has(sourceKey(s))))return r;
    return {...r,status:'unknown' as const,reason:'以同型号同原厂字段的可执行核验为准，原审阅冲突不再单独作为否定依据'};
  })}))};
}
