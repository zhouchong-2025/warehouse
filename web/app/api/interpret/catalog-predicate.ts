import {manufacturerGroup, manufacturerIdForName} from './candidate-coverage';
import {exactGigabitPortCount,statedScopeText} from './requirement-scope';
import {spokenNumber} from './spoken-measurements';
import type {EvidenceQuery} from './evidence-contract';
import type {VerifiedSource} from './source-facts';

export const catalogPredicateFields={
  'shunt.maxSinkCurrent':{kind:'minimum',unit:'mA',roles:['load','regulated_output','capability'],description:'并联基准阴极的最大灌电流能力下限，gte，单位mA'},
  'ambient.operatingRange':{kind:'range',roles:['environment'],description:'环境工作温度范围；covers，values为摄氏度上下限，不含结温、存储温度'},
  'ethernet.gigabitPorts':{kind:'tuple',roles:['resource','capability','signal_interface'],description:'单芯片千兆网络端口数，eq，values为[端口数, 是否要求独立]。数量不足可判冲突，仅有数量不能证明多口独立'},
  'ethernet.exactGigabitPorts':{kind:'tuple',roles:['resource','capability','signal_interface'],description:'原文明确要求恰好几个千兆网口，eq，values为[精确端口数]。不含铜口、独立性或逐端口模式'},
  'encoder.output':{kind:'enum',values:['UVW','ABZ','PWM'],roles:['signal_interface','capability'],description:'所需编码器输出，eq，任一附加工况须单独核验'},
  'ethernet.nicInterface':{kind:'tuple',roles:['signal_interface','capability'],description:'完整的单口千兆PCIe网卡身份，eq，values为["PCIe",1,1000]，单位Mbps'},
  'ethernet.nicDevice':{kind:'enum',values:['single_nic'],roles:['resource','capability'],description:'一颗独立网卡芯片，eq；具体内部集成及板级外围仍须按原文核验'},
  'output.stage':{kind:'enum',values:['open_drain','push_pull'],roles:['signal_interface','regulated_output','capability'],description:'指定输出级类型，eq；外部上拉与负载条件单独核验'},
};

export {switchGigabitClassClause} from './requirement-scope';

// A narrow device-class proof cannot discharge a per-port or specified-media requirement.
export function isQualifiedSwitchRateMeaning(meaning='',condition=''):boolean {
  const qualified=/\b1000BASE[- ]?(?:T1?|X|SX|LX)\b|每(?:一)?(?:个)?(?:端口|口)|全(?:部|部端口|口|千兆)[^，。；;]{0,7}(?:千兆|1000|铜)|所有端口|千兆(?:电口|铜口|光口)|逐(?:端)?口|至少[^，。；;]{0,7}(?:个|路|口)千兆/i;
  // The model may record what the customer left open in either field.
  return qualified.test(statedScopeText(meaning)) || qualified.test(statedScopeText(condition));
}

type Requirement={source:string;role?:string;manufacturerConstraint?:{name:string;mode:string}|null;evidenceQuery?:EvidenceQuery};
type Cell={header:string;value:string;source:VerifiedSource};
type CatalogPredicateProof={evidence:VerifiedSource[];contradicted:boolean}
  & ({incomplete:true;detail:string}|{incomplete?:false;detail?:string});

