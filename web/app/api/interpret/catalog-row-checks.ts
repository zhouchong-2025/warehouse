import {catalogProvesPrimaryClass} from './device-identity';
import {ordinaryIndustrialSource} from './qualification-policy';
import {selectionClauseBody} from './intent-coverage';
import {groundedCatalogPredicate,resolveCatalogPredicate} from './catalog-predicate';
import {scopedRequirementCheck,withoutUnscopedDecisions} from './scoped-requirement-checks';
import {sourceFactsForProduct,sourcesForMatchedTag,type VerifiedSource} from './source-facts';
import {manufacturerGroup, manufacturerIdForName} from './candidate-coverage';
import {deviceChannelCountClause,requirementScope,scopedEvidenceAllowed} from './requirement-scope';
import {spokenNumber} from './spoken-measurements';
import type {EngineeringUnderstanding} from './engineering-understanding';
import type {PendingEvidenceCheck} from './pending-evidence';
import type {ConstraintProduct} from './constraint-match';

function exactCells(product:ConstraintProduct) {
  return sourceFactsForProduct(product).filter(f=>f.scope==='self'&&!f.applicability&&!f.sourceOnly)
    .map(f=>({header:f.publishedHeader||'',value:f.publishedValue||'',source:f.source}));
}
const description=/^(简介|产品描述|Description|Product Family)$/i;
const humidityClause=/^(?:一颗)?(?:同时)?(?:测量?|量)?(?:温度[和与]湿度|温湿度)(?:传感器)?$/;
const lineProtocol=/^(?:现场已经布了一对双绞线[，,]\s*)?(?:要走|支持)?10\s*BASE[- ]?T1L$/i;
function listsRgmiiVoltage(text:string,voltage:number) {
  const notes=[...text.matchAll(/[（(]\s*RGMII\s*支持\s*(\d+(?:\.\d+)?\s*V(?:\s*\/\s*\d+(?:\.\d+)?\s*V)*)\s*[）)]/gi)];
  return notes.length===1&&notes[0][1].split('/').some(value=>Number.parseFloat(value)===voltage);
}
export function mandatoryIdentity(u:EngineeringUnderstanding|undefined,categories:string[]) {
  const required=u?.requirements.filter(r=>r.necessity!=='preferred').map(r=>r.source.trim().replace(/[，。？！,?!]+$/,''))||[];
  if(categories.some(tag=>tag==='PHY'||tag==='T1-PHY')&&required.some(s=>lineProtocol.test(s)))return 't1l';
  if(categories.includes('温度传感器')&&required.some(s=>humidityClause.test(s)))return 'humidity';
  return undefined;
}
export function provesIdentity(p:ConstraintProduct, kind:ReturnType<typeof mandatoryIdentity>) {
  if(!kind)return false;
  return exactCells(p).some(c=>description.test(c.header)&&(kind==='t1l'?/\b10base[- ]?t1l\b/i:/温湿度传感器|humidity.*temperature sensor/i).test(c.value));
}

const portQuantity = '[0-9零〇一二两三四五六七八九十百]+';
const copperWiring = new RegExp(
  `^(?:工业现场有)?(${portQuantity})(?:根|路|口|个端口)(?:千兆(?:双绞线|铜口|铜缆)|(?:路)?1000BASE[- ]?T)(?:要接到控制板)?$`, 'i');
const allCopperPorts = new RegExp(
  `^(${portQuantity})(?:路|口|个端口)(?:都|均|全部)(?:走|接|用|使用|为)(?:铜线|铜缆|铜口|双绞线|千兆铜口|1000BASE[- ]?T)$`, 'i');
const allGigabitTwistedPairs = new RegExp(
  `^(${portQuantity})(?:根(?:线)?|路)(?:都|均|全部)(?:是|为|用|走)(?:千兆双绞线|1000BASE[- ]?T)$`, 'i');
const baseTHalfDuplex = /^(?:支持|具备)?(?:1000BASE[- ]?T|千兆铜口)(?:的)?半双工$/i;
const gigabitHalfDuplex = /^(?:现场)?(?:必须|要|需要)?(?:能用|能支持|支持)?千兆半双工$/;

