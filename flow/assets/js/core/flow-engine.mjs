// V4.0 continuous-flow ledger. All timing uses board monotonic milliseconds.
// V4.0.8: isolate upstream mapping warnings so independently confirmed S2 can complete.
// Keep V4.0.6 S1 release confirmation and raw F40 masks.
// V4.0.13: gate new S1 infeed until the upstream slot is released by S2 OFF.
export const S1_RELEASE_CONFIRM_MS=200;
export const key=id=>'P'+String(id).padStart(3,'0');
const num=v=>Number.isFinite(Number(v))?Number(v):0;
export const ratio=(a,b)=>b>0?Math.max(0,Math.min(1,a/b)):0;
export function flowPerformance(m,n,s,minor=0){const op=num(m.runSeconds)+num(minor);return {perfS1:ratio(num(s.stdS1)*num(m.flowS1Count),op),perfS2:ratio(num(s.stdS2)*n,op),perfTotal:ratio(Math.max(num(s.stdS1),num(s.stdS2))*n,op)};}
export function initialLedger(old={}){return {mode:'READY',mask:0,next:Math.max(1,num(old.next)),s1:null,s2:null,seen2:false,seen3:false,ignoreS1Release:false,ignoreS2Release:false,runMs:num(old.runMs),minorMs:num(old.minorMs),minorActiveMs:0,minorCount:num(old.minorCount),setupMs:num(old.setupMs),breakdownMs:num(old.breakdownMs),setupCount:num(old.setupCount),breakdownCount:num(old.breakdownCount),idleMs:0,stationMs:[num(old.stationMs?.[0]),num(old.stationMs?.[1])],starvedMs:[num(old.starvedMs?.[0]),num(old.starvedMs?.[1])],blockedMs:num(old.blockedMs),s1Count:num(old.s1Count),normalCount:num(old.normalCount),lastT1:num(old.lastT1),lastT2:num(old.lastT2),lastCompletedId:num(old.lastCompletedId),fault:'',sensorWarning:'',sensorWarningScope:'',sensorWarningSeq:0,notice:'',reason:'',started:!!old.started,moved:false};}
// Only the latest completed piece is reversible, and only into a free slot.
// A younger piece already in S2 cannot be overtaken. Identity survives recovery.
export function recoveryChoices(v, parts={}) {
  if(v.mode!=='MINOR')return [];
  const list=[];
  if(v.s1)list.push({value:`${v.s1.id}:1`,label:`${key(v.s1.id)} -> Station 1`});
  if(v.s2){
    list.push({value:`${v.s2.id}:2`,label:`${key(v.s2.id)} -> Station 2`});
    if(!v.s1)list.push({value:`${v.s2.id}:1`,label:`${key(v.s2.id)} -> Station 1 (ย้อนกลับ)`});
  }
  const last=Object.values(parts).filter(p=>/^P\d+$/.test(p.id)&&p.productionMode==='CONTINUOUS_FLOW'&&p.recoveryCycleKey&&p.flowSession&&Number.isFinite(p.t1)&&Number.isFinite(p.t2)&&p.t1>=0&&p.t2>=0).sort((a,b)=>Number(b.id.slice(1))-Number(a.id.slice(1)))[0];
  if(last&&(Number(last.id.slice(1))===v.lastCompletedId||(!v.lastCompletedId&&Number(last.id.slice(1))===v.next-1))&&!v.s2&&(!v.s1||v.s1.id>Number(last.id.slice(1)))&&Number(last.id.slice(1))<v.next){
    if(!v.s1)list.push({value:`last:${last.id}:1`,label:`${last.id} เสร็จแล้ว -> Station 1 (ย้อนรอบ)`,part:last});
    list.push({value:`last:${last.id}:2`,label:`${last.id} เสร็จแล้ว -> Station 2 (ย้อนรอบ)`,part:last});
  }
  return list;
}
function recover(v,selection,parts,settings,session){
  const c=selection==='keep'?null:recoveryChoices(v,parts).find(x=>x.value===selection);
  if(selection!=='keep'&&!c)throw Error('ตัวเลือกกู้คืนไม่ตรงกับ WIP ปัจจุบัน');
  const w=JSON.parse(JSON.stringify(v));let rollback=null;
  if(c){const a=c.value.split(':'),station=Number(a.at(-1));let p;
    if(c.part){const old=c.part;rollback=old;p={id:Number(old.id.slice(1)),phase:'T2',t1:Math.round(old.t1*1000),t2:Math.round(old.t2*1000),minor:Math.round(num(old.manualMinorCycleSec)*1000)+w.minorActiveMs,minor1:Math.round(num(old.flowMinorS1Sec)*1000),minor2:Math.round(num(old.flowMinorS2Sec)*1000),std1:num(old.speedLossStdS1??settings.stdS1),std2:num(old.speedLossStdS2??settings.stdS2),allow:num(old.speedLossThreshold??settings.speedLossThreshold),session:old.flowSession,cycleKey:old.recoveryCycleKey,attempt:num(old.recoveryAttempt)+1,timingWarning:old.flowTimingWarning||''};p['minor'+station]+=w.minorActiveMs;w.normalCount=Math.max(0,w.normalCount-Number(!!old.recoveryWasNormal));w.lastCompletedId=0;}
    else{const id=Number(a[0]);p=w.s1?.id===id?w.s1:w.s2;if(w.s1?.id===id)w.s1=null;else w.s2=null;}
    if(station===1){if(w.s1)throw Error('Station 1 มีชิ้นงานอยู่');if(p.phase==='T2')w.s1Count=Math.max(0,w.s1Count-1);p.phase='T1';p.t2=0;p.minor1=num(p.minor1);w.s1=p;}
    else{if(w.s2)throw Error('Station 2 มีชิ้นงานอยู่');if(p.phase==='IN_S2')w.s1Count++;p.phase='T2';w.s2=p;}
    w.notice='';
  }
  // Resume at the selected physical station immediately; do not require S1 ON/OFF again.
  if(w.s1?.phase==='IN_S1')w.s1.phase='T1';
  const handoff=w.s2?.phase==='IN_S2';
  if((w.mask&1)&&!w.s1||(w.mask&4)&&(!w.s2||handoff))throw Error('ตำแหน่งเซ็นเซอร์ไม่ตรงกับชิ้นงานที่เลือก');
  if(handoff&&!(w.mask&2))throw Error('ยังมีการส่งต่อค้าง: เลือกชิ้นเดิมกลับ Station ที่ถูกต้องก่อน Start');
  if((w.mask&2)&&!handoff&&!w.s1&&!w.s2)throw Error('Sensor 2 มีชิ้นงานที่ไม่ได้ลงทะเบียน');
  if((w.mask&2)&&!handoff&&w.s1&&w.s2)throw Error('Sensor 2 ยัง ON และมี 2 ชิ้น: ไม่สามารถยืนยันเจ้าของสัญญาณได้อย่างปลอดภัย');
  w.ignoreS1Release=!!(w.mask&1)&&!!w.s1;
  w.ignoreS2Release=!!(w.mask&2)&&!handoff&&!w.s1&&!!w.s2;
  w.seen2=!!(w.mask&2)&&!w.ignoreS2Release;w.seen3=!!(w.mask&4);
  w.sensorWarning='';w.sensorWarningScope='';
  return {w,rollback};
}
export class FlowLedger{
 constructor(old,settings,session,mask=0){this.v=initialLedger(old);this.v.mask=mask;this.settings={...settings};this.session=session;this.t=0;this.done=[];this.rollbacks=[];this.version=0;this.s1Release=null;}
 // Credit the entire confirmed release interval from its original board timestamp.
 // The station union excludes overlap with an earlier part in IN_S2.
 confirmS1Release(){const r=this.s1Release,v=this.v;if(!r)return false;this.s1Release=null;if(v.s1?.id!==r.id||v.s1.phase!=='IN_S1'||(v.mask&1))return false;v.s1.phase='T1';v.s1.t1+=this.t-r.at;v.stationMs[0]+=r.stationCredit;if(v.notice.startsWith('S1 filter:'))v.notice='';this.version++;return true;}
 advance(t){if(!Number.isSafeInteger(t)||t<this.t)throw Error('Non-monotonic clock');const v=this.v,d=t-this.t;this.t=t;if(v.mode==='RUN'){
  if(v.s1||v.s2){v.runMs+=d;v.idleMs=0;}
  else{const a=v.idleMs,b=a+d,st=Math.max(1,num(this.settings.setupThreshold))*1000,bd=Math.max(st+1000,num(this.settings.breakdownThreshold)*1000);v.runMs+=Math.max(0,Math.min(b,st)-Math.min(a,st));v.setupMs+=Math.max(0,Math.min(b,bd)-Math.max(a,st));v.breakdownMs+=Math.max(0,b-Math.max(a,bd));if(a<=st&&b>st)v.setupCount++;if(a<=bd&&b>bd)v.breakdownCount++;v.idleMs=b;}
  // A handoff can overlap the next infeed before S2 releases. Keep T1 of
  // each piece separate; count station elapsed time at most once per tick.
  const handingOff=v.s2?.phase==='IN_S2';
  const running1=v.s1?.phase==='T1';
  if(this.s1Release&&!handingOff)this.s1Release.stationCredit+=d;
  if(running1)v.s1.t1+=d;
  if(handingOff)v.s2.t1+=d;
  if(running1||handingOff)v.stationMs[0]+=d;else if(!v.s1&&v.s2)v.starvedMs[0]+=d;
  if(v.s2&&!handingOff){v.s2.t2+=d;v.stationMs[1]+=d;}else if(v.s1||handingOff)v.starvedMs[1]+=d;
  if(v.s1&&v.s2&&!handingOff&&v.seen2)v.blockedMs+=d;
  if(this.s1Release&&t-this.s1Release.at>=S1_RELEASE_CONFIRM_MS)this.confirmS1Release();
 }else if(v.mode==='MINOR'){v.minorMs+=d;v.minorActiveMs+=d;for(const [i,p] of [v.s1,v.s2].entries())if(p){p.minor+=d;const section=p.phase==='IN_S2'?1:i+1;p["minor"+section]=num(p["minor"+section])+d;}}
 }
 // Upstream mapping uncertainty must not block an independently known S2.
 // A conflict at the transfer/outfeed boundary can affect both IDs, so do
 // not assign either until manual recovery. Legacy warnings are conservative.
 // Neither class adds automatic Minor Stop. Transport corruption still fails.
 warnSensor(message,scope='all'){
  const v=this.v,escalate=v.sensorWarning&&v.sensorWarningScope==='upstream'&&scope==='all';
  if(!v.sensorWarning||escalate){
   v.sensorWarning=String(message);v.sensorWarningScope=scope;v.sensorWarningSeq=num(v.sensorWarningSeq)+1;
   for(const p of scope==='upstream'?[v.s1]:[v.s1,v.s2])if(p)p.timingWarning=v.sensorWarning;
   this.s1Release=null;v.notice=v.sensorWarning;this.version++;
  }return false;
 }
 fail(message){this.v.mode='FAULT';this.v.fault=String(message);this.v.notice=this.v.fault;this.version++;return false;}
 command(action,t,{confirm=false,reason='',selection='keep',parts={}}={}){this.advance(t);const v=this.v;if(action==='start'){
  if(!['READY','PAUSED','MINOR'].includes(v.mode))return false;
  if(v.mode==='READY'&&v.mask){v.notice='Clear sensors before Start';return false;}if(v.mode==='PAUSED'&&!v.s1&&!v.s2&&v.mask){v.notice='Unexpected WIP on sensors';return false;}
  if(v.moved||v.mode==='MINOR'||v.sensorWarning){
   if(!confirm){v.notice='ยืนยันตำแหน่งชิ้นงานก่อน Start';return false;}
   try{const {w,rollback}=recover(v,v.mode==='MINOR'?selection:'keep',parts,this.settings,this.session);Object.assign(v,w);if(rollback)this.rollbacks.push(rollback);}
   catch(e){v.notice=e.message;return false;}
  }
  v.mode='RUN';v.started=true;v.moved=false;v.minorActiveMs=0;v.notice='';v.idleMs=0;this.version++;return true;
 }
 if(action==='minor'&&v.mode==='RUN'){this.confirmS1Release();v.mode='MINOR';v.minorCount++;v.minorActiveMs=0;v.moved=false;v.reason=reason;this.version++;return true;}
 if(action==='pause'&&v.mode==='RUN'){this.confirmS1Release();v.mode='PAUSED';v.moved=false;this.version++;return true;}return false;}
 edge(sensor,det,t){this.advance(t);const v=this.v,bit=1<<(sensor-1);if(![1,2,3].includes(sensor)||Boolean(v.mask&bit)===det)return this.fail('Invalid sensor edge');v.mask=det?v.mask|bit:v.mask&~bit;this.version++;
 if(v.mode==='MINOR'||v.mode==='PAUSED'){v.moved=true;v.notice='Sensor movement while paused. Confirm physical WIP positions before Start.';return;}
 if(v.mode!=='RUN')return;
 // Preserve raw mask/sequence and keep existing clocks running. An S1-only
 // warning blocks new IDs and uncertain upstream transfers, NOT a confirmed
 // downstream piece's S3 ON/OFF. Escalate if an unverified S2 transfer could
 // change downstream ownership. No guessed completions, no auto Minor Stop.
 if(v.sensorWarning){
  if(v.sensorWarningScope!=='upstream')return;
  if(sensor===1)return;
  if(sensor===2){
   const confirmedHandoff=!det&&v.s2?.phase==='IN_S2'&&v.seen2;
   if(!confirmedHandoff){
    if(!det&&v.s2)return this.warnSensor('Unconfirmed transfer during S1 warning; check both WIP identities');
    return;
   }
  }
  // S3 still uses the usual tracked-ID and seen3 guards below.
 }
 if(sensor===1){if(det){
  // A short OFF/ON pair before the part is confirmed away from the infeed
  // is ambiguous, not evidence of a new part. Retain the existing ID.
  // Raw sequence and mask have already been validated; never drop wire edges.
  if(this.s1Release&&v.s1?.id===this.s1Release.id&&v.s1.phase==='IN_S1'&&t-this.s1Release.at<S1_RELEASE_CONFIRM_MS){
   const gap=t-this.s1Release.at;this.s1Release=null;v.notice=`S1 filter: ${key(v.s1.id)} short OFF ${gap} ms / keep same ID`;return;
  }
  if(v.s1){
   // Input is locked while a tracked piece occupies S1. An ON here can
   // be a hand, not necessarily another piece. Ignore its matching OFF,
   // even if S2 confirms the previous transfer before this pulse ends.
   // Keep raw mask/edge sequence and the active station clocks intact.
   // Do not admit an early overlap before S2 OFF: a new ON after clear
   // is required. No queue or physical interlock is implied.
   v.ignoreS1Release=true;return;
  }
  const s=this.settings;v.s1={id:v.next++,phase:'IN_S1',t1:0,t2:0,minor:0,std1:num(s.stdS1),std2:num(s.stdS2),allow:num(s.speedLossThreshold),enteredAt:Date.now(),session:this.session};v.idleMs=0;}
 else if(v.ignoreS1Release){v.ignoreS1Release=false;}else if(v.s1?.phase==='IN_S1'){this.s1Release={id:v.s1.id,at:t,stationCredit:0};}else return this.warnSensor('S1 release without matching part','upstream');}
 if(sensor===2){if(!det&&v.ignoreS2Release){v.ignoreS2Release=false;return;}if(det){
   // Downstream detection is independent evidence of a valid S1 release,
   // even if it arrives before the 200 ms confirmation window.
   this.confirmS1Release();if(v.s1?.phase!=='T1')return this.warnSensor('S2 detection without tracked S1');v.seen2=true;if(v.s2)v.notice='S2 occupied: verify transfer immediately; no physical interlock.';}
 else{
   if(v.s2?.phase==='IN_S2'){
    if(!v.seen2)return this.warnSensor('S2 release without confirmed handoff');
    // S2 OFF is still the original end of P001 T1 / start of P001 T2.
    // P002 is already assigned to S1: never overwrite its ID or timer.
    v.s2.phase='T2';v.seen2=false;v.seen3=false;v.s1Count++;v.notice='';
   }else{
    if(v.s1?.phase!=='T1'||!v.seen2)return this.warnSensor('S2 release without matching S1');
    if(v.s2)return this.warnSensor('Transfer while S2 occupied. Check physical WIP; IDs retained.');
    // Preserve ignoreS1Release across the handoff if an ignored S1 pulse
    // is still ON. Its eventual OFF must not create an upstream warning.
    v.s2={...v.s1,phase:'T2'};v.s1=null;v.seen2=false;v.seen3=false;v.s1Count++;v.notice='';
   }
  }}
 if(sensor===3){if(det){if(!v.s2||v.s2.phase==='IN_S2')return this.warnSensor('S3 detected before a confirmed S2 release');v.seen3=true;}
 else{if(!v.s2||v.s2.phase==='IN_S2'||!v.seen3)return this.warnSensor('S3 release without matching S2');const p=v.s2,t1=Math.round(p.t1/10)/100,t2=Math.round(p.t2/10)/100,ex=(a,b)=>Math.round((a-b)*100)/100,loss=(a,b)=>ex(a,b)>p.allow?ex(a,b):0;
  const l1=loss(t1,p.std1),l2=loss(t2,p.std2),normal=!l1&&!l2&&!p.minor;v.normalCount+=Number(normal);v.lastT1=t1;v.lastT2=t2;v.lastCompletedId=p.id;v.s2=null;v.seen3=false;v.notice='';
  const now=Date.now(),op=(v.runMs+v.minorMs)/1000,planned=op+(v.setupMs+v.breakdownMs)/1000;
  this.done.push({id:key(p.id),...(p.timingWarning?{flowTimingWarning:p.timingWarning}:{}),createdAt:new Date(now).toLocaleString('th-TH'),completedAtIso:new Date(now).toISOString(),t1,t2,qScoreS1:100,qScoreS2:100,qScore:100,note:'รอตรวจ QC',noteS1:'รอตรวจ',noteS2:'รอตรวจ',cycleRunSec:t1+t2,manualMinorCycleSec:p.minor/1000,flowMinorS1Sec:num(p.minor1)/1000,flowMinorS2Sec:num(p.minor2)/1000,manualMinorTotalAtCompletion:v.minorMs/1000,availabilityAtCompletion:ratio(op,planned),flowOperatingAtCompletion:op,flowS1CountAtCompletion:v.s1Count,flowStandardLineSec:Math.max(p.std1,p.std2),flowSession:p.session,productionMode:'CONTINUOUS_FLOW',speedLossS1:l1,speedLossS2:l2,speedLossStdS1:p.std1,speedLossStdS2:p.std2,speedLossThreshold:p.allow,cycleSetupSec:0,cycleBreakdownSec:0,recoveryCycleKey:p.cycleKey||p.session+'_'+p.id,recoveryAttempt:num(p.attempt),recoveryWasNormal:normal});
 }}
 }
 snapshot(){return JSON.parse(JSON.stringify(this.v));}
}
export function machineFromLedger(v,owner,now=Date.now()){
 const status=v.mode==='RUN'?v.s1||v.s2?'RUNNING':v.idleMs>num(v.breakdownThreshold||Infinity)?'BREAKDOWN':'RUNNING':v.mode==='MINOR'?'MINOR_STOP':'PAUSED';
 return {status,hasStarted:v.started,manualStop:v.mode==='MINOR',manualMinorStartedAt:null,manualMinorReason:v.reason||'',manualMinorSeconds:v.minorMs/1000,manualMinorCount:v.minorCount,manualMinorCycleSec:0,runSeconds:v.runMs/1000,setupSeconds:v.setupMs/1000,breakdownSeconds:v.breakdownMs/1000,setupCount:v.setupCount,breakdownCount:v.breakdownCount,idleSeconds:v.idleMs/1000,normalPartsCount:v.normalCount,cyclePhase:v.s1&&v.s2?'FLOW_BOTH':v.s1?v.s1.phase==='T1'?'S1_RUN':'S1_ENTER':v.s2?'S2_RUN':'IDLE',s1AccumulatedMs:v.s1?.t1||0,s2AccumulatedMs:v.s2?.t2||0,s1StartTs:null,s2StartTs:null,recordedT1:v.lastT1,lastRecordedT2:v.lastT2,flow:v,flowMode:v.mode,flowOwner:owner,flowHeartbeat:now,flowS1Count:v.s1Count,flowStationMs:v.stationMs,flowFault:v.fault,recoveryUsb:false,recoveryPending:false,twinEvent:'FLOW',twinEventId:now+'_'+v.next,lastTickTs:now};
}
// Raw stream: heartbeat / marker must have the same edge sequence, lost frames fail closed.
export function parseFrame(line){const a=line.trim().split(',');if(a[0]!=='F40'||!['H','E','M'].includes(a[1])||a.length!==({H:5,E:7,M:6}[a[1]])||a.slice(2).some(x=>!/^\d+$/.test(x)||Number(x)>4294967295))return null;const [raw,seq,mask,arg,flag]=a.slice(2).map(Number);if(mask>7||a[1]==='E'&&(arg<1||arg>3||flag>1)||a[1]==='M'&&!arg)return null;return {kind:a[1],raw,seq,mask,arg,flag};}
export class ClockStream{constructor(){this.raw=null;this.seq=null;this.t=0;this.mask=0;}
 accept(f){if(!f)throw Error('Invalid F40 frame');if(this.raw===null){if(f.kind!=='H')throw Error('Initial heartbeat required');}else{const dt=(f.raw-this.raw)>>>0;if(dt>5000||f.seq!==(f.kind==='E'?(this.seq+1)>>>0:this.seq))throw Error('Serial gap or board restart');this.t+=dt;if(f.kind==='E'){const bit=1<<(f.arg-1);if(Boolean(this.mask&bit)===Boolean(f.flag))throw Error('Duplicate edge');const expected=f.flag?this.mask|bit:this.mask&~bit;if(expected!==f.mask)throw Error('Sensor mask mismatch');}else if(this.mask!==f.mask)throw Error('Sensor mask mismatch');}this.raw=f.raw;this.seq=f.seq;this.mask=f.mask;return this.t;}}

