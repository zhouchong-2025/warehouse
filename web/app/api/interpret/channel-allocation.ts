import {spokenNumber} from './spoken-measurements';

type Direction = 'forward' | 'reverse';
type CountSpan = {value:number; start:number; end:number};
type Allocation = Record<Direction, CountSpan>;

const count = '[0-9０-９零〇一二两兩三四五六七八九十百]+';
const prefix = '(?:要求|需要|必须(?:是|有)?|得是|要有|要|配置|采用)?';
const suffix = '(?:的(?:通道配置|数字隔离器))?[。！!？?]*';
const spokenForward='(?:往对面(?:送|走)|过去|往隔离侧(?:送|走)|(?:从|由)主控(?:侧)?(?:送|发)过去)';
const spokenReverse='(?:(?:从|由)(?:隔离侧|对面)\\s*)?(?:回来|回传(?:信号|状态|故障)?|返回)';
const spokenPath=(meaning:string,side:Direction)=>new RegExp(
  `^\\s*(?:需要|要求|得有|要)?\\s*(?:至少)?\\s*(?<${side}>${count})\\s*(?:路|条|个通道)\\s*${meaning}[。！!？?]*\\s*$`,'iu');
const forwardPath=spokenPath(spokenForward,'forward');
const reversePath=spokenPath(spokenReverse,'reverse');

export function spokenDirectionalMinimum(source:string):{direction:Direction;count:number}|undefined{
  const groups=forwardPath.exec(source)?.groups||reversePath.exec(source)?.groups;
  if(!groups)return;
  const direction=groups.forward?'forward':'reverse';
  const value=spokenNumber(groups[direction].normalize('NFKC').replace(/兩/g,'两'));
  if(value!==null&&Number.isSafeInteger(value)&&value>0)return {direction,count:value};
}
// Direction words label the two independent counts. No range, alternative,
// unlabelled pair or extra condition can become an exact allocation.
const userAllocations = [
  `(?<forward>${count})\\s*正(?:向)?(?:通道|路)?\\s*(?<reverse>${count})\\s*反(?:向)?(?:通道|路)?`,
  `正向\\s*(?<forward>${count})\\s*(?:通道|路)?\\s*反向\\s*(?<reverse>${count})\\s*(?:通道|路)?`,
  `(?<forward>${count})\\s*(?:通道|路)\\s*正向\\s*(?<reverse>${count})\\s*(?:通道|路)\\s*反向`,
  `(?<forward>${count})\\s*\\(\\s*F\\s*\\)\\s*/\\s*(?<reverse>${count})\\s*\\(\\s*R\\s*\\)`,
  `(?<forward>${count})\\s*(?:路|条|个通道)\\s*${spokenForward}[，,、\\s]*(?:另(?:外)?|再|和)?\\s*(?<reverse>${count})\\s*(?:路|条|个通道)\\s*${spokenReverse}`,
].map(pattern=>new RegExp(`^\\s*${prefix}\\s*${pattern}${suffix}\\s*$`,'diu'));

export function directionalAllocation(source:string):Allocation|undefined {
  const normalized=source.replace(/[（）]/g,c=>c==='（'?'(':')');
  for(const pattern of userAllocations){
    const groups=pattern.exec(normalized)?.indices?.groups;
    if(!groups)continue;
    const span=(direction:Direction)=>{
      const [start,end]=groups[direction];
      const value=spokenNumber(source.slice(start,end).normalize('NFKC').replace(/兩/g,'两'));
      return value!==null && Number.isSafeInteger(value) && value>=0 ? {value,start,end} : undefined;
    };
    const forward=span('forward'),reverse=span('reverse');
    if(forward&&reverse&&forward.value+reverse.value>0)return {forward,reverse};
  }
}

// Only call this reader for a field whose published header identifies the
// forward/reverse pair. A raw slash elsewhere is not an allocation.
export function publishedDirectionalAllocation(value:string):[number,number]|undefined{
  const cell=value.normalize('NFKC');
  const pair=cell.match(/^\s*(\d+)\s*\/\s*(\d+)\s*$/);
  if(pair){
    const forward=Number(pair[1]),reverse=Number(pair[2]);
    if(Number.isSafeInteger(forward)&&Number.isSafeInteger(reverse)&&forward+reverse>0)return [forward,reverse];
    return;
  }
  const labelled=directionalAllocation(cell);
  if(labelled)return [labelled.forward.value,labelled.reverse.value];
}
