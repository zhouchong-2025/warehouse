import {directionalAllocation,spokenDirectionalMinimum} from './channel-allocation';
import {selectionClauseBody} from './intent-coverage';
import {spokenNumber} from './spoken-measurements';

/** The object and extent of an obligation, independent of catalog fields. */
export type RequirementScope = {
  subject: 'device'|'port'|'channel'|'rail'|'wake_path'|'other';
  quantifier: 'device'|'exists'|'at_least'|'exactly'|'all'|'each_named'|'allocation'|'unspecified';
  polarity: 'positive'|'negative';
  minimum?: number;
  count?: number;
  members?: string[];
};

type ScopeOwner = {source:string;meaning?:string;condition?:string;scope?:RequirementScope};
const subjects = ['device','port','channel','rail','wake_path','other'];
const quantifiers = ['device','exists','at_least','exactly','all','each_named','allocation','unspecified'];
const memberSubjects: RequirementScope['subject'][] = ['port','channel','rail','wake_path'];

export function isRequirementScope(value: unknown): value is RequirementScope {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const {subject, quantifier, polarity, minimum, count, members} = value as RequirementScope;
  return subjects.includes(subject) && quantifiers.includes(quantifier)
    && (polarity === 'positive' || polarity === 'negative')
    && (minimum === undefined || Number.isSafeInteger(minimum) && minimum > 0)
    && (quantifier === 'exactly' ? Number.isSafeInteger(count) && count! > 0 && minimum === undefined : count === undefined)
    && (members === undefined || Array.isArray(members) && members.length <= 24
      && members.every(member => typeof member === 'string' && member.trim().length > 0 && member.length <= 100));
}

export function requiresMemberProof(scope: RequirementScope): boolean {
  return memberSubjects.includes(scope.subject)
    && scope.quantifier !== 'device' && scope.quantifier !== 'unspecified';
}

/** Existing scalar fields cannot settle member-specific or negated conditions. */
export function restrictUnscopedBinding(scope: RequirementScope): boolean {
  return scope.polarity === 'negative' || requiresMemberProof(scope);
}

export function scopedFieldAllowed(scope: RequirementScope, field: string): boolean {
  return scope.polarity === 'positive' && scope.subject === 'channel'
    && scope.quantifier === 'allocation' && field === 'channelDirections';
}

export function scopedEvidenceAllowed(scope: RequirementScope, key: string): boolean {
  return scope.polarity === 'positive' && scope.subject === 'port'
    && (scope.quantifier === 'at_least' && key === 'ethernet.gigabitPorts'
      || scope.quantifier === 'exactly' && key === 'ethernet.exactGigabitPorts'
      || (scope.quantifier === 'at_least'||scope.quantifier === 'exists') && key === 'ethernet.nicInterface');
}

/** Match the complete clause. Speed alone does not entail a port count or medium. */
export function switchGigabitClassClause(source: string): {totalPorts:number|undefined;includesDevice:boolean}|undefined {
  const body = selectionClauseBody(source.trim().replace(/有吗[？?。]?$/,''))
    .replace(/[。！？?!]+$/,'').replace(/\s+/g,'');
  if (/^(?:(?:能跑|可以跑|可跑|能支持|可以支持|支持|具备|能到|能达(?:到)?))?(?:千兆(?:以太网(?:速率|交换能力)?)?|1(?:\.0+)?gbps|1000mbps)(?:就(?:行|可以)|即可)?$/i.test(body)) {
    return {totalPorts:undefined,includesDevice:false};
  }
  const match = body.match(/^(?:([\d零〇一二两三四五六七八九十百]+)(?:个)?(?:端口|口)的?)?千兆(?:以太网)?(?:交换机|交换芯片|交换控制器|switch)$/i);
  if (!match) return;
  const count = match[1] ? spokenNumber(match[1]) : undefined;
  if (count === null || count !== undefined && (count < 1 || !Number.isSafeInteger(count))) return;
  return {totalPorts:count,includesDevice:true};
}