function copperPortProof(p:ConstraintProduct,r:EngineeringUnderstanding['requirements'][number],u:EngineeringUnderstanding,clause:string){
  if(r.verification==='clarification' || r.knowledgeBasis==='uncertain' ||
    !['signal_interface','resource','capability'].includes(r.role) ||
    !u.architectures.some(a=>a.kind==='single_device' && a.categoryTags.includes('PHY')) ||
    !/PHY/i.test(String(p._section)))return;
  const text=selectionClauseBody(clause);
  const countMatch=text.match(copperWiring) || text.match(allCopperPorts) || text.match(allGigabitTwistedPairs);
  // Only explicitly identified copper links can give an otherwise ambiguous
  // gigabit duplex requirement the same scope as a 1000BASE-T datasheet fact.
  const halfDuplex=baseTHalfDuplex.test(text) || (gigabitHalfDuplex.test(text) && u.requirements.some(other=>
    other.necessity==='required' && other.knowledgeBasis!=='uncertain' &&
    requirementScope(other).polarity==='positive' && allGigabitTwistedPairs.test(selectionClauseBody(other.source))));
  const plain=/^(?:千兆铜口|1000BASE[- ]?T)\s*PHY$/i.test(text);
  if(!countMatch && !halfDuplex && !plain)return;
  const wanted=countMatch ? spokenNumber(countMatch[1]) : 1;
  if(wanted===null || !Number.isSafeInteger(wanted) || wanted<1)return;
  // Count the physical transceivers from the exact-model proof. A generic GE,
  // SGMII or family row cannot establish the line-side medium.
  const facts=sourceFactsForProduct(p).filter(f=>f.scope==='self' && !f.applicability &&
    f.field==='ethernet_copper_1000base_t_ports' && f.source.scope==='catalog_model' &&
    typeof f.normalizedValue==='number' && Number.isSafeInteger(f.normalizedValue) && f.normalizedValue>0);
  if(!facts.length || facts.some(f=>f.normalizedValue!==facts[0].normalizedValue))return;
  const evidence=facts.map(f=>f.source);
  const halfDuplexExcluded=evidence.every(ref=>/except half[- ]duplex/i.test(ref.originalValue));
  if(halfDuplex && !halfDuplexExcluded)return;
  // Full original clauses are required. A secondary condition in the same
  // requirement must not be discharged by the copper evidence alone.
  if(!halfDuplex && /半双工|half[- ]duplex|单对|光纤|光口|T1\b|2500|2[.]5G/i.test(r.condition))return;
  const count=Number(facts[0].normalizedValue);
  return {
    evidence, contradicted:halfDuplex || count<wanted,
    detail:halfDuplex?'原厂明确排除 1000BASE-T 半双工':`原厂资料列出 ${count} 个独立 1000BASE-T 铜口${halfDuplexExcluded?'，千兆全双工':''}`,
  };
}

