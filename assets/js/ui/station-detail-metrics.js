import {stationSpc,stationSpec} from '../core/spc-metrics.js?v=3.8';
/* Read-only station detail calculations. Main OEE calculations remain unchanged. */
import {inspectionState} from '../core/analytics-v8.js';
import {calculatePerformance} from '../core/loss-metrics.js';
const num=v=>v==null||v===''||!Number.isFinite(Number(v))?null:Number(v);
const nonneg=v=>{const n=num(v);return n!=null&&n>=0?n:null;};
export function stationDetails(parts,settings,metrics,station){
  const s1=station===1, std=nonneg(settings['stdS'+station]), specLimits=stationSpec(settings,station),{lsl,usl}=specLimits;
  const specValid=specLimits.valid;
  const threshold=Number(settings.qcPassThreshold??90);
  const allowance=nonneg(settings.speedLossThreshold);
  const rows=parts.map(p=>{
    const actual=nonneg(s1?p.t1:p.t2), speed=nonneg(s1?p.speedLossS1:p.speedLossS2);
    const st1=nonneg(p.speedLossStdS1)??nonneg(settings.stdS1),st2=nonneg(p.speedLossStdS2)??nonneg(settings.stdS2);
    const standard=s1?st1:st2,minor=nonneg(p.manualMinorCycleSec);
    const allocated=minor!=null&&st1+st2>0?minor*standard/(st1+st2):null;
    const qc=inspectionState(p,threshold), q=s1?qc.a:qc.b;
    const status=q==null?'pending':q>=threshold?'pass':'fail';
    const spec=actual==null||!specValid?'unknown':actual<lsl||actual>usl?'out':'in';
    let a=num(p.availabilityAtCompletion),approxA=false;
    if(a==null&&typeof p.cycleRunSec==='number'){
      const operating=p.cycleRunSec+(minor??0), total=operating+Number(p.cycleSetupSec||0)+Number(p.cycleBreakdownSec||0);
      a=total>0?operating/total:1;approxA=minor==null;
    }
    if(a==null){a=num(metrics.availability);approxA=true;}
    const perf=actual!=null&&standard>0?calculatePerformance(nonneg(p.t1)??0,nonneg(p.t2)??0,1,{stdS1:st1,stdS2:st2},minor??0)[s1?'perfS1':'perfS2']:null;
    const approxP=minor==null||nonneg(s1?p.speedLossStdS1:p.speedLossStdS2)==null;
    return {p,actual,standard,speed,allocated,q,status,spec,a,perf,oee:a==null||perf==null||q==null?null:a*perf*q/100,approxA,approxP};
  });
  const times=rows.map(r=>r.actual).filter(v=>v!=null),total=times.reduce((a,b)=>a+b,0);
  const counts={pending:0,pass:0,fail:0};rows.forEach(r=>counts[r.status]++);
  const speedRows=rows.filter(r=>r.speed!=null),loss=speedRows.reduce((sum,r)=>sum+r.speed,0);
  const totalMinor=nonneg(metrics.minorStopSeconds), allStd=Number(settings.stdS1)+Number(settings.stdS2);
  const spc=stationSpc(parts,settings,station);
  return {rows,std,lsl,usl,allowance,threshold,specValid,counts,checked:counts.pass+counts.fail,
    total,avg:times.length?total/times.length:null,min:times.length?Math.min(...times):null,max:times.length?Math.max(...times):null,
    knownTimes:times.length,speedKnown:speedRows.length,speedCount:speedRows.filter(r=>r.speed>0).length,loss:speedRows.length?loss:null,
    specOut:rows.filter(r=>r.spec==='out').length,specKnown:rows.filter(r=>r.spec!=='unknown').length,
    cpk:spc.preliminary?null:spc.cpk,minorShare:totalMinor!=null&&allStd>0&&std!=null?totalMinor*std/allStd:null,
    qcAvg:counts.pass+counts.fail?rows.reduce((sum,r)=>sum+(r.q??0),0)/(counts.pass+counts.fail):null};
}
export function filterStationRows(rows,filter){
  return rows.filter(r=>filter==='all'||(filter==='speed'&&r.speed>0)||(filter==='spec'&&r.spec==='out')||r.status===filter);
}