// Explicitly open dimensions and non-requirements are often recorded by the model.
// Keep the original wording for display and exclude such clauses from scope signals.
export function statedScopeText(text = ''): string {
  return text.replace(/(?:未|不|没有)(?:逐项)?(?:限定|规定|指定|明确|要求|约定|提及|限制|需要)[^，,。；;\n]*/g,'');
}

function capabilityIsNegated(text: string): boolean {
  return /(?:不得|不能|不要|禁止|必须不|不可以)\s*(?:使用|具有|具备|集成|提供|支持|带有|带)/i.test(text)
    || /(?:^|[，,。；;])\s*(?:(?:请)?(?:不要|禁止|排除)|不允许)\s*(?!\s|超过|高于|大于|低于|小于|少于|多于|高过|低过)[\p{L}]/u.test(text)
    || /不(?:应)?支持|(?<!不)无(?:选择性唤醒|局部联网|[\s-]*PN\b)|\b(?:must not|shall not|without|does not)\s+(?:support|have|enable|selective wake|partial networking)\b/i.test(text);
}

const countText = '[\\d零〇一二两三四五六七八九十百]+';
const exactPortQualifier='(?:恰好|正好|刚好|仅有|有且仅有)';
const gigabitPortName='(?:千兆|1Gbps|1000Mbps)(?:网口|(?:以太网)?端口)';
const exactPortTail='(?:[，,、]?(?:(?:多|少)(?:一|1)(?:个|只|路)(?:也|都)不(?:行|可以)))?$';
const exactPortBefore=new RegExp(`^${exactPortQualifier}(${countText})(?:个|只|路)${gigabitPortName}${exactPortTail}`,'i');
const exactPortAfter=new RegExp(`^${gigabitPortName}${exactPortQualifier}(${countText})(?:个|只|路)${exactPortTail}`,'i');

export function exactGigabitPortCount(source:string):number|undefined {
  const text=selectionClauseBody(source.normalize('NFKC')).replace(/\s+/g,'');
  return minimumOf((text.match(exactPortBefore)||text.match(exactPortAfter))?.[1]);
}
const deviceCount = new RegExp(`^(?:总共?|合计|共|至少)?\\s*${countText}\\s*(?:个|条)?(?:端口|口|通道|路)$`);
const channelClass = /^(?:数字隔离器|运放|运算放大器|比较器|仪表放大器|电流检测放大器|模拟开关|电平转换(?:芯片|器)?|ADC|DAC)$/i;
const channelClassNames:Record<string,string> = {'运算放大器':'运放','电平转换芯片':'电平转换','电平转换器':'电平转换'};

export function deviceChannelCountClause(source:string):{count:number;category?:string}|undefined {
  const body=selectionClauseBody(source.normalize('NFKC')).replace(/^(?:一颗|一款|一个)\s*/,'');
  const match=body.match(new RegExp(`^(?:共|总共|合计)?\\s*(${countText}|[单双])\\s*(?:个)?通道(?:的)?\\s*(.*)$`));
  if(!match||match[2]&&!channelClass.test(match[2]))return;
  const count=match[1]==='单'?1:match[1]==='双'?2:minimumOf(match[1]);
  if(count!==undefined)return {count,...(match[2]?{category:channelClassNames[match[2]]??match[2].toUpperCase()}:{})};
}

function minimumOf(value: string | undefined): number | undefined {
  const numeric = value ? spokenNumber(value) : null;
  return numeric !== null && numeric > 0 && Number.isSafeInteger(numeric) ? numeric : undefined;
}

