import type {EngineeringRequirement,EngineeringUnderstanding} from './engineering-understanding';
import {requirementOptional} from './execution-contract';
import {selectionClauseBody} from './intent-coverage';
import type {PendingEvidenceCheck} from './pending-evidence';
import {requirementScope,requiresMemberProof} from './requirement-scope';
import {evaluateScopedModelFact} from './scoped-model-facts';
import {evaluateRequirement,readParameterFacts,sourceMeasurements,toCanonical,type Comparison,type FactProduct} from './selection-spec';
import {sourcesForMatchedTag} from './source-facts';

const wakeCapability=/(?:选择性唤醒|特定帧唤醒|partial[ -]?networking|selective\s+wake(?:-?up)?)/i;
const wakeAtomic=/^(?:(?:器件|收发器|芯片)\s*)?(?:(?:必须|需要|要求|要|需|得)\s*)?(?:(?:不得|禁止|不要|不能|不支持|without|no)\s*)?(?:(?:支持|具有|具备|带|有|supports?)\s*)?(?:选择性唤醒|特定帧唤醒|partial[ -]?networking|selective\s+wake(?:-?up)?)(?:功能|能力|是否支持|有没有|吗)?$/i;

// A stated working supply point must fit both ends of the operating range.
// Permit local proof even when the adapter left a single, explicit point in the
// document lane. A rating threshold or signal/rail voltage is a different query.
function operatingSupplyPoint(product:FactProduct,r:EngineeringRequirement) {
  if(r.role!=='supply')return;
  const values=sourceMeasurements(r.source,'vin');
  if(values.length!==1)return;
  const [m]=values, vol=toCanonical(m.value,m.unit,'V');
  if(vol===null||vol<=0)return;
  const sentence=(r.source.slice(0,m.start)+'#'+r.source.slice(m.end)).replace(/[\s。！!？?]+/g,'');
  if(!/^(?:(?:芯片|器件)(?:自己|本身|自身)?的?|平时|正常(?:工作)?|工作)?(?:供电(?:电压)?(?:就是|为|是|用|得用|要用)?#|(?:需要|得|要|可)?用?#供电)$/.test(sentence))return;
  const result=evaluateRequirement(product,{id:r.id,kind:'parameter',field:'vin',strength:'must',tag:r.source,operator:'covers',values:[vol],unit:'V',
    source:{text:r.source,start:0,end:r.source.length,origin:'rule'}});
  if(result.status==='unknown'||!result.evidence.length||!result.evidence.every(f=>f.source.verified?.scope==='catalog_model'))return;
  // A mapped supply comparison already carries these same positive sources.
  // Still enforce a proven point conflict before ranking.
  if(result.status==='matched'&&r.verification==='parameter'&&r.searchFields.includes('vin'))return;
  return {status:result.status==='matched'?'supported' as const:'contradicted' as const,
    evidence:result.evidence.map(f=>f.source.verified!),reason:`工作供电点 ${vol} V。${result.reason}`};
}

/** A feature flag can prove the atomic capability. It cannot prove every wake path. */
export function wakeCapabilityCheck(product:FactProduct,source:string,negative:boolean,memberProof=false) {
  if(!wakeCapability.test(source))return;
  const evidence=sourcesForMatchedTag(product,'特定帧唤醒');
  if(!evidence.length)return;
  const complete=!memberProof&&wakeAtomic.test(selectionClauseBody(source));
  return {
    status:complete?(negative?'contradicted' as const:'supported' as const):'unknown' as const,
    evidence,
    reason:!complete?'型号原表已列选择性唤醒，所要求的唤醒来源、模式或其他工况仍需独立证据':
      negative?'型号原表已列 Partial Networking 或 Selective Wake，与明确排除选择性唤醒的要求冲突':
        '型号原表支持选择性唤醒；适用的唤醒来源和工况须分别核验',
  };
}

/** Exact, unqualified selection-guide threshold. Rail-specific claims need rail-specific facts. */
function catalogUvlo(product:FactProduct,r:EngineeringRequirement) {
  const text=selectionClauseBody(r.source);
  const threshold=text.match(/^(?:VCC\s*)?UVLO\s*(?:阈值|门限|档位)\s*(为|=|是|至少|不低于|≥|>=|至多|不超过|≤|<=|大于|>|小于|<)\s*(\d+(?:\.\d+)?)\s*(?:V|伏)$/i);
  if(!threshold||/输入侧|输出侧|初级侧|次级侧|上升|下降|迟滞|典型|保证|input\s*(?:side|rail)|output\s*(?:side|rail)|rising|falling/i.test([r.object,r.meaning,r.condition].join(' ')))return;
  const operators:Partial<Record<string,Comparison>>={至少:'gte',不低于:'gte','≥':'gte','>=':'gte',
    至多:'lte',不超过:'lte','≤':'lte','<=':'lte',大于:'gt','>':'gt',小于:'lt','<':'lt'};
  const operator=operators[threshold[1]]||'eq';
  const facts=readParameterFacts(product).filter(f=>f.field==='uvloThreshold'&&f.source.verified?.scope==='catalog_model');
  if(!facts.length)return;
  const value=Number(threshold[2]);
  const verdict=evaluateRequirement(product,{id:r.id,kind:'parameter',field:'uvloThreshold',strength:'must',tag:r.source,operator,values:[value],unit:'V',
    source:{text:r.source,start:0,end:r.source.length,origin:'rule'}});
  if(!verdict.evidence.length||!verdict.evidence.every(f=>f.source.verified?.scope==='catalog_model'))return;
  return {
    status:verdict.status==='matched'?'supported' as const:verdict.status==='unmatched'?'contradicted' as const:'unknown' as const,
    evidence:verdict.evidence.flatMap(f=>f.source.verified?[f.source.verified]:[]),
    reason:`型号表 VCC UVLO 档位 ${facts.map(f=>f.values[0]+' V').join('、')}。${verdict.reason}`,
  };
}

export function needsScopedProof(r:EngineeringRequirement) {
  const scope=requirementScope(r);
  return requiresMemberProof(scope)||scope.polarity==='negative';
}

export function scopeEvidenceGap(r:EngineeringRequirement) {
  const scope=requirementScope(r);
  return scope.polarity==='negative'?'缺少能够明确核对排除条件的同型号证据；未列出某项能力也不足以确认缺失':
    '缺少与所要求的各端口、通道、电源侧或唤醒来源对应的同型号证据';
}

export function scopedRequirementCheck(product:FactProduct,r:EngineeringRequirement,u:EngineeringUnderstanding):PendingEvidenceCheck|undefined {
  if(r.verification==='clarification'||r.knowledgeBasis==='uncertain')return;
  const scope=requirementScope(r);
  const memberProof=requiresMemberProof(scope);
  const proof=evaluateScopedModelFact(product,r,u)||wakeCapabilityCheck(product,r.source,scope.polarity==='negative',memberProof)||
    (!memberProof&&scope.polarity==='positive'?(catalogUvlo(product,r)||operatingSupplyPoint(product,r)):undefined);
  if(!proof)return;
  return {...proof,requirementId:r.id,source:r.source,authority:'program',scopedProof:true,
    proofKey:proof.status==='unknown'?undefined:'catalog.completeClause',blocksMatch:!requirementOptional(r)};
}

/** Keep evidence for debugging, while only scoped observations can settle a scoped claim. */
export function withoutUnscopedDecisions(checks:PendingEvidenceCheck[],u:EngineeringUnderstanding):PendingEvidenceCheck[] {
  const strict=new Set(u.requirements.filter(needsScopedProof).map(r=>r.id));
  if(!strict.size)return checks;
  return checks.map(check=>{
    const owner=u.requirements.find(r=>check.requirementId?check.requirementId===r.id&&check.source===r.source:check.source===r.source&&strict.has(r.id));
    if(!owner||!strict.has(owner.id)||check.scopedProof||check.status==='unknown')return check;
    return {...check,status:'unknown' as const,reason:scopeEvidenceGap(owner),statusText:'适用范围待核'};
  });
}
