// V3.4: pure protocol and timing helpers. Board owns sensor order and active timers.
export const RECOVERY_HEARTBEAT_MS = 2000;
export const RECOVERY_STALE_MS = 8000;
export const isBoardMinor = b => b.mode === 'MINOR';
export const activeSensor = phase => ['S1_ENTER','S1_RUN','IN_S1','RUN_T1'].includes(phase) ? 1 : ['S2_RUN','RUN_T2','END_PENDING'].includes(phase) ? 2 : 0;
export function parseBoardSnapshot(line) {
  const p = line.split(',');
  if(p.length!==14 || p[0]!=='V34' || !['PAUSED','RUNNING','MINOR'].includes(p[1]) || !['WAIT_S1','IN_S1','RUN_T1','RUN_T2','END_PENDING','WAIT_ACK'].includes(p[2])) return null;
  const n=p.slice(3).map(v=>/^\d+$/.test(v)?Number(v):NaN);
  if(n.some(v=>!Number.isSafeInteger(v)||v<0)||n[6]>2||n[7]>1||n[8]<1||((p[2]!=='WAIT_S1')&&n[0]===0)) return null;
  return {mode:p[1],phase:p[2],piece:n[0],t1Ms:n[1],t2Ms:n[2],minorMs:n[3],cycleMinorMs:n[4],revision:n[5],armSensor:n[6],armSeen:!!n[7],nextPiece:n[8],rollbackPiece:n[9],attempt:n[10]};
}
export function parseBoardDone(line){const p=line.split(',');if(p[0]!=='DONE34'||p.length!==6||p.slice(1).some(v=>!/^\d+$/.test(v)||!Number.isSafeInteger(+v)))return null;return +p[1]>0?{piece:+p[1],t1Ms:+p[2],t2Ms:+p[3],cycleMinorMs:+p[4],attempt:+p[5]}:null;}
export function nextPieceNumber(parts){return 1+Object.keys(parts||{}).reduce((max,k)=>/^P\d+$/.test(k)?Math.max(max,Number(k.slice(1))):max,0);}
export function partKey(n){return `P${String(n).padStart(3,'0')}`;}
export function recoveryStale(machine,now=Date.now()){return !!machine.recoveryUsb && now-Number(machine.recoveryHeartbeatTs||0)>RECOVERY_STALE_MS;}
export function boardPatch(m,b,now,reason='ไม่ระบุ',newCycleKey=''){
  const minor=isBoardMinor(b),wasMinor=!!m.manualStop&&['MINOR','ARMED'].includes(m.recoveryMode);
  const pending=b.phase==='END_PENDING'||b.phase==='WAIT_ACK';
  const waiting=b.phase==='WAIT_S1';
  const cyclePhase=waiting?(m.cyclePhase==='DONE'&&b.rollbackPiece?'DONE':'IDLE'):({IN_S1:'S1_ENTER',RUN_T1:'S1_RUN',RUN_T2:'S2_RUN',END_PENDING:'S2_RUN',WAIT_ACK:'S2_RUN'})[b.phase];
  const status=minor?'MINOR_STOP':b.mode==='PAUSED'?'PAUSED':(waiting||b.phase==='IN_S1')&&['SETUP','BREAKDOWN'].includes(m.status)?m.status:'RUNNING';
  const transition=m.recoveryMode!==b.mode||m.recoveryBoardPhase!==b.phase||Number(m.recoveryPiece||0)!==b.piece;
  const freshCycle=!!b.piece&&(Number(m.recoveryPiece||0)!==b.piece||!m.recoveryCycleKey);
  const t1=b.t1Ms/1000,t2=b.t2Ms/1000;
  // Keep the same cycle ID throughout repeated Minor Stop / selected-station resume.
  const p={status,hasStarted:!!m.hasStarted||b.mode==='RUNNING'||minor,manualStop:minor,
    recoveryBoardPhase:b.phase,recoveryMode:b.mode,recoveryPiece:b.piece,recoveryAttempt:b.attempt,recoveryBoardRollbackPiece:b.rollbackPiece,recoveryArmSensor:b.armSensor,recoveryArmSeen:b.armSeen,
    recoveryPending:pending,recoveryWaitAck:b.phase==='WAIT_ACK',recoveryHeartbeatTs:now,recoverySimArm:0,
    recoveryCycleKey:freshCycle?newCycleKey:(m.recoveryCycleKey||''),
    recoveryCycleSetupSec:freshCycle?0:Number(m.recoveryCycleSetupSec||0),recoveryCycleBreakdownSec:freshCycle?0:Number(m.recoveryCycleBreakdownSec||0),
    manualMinorStartedAt:minor?(wasMinor&&m.manualMinorStartedAt?m.manualMinorStartedAt:Math.max(1,now-b.minorMs)):null,
    manualMinorCount:(Number(m.manualMinorCount)||0)+Number(minor&&!wasMinor),
    manualMinorSeconds:(Number(m.manualMinorSeconds)||0)+(wasMinor&&!minor?b.minorMs/1000:0),
    manualMinorReason:minor?(wasMinor?m.manualMinorReason||reason:reason):'',
    manualMinorCycleSec:waiting?0:Math.max(0,b.cycleMinorMs-(minor&&b.phase!=="WAIT_ACK"?b.minorMs:0))/1000,
    minorAffectedS1:!waiting&&((!freshCycle&&!!m.minorAffectedS1)||((minor||wasMinor)&&activeSensor(b.phase)===1)),
    minorAffectedS2:!waiting&&cyclePhase!=='S1_RUN'&&((!freshCycle&&!!m.minorAffectedS2)||((minor||wasMinor)&&activeSensor(b.phase)===2)),
    expectedSensor:waiting||b.phase==='IN_S1'?1:b.phase==='RUN_T1'?2:3,cyclePhase,
    s1AccumulatedMs:cyclePhase==='S1_RUN'?b.t1Ms:0,
    s1StartTs:b.mode==='RUNNING'&&b.phase==='RUN_T1'?now:null,
    s2AccumulatedMs:cyclePhase==='S2_RUN'?b.t2Ms:0,
    s2StartTs:b.mode==='RUNNING'&&b.phase==='RUN_T2'?now:null,
    recordedT1:cyclePhase==='S2_RUN'||cyclePhase==='DONE'?t1:0,
    lastRecordedT2:cyclePhase==='DONE'?t2:0};
  if(transition){p.lastTickTs=now;if(!waiting)p.idleSeconds=0;
    if(m.cyclePhase!==cyclePhase){p.twinEvent=({S1_ENTER:'S1_ENTER',S1_RUN:'S1_START',S2_RUN:'S2_ENTER',DONE:'CYCLE_DONE',IDLE:'RESET'})[cyclePhase];p.twinEventId=newCycleKey;}}
  return p;
}