function inferScope(text: string, context = ''): RequirementScope | undefined {
  const input = statedScopeText(text).normalize('NFKC');
  const polarity = capabilityIsNegated(input) ? 'negative' : 'positive';
  const both = /同时|(?:每路|两(?:种|条|路|个))(?:都|均)|均须|都(?:要|能|必须|支持|得)|\bboth\b/i.test(input);
  const rail = /UVLO|欠压(?:锁定|阈值)|电源(?:域|轨)|供电(?:域|轨)|\brails?\b/i;
  if (rail.test(input + ' ' + context)) {
    const side = /输入侧|逻辑侧|原边|初级|\b(?:input|primary|logic)[ -]side\b/i.test(input);
    const output = /输出侧|驱动侧|副边|次级|\b(?:output|secondary|driver)[ -]side\b/i.test(input);
    if (side || output) return {subject:'rail', quantifier:side && output && /或|任一|\bor\b/i.test(input) ? 'exists' : 'each_named', polarity,
      members:[...(side ? ['input'] : []), ...(output ? ['output'] : [])]};
    if (/两侧(?:均|都|各)?|每(?:个|一)?(?:电源(?:域|轨)|供电(?:域|轨))|所有(?:电源|供电)|\ball\s+(?:supply\s+)?rails\b/i.test(input)) {
      return {subject:'rail', quantifier:'all', polarity};
    }
  }

  if (/唤醒|\bwake(?:[- ]?up)?\b|partial networking/i.test(input + ' ' + context)) {
    const bus = /CAN\s*(?:FD\s*)?(?:总线|报文|线|唤醒)|总线唤醒|\bbus\s+wake/i.test(input);
    const pin = /(?:引脚|管脚)[^，,。；;]{0,6}唤醒|唤醒(?:输入)?(?:引脚|管脚)|WAKE\s*(?:引脚|管脚)|\bwake\s+pin\b|\bpin\s+wake/i.test(input);
    const members = [...(bus ? ['can_bus'] : []), ...(pin ? ['wake_pin'] : [])];
    if (members.length === 2 && /或|任一|\bor\b/i.test(input)) return {subject:'wake_path', quantifier:'exists', polarity, members};
    if (members.length && (both || /唤醒|wake/i.test(input))) return {subject:'wake_path', quantifier:'each_named', polarity, members};
    const minimum = minimumOf(input.match(new RegExp(`(?:至少|不低于|不得少于|>=|≥)\\s*(${countText})\\s*(?:种|条|路|个)\\s*(?:独立)?唤醒`))?.[1]);
    if (minimum !== undefined) return {subject:'wake_path', quantifier:'at_least', polarity, minimum};
    if (/两(?:种|条|路|个)\s*(?:独立)?唤醒/.test(input)) return {subject:'wake_path', quantifier:'at_least', polarity, minimum:2};
    if (/唤醒|\bwake(?:[- ]?up)?\b|partial networking/i.test(input)) return {subject:'device',quantifier:'device',polarity};
  }

  if (directionalAllocation(input)) {
    return {subject:'channel', quantifier:'allocation', polarity, members:['forward','reverse']};
  }
  const path=spokenDirectionalMinimum(input);
  if(path)return {subject:'channel',quantifier:path.count===1?'exists':'at_least',polarity,minimum:path.count,members:[path.direction]};
  if (/反向|回传|reverse/i.test(input)) {
    const count = input.match(new RegExp(`(${countText})\\s*(?:条|路|个通道)\\s*(?:能够|能|可以|可)?(?:从[^，,。；;]{1,14})?(?:回传|反向)`))
      ?? input.match(new RegExp(`反向(?:通道)?(?:至少|不低于|不小于|须有|有|有且仅有)?\\s*(${countText})\\s*(?:条|路|通道)`));
    const minimum = minimumOf(count?.[1]);
    if (minimum !== undefined) return {subject:'channel', quantifier:minimum === 1 ? 'exists' : 'at_least', polarity, minimum, members:['reverse']};
  }

  const ethernet = /以太网|千兆|百兆|万兆|[mg]bps|BASE[- ]?T|铜线|电口|铜口|光口|sgmii|serdes|\b(?:ethernet|PHY)\b/i;
  const portMember = /端口|(?<!入)每口|全口|所有口|铜口|电口|光口|\bports?\b/i;
  const every = /每(?:一)?(?:个|条)?(?:端口|口|通道|路)|逐(?:个|条)?(?:端口|口|通道|路)|全(?:部端口|部通道|口|千兆)|所有(?:端口|口|通道)|\b(?:every|all|each)\s+(?:ports?|channels?)\b/i;
  const allCountedMembers = new RegExp(`${countText}\\s*(?:个)?(?:端口|口|路|通道)\\s*(?:都|均|各)`);
  if (every.test(input) || allCountedMembers.test(input)) {
    const subject = portMember.test(input) || ethernet.test(input + ' ' + context) ? 'port' : 'channel';
    return {subject, quantifier:'all', polarity};
  }
  const exact=exactGigabitPortCount(input);
  if(exact!==undefined)return {subject:'port',quantifier:'exactly',polarity,count:exact};
  const countedCapability = input.match(new RegExp(`(?:(?:至少|不低于|不得少于|>=|≥)\\s*)?(${countText})\\s*(?:个|只|路)?\\s*(?:独立)?\\s*(?:千兆|百兆|万兆|(?:1|1000)\\s*[mg]bps)\\s*(?:电口|铜口|光口|网口|(?:以太网)?端口|口)`, 'i'));
  const portMinimum = minimumOf(countedCapability?.[1]);
  if (portMinimum !== undefined) return {subject:'port', quantifier:'at_least', polarity, minimum:portMinimum};
  if (/千兆(?:电口|铜口|光口)|\b(?:port|端口)\s*(?:1\s*Gbps|1000\s*Mbps)\b/i.test(input)) {
    return {subject:'port', quantifier:'exists', polarity};
  }
  if (polarity === 'negative') return {subject:'device', quantifier:'device', polarity};
  if (deviceChannelCountClause(input)) return {subject:'channel',quantifier:'device',polarity};
  if (switchGigabitClassClause(input) || deviceCount.test(selectionClauseBody(input))) {
    return {subject:'device', quantifier:'device', polarity};
  }
}

