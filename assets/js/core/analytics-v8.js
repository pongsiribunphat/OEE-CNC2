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
export function lossAnalysis(machine,parts,minor){
  let speed1=0,speed2=0,missing=0;for(const p of parts){const a=number(p.speedLossS1),b=number(p.speedLossS2);if(a==null||b==null)missing++;speed1+=nonnegative(a);speed2+=nonnegative(b);}
  const rows=[{name:'Speed Loss',seconds:speed1+speed2,color:'#d39c52',advice:'ตรวจสอบเวลาผลิตจริงและเงื่อนไขงานของสถานีที่ทำงานช้า'},{name:'Minor Stop',seconds:nonnegative(minor),color:'#2698b6',advice:'ดูสาเหตุที่บันทึกตอนกดหยุด เช่น ชิ้นงานติดขัด หรือเซ็นเซอร์'},{name:'Breakdown',seconds:nonnegative(machine.breakdownSeconds),color:'#ce6669',advice:'ตรวจสอบช่วงที่ระบบรอเกินเกณฑ์ Breakdown และยืนยันสาเหตุจริง'},{name:'Setup',seconds:nonnegative(machine.setupSeconds),color:'#8194aa',advice:'ตรวจสอบช่วงรอหรือเตรียมชิ้นงานเพื่อลดเวลาที่เกินเกณฑ์ Setup'}].sort((a,b)=>b.seconds-a.seconds);
  const total=rows.reduce((s,r)=>s+r.seconds,0);let cumulative=0;rows.forEach(r=>{r.percent=total?100*r.seconds/total:0;cumulative+=r.percent;r.cumulative=cumulative;});return {rows,total,speed1,speed2,missing};
}
export function capability(values,lsl,usl){const n=values.length;if(n<20||values.some(v=>!Number.isFinite(v))||!Number.isFinite(lsl)||!Number.isFinite(usl)||usl<=lsl)return null;const mean=values.reduce((a,b)=>a+b,0)/n;let mr=0;for(let i=1;i<n;i++)mr+=Math.abs(values[i]-values[i-1]);const sigma=mr/(n-1)/1.128;if(!(sigma>0))return null;return Math.min((usl-mean)/(3*sigma),(mean-lsl)/(3*sigma));}
