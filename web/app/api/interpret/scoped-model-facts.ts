import {directionalAllocation,spokenDirectionalMinimum} from './channel-allocation';
import {isQualifiedSwitchRateMeaning,switchGigabitClassClause} from './catalog-predicate';
import {manufacturerGroup,manufacturerIdForName} from './candidate-coverage';
import {catalogProvesPrimaryClass} from './device-identity';
import type {EngineeringRequirement,EngineeringUnderstanding} from './engineering-understanding';
import {requirementScope,requiresMemberProof,statedScopeText,type RequirementScope} from './requirement-scope';
import {readDirectionalChannelFacts,readParameterFacts,type FactProduct} from './selection-spec';
import {sourceFactsForProduct,sourcesForPrimaryIdentity,type VerifiedSource} from './source-facts';
import {spokenNumber} from './spoken-measurements';

type ScopedModelResult = {status:'supported'|'contradicted'|'unknown';reason:string;evidence:VerifiedSource[]};
const known=(matches:boolean,reason:string,evidence:VerifiedSource[]):ScopedModelResult=>
  ({status:matches?'supported':'contradicted',reason,evidence});
const unknown=(reason:string,evidence:VerifiedSource[]=[]):ScopedModelResult=>
  ({status:'unknown',reason,evidence});
const exact=(r:VerifiedSource)=>r.scope==='catalog_model'&&!!r.document&&!!r.locator&&Number.isSafeInteger(r.page)&&r.page>0;
const operatingQualifier=/延时|延迟|脉宽|电压|电流|极性|温度|功耗|负载|封装|℃|°C|\d\s*(?:[munμ]?A|[kmμ]?V|[munμ]?s)\b/i;

function sourceClause(p:FactProduct,r:EngineeringRequirement):string{
  const source=r.source.trim().replace(/[，。？！,?!]+$/,'');
  const manufacturer=r.manufacturerConstraint;
  return manufacturer?.mode==='include' && manufacturerIdForName(manufacturer.name)===manufacturerGroup(p.__vendor)
    && source.startsWith(manufacturer.name+'的') ? source.slice(manufacturer.name.length+1) : source;
}

function singleDevice(understanding:EngineeringUnderstanding,product:FactProduct,tag:string):boolean{
  return understanding.architectures?.some(a=>a.kind==='single_device'&&a.categoryTags.includes(tag))===true
    && catalogProvesPrimaryClass(product,tag);
}

// The integrated PHY class describes a capability of the chip. Its speeds
// do not describe the medium, supported modes, or assignment of every port.
function switchDeviceRate(product:FactProduct,r:EngineeringRequirement,scope:RequirementScope,clause:string):ScopedModelResult|undefined{
  const parsed=switchGigabitClassClause(clause);
  if(!parsed||requiresMemberProof(scope)||scope.polarity==='negative'||isQualifiedSwitchRateMeaning(r.meaning,r.condition))return;
  const speed=sourceFactsForProduct(product).filter(f=>f.scope==='self'&&!f.applicability&&exact(f.source)
    && f.field==='ethernet_phy_speed_class'&&/^(?:千兆(?:与百兆)?车载以太网\s*PHY)$/i.test(f.source.originalValue.trim()));
  if(!speed.length)return unknown('缺少该型号器件级千兆能力的原厂证据');
  const evidence=speed.map(f=>f.source);
  if(parsed.includesDevice){
    const identity=sourcesForPrimaryIdentity(product,'交换机').filter(exact);
    if(!identity.length)return unknown('缺少该型号交换芯片身份的原厂证据',evidence);
    evidence.push(...identity);
  }
  const qualified=operatingQualifier.test([r.meaning,r.condition].map(statedScopeText).join('；'));
  const deviceReason='按该型号原厂资料核验器件级千兆交换能力';
  if(parsed.totalPorts===undefined)return qualified?unknown(`${deviceReason}，附加工况待核`,evidence):known(true,deviceReason,evidence);
  const ports=readParameterFacts(product).filter(f=>f.field==='portCount'&&f.shape==='scalar'
    && f.source.verified&&exact(f.source.verified));
  evidence.push(...ports.map(f=>f.source.verified!));
  const counts=new Set(ports.map(f=>f.values[0]));
  if(counts.size!==1)return unknown('该型号总端口数缺少一致的原厂证据',evidence);
  const count=ports[0].values[0];
  const reason=`原厂总端口数 ${count}，要求 ${parsed.totalPorts} 口，器件支持千兆交换`;
  return count===parsed.totalPorts&&qualified?unknown(`${reason}，附加工况待核`,evidence):known(count===parsed.totalPorts,reason,evidence);
}