/**
 * Recover explicit scope from the owned source first. The model may clarify
 * an abbreviated source using affirmative context, but cannot strengthen a
 * complete device-scope clause or downgrade an explicit scope.
 */
export function requirementScope(requirement: ScopeOwner): RequirementScope {
  const {source, meaning = '', condition = '', scope} = requirement;
  const stated = [statedScopeText(meaning), statedScopeText(condition)].filter(Boolean).join('；');
  const owned = inferScope(source, stated);
  if (owned && (requiresMemberProof(owned) || owned.polarity === 'negative')) return owned;
  const contextual = inferScope(stated, source);
  if (contextual && requiresMemberProof(contextual) && contextual.polarity === 'positive') {
    // A complete, unqualified speed-class clause may be shortened to just a
    // speed anchor by an older model. Meaning can preserve a broader quotation's
    // actual qualifier for ambiguous short anchors, but not invent one.
    if (!owned || /^(?:千兆|1\s*gbps|1000\s*mbps)$/i.test(source.trim())) return contextual;
  }
  return owned ?? (isRequirementScope(scope) ? scope : contextual)
    ?? {subject:'other', quantifier:'unspecified', polarity:'positive'};
}

/** Keep older contracts byte-for-byte when there is no scoped obligation. */
export function attachRequirementScope<T extends ScopeOwner>(requirement: T): T {
  if (typeof requirement.source !== 'string'
    || requirement.meaning !== undefined && typeof requirement.meaning !== 'string'
    || requirement.condition !== undefined && typeof requirement.condition !== 'string') return requirement;
  const scope = requirementScope(requirement);
  return scope.quantifier !== 'unspecified' || requirement.scope !== undefined ? {...requirement,scope} : requirement;
}