/** Only consume entire atomic clauses. A trailing qualification must remain pending. */
export function catalogRowChecks(p:ConstraintProduct,u:EngineeringUnderstanding):PendingEvidenceCheck[] {
  const cells=exactCells(p),out:PendingEvidenceCheck[]=[];
  for(const r of u.requirements){
    const s=r.source.trim().replace(/[，。？！,?!]+$/,'');
    const match=(header:RegExp,value:RegExp)=>cells.find(c=>header.test(c.header)&&value.test(c.value))?.source;
    let evidence:(VerifiedSource|undefined)[]=[];
    let contradicted=false;
    // A proof covers a complete original clause using cells of this exact part.
    // Keep a separate proof marker so a failed search binding can be discharged per part.
    let exactProof=false;
    const brand=r.manufacturerConstraint;
    const clause=brand?.mode==='include'&&manufacturerIdForName(brand.name)===manufacturerGroup(p.__vendor)&&s.startsWith(brand.name+'的')
      ? s.slice(brand.name.length+1) : s;
    const copper=copperPortProof(p,r,u,clause);
    if(copper){
      out.push({requirementId:r.id,source:r.source,authority:'program',proofKey:'catalog.completeClause',scopedProof:true,
        status:copper.contradicted?'contradicted':'supported',blocksMatch:r.necessity!=='preferred',evidence:copper.evidence,reason:copper.detail});
      continue;
    }
    const scoped=scopedRequirementCheck(p,r,u);
    if(scoped){out.push(scoped);continue;}
    const predicate=r.verification==='clarification'||r.knowledgeBasis==='uncertain'
      ? undefined : resolveCatalogPredicate(r,cells,p.__vendor,p._section);
    const predicateKey=(r.evidenceQuery??groundedCatalogPredicate(r))?.key;
    const predicateScope=predicate && predicateKey && scopedEvidenceAllowed(requirementScope(r),predicateKey);
    if(predicate?.incomplete){
      out.push({requirementId:r.id,source:r.source,authority:'program',scopedProof:!!predicateScope,status:'unknown',
        blocksMatch:r.necessity!=='preferred',evidence:predicate.evidence,reason:predicate.detail});
      continue;
    }
    if(predicate){evidence=predicate.evidence;contradicted=predicate.contradicted;exactProof=true;}
    if(r.verification!=='clarification' && r.knowledgeBasis!=='uncertain' &&
      ordinaryIndustrialSource(clause) && !r.manufacturerConstraint){
      evidence=sourcesForMatchedTag(p,'工业级');
      exactProof=evidence.length>0;
    }
    if(/^(?:千兆网卡(?:芯片)?|PCIe网卡芯片)$/i.test(clause)&&/网卡/.test(String(p._section))){
      evidence=/^PCIe/i.test(clause)?[match(description,/网卡/),match(/^接口$/,/^PCIe\b/i)]:[match(description,/千兆网卡/)];
      exactProof=true;
    }
    const bus=s.match(/^(?:数字接口必须支持|主控得走|主机接|走|支持)\s*(SPI|PCIe|I2C|RMII)(?:读角度)?$/i);
    if(bus&&(!s.startsWith('主机接')||/网卡|以太网控制器/.test(String(p._section)))&&(!s.endsWith('读角度')||p._section==='霍尔角度编码器选型表')){evidence=[match(/^(接口|数字接口|接口类型|Digital Interface)$/i,new RegExp('\\b'+bus[1]+'\\b','i'))];exactProof=true;}
    if(/^(?:要霍尔的|霍尔角度编码器)$/.test(clause)&&p._section==='霍尔角度编码器选型表'){
      evidence=[match(/^磁感应\s*原理$/, /霍尔/)];exactProof=true;
    }
    if(/^(?:要|过|通过|需要)?AEC[- ]?Q100(?:的)?$/i.test(s)){
      const cell=cells.find(c=>c.header.replace(/\s/g,'').toUpperCase()==='AEC-Q100'&&/^(是|否)$/.test(c.value));
      if(cell){evidence=[cell.source];contradicted=cell.value==='否';exactProof=true;}
    }
    if(/^(?:可调并联电压基准|基准电压能调)$/.test(s)&&p._section==='并联型电压基准'){
      const cell=cells.find(c=>/^Output Voltage$/i.test(c.header)&&/^(Adjustable|Fixed)\b/i.test(c.value));
      if(cell){evidence=[cell.source];contradicted=/^Fixed/i.test(cell.value);exactProof=true;}
    }
    if(humidityClause.test(s))evidence=[match(description,/温湿度传感器/)];
    if(/^(?:(?:MCU|主控)(?:侧)?(?:用|走|出)?)?(?:支持)?(I2C|RMII)(?:接口|读)?$/i.test(s)){
      const token=/RMII/i.test(s)?/\bRMII\b/i:/\bI2C\b/i;
      evidence=[match(/^(接口类型|接口|Digital Interface)$/i,token)];
    }
    const hostMac=clause.match(/^(?:MCU|主控|主机|MAC)\s*(?:侧|[这那][边头])?\s*(?:接|用|走|需要|支持|得走)\s*(RGMII|SGMII|RMII)(?:\s*接口)?$/i);
    const rgmiiVoltage=clause.match(/^(?:MCU|主控|主机|MAC)\s*(?:侧|[这那][边头])?\s*(?:接|用|走)?\s*(RGMII)(?:\s*接口)?\s*(?:要求|必须支持|要能用|要支持|支持)\s*(\d+(?:\.\d+)?)\s*V(?:\s*(?:逻辑)?电平)?$/i);
    const hostInterface=hostMac?.[1]||rgmiiVoltage?.[1];
    if(hostInterface&&(!brand||clause!==s)&&r.verification!=='clarification'&&r.knowledgeBasis!=='uncertain'
      && (!r.role||r.role==='signal_interface'||r.role==='capability') && catalogProvesPrimaryClass(p,'交换机')){
      const rows=cells.filter(c=>c.source.scope==='catalog_model'&&/^(?:扩展接口|MAC 接口|Host Interface|MAC Interface)$/i.test(c.header.trim()));
      const token=new RegExp('(?:^|[+/*、，,或\\s])'+hostInterface+'(?=$|[+/*、，,或\\s])','i');
      // Only the interface list proves presence. Parenthetical text is usually a voltage or mode note.
      if(rows.length&&rows.every(c=>token.test(c.value.replace(/\([^)]*\)|（[^）]*）/g,''))
        && !/不支持|不可用|仅限|\b(?:unsupported|no|disabled)\b/i.test(c.value)
        && (!rgmiiVoltage||listsRgmiiVoltage(c.value,Number(rgmiiVoltage[2]))))){
        evidence=rows.map(c=>c.source);exactProof=true;
      }
    }
    if(lineProtocol.test(s))evidence=[match(description,/\b10base[- ]?t1l\b/i)];
    if(/^(?:现场)?(?:已经)?布了(?:一对|单对)双绞线$/.test(s))evidence=[match(description,/\b10base[- ]?t1l\b/i)];
    if(/^(?:工程样片|工程样品)(?:也)?可以$/.test(s))evidence=[match(/^(状态|Status)$/i,/^(?:Engineering Sample|ES|MP|Production)$/i)];
    if(/^(?:做)?(?:傻瓜|非管理型)(?:交换机)?(?:就行)?$/.test(s))evidence=[match(description,/傻瓜|unmanaged/i)];
    const ports=!predicate&&s.match(/^([\d一二两三四五六七八九十]+)(?:个|路|口)?千兆(?:网口|端口)(?:要互通)?$/);
    if(ports&&/交换机/.test(String(p._section))){
      const n=spokenNumber(ports[1]);const c=cells.find(c=>c.header==='端口'&&/^(\d+)\s*\*?\s*GE\b/i.test(c.value));
      if(n!==null&&c){
        const count=Number.parseInt(c.value,10);
        if(count===n)evidence=[c.source];
        else if(count<n&&/^\d+\s*GE(?:\s+LRE[\d-]+)?$/i.test(c.value)){evidence=[c.source];contradicted=true;}
      }
    }
    if(/^(?:用)?I2C(?:同时)?读(?:充电和放电|充放电)电流$/i.test(s))evidence=[match(/^Digital Interface$/i,/\bI2C\b/i),match(/^Features$/i,/\bBidirectional\b/i)];
    if(/^(?:同时)?读(?:充电和放电|充放电)电流$/.test(s))evidence=[match(/^Features$/i,/\bBidirectional\b/i)];
    if(/^(?:串|串联)(?:分流|采样)电阻$/.test(s))evidence=[match(/^Shunt Offset/i,/\d/)];
    const numberCell=(header:RegExp,wanted:number,compare:(actual:number,wanted:number)=>boolean,exactModel=false)=>{
      const rows=cells.filter(c=>header.test(c.header.trim())&&(!exactModel||c.source.scope==='catalog_model'));
      if(!rows.length||rows.some(c=>!/^\d+(?:\.\d+)?$/.test(c.value.trim())))return;
      const decisions=rows.map(c=>compare(Number(c.value),wanted));
      if(decisions.some(v=>v!==decisions[0]))return;
      evidence=rows.map(c=>c.source);contradicted=!decisions[0];exactProof=true;
    };
    const bits=s.match(/^(?:(?:标称)?分辨率)?(?:至少|不低于|≥)\s*([\d一二两三四五六七八九十百]+)\s*(?:位|bits?)$/i);
    if(bits){
      const n=spokenNumber(bits[1]);
      if(n!==null)numberCell(/ADC|DAC|模数|数模/i.test(String(p._section))&&!/模数\/数模/.test(String(p._section))
        ?/^Resolution(?:\s*\(Bits\))?$/i:/^Resolution\s*\(Bits\)$/i,n,(a,b)=>a>=b);
    }
    const isolation=s.match(/^隔离电压\s*(?:至少|不低于|≥|>=)\s*([\d.一二两三四五六七八九十百点]+)\s*(千伏|kV|伏|V)$/i);
    if(isolation){
      const n=spokenNumber(isolation[1]);
      if(n!==null)numberCell(/^隔离电压\s*[（(]kV[)）]$/i,n*(/^(伏|V)$/i.test(isolation[2])?0.001:1),(a,b)=>a>=b);
    }
    const channelCount=deviceChannelCountClause(clause);
    if(channelCount && r.verification!=='clarification' && r.knowledgeBasis!=='uncertain'
      && (!brand || clause!==s)
      && requirementScope(r).quantifier==='device'
      && (!channelCount.category||catalogProvesPrimaryClass(p,channelCount.category))){
      numberCell(/^(?:Number of Channels|Channel Count|通道数|通道数量)$/i,channelCount.count,(a,b)=>a===b,true);
    }
    const serialInterface=s.match(/^(?:必须(?:是|支持)?\s*|需要(?:是|支持)?\s*|支持\s*)?(SPI|I2C)\s*接口$/i);
    if(serialInterface&&/数模转换器|\bDAC\b/i.test(String(p._section))){
      const cell=cells.find(c=>/^(?:Interface Type|接口类型)$/i.test(c.header)&&/^(?:SPI|I2C)$/i.test(c.value.trim()));
      if(cell){evidence=[cell.source];contradicted=cell.value.trim().toUpperCase()!==serialInterface[1].toUpperCase();exactProof=true;}
    }
    const voltageDac=s.match(/^(?:([单双])通道\s*)?电压输出(?:的?\s*DAC)?$/i);
    if(voltageDac&&/数模转换器|\bDAC\b/i.test(String(p._section))){
      const output=cells.find(c=>/^Output Type$/i.test(c.header));
      const channel=voltageDac[1]&&cells.find(c=>/^Number of Channels$/i.test(c.header)&&/^\d+$/.test(c.value));
      const voltage=output&&/^(?:buffer+ed\s+|unbuffered\s+)?voltage(?:\s*,\s*current)?$/i.test(output.value.trim());
      const currentOnly=output&&/^(?:current|4\s*~\s*20\s*mA\s*,\s*loop)$/i.test(output.value.trim());
      if(currentOnly||channel&&Number(channel.value)!==(voltageDac[1]==='单'?1:2)){
        evidence=[...(currentOnly?[output!.source]:[]),...(channel?[channel.source]:[])];contradicted=true;exactProof=true;
      }else if(voltage&&(!voltageDac[1]||channel)){
        evidence=[output!.source,...(channel?[channel.source]:[])];exactProof=true;
      }
    }
    const line=s.match(/^(\d+(?:\.\d+)?)\s*(?:伏|V)(?:的)?(?:电池线|母线)(?:上)?$/i);
    if(line&&/数字式电流\/功率检测器/.test(String(p._section))){
      const c=cells.find(c=>/^Common Mode Voltage.*\(V\)$/i.test(c.header));
      const range=c?.value.match(/^(-?\d+(?:\.\d+)?)\s*[~～]\s*(\d+(?:\.\d+)?)$/);
      if(c&&range){evidence=[c.source];contradicted=Number(line[1])<Number(range[1])||Number(line[1])>Number(range[2]);}
    }
    const refs=evidence.filter((x):x is VerifiedSource=>!!x);
    if(refs.length&&refs.length===evidence.length)out.push({requirementId:r.id,source:r.source,authority:'program',...(exactProof?{proofKey:'catalog.completeClause'}:ports?{proofKey:'switch.gigabitPorts'}:{}),...(predicateScope?{scopedProof:true}:{}),status:contradicted?'contradicted':'supported',blocksMatch:r.necessity!=='preferred',evidence:refs,reason:(predicate?.detail?predicate.detail+'；型号原表 ':contradicted?r.source+'：型号原表 ':'')+refs.map(x=>x.originalHeader+'：'+x.originalValue).join('；')});
  }
  return withoutUnscopedDecisions(out,u);
}