export function commitFlowRoot(root,owner,m,rollbacks,done){
 if(root?.machine?.flowOwner!==owner)return;
 const parts={...root.parts},archive={...root.recoveryArchive};
 for(const old of rollbacks){const p=parts[old.id];if(!p||archive[old.id]||p.recoveryCycleKey!==old.recoveryCycleKey||num(p.recoveryAttempt)!==num(old.recoveryAttempt)||p.t1!==old.t1||p.t2!==old.t2)return;archive[old.id]=p;delete parts[old.id];}
 for(const p of done){const current=parts[p.id],a=archive[p.id];if(current){if(current.recoveryCycleKey!==p.recoveryCycleKey||num(current.recoveryAttempt)!==num(p.recoveryAttempt)||current.t1!==p.t1||current.t2!==p.t2)return;continue;}
  if(a){if(a.recoveryCycleKey!==p.recoveryCycleKey||num(p.recoveryAttempt)!==num(a.recoveryAttempt)+1)return;const qc={};for(const k of ['qScoreS1','qScoreS2','qScore','note','noteS1','noteS2','customNote','qImage','qImageUrl','qUpdatedAt','qInspectionId','qAnalysis','qVision','qSource'])if(a[k]!==undefined)qc[k]=a[k];parts[p.id]={...a,...p,...qc,recoveryCount:num(a.recoveryCount)+1};delete archive[p.id];}
  else{if(num(p.recoveryAttempt)>0)return;parts[p.id]=p;}
 }
 return {...root,machine:m,parts,recoveryArchive:archive};
}
