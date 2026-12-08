import {spcStats} from './spc-metrics.js?v=3.8';
// Pure analytics helpers. No database or DOM dependencies.
const number=v=>v==null||v===''||!Number.isFinite(Number(v))?null:Number(v);
const nonnegative=v=>Math.max(0,number(v)??0);
export function inspectionState(p,threshold=90){
  const checked=Boolean(p.qInspectionId||p.qUpdatedAt||p.qImage||p.qImageUrl);
  const a=number(p.qScoreS1??p.qScore),b=number(p.qScoreS2??p.qScore);
  if(!checked||a==null||b==null||a<0||a>100||b<0||b>100)return {status:'pending',a:null,b:null};
  return {status:a>=threshold&&b>=threshold?'pass':'fail',a,b,average:(a+b)/2};
}
export function qualitySummary(parts,threshold=90){
  const rows=parts.map(p=>({p,...inspectionState(p,threshold)}));
  const counts={total:rows.length,pending:0,pass:0,fail:0};rows.forEach(r=>counts[r.status]++);return {rows,counts};
}
export function lossAnalysis(machine,parts,minor,scope='all'){
  scope=['s1','s2'].includes(scope)?scope:'all';
  let speed1=0,speed2=0,missing=0,minor1=0,minor2=0,missingMinor=0;
  for(const p of parts){
    const a=number(p.speedLossS1),b=number(p.speedLossS2),m1=number(p.flowMinorS1Sec),m2=number(p.flowMinorS2Sec);
    if(a==null||b==null)missing++;
    speed1+=nonnegative(a);speed2+=nonnegative(b);
    minor1+=nonnegative(m1);minor2+=nonnegative(m2);
    if((m1==null||m2==null)&&nonnegative(p.manualMinorCycleSec)>0)missingMinor++;
  }
  // Station minor impact is available on completed parts and active WIP.
  // Aborted WIP and idle line stops are not assignable to an individual station.
  for(const p of [machine.flow?.s1,machine.flow?.s2])if(p){minor1+=nonnegative(p.minor1)/1000;minor2+=nonnegative(p.minor2)/1000;}
  const all=scope==='all',shared=all?'':' (ร่วม)',speed=all?speed1+speed2:scope==='s1'?speed1:speed2;
  const rows=[
    {name:'Minor Stop',seconds:all?nonnegative(minor):scope==='s1'?minor1:minor2,color:'#2698b6',advice:'ดูสาเหตุที่บันทึกตอนกดหยุด เช่น ชิ้นงานติดขัด หรือเซ็นเซอร์'},
    {name:'Speed Loss',seconds:speed,color:'#d59b50',advice:'ตรวจชิ้นงานที่เกิน Standard Time ตามเกณฑ์ Speed Loss และสถานีที่ผลิตช้า'},
    {name:'Breakdown'+shared,seconds:nonnegative(machine.breakdownSeconds),color:'#ce6669',advice:'ตรวจสอบช่วงที่ระบบรอเกินเกณฑ์ Breakdown และยืนยันสาเหตุจริง'},
    {name:'Setup'+shared,seconds:nonnegative(machine.setupSeconds),color:'#8194aa',advice:'ตรวจสอบช่วงรอหรือเตรียมชิ้นงานเพื่อลดเวลาที่เกินเกณฑ์ Setup'}
  ].sort((a,b)=>b.seconds-a.seconds);
  const total=rows.reduce((s,r)=>s+r.seconds,0);let cumulative=0;
  rows.forEach(r=>{r.percent=total?100*r.seconds/total:0;cumulative+=r.percent;r.cumulative=cumulative;});
  const note=all?'ภาพรวม: Minor Stop / Setup / Breakdown นับระดับสายครั้งเดียว; Speed Loss = S1 + S2 (วินาทีสถานี). ผลรวมเป็นยอดบันทึกเพื่อวิเคราะห์ ไม่ใช่เวลาสูญเสียจริงของสาย เพราะเวลาอาจซ้อนกัน.':'รายสถานี: Speed Loss จากชิ้นที่เสร็จ; Minor Stop ที่กระทบสถานีจากชิ้นที่เสร็จและ WIP ปัจจุบัน. Setup / Breakdown เป็นค่าร่วมทั้งสาย ไม่ได้จัดสรรรายสถานี; ไม่ควรนำยอดสองสถานีมาบวกกัน.';
  return {rows,total,speed1,speed2,missing,missingMinor,minor1,minor2,scope,note};
}
export function capability(values,lsl,usl){const s=spcStats(values.map(value=>({value})),lsl,usl);return s.preliminary?null:s.cpk;}