export function incompatibleCatalogPackages(query:string, products:ConstraintProduct[]):string|undefined{
  if(!/替换|替掉|直换|原位替代|直接替代/.test(query)||!/不改|原板|原位|直换|直接替/.test(query))return;
  const tokens=new Set((query.match(/[a-z][a-z0-9_-]*\d[a-z0-9_-]*/gi)||[]).map(t=>t.toUpperCase()));
  const rows=products.filter(p=>p._selection_status!=='identity_unverified'&&tokens.has(String(p.part_number).toUpperCase()));
  if(rows.length!==2||rows[0].part_number===rows[1].part_number)return;
  const positions=rows.map(p=>query.toUpperCase().indexOf(String(p.part_number).toUpperCase())).sort((a,b)=>a-b);
  if(!/替换|替掉|直换|替代|换成|换为/.test(query.slice(positions[0],positions[1])))return;
  const packages=rows.map(p=>[...new Set(exactCells(p).filter(c=>/^(Package|封装形式|封装类型|封装)$/i.test(c.header)).map(c=>c.value.trim().toUpperCase()))]);
  const pinCounts=packages.map(v=>v.length===1?v[0].match(/^(?:MSOP|SOP|TSSOP|SOIC|QFN|DFN|LQFP|TQFP)[- ]?(\d+)$/)?.[1]:undefined);
  if(!pinCounts[0]||!pinCounts[1]||pinCounts[0]===pinCounts[1])return;
  return rows.map((p,i)=>p.part_number+' 为 '+packages[i][0]).join('，')+'。引脚数量不同，不能在现有 PCB 上直接替换。';
}