// Legacy contracts lack a typed predicate. Consume the complete clause before
// recovering one. Extra qualifiers, negation, or an incompatible role stay unknown.
export function groundedCatalogPredicate(r:Requirement):EvidenceQuery|undefined{
  let text=r.source.trim().replace(/[，。？！,?!]+$/,'').replace(/\s+/g,'');
  const brand=r.manufacturerConstraint;
  if(brand?.mode==='include'&&text.startsWith(brand.name+'的'))text=text.slice(brand.name.length+1);
  const allowed=(key:keyof typeof catalogPredicateFields)=>!r.role||catalogPredicateFields[key].roles.includes(r.role);
  const exactPorts=exactGigabitPortCount(text);
  if(exactPorts!==undefined&&allowed('ethernet.exactGigabitPorts'))return {key:'ethernet.exactGigabitPorts',operator:'eq',values:[exactPorts]};
  const temp=text.match(/^(?:工作温度(?:范围)?(?:必须覆盖)?|(?:工作)?环境(?:温度)?(?:必须覆盖)?|(?=零下))((?:零下|零上|负|正|[-−+])?[\d.一二两三四五六七八九十百零点]+)(?:℃|°C|度)?(?:到|至|~|～)((?:零下|零上|负|正|[-−+])?[\d.一二两三四五六七八九十百零点]+)(?:℃|°C|度)(?:都得能用)?$/i);
  if(temp&&allowed('ambient.operatingRange')){
    const lo=spokenNumber(temp[1]),hi=spokenNumber(temp[2]);
    if(lo!==null&&hi!==null&&lo<=hi)return {key:'ambient.operatingRange',operator:'covers',values:[lo,hi]};
  }
  const ports=text.normalize('NFKC').match(/^(?:(?:一颗芯片|单芯片)(?:带|支持)|就)?(?:至少|不低于|≥|>=)?([\d一二两三四五六七八九十百]+)(?:个|只|路)(独立)?(?:千兆|1Gbps|1000Mbps)(?:网口|(?:以太网)?端口)$/i);
  if(ports&&allowed('ethernet.gigabitPorts')){
    const n=spokenNumber(ports[1]);
    if(n!==null&&n>0)return {key:'ethernet.gigabitPorts',operator:'eq',values:[n,!!ports[2]]};
  }
  const filler=/必须支持|需要支持|必须|需要|支持|得有|要有|要能|具备/g;
  const output=text.match(/UVW|ABZ|PWM/i);
  if(output&&allowed('encoder.output')&&/输出/.test(text)&&!text.replace(output[0],'').replace(/增量输出|输出/,'').replace(filler,'')){
    if(/增量输出/.test(text)&&/^PWM$/i.test(output[0]))return;
    return {key:'encoder.output',operator:'eq',values:[output[0].toUpperCase()]};
  }
  if(allowed('ethernet.nicInterface')&&/网卡/.test(text)&&/单口|单端口/.test(text)&&/千兆/.test(text)&&/PCIe/i.test(text)
    &&!text.replace(/网卡芯片|网卡/,'').replace(/单端口|单口/,'').replace('千兆','').replace(/PCIe/i,'').replace(filler,'')){
    return {key:'ethernet.nicInterface',operator:'eq',values:['PCIe',1,1000]};
  }
  const hostPort=text.match(/^(?:(?:要|想要|主机(?:侧)?|主控(?:侧)?)?(?:从|用|走|接|通过)?PCIe(?:侧)?(?:拉|出|接|带|要有|有|提供|接出|拉出)([\d一二两三四五六七八九十]+)(?:只|个|路)(千兆|1Gbps|1000Mbps)(电口|网口|以太网端口))$/i);
  if(hostPort&&allowed('ethernet.nicInterface')){
    const count=spokenNumber(hostPort[1]);
    if(count!==null&&count>0)return {key:'ethernet.nicInterface',operator:'eq',values:['PCIe',count,1000]};
  }
  if(allowed('ethernet.nicDevice')&&/^(?:只用|只要|找|要|用)?(?:一颗|单颗)(?:独立)?(?:千兆)?网卡芯片(?:就够|即可|就行)?$|^(?:千兆)?网卡芯片(?:有)?一颗(?:就够|即可|就行)$/.test(text)){
    return {key:'ethernet.nicDevice',operator:'eq',values:['single_nic']};
  }
  const outputStage=text.match(/^(?:(?:输出(?:级)?)(?:要(?:能(?:做|是)?|用|是)?|需要(?:是)?|得(?:是|能做)|是|用|支持)?|(?:要|支持|需要))?(开漏|推挽)(?:型|式)?(?:输出(?:级)?)?$/);
  if(outputStage&&allowed('output.stage'))return {key:'output.stage',operator:'eq',values:[outputStage[1]==='开漏'?'open_drain':'push_pull']};
  if(!allowed('shunt.maxSinkCurrent')||!/灌/.test(text))return;
  const quantity=text.match(/(\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百千万点]+)(毫安培?|mA|安培?|A)/i);
  if(!quantity)return;
  const skeleton=text.replace(quantity[0],'#');
  // Bare "最大灌电流100mA" leaves the comparator unspecified.
  const lowerBound=/不能低于|不低于|至少|≥|>=|以上|要能(?:达到|到)/;
  if(!lowerBound.test(skeleton)&&!/要能灌/.test(skeleton)
    ||skeleton.replace(/(?:阴极)?最大灌电流|阴极灌电流|灌电流|灌/,'')
      .replace(lowerBound,'').replace(/要能|能/,'').replace('#',''))return;
  const value=spokenNumber(quantity[1]);
  if(value===null||value<=0)return;
  return {key:'shunt.maxSinkCurrent',operator:'gte',values:[value*(/^(安|A)/i.test(quantity[2])?1000:1)]};
}