type ChannelDemand = {kind:'exact';forward:number;reverse:number} | {kind:'minimum';direction:'forward'|'reverse';count:number};
const count='[0-9零〇一二两三四五六七八九十百]+';
const minimum='(?:至少|不少于|不低于|≥|>=)';
const directionFirst=new RegExp(`^(正向|反向)(?:通道)?(?:有|需要|要求)?${minimum}(${count})(?:路|通道)$`);
const countFirst=new RegExp(`^(?:${minimum}|(?:得|必须)?有|支持)(${count})(?:路|通道)(?:做|作|用于|能|可以)?(正向|反向)(?:通道|传输)?$`);
const returnPath=new RegExp(`^(?:得|必须|至少)?有?(?:至少|不少于|≥|>=)?(${count})(?:路|通道)(?:能|可以|用于|用来)?(?:(?:从|由)隔离侧)?回传(?:故障(?:信号)?|状态(?:信号)?|信号)?$`);

function channelDemand(clause:string,scope:RequirementScope):ChannelDemand|undefined {
  if(scope.polarity==='negative')return;
  const pair=directionalAllocation(clause);
  if(pair)return {kind:'exact',forward:pair.forward.value,reverse:pair.reverse.value};
  const spoken=spokenDirectionalMinimum(clause);
  const text=clause.normalize('NFKC').replace(/\s+/g,'')
    .replace(/^(?:需要|要求|要)/,'').replace(/(?:吗|呢|么)?[。！!？?]*$/,'');
  const named=text.match(directionFirst);
  const counted=text.match(countFirst);
  const returned=text.match(returnPath);
  const entry=spoken ? {direction:spoken.direction==='reverse'?'反向':'正向',count:String(spoken.count)}
    : named ? {direction:named[1],count:named[2]} : counted ? {direction:counted[2],count:counted[1]}
    : returned ? {direction:'反向',count:returned[1]} : undefined;
  if(!entry)return;
  const n=spokenNumber(entry.count),direction=entry.direction==='反向'?'reverse':'forward';
  if(n===null||!Number.isSafeInteger(n)||n<1)return;
  if((scope.minimum!==undefined&&scope.minimum!==n)||(scope.members?.length&&!scope.members.includes(direction)))return;
  if(scope.subject==='channel'&&!['device','exists','at_least','unspecified'].includes(scope.quantifier))return;
  return {kind:'minimum',direction,count:n};
}

function isolatorChannels(product:FactProduct,r:EngineeringRequirement,scope:RequirementScope,clause:string):ScopedModelResult|undefined{
  const demand=channelDemand(clause,scope);
  if(!demand)return;
  const rows=readDirectionalChannelFacts(product);
  const evidence=rows.map(row=>row.source.verified!);
  if(!rows.length||new Set(rows.map(row=>row.values.join('/'))).size!==1)
    return unknown('缺少该型号一致的正反向通道原厂数据',evidence);
  const [forward,reverse]=rows[0].values;
  const reading=`原厂通道配置 ${forward} 正向 / ${reverse} 反向`;
  const matches=demand.kind==='exact' ? forward===demand.forward&&reverse===demand.reverse
    : (demand.direction==='forward'?forward:reverse)>=demand.count;
  const target=demand.kind==='exact' ? `${demand.forward} 正向 / ${demand.reverse} 反向`
    : `至少 ${demand.count} 路${demand.direction==='forward'?'正向':'反向'}`;
  const reason=`${reading}，要求 ${target}`;
  // A count can disprove the allocation. Extra timing, protocol or
  // electrical constraints on the path require their own source.
  const qualifiers=[r.meaning,r.condition].map(statedScopeText).join('；');
  if(matches&&(operatingQualifier.test(qualifiers)
    ||/速率|频率|带宽|总线|协议|内置|集成|等级|\b(?:SPI|UART)\b|\d\s*[kMG]?(?:bps|Hz)\b/i.test(qualifiers)))
    return unknown(`${reason}，通道数已有依据，附加工况待核`,evidence);
  return known(matches,reason,evidence);
}

/**
 * Evaluate an executable whole clause against the precise subject of a
 * frozen fact. A positive never promotes qualified text, a sibling model, or
 * a lexical catalog hit. Unknown may still carry narrower exact evidence.
 */
export function evaluateScopedModelFact(product:FactProduct,r:EngineeringRequirement,u:EngineeringUnderstanding):ScopedModelResult|undefined{
  if(r.verification==='clarification'||r.knowledgeBasis==='uncertain')return;
  const scope=requirementScope(r);
  const clause=sourceClause(product,r);
  if(singleDevice(u,product,'交换机'))return switchDeviceRate(product,r,scope,clause);
  if(singleDevice(u,product,'数字隔离器'))return isolatorChannels(product,r,scope,clause);
}
