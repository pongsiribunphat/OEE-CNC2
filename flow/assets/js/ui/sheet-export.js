import {stationSpc} from '../core/spc-metrics.js?v=3.8';
// Additive export schema; legacy top-level settings, machine, metrics and parts remain.
const n = v => v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
const sum = xs => xs.reduce((a,b)=>a+(b??0),0);
const ratio = (a,b) => b>0 ? Math.max(0,Math.min(1,a/b)) : null;
export function buildSheetDetails(parts, settings, machine, metrics, now = Date.now()) {
  const records = parts.map(p => {
    const t1=n(p.t1), t2=n(p.t2), s1=n(p.speedLossStdS1), s2=n(p.speedLossStdS2), m=n(p.manualMinorCycleSec);
    const a=n(p.availabilityAtCompletion), q1=n(p.qScoreS1??p.qScore), q2=n(p.qScoreS2??p.qScore);
    const actual=t1!=null&&t2!=null?t1+t2:null, standard=s1!=null&&s2!=null?s1+s2:null;
    const perf=null; // no individual-piece line OEE for overlapping production
    const quality=q1!=null&&q2!=null?(q1+q2)/200:null;
    return {partId:p.id,createdAt:p.createdAt??null,completedAtIso:p.completedAtIso??null,actualS1Sec:t1,actualS2Sec:t2,actualTotalSec:actual,standardS1Sec:s1,standardS2Sec:s2,standardTotalSec:standard,minorStopSec:m,minorStopCumulativeSec:n(p.manualMinorTotalAtCompletion),speedLossS1Sec:n(p.speedLossS1),speedLossS2Sec:n(p.speedLossS2),speedLossTotalSec:p.speedLossS1!=null&&p.speedLossS2!=null?Number(p.speedLossS1)+Number(p.speedLossS2):null,speedLossAllowanceSec:n(p.speedLossThreshold),setupSec:n(p.cycleSetupSec),breakdownSec:n(p.cycleBreakdownSec),runSec:n(p.cycleRunSec),availability:a,performance:perf,quality,oee:a!=null&&perf!=null&&quality!=null?a*perf*quality:null,qualityS1Score:q1,qualityS2Score:q2,qcRecorded:Boolean(p.qUpdatedAt),qcUpdatedAt:p.qUpdatedAt??null,evidenceUrl:p.qImageUrl||null,hasEvidence:Boolean(p.qImage||p.qImageUrl),noteS1:p.noteS1??null,noteS2:p.noteS2??null,customNote:p.customNote??null,note:p.note??null};
  });
  // Calculate SPC from completed pieces with current specification, as in manager QC.
  function spc(station){
    const s=stationSpc(parts,settings,station);
    return {count:s.n,lsl:s.lsl,usl:s.usl,mean:s.mean,mrBar:s.mrBar,sigma:s.sigma,ucl:s.ucl,lcl:s.lcl,uclMr:s.uclMr,lclMr:s.lclMr,cp:s.cp,cpk:s.cpk,outOfSpecCount:s.outOfSpecCount,outOfControlCount:s.outOfControlCount};
  }
  const s1=records.map(r=>r.actualS1Sec).filter(v=>v!=null),s2=records.map(r=>r.actualS2Sec).filter(v=>v!=null),total=records.map(r=>r.actualTotalSec).filter(v=>v!=null);
  const minor=metrics.minorStopSeconds,run=n(machine.runSeconds)??0,setup=n(machine.setupSeconds)??0,breakdown=n(machine.breakdownSeconds)??0;
  const scores=records.flatMap(r=>[r.qualityS1Score,r.qualityS2Score]);
  return {schemaVersion:2,productionMode:"CONTINUOUS_FLOW",flowOperatingSec:run+minor,stationWorkSec:sum(s1)+sum(s2),exportedAt:new Date(now).toISOString(),timeZone:'Asia/Bangkok',units:{duration:'seconds',oee:'ratio_0_to_1',qualityScore:'percent_0_to_100'},summary:{partCount:records.length,normalPartCount:n(machine.normalPartsCount),qcRecordedCount:records.filter(r=>r.qcRecorded).length,qcPendingCount:records.filter(r=>!r.qcRecorded).length,evidenceCount:records.filter(r=>r.hasEvidence).length,score100Count:scores.filter(v=>v===100).length,scorePartialCount:scores.filter(v=>v>0&&v<100).length,score0Count:scores.filter(v=>v===0).length,actualS1Sec:sum(s1),actualS2Sec:sum(s2),averageS1Sec:s1.length?sum(s1)/s1.length:null,averageS2Sec:s2.length?sum(s2)/s2.length:null,idealTotalSec:Math.max(Number(settings.stdS1),Number(settings.stdS2))*records.length,runSec:run,minorStopSec:minor,minorStopCount:metrics.minorStopCount,setupSec:setup,setupCount:n(machine.setupCount),breakdownSec:breakdown,breakdownCount:n(machine.breakdownCount),operatingSec:run+minor,plannedSec:run+minor+setup+breakdown,speedLoss:metrics.speedLoss,...metrics},spc:{s1:spc(1),s2:spc(2),total:spc(0)},partDetails:records};
}
