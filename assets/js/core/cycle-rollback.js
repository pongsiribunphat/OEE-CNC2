// V3.3: atomic production ledger. The archive is outside /parts, so recovered
// work is excluded from OEE, QC lists and exports until it completes again.
import {nextPieceNumber,partKey} from './cycle-recovery.js?v=3.3';
import {speedLoss,calculateAvailability,totalMinorStopSeconds} from './loss-metrics.js';
const num=v=>Number(v)||0;
export function rollbackCandidate(root, board=false){
  const m=root?.machine||{},id=m.recoveryLastCompletedId, p=root?.parts?.[id];
  if(!id||!/^P\d+$/.test(id)||!p||p.id!==id||!m.manualStop||m.cyclePhase!=='DONE'||m.expectedSensor!==1||m.recoveryRestoredId||m.recoveryPending||
    nextPieceNumber(root.parts)!==Number(id.slice(1))+1||!m.recoveryLastCompletedKey||p.recoveryCycleKey!==m.recoveryLastCompletedKey||p.recoveryWasNormal===undefined||
    !!m.recoveryUsb!==board|| (board&&(m.recoveryBoardPhase!=='WAIT_S1'||m.recoveryBoardRollbackPiece!==Number(id.slice(1)))))return null;
  return p;
}
export function rollbackRoot(root, now, eventId, board=false){
  const p=rollbackCandidate(root,board);if(!p)return;
  const m=root.machine,id=p.id,parts={...root.parts};delete parts[id];
  return {...root,parts,recoveryArchive:{...root.recoveryArchive,[id]:p},machine:{...m,
    cyclePhase:'S2_RUN',expectedSensor:3,s1AccumulatedMs:0,s1StartTs:null,s2AccumulatedMs:Math.round(num(p.t2)*1000),s2StartTs:null,
    recordedT1:num(p.t1),lastRecordedT2:0,manualMinorCycleSec:num(p.manualMinorCycleSec),minorAffectedS2:true,
    normalPartsCount:Math.max(0,num(m.normalPartsCount)-Number(p.recoveryWasNormal)),
    recoveryRestoredId:id,recoveryCycleKey:p.recoveryCycleKey,recoveryLastCompletedId:'',recoveryLastCompletedKey:'',recoveryLastCompletedPiece:0,
    recoveryCycleSetupSec:num(p.cycleSetupSec),recoveryCycleBreakdownSec:num(p.cycleBreakdownSec),
    recoverySimArm:0,idleSeconds:0,lastTickTs:now,twinEvent:'S2_ENTER',twinEventId:eventId}};
}
export function completionRoot(root,{id,key,t1,t2,minor,setup,breakdown,run,now,eventId,attempt=0,board=false}){
  const m=root.machine,parts={...root.parts},existing=parts[id],arch=root.recoveryArchive?.[id];
  if(existing){if(existing.recoveryCycleKey===key&&num(existing.recoveryAttempt)===attempt&&existing.t1===t1&&existing.t2===t2&&num(existing.manualMinorCycleSec)===minor&&m.recoveryLastCompletedId===id&&m.recoveryLastCompletedKey===key)return root;return;}
  if(m.recoveryRestoredId&&(m.recoveryRestoredId!==id||!arch||arch.recoveryCycleKey!==key))return;
  if(!m.recoveryRestoredId&&arch)return;
  const settings=root.settings||{},std1=num(settings.stdS1)||10,std2=num(settings.stdS2)||12,allowance=Number(settings.speedLossThreshold??2);
  const loss1=speedLoss(t1,std1,allowance),loss2=speedLoss(t2,std2,allowance),normal=!minor&&!loss1&&!loss2&&!setup&&!breakdown;
  const part={id,createdAt:new Date(now).toLocaleString('th-TH'),qScoreS1:100,qScoreS2:100,qScore:100,noteS1:'ไม่เสียหาย (0 เส้น)',noteS2:'ไม่เสียหาย (0 เส้น)',note:'S1: ไม่เสียหาย (0 เส้น) | S2: ไม่เสียหาย (0 เส้น)',...arch,
    id,completedAtIso:new Date(now).toISOString(),t1,t2,cycleRunSec:run,manualMinorCycleSec:minor,manualMinorTotalAtCompletion:totalMinorStopSeconds(m,now),availabilityAtCompletion:calculateAvailability(m,totalMinorStopSeconds(m,now)),
    speedLossS1:loss1,speedLossS2:loss2,speedLossThreshold:allowance,speedLossStdS1:std1,speedLossStdS2:std2,cycleSetupSec:setup,cycleBreakdownSec:breakdown,
    recoveryCycleKey:key,recoveryAttempt:attempt,recoveryWasNormal:normal,recoveryCount:num(arch?.recoveryCount)+Number(!!arch)};
  parts[id]=part;const archive={...root.recoveryArchive};delete archive[id];
  return {...root,parts,recoveryArchive:archive,machine:{...m,idleSeconds:0,pendingMinorStopSec:0,manualMinorCycleSec:0,minorAffectedS1:false,minorAffectedS2:false,
    normalPartsCount:num(m.normalPartsCount)+Number(normal),expectedSensor:1,cyclePhase:'DONE',s1AccumulatedMs:0,s1StartTs:null,s2AccumulatedMs:0,s2StartTs:null,recordedT1:t1,lastRecordedT2:t2,
    twinEvent:'CYCLE_DONE',twinEventId:eventId,recoveryRestoredId:'',recoveryLastCompletedId:id,recoveryLastCompletedPiece:board?Number(id.slice(1)):0,recoveryLastCompletedKey:key,recoveryCycleKey:key,lastTickTs:now}};
}
