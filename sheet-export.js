// Additive export schema; legacy top-level settings, machine, metrics and parts remain.
const n = v => v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
const sum = xs => xs.reduce((a,b)=>a+(b??0),0);
const ratio = (a,b) => b>0 ? Math.max(0,Math.min(1,a/b)) : null;
export function buildSheetDetails(parts, settings, machine, metrics, now = Date.now()) {
  const records = parts.map(p => {
    const t1=n(p.t1), t2=n(p.t2), s1=n(p.speedLossStdS1), s2=n(p.speedLossStdS2), m=n(p.manualMinorCycleSec);
    const a=n(p.availabilityAtCompletion), q1=n(p.qScoreS1??p.qScore), q2=n(p.qScoreS2??p.qScore);
    const actual=t1!=null&&t2!=null?t1+t2:null, standard=s1!=null&&s2!=null?s1+s2:null;
    const perf=actual!=null&&standard!=null&&m!=null?ratio(standard,actual+m):null;
    const quality=q1!=null&&q2!=null?(q1+q2)/200:null;
    return {partId:p.id,createdAt:p.createdAt??null,completedAtIso:p.completedAtIso??null,actualS1Sec:t1,actualS2Sec:t2,actualTotalSec:actual,standardS1Sec:s1,standardS2Sec:s2,standardTotalSec:standard,minorStopSec:m,minorStopCumulativeSec:n(p.manualMinorTotalAtCompletion),speedLossS1Sec:n(p.speedLossS1),speedLossS2Sec:n(p.speedLossS2),speedLossTotalSec:p.speedLossS1!=null&&p.speedLossS2!=null?Number(p.speedLossS1)+Number(p.speedLossS2):null,speedLossAllowanceSec:n(p.speedLossThreshold),setupSec:n(p.cycleSetupSec),breakdownSec:n(p.cycleBreakdownSec),runSec:n(p.cycleRunSec),availability:a,performance:perf,quality,oee:a!=null&&perf!=null&&quality!=null?a*perf*quality:null,qualityS1Score:q1,qualityS2Score:q2,qcRecorded:Boolean(p.qUpdatedAt),qcUpdatedAt:p.qUpdatedAt??null,evidenceUrl:p.qImageUrl||null,hasEvidence:Boolean(p.qImage||p.qImageUrl),noteS1:p.noteS1??null,noteS2:p.noteS2??null,customNote:p.customNote??null,note:p.note??null};
  });
  // Calculate SPC from completed pieces with current specification, as in manager QC.
  function spc(values,lsl,usl){
    const count=values.length, mean=count?sum(values)/count:null;
    const ranges=values.slice(1).map((v,i)=>Math.abs(v-values[i]));
    const mrBar=ranges.length?sum(ranges)/ranges.length:null, sigma=mrBar==null?null:mrBar/1.128;
    const ucl=sigma==null?null:mean+3*sigma,lcl=sigma==null?null:Math.max(0,mean-3*sigma);
    return {count,lsl,usl,mean,mrBar,sigma,ucl,lcl,uclMr:mrBar==null?null:3.267*mrBar,lclMr:mrBar==null?null:0,cp:sigma>0?(usl-lsl)/(6*sigma):null,cpk:sigma>0?Math.min((usl-mean)/(3*sigma),(mean-lsl)/(3*sigma)):null,outOfSpecCount:values.filter(v=>v<lsl||v>usl).length,outOfControlCount:ucl==null?null:values.filter(v=>v<lcl||v>ucl).length};
  }
  const s1=records.map(r=>r.actualS1Sec).filter(v=>v!=null),s2=records.map(r=>r.actualS2Sec).filter(v=>v!=null),total=records.map(r=>r.actualTotalSec).filter(v=>v!=null);
  const minor=metrics.minorStopSeconds,run=n(machine.runSeconds)??0,setup=n(machine.setupSeconds)??0,breakdown=n(machine.breakdownSeconds)??0;
  const scores=records.flatMap(r=>[r.qualityS1Score,r.qualityS2Score]);
  return {schemaVersion:2,exportedAt:new Date(now).toISOString(),timeZone:'Asia/Bangkok',units:{duration:'seconds',oee:'ratio_0_to_1',qualityScore:'percent_0_to_100'},summary:{partCount:records.length,normalPartCount:n(machine.normalPartsCount),qcRecordedCount:records.filter(r=>r.qcRecorded).length,qcPendingCount:records.filter(r=>!r.qcRecorded).length,evidenceCount:records.filter(r=>r.hasEvidence).length,score100Count:scores.filter(v=>v===100).length,scorePartialCount:scores.filter(v=>v>0&&v<100).length,score0Count:scores.filter(v=>v===0).length,actualS1Sec:sum(s1),actualS2Sec:sum(s2),averageS1Sec:s1.length?sum(s1)/s1.length:null,averageS2Sec:s2.length?sum(s2)/s2.length:null,idealTotalSec:(Number(settings.stdS1)+Number(settings.stdS2))*records.length,runSec:run,minorStopSec:minor,minorStopCount:metrics.minorStopCount,setupSec:setup,setupCount:n(machine.setupCount),breakdownSec:breakdown,breakdownCount:n(machine.breakdownCount),operatingSec:run+minor,plannedSec:run+minor+setup+breakdown,speedLoss:metrics.speedLoss,...metrics},spc:{s1:spc(s1,Number(settings.lslS1),Number(settings.uslS1)),s2:spc(s2,Number(settings.lslS2),Number(settings.uslS2)),total:spc(total,Number(settings.lslS1)+Number(settings.lslS2),Number(settings.uslS1)+Number(settings.uslS2))},partDetails:records};
}