export function catalogPredicateAgrees(q:EvidenceQuery,r:Requirement){
  const grounded=groundedCatalogPredicate(r);
  return !!grounded&&q.key===grounded.key&&q.operator===grounded.operator&&JSON.stringify(q.values)===JSON.stringify(grounded.values);
}

export function resolveCatalogPredicate(r:Requirement,cells:Cell[],vendor:unknown,section:unknown):CatalogPredicateProof|undefined {
  if(r.manufacturerConstraint&&(r.manufacturerConstraint.mode!=='include'||manufacturerIdForName(r.manufacturerConstraint.name)!==manufacturerGroup(vendor)))return;
  const q=r.evidenceQuery??groundedCatalogPredicate(r);
  if(!q||r.evidenceQuery&&!catalogPredicateAgrees(q,r))return;
  const matching=(header:RegExp)=>cells.filter(c=>header.test(c.header.trim()));
  const decide=(rows:Cell[],judge:(value:string)=>boolean|undefined)=>{
    if(!rows.length)return;
    const values=rows.map(c=>judge(c.value.trim()));
    if(values[0]===undefined||values.some(x=>x!==values[0]))return;
    return {evidence:rows.map(c=>c.source),contradicted:!values[0]};
  };
  switch(q.key){
    case 'output.stage':
      return decide(matching(/^(?:Output Type|输出类型)$/i),v=>{
        const forms=v.split(/[,，/、]/).map(s=>s.trim());
        const open=forms.some(s=>/^(?:open[- ]drain|开漏)$/.test(s.toLowerCase()));
        const push=forms.some(s=>/^(?:push[- ]pull|推挽)$/.test(s.toLowerCase()));
        if(open||push)return q.values[0]==='open_drain'?open:push;
      });
    case 'ambient.operatingRange':
      return decide(matching(/^(?:工作环境温度|环境工作温度|Ambient Temperature)(?:\s*\(°C\))?$/i),v=>{
        const range=v.match(/^([+-]?\d+(?:\.\d+)?)(?:\s*°C|℃)?\s*[-~～–]\s*([+-]?\d+(?:\.\d+)?)(?:\s*°C|℃)$/i);
        if(range&&Number(range[1])<=Number(range[2]))return Number(range[1])<=Number(q.values[0])&&Number(range[2])>=Number(q.values[1]);
      });
    case 'ethernet.gigabitPorts':
    case 'ethernet.exactGigabitPorts': {
      const isSwitch=/交换机|交换芯片|交换控制器/i.test(String(section));
      const exact=q.key==='ethernet.exactGigabitPorts';
      if(!isSwitch&&(exact||!/网卡|以太网控制器/.test(String(section))))return;
      const rows=matching(/^端口$/).filter(c=>!isSwitch||c.source.scope==='catalog_model');
      const wanted=Number(q.values[0]);
      const verdict=decide(rows,v=>{
        if(isSwitch){
          const groups=v.toUpperCase().replace(/\s*[_ ]?LRE\s*\d+(?:-\d+)?$/,'').split('+')
            .map(port=>port.trim().match(/^(\d+)\s*[*×]?\s*(GE|FE|(?:2\.5|5|10)G(?:E)?)$/));
          if(groups.some(port=>!port))return;
          const count=groups.reduce((sum,port)=>sum+(port?.[2]==='GE'?Number(port[1]):0),0);
          const fullyEnumerated=groups.every(port=>port?.[2]==='FE'||port?.[2]==='GE');
          if(exact){
            if(count>wanted)return false;
            if(fullyEnumerated)return count===wanted;
            return;
          }
          if(count>=wanted&&(!q.values[1]||wanted===1))return true;
          // An explicitly listed higher-speed group might support 1 Gbps.
          // We need a mode-specific fact before rejecting it.
          if(count<wanted&&fullyEnumerated)return false;
          return;
        }
        const ports=v.match(/^(\d+)\s*[*×]?\s*GE$/i);
        if(!ports)return;
        const count=Number(ports[1]);
        if(count<wanted)return false;
        if(count===wanted&&(count===1||!q.values[1]))return true;
      });
      if(verdict?.contradicted)return {...verdict,detail:`要求${exact?'恰好':'至少'} ${wanted} 个千兆端口，原厂端口列为 ${rows.map(row=>row.value).join('、')}，${exact?'千兆端口数与要求不一致':'千兆端口数量不足'}`};
      return verdict;
    }
    case 'encoder.output':{
      const header=q.values[0]==='PWM'?/^PWM\s*输出$/i:q.values[0]==='UVW'?/^UVW\s*增量输出$/i:/^ABZ\s*增量输出$/i;
      return decide(matching(header),v=>v==='是'?true:v==='否'?false:undefined);
    }
    case 'shunt.maxSinkCurrent':
      if(section!=='并联型电压基准')return;
      return decide(matching(/^Isink\s*\(max\)\s*\(mA\)$/i),v=>/^\d+(?:\.\d+)?$/.test(v)?Number(v)>=Number(q.values[0]):undefined);
    case 'ethernet.nicInterface':{
      if(!/网卡|以太网控制器/.test(String(section)))return;
      const identity=decide(matching(/^(简介|产品描述|Description|Product Family)$/i),v=>/千兆网卡/.test(v)||undefined);
      const ports=decide(matching(/^端口$/),v=>{
        const value=v.match(/^(\d+)\s*\*?\s*GE$/i);
        return value?Number(value[1])===q.values[1]:undefined;
      });
      const host=decide(matching(/^接口$/),v=>/^PCIe\b/i.test(v)||undefined);
      if(identity&&ports&&host){
        const evidence=[...identity.evidence,...ports.evidence,...host.evidence];
        if(ports.contradicted)return {evidence,contradicted:true,detail:`原表为 ${ports.evidence[0].originalValue}，要求 ${q.values[1]} 个千兆端口`};
        // An unlabelled GE count cannot certify the physical medium.
        if(/电口/i.test(r.source))return {evidence,contradicted:false,incomplete:true,detail:'型号原表已确认 PCIe 和千兆端口数量，电口介质待核'};
        return {evidence,contradicted:false};
      }
      return;
    }
    case 'ethernet.nicDevice':
      if(/网卡|以太网控制器/.test(String(section)))return decide(matching(/^(简介|产品描述|Description|Product Family)$/i),v=>/千兆网卡/.test(v)||undefined);
  }
}
