/* Flow 4.0.4: visual clock only. Never write telemetry, timing, or machine state.
   Feed -> locate -> approach -> lower -> draw -> lift -> release -> retract.
   The configured cycle includes all of these phases. Sensor events still own WIP. */
import {clamp,mix,ease,deckY,STATIONS,MECHANISMS,SENSORS,FEED_X,EXIT_X,PATHS,pathAt,deriveFrame} from './twin3d-model.js?v=4.0.4';
const num=(v,d=0)=>Number.isFinite(Number(v))?Number(v):d;
const standard=(v,d)=>Math.max(.1,num(v,d)>0?num(v,d):d);
const idOf=p=>'P'+String(p.id).padStart(3,'0');
const BASE_HOLD_MS=1400; // 950 ms persistence interval + heartbeat/network margin
const half=.74;
const approach=(a,b,u)=>mix(a,b,ease(u));
const at=(x)=>({x,y:deckY(x)+.08,roll:Math.atan2(deckY(x+.36)-deckY(x-.36),.72)});
const home=i=>({push:MECHANISMS[i].home,stop:1,lift:0,headReturn:1});
const headHome=i=>({x:STATIONS[i].x,z:.10,penY:STATIONS[i].y+.47,lower:false});
const pointHead=(i,p,raise=1)=>({x:MECHANISMS[i].seat+p[1],z:p[0],penY:MECHANISMS[i].y+.112+.438*clamp(raise),lower:raise<=.001});
const mixHead=(a,b,u)=>({x:mix(a.x,b.x,u),z:mix(a.z,b.z,u),penY:mix(a.penY,b.penY,u),lower:u>=1&&b.lower});
const mixMech=(a,b,u)=>({push:mix(a.push,b.push,u),stop:mix(a.stop,b.stop,u),lift:mix(a.lift,b.lift,u),headReturn:1});
// Allocate fixed-looking mechanical times, proportionally compress for short standards.
// A 10 s or 85 s cycle is still exactly 10 s or 85 s; no extra simulated machine delay.
export function motionPlan(i,seconds){
 const total=standard(seconds,i===0?10:12),base=[i===0?1.85:2.3,1.25,.65,.32,.36,1.15,.70];
 const sum=base.reduce((a,b)=>a+b,0),scale=Math.min(1,total*.62/sum),d=base.map(x=>x*scale);
 const durations=[d[0],d[1],d[2],d[3],Math.max(0,total-sum*scale),d[4],d[5],d[6]];
 const names=['SLIDE','LOCATE','APPROACH','PEN DOWN','DRAW','PEN UP','RELEASE','RETURN'];let t=0;
 return durations.map((duration,j)=>{const start=t;t=j===durations.length-1?total:t+duration;return {name:names[j],start,end:t,duration:t-start};});
}
// Pen-up strokes have continuous lift, horizontal travel, then gentle lowering.
// Remapped progress is also used for the ink mesh, keeping the pen and trace aligned.
const traceTimings=PATHS.map(path=>{let end=0;const segments=path.segments.map(seg=>{const start=end,len=seg.end-seg.start;end+=seg.draw?len:Math.max(.80,len*1.35);return {seg,start,end};});return {segments,total:end};});
function trace(i,u){
 const path=PATHS[i],timing=traceTimings[i],d=clamp(u)*timing.total,span=timing.segments.find(s=>d<s.end)||timing.segments.at(-1),seg=span.seg;
 const f=clamp((d-span.start)/(span.end-span.start)),move=seg.draw?f:ease((f-.23)/.54);
 const progress=(seg.start+(seg.end-seg.start)*move)/path.len;
 return {progress,pos:[mix(seg.a[0],seg.b[0],move),mix(seg.a[1],seg.b[1],move)],raise:seg.draw?0:f<.23?ease(f/.23):f>.77?1-ease((f-.77)/.23):1};
}
const planCache=[new Map(),new Map()];
function getPlan(i,std){const cache=planCache[i];if(!cache.has(std)){if(cache.size>16)cache.clear();cache.set(std,motionPlan(i,std));}return cache.get(std);}
export function stationPose(i,seconds,std){
 const k=MECHANISMS[i],h=headHome(i),m=home(i),plan=getPlan(i,std),t=clamp(seconds,0,plan.at(-1).end),step=plan.find(s=>t<s.end)||plan.at(-1),u=clamp((t-step.start)/Math.max(.00001,step.duration));
 const first=PATHS[i].segments[0].a,last=PATHS[i].segments.at(-1).b,startHead=pointHead(i,first),endHead=pointHead(i,last),seat=k.seat,arrival=seat+.24,exit=k.edge+.05,contact=arrival+.85;
 let x=seat,head=startHead,progress=0,transfer=false;
 if(step.name==='SLIDE'){
  x=approach(i===0?SENSORS[0].x:MECHANISMS[0].edge+.05,arrival,u);head=h;transfer=true;
 }else if(step.name==='LOCATE'){
  const f=ease((u-.24)/.76);x=mix(arrival,seat,f);m.lift=ease(u/.24);m.push=u<.24?approach(k.home,contact,u/.24):x+.85;head=mixHead(h,startHead,.62*ease(u));
 }else if(step.name==='APPROACH'){
  m.push=seat+.85;m.lift=1;head=mixHead(h,startHead,mix(.62,1,ease(u)));
 }else if(step.name==='PEN DOWN'){
  m.push=seat+.85;m.lift=1;head=pointHead(i,first,1-ease(u));
 }else if(step.name==='DRAW'){
  m.push=seat+.85;m.lift=1;const p=trace(i,u);head=pointHead(i,p.pos,p.raise);progress=p.progress;
 }else if(step.name==='PEN UP'){
  m.push=seat+.85;m.lift=1;progress=1;head=pointHead(i,last,ease(u));
 }else if(step.name==='RELEASE'){
  progress=1;transfer=true;head=mixHead(endHead,h,ease(u));m.stop=1-ease(u/.24);x=approach(seat,exit,(u-.24)/.76);m.push=x+.85;m.lift=1;
 }else{
  progress=1;transfer=true;x=exit;head=h;m.stop=0;m.push=approach(exit+.85,k.home,u);m.lift=1-ease(u/.75);
 }
 return {...at(x),m,head,progress,transfer,stage:seconds>=plan.at(-1).end?'WAIT SENSOR':step.name};
}
const entryPose=(seconds)=>({...at(approach(FEED_X,SENSORS[0].x,seconds/.85)),m:home(0),head:headHome(0),progress:0,transfer:true,stage:'INFEED'});
const handoffPose=()=>({...at(MECHANISMS[0].edge+.05),m:{...home(0),stop:0},head:headHome(0),progress:1,transfer:true,stage:'TRANSFER / S2 ON'});
const stationFor=phase=>phase==='T2'?1:0;
const phasePose=(phase,ms,std)=>phase==='IN_S1'?entryPose(ms/1000):phase==='IN_S2'?handoffPose():stationPose(stationFor(phase),ms/1000,std);
const motionEnd=(phase,std)=>phase==='IN_S1'?.85:phase==='IN_S2'?0:std;
const runningMode=(d)=>d.connected===true||d.demo===true;
const stageText={SLIDE:'SLIDE / ไหลลงทางลาด',LOCATE:'LOCATE / ตัวดันจัดตำแหน่ง',APPROACH:'APPROACH / หัวเขียนเข้าตำแหน่ง','PEN DOWN':'PEN DOWN / ลดหัวเขียน',DRAW:'DRAW / กำลังวาด','PEN UP':'PEN UP / ยกหัวเขียน',RELEASE:'RELEASE / ลดตัวกั้นและส่งชิ้นงาน',RETURN:'RETURN / ตัวดันถอยกลับ','WAIT SENSOR':'WAIT SENSOR / รอสัญญาณจริง',INFEED:'INFEED / รับชิ้นงาน','TRANSFER / S2 ON':'TRANSFER / รอ Sensor 2'};
// The visual clock follows snapshots without using wall-clock extrapolation for
// metrics. Prediction is capped and stops without fresh heartbeats. A pause
// freezes the last rendered pose. New stage transitions retain part identity.
export function createFlowMotion(){
 let tracks=new Map(),tails=[null,null],exits=[],owner='',lastTick=null,lastMode='',lastCompleted=0,lastDemoTime=-1;
 function reset(){tracks.clear();tails=[null,null];exits=[];owner='';lastTick=null;lastMode='';lastCompleted=0;lastDemoTime=-1;}
 function update(data={},ts=performance.now(),wall=Date.now()){
  const m=data.machine||{},v=m.flow;if(!v){reset();const f=deriveFrame(data,wall);f.animating=f.moving&&(f.transfer||f.active>=0&&f.progress[f.active]<1);return f;}
  const session=(data.demo?'visual-demo':String(m.flowOwner||'offline')),demoTime=num(data.demoSeconds,-1);
  const gap=lastTick==null?0:ts-lastTick;
  if(owner!==session||data.demo&&demoTime<lastDemoTime){reset();owner=session;lastCompleted=num(v.lastCompletedId);}
  if(data.demo)lastDemoTime=demoTime;
  const dt=lastTick==null?0:clamp(ts-lastTick,0,100);lastTick=ts;
  const online=data.connected===true,demo=data.demo===true,run=runningMode(data)&&v.mode==='RUN'&&!data.demoPaused;
  const std=[standard(data.settings?.stdS1,10),standard(data.settings?.stdS2,12)],allow=Math.max(0,num(data.settings?.speedLossThreshold,2));
  const slots=[v.s1,v.s2],ids=slots.map(p=>p?idOf(p):''),wanted=new Set(ids.filter(Boolean));
  const mechanisms=[home(0),home(1)],heads=[headHome(0),headHome(1)],plates=[],progress=[0,0],actual=[null,null],speed=[0,0],states=['WAITING','WAITING'],activeStations=[],actions=[],stationUsed=[false,false];let animating=false,transfer=false;
  const tail=(i,pose)=>{if(run&&pose)tails[i]={m:{...pose.m},head:{...pose.head},age:0};};
  // Only a confirmed completed ID may discharge. A reset/recovery never creates a ghost.
  for(const [id,tr] of tracks){if(wanted.has(id))continue;if(run&&tr.phase==='T2'&&num(v.lastCompletedId)===tr.id&&tr.id!==lastCompleted&&tr.pose){exits.push({id,x:tr.pose.x,age:0,duration:Math.max(.8,Math.min(1.8,Math.abs(EXIT_X-tr.pose.x)*.42))});tail(1,tr.pose);}tracks.delete(id);}
  lastCompleted=num(v.lastCompletedId);exits=exits.filter(e=>!wanted.has(e.id));if(!run&&v.mode!=='MINOR'&&v.mode!=='PAUSED')exits=[];
  for(let i=0;i<2;i++){
   const p=slots[i];if(!p)continue;const id=ids[i],phase=p.phase||(i?'T2':'T1'),st=stationFor(phase),cycleStd=standard(st===0?p.std1:p.std2,std[st]);if(phase!=='IN_S2')std[i]=cycleStd;
   const measured=Math.max(0,num(phase==='T2'?p.t2:phase==='IN_S1'?0:p.t1)),stamp=String(m.flowHeartbeat||data.receivedAt||0)+':'+measured+':'+v.mode+':'+phase;
   let tr=tracks.get(id);const restored=tr&&num(tr.attempt)!==num(p.attempt);const prev=tr?.pose,changed=tr&&tr.phase!==phase;
   const normalChange=changed&&lastMode==='RUN'&&run&&!restored&&((tr.phase==='IN_S1'&&phase==='T1')||(tr.phase==='T1'&&['IN_S2','T2'].includes(phase))||(tr.phase==='IN_S2'&&phase==='T2'));
   if(!tr||changed||restored){
    if(normalChange&&(stationFor(tr.phase)!==st||phase==='IN_S2'))tail(stationFor(tr.phase),prev);
    tr={id:p.id,phase,attempt:p.attempt,base:measured,anchor:ts,stamp,clock:phase==='IN_S1'?0:measured,pose:null,bridge:normalChange&&prev?{x:prev.x,age:0,duration:.65,from:stationFor(tr.phase)===st?prev:null}:null};
    tracks.set(id,tr);
   }else if(tr.stamp!==stamp){tr.stamp=stamp;tr.base=measured;tr.anchor=ts;if(run&&gap>1800&&measured>tr.clock+1800){tr.clock=measured;tr.bridge=null;}}
   if(demo&&phase!=='IN_S1')tr.clock=measured;
   else if(run){
    if(phase==='IN_S1')tr.clock=Math.min(850,tr.clock+dt);
    else if(phase!=='IN_S2'){
     const predicted=tr.base+Math.min(BASE_HOLD_MS,Math.max(0,ts-tr.anchor)),err=predicted-tr.clock;
     tr.clock+=Math.max(0,Math.min(err,dt*clamp(1+err/400,.5,3)));
    }
   }
   if(run&&phase==='T1'&&slots[1]?.phase==='IN_S2'){const hold=Math.max(0,getPlan(0,cycleStd)[0].end*1000*.78);tr.clock=Math.min(tr.clock,hold);}
   let pose=(!run&&tr.pose&&!changed&&!restored)?tr.pose:phasePose(phase,tr.clock,cycleStd);
   if(tr.bridge&&run){const b=tr.bridge;b.age+=dt;const f=ease(b.age/(b.duration*1000));pose={...pose,...at(mix(b.x,pose.x,f)),transfer:true,...(b.from?{m:mixMech(b.from.m,pose.m,f),head:mixHead(b.from.head,pose.head,f)}:{})};if(b.age>=b.duration*1000)tr.bridge=null;else animating=true;}
   tr.pose=pose;
   // IN_S2 is logically held in slot 2 but is physically still exiting S1.
   // Never overwrite S1's incoming mechanism if both pieces are present.
   if(phase!=='IN_S2'||!slots[0]){mechanisms[st]=pose.m;heads[st]=pose.head;stationUsed[st]=true;}
   const plate={id,x:pose.x,y:pose.y,roll:pose.roll,transfer:pose.transfer,phase,progress:phase==='T2'?[1,pose.progress]:[pose.progress,0]};plates.push(plate);
   const state=v.mode==='FAULT'?'FAULT':!online&&!demo?'OFFLINE':!run?demo&&data.demoPaused?'DEMO PAUSED':v.mode==='MINOR'?'MINOR STOP':m.status||v.mode:pose.stage==='DRAW'?'DRAWING':pose.stage==='WAIT SENSOR'?'WAIT SENSOR':'TRANSFERRING';
   progress[i]=phase==='IN_S2'?0:pose.progress;actual[i]=num(i===0?p.t1:p.t2)/1000;const refStd=standard(i===0?p.std1:p.std2,std[i]);speed[i]=Math.max(0,Math.round((actual[i]-refStd)*100)/100)>num(p.allow,allow)?Math.max(0,actual[i]-refStd):0;
   states[i]=state;activeStations.push(i);transfer||=pose.transfer;actions.push(`S${i+1} ${stageText[pose.stage]||pose.stage}`);
   if(run&&tr.clock/1000<motionEnd(phase,cycleStd)&&phase!=='IN_S2'&&(phase==='IN_S1'||ts-tr.anchor<BASE_HOLD_MS||tr.clock<tr.base+BASE_HOLD_MS-.5))animating=true;
  }
  for(let i=0;i<2;i++)if(tails[i]){const t=tails[i];if(run)t.age+=dt;const u=ease(t.age/800);{const targetM=stationUsed[i]?mechanisms[i]:home(i),targetH=stationUsed[i]?heads[i]:headHome(i),raised={...t.head,penY:Math.max(t.head.penY,STATIONS[i].y+.47)};mechanisms[i]=mixMech(t.m,targetM,u);heads[i]=t.age<180?mixHead(t.head,raised,ease(t.age/180)):mixHead(raised,targetH,ease((t.age-180)/620));}if(t.age>=800)tails[i]=null;else if(run)animating=true;}
  for(const e of exits){if(run)e.age+=dt;const x=approach(e.x,EXIT_X,e.age/(e.duration*1000));if(e.age<e.duration*1000){plates.push({id:e.id,...at(x),transfer:true,phase:'DONE',progress:[1,1],exit:true});if(run)animating=true;}}
  exits=exits.filter(e=>e.age<e.duration*1000);
  // Display-only clearance when sensor phases overlap. No claim of physical interlock.
  plates.sort((a,b)=>a.x-b.x);for(let i=1;i<plates.length;i++){const a=plates[i-1],b=plates[i];if(b.x<a.x+1.50){const x=Math.min(FEED_X,a.x+1.50);Object.assign(b,at(x),{transfer:true});const tr=tracks.get(b.id);if(tr&&tr.phase!=='IN_S2'){const j=stationFor(tr.phase);mechanisms[j]=home(j);heads[j]=headHome(j);}}}
  // Keep a gate lowered while a board is in its release path.
  for(let i=0;i<2;i++){const k=MECHANISMS[i];if(plates.some(p=>p.transfer&&p.x<k.seat-.04&&Math.abs(p.x-k.stop)<half+.04))mechanisms[i]={...mechanisms[i],stop:0};}
  const active=activeStations.at(-1)??-1,lastPlate=plates.at(-1);lastMode=v.mode;
  return {status:String(m.status||v.mode||'PAUSED'),phase:slots.every(Boolean)?'FLOW_BOTH':slots[0]?slots[0].phase==='IN_S1'?'S1_ENTER':'S1_RUN':slots[1]?'S2_RUN':'IDLE',online,demo,moving:run,animating,progress,actual,active,activeStations,x:lastPlate?.x??FEED_X,y:lastPlate?.y??deckY(FEED_X)+.08,transfer,plateVisible:plates.length>0,plates,states,sensor:[1,2,4].map(b=>!!(v.mask&b)),speed,std,minor:num(v.minorMs)/1000,mechanisms,heads,action:actions.join(' · ')||(v.mode==='FAULT'?'FAULT / ตรวจชิ้นงาน':exits.length?'DISCHARGE / ส่งออก':'READY / รอชิ้นงาน'),metrics:data.metrics||{},count:num(data.count),id:ids.filter(Boolean).join(' / '),ids,demoPaused:data.demoPaused===true};
 }
 return {update,reset};
}
// Isolated visual-only pipeline, using the same phase allocator and standards.
export function flowDemoData(seconds,wall=Date.now(),settings={},paused=false){
 const a=standard(settings.stdS1,10),b=standard(settings.stdS2,12),entry=.85,interval=Math.max(a+entry,b)+.22,t=Math.max(0,seconds),last=Math.floor(t/interval),slots=[null,null];let completed=Math.max(0,Math.floor((t-entry-a-b)/interval)+1);
 for(let j=Math.max(0,last-2);j<=last;j++){const age=t-j*interval,id=j+1,p={id,t1:0,t2:0,std1:a,std2:b,allow:2,enteredAt:wall-age*1000,session:'visual-demo'};if(age<entry){p.phase='IN_S1';slots[0]=p;}else if(age<entry+a){p.phase='T1';p.t1=(age-entry)*1000;slots[0]=p;}else if(age<entry+a+b){p.phase='T2';p.t1=a*1000;p.t2=(age-entry-a)*1000;slots[1]=p;}}
 const mask=slots[0]?.phase==='IN_S1'?1:0;
 return {demo:true,demoSeconds:t,demoPaused:paused,connected:false,receivedAt:wall,settings:{stdS1:a,stdS2:b,speedLossThreshold:2},count:completed,machine:{status:paused?'PAUSED':'RUNNING',flowOwner:'visual-demo',flowHeartbeat:wall,flow:{mode:paused?'PAUSED':'RUN',s1:slots[0],s2:slots[1],mask,lastCompletedId:completed,minorMs:0}}};
}
