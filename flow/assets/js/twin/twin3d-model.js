/* OEE3 V3: procedural model in local scene units, not CAD dimensions.
   Pure read-only animation/geometry. No Firebase, Arduino or OEE writes. */
export const clamp=(x,a=0,b=1)=>Math.min(b,Math.max(a,x));
export const mix=(a,b,t)=>a+(b-a)*t;
export const ease=t=>{t=clamp(t);return t*t*(3-2*t);};
const finite=(v,d=0)=>Number.isFinite(Number(v))?Number(v):d;
export const add=(a,b)=>a.map((v,i)=>v+b[i]);
export const sub=(a,b)=>a.map((v,i)=>v-b[i]);
export const mul=(a,s)=>a.map(v=>v*s);
export const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
export const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
export const norm=a=>mul(a,1/(Math.hypot(...a)||1));
export const PALETTE={shell:'#e3e6e3',edge:'#b0bdbf',metal:'#a6b6bb',steel:'#87999f',dark:'#29353c',black:'#20272c',rubber:'#2f3b40',paper:'#f6f5e9',yellow:'#e8b83c',teal:'#42ac9f',red:'#b7283b',bolt:'#65777d',green:'#32ce8b'};
const col=h=>[parseInt(h.slice(1,3),16)/255,parseInt(h.slice(3,5),16)/255,parseInt(h.slice(5,7),16)/255];
export function mesh(){return {faces:[],data:null};}
function face(m,pts,c,n){m.faces.push({pts,c:typeof c==='string'?col(c):c,n:n||norm(cross(sub(pts[1],pts[0]),sub(pts[2],pts[0])))});}
function orientedBox(m,center,size,axes,c){
 const p=(x,y,z)=>add(center,add(mul(axes[0],x*size[0]/2),add(mul(axes[1],y*size[1]/2),mul(axes[2],z*size[2]/2))));
 const v=[p(-1,-1,-1),p(1,-1,-1),p(1,1,-1),p(-1,1,-1),p(-1,-1,1),p(1,-1,1),p(1,1,1),p(-1,1,1)];
 for(const [ids,n] of [[[0,3,2,1],mul(axes[2],-1)],[[4,5,6,7],axes[2]],[[0,4,7,3],mul(axes[0],-1)],[[1,2,6,5],axes[0]],[[0,1,5,4],mul(axes[1],-1)],[[3,7,6,2],axes[1]]]) face(m,ids.map(i=>v[i]),c,n);
}
export const box=(m,x,y,z,w,h,d,c)=>orientedBox(m,[x,y,z],[w,h,d],[[1,0,0],[0,1,0],[0,0,1]],c);
function plank(m,a,b,w,d,c){const u=norm(sub(b,a));const z=[0,0,1];const y=norm(cross(z,u));orientedBox(m,mul(add(a,b),.5),[Math.hypot(...sub(a,b)),w,d],[u,y,z],c);}
function cylinder(m,a,b,r,c,sides=10){
 const axis=norm(sub(b,a)),u=norm(cross(axis,Math.abs(axis[1])>.85?[1,0,0]:[0,1,0])),v=cross(axis,u);
 const p=(p0,i)=>add(p0,add(mul(u,r*Math.cos(i*2*Math.PI/sides)),mul(v,r*Math.sin(i*2*Math.PI/sides))));
 const top=[],bottom=[];for(let i=0;i<sides;i++){const aa=p(a,i),ab=p(a,i+1),ba=p(b,i),bb=p(b,i+1);face(m,[aa,ab,bb,ba],c,norm(sub(mul(add(aa,ab),.5),a)));bottom.push(aa);top.push(ba);}
 face(m,bottom.slice().reverse(),c,mul(axis,-1));face(m,top,c,axis);
}
function polygonPlate(m,points,z,thick,c){const a=points.map(p=>[p[0],p[1],z-thick/2]),b=points.map(p=>[p[0],p[1],z+thick/2]);face(m,a.slice().reverse(),c,[0,0,-1]);face(m,b,c,[0,0,1]);for(let i=0;i<a.length;i++){const j=(i+1)%a.length;face(m,[a[i],a[j],b[j],b[i]],c);}}
function bolt(m,x,y,z,dir=[0,0,1],r=.045){cylinder(m,[x,y,z],add([x,y,z],mul(dir,.026)),r,PALETTE.bolt,6);}
function wire(m,pts,r=.025,c='#303a40'){for(let i=1;i<pts.length;i++)cylinder(m,pts[i-1],pts[i],r,c,6);}
function motor(m,x,y,z,orient='y'){
 const p=PALETTE;
 if(orient==='y'){box(m,x,y,z,.43,.34,.43,p.black);box(m,x,y+.20,z,.46,.07,.46,p.metal);box(m,x,y-.20,z,.46,.07,.46,p.metal);for(const a of [-1,1])for(const b of [-1,1])bolt(m,x+a*.16,y+.235,z+b*.16,[0,1,0],.033);}
 else{box(m,x,y,z,.43,.43,.34,p.black);box(m,x,y,z+.20,.46,.46,.07,p.metal);box(m,x,y,z-.20,.46,.46,.07,p.metal);for(const a of [-1,1])for(const b of [-1,1])bolt(m,x+a*.16,y+b*.16,z+.235,[0,0,1],.033);}
}
export const STATIONS=[{x:1.45,y:2.05,label:'S1'},{x:-2.85,y:1.15,label:'S2'}];
// V3.1: real sensor assemblies are mounted on the opposite side of the deck.
export const SENSOR_SIDE=-1;
export const SENSOR_LAMP_Z=SENSOR_SIDE*1.057;
export const SENSORS=[{x:4.6,y:2.98},{x:.65,y:2.13},{x:-3.74,y:1.23}];
// Feed direction is decreasing X. Sensor -> stopper -> ramp. Scene units only.
export const MECHANISMS=[{stop:.24,seat:1.03,home:2.22,edge:.10,y:2.05},{stop:-4.13,seat:-3.34,home:-2.15,edge:-4.28,y:1.15}];
export const FEED_X=5.65,EXIT_X=-5.72;
const route=[[6.55,2.9],[4.14,2.9],[2.82,2.05],[.1,2.05],[-1.39,1.15],[-4.28,1.15],[-5.05,.72],[-6.45,.72]];
export function deckY(x){for(let i=1;i<route.length;i++){const [a,ay]=route[i-1],[b,by]=route[i];if(x>=b&&x<=a)return mix(by,ay,(x-b)/(a-b));}return x>6.55?2.9:.72;}
export function createMachine(){
 const p=PALETTE,body=mesh(),floor=mesh(),grid=mesh(),gantries=[],carriages=[],pens=[],lamps=[],table=[],pushers=[],stoppers=[],plate=mesh();
 box(floor,0,-.16,0,14.8,.26,4.55,'#3a4c55');box(floor,0,-.32,0,15.1,.09,4.8,'#25343e');
 // Closed sheet-metal cabinets, descending gravity feed and clean side covers.
 box(body,0,.12,0,13.15,.24,3.24,p.edge);
 for(const [xa,xb,y] of [[4.14,6.55,2.9],[2.82,4.14,2.05],[.1,2.82,2.05],[-1.39,.1,1.15],[-4.28,-1.39,1.15],[-5.05,-4.28,.72],[-6.45,-5.05,.72]]){
  const w=xb-xa,x=(xa+xb)/2;box(body,x,.24+(y-.36)/2,0,w-.035,y-.36,3.02,p.shell);
  for(const z of [-1.525,1.525]){box(body,x,.28+(y-.46)/2,z,w-.12,y-.48,.035,'#c0c9c9');box(body,x,.28+(y-.46)/2,z+(z>0?.024:-.024),w-.19,y-.56,.018,p.shell);for(const dx of [-1,1])for(const yy of [.36,y-.25])bolt(body,x+dx*(w/2-.14),yy,z+(z>0?.035:-.035),[0,0,Math.sign(z)],.038);}
 }
 // Sloped tops, edge guides, central belt markings (the actual unit has flat ramps, not rollers).
 for(let i=1;i<route.length;i++){
  const [a,ay]=route[i-1],[b,by]=route[i];plank(body,[b,by-.065,0],[a,ay-.065,0],.13,3.08,p.shell);
  for(const z of [-1.43,1.43]){plank(body,[b,by+.07,z],[a,ay+.07,z],.14,.11,p.metal);for(let f=.17;f<.9;f+=.27){const x=mix(b,a,f),y=mix(by,ay,f);bolt(body,x,y+.147,z,[0,1,0],.034);}}
  if(ay!==by){for(const z of [-1.53,1.53])polygonPlate(body,[[b,by-.12],[a,by-.12],[a,ay-.12]],z,.04,p.shell);for(const f of [.25,.54,.81]){const x=mix(b,a,f),y=mix(by,ay,f);plank(body,[x-.085,y-.006,-.0],[x+.085,y+.036,0],.025,1.82,p.black);}}
 }
 // Back end panel, dual fans, red emergency stop (visual only), vents.
 const back=6.57;
 for(const z of [-.79,.79]){cylinder(body,[back,1.75,z],[back+.045,1.75,z],.38,p.black,18);for(const r of [.16,.25,.34]){const pts=Array.from({length:13},(_,i)=>[back+.06,1.75+Math.cos(i*Math.PI/6)*r,z+Math.sin(i*Math.PI/6)*r]);wire(body,pts,.011,p.metal);}for(const ang of [0,Math.PI/2,Math.PI/4,-Math.PI/4])cylinder(body,[back+.07,1.75+Math.cos(ang)*.33,z+Math.sin(ang)*.33],[back+.07,1.75-Math.cos(ang)*.33,z-Math.sin(ang)*.33],.012,p.metal,5);}
 cylinder(body,[back,.65,.8],[back+.13,.65,.8],.15,p.black);cylinder(body,[back+.13,.65,.8],[back+.22,.65,.8],.21,'#b43d42',14);
 box(body,back+.036,.65,-.65,.05,.25,.68,p.metal);for(const z of [-.8,-.51])box(body,back+.071,.65,z,.025,.15,.17,p.dark);
 for(let k=0;k<6;k++)box(body,5.4+k*.135,.65,1.558,.055,.32,.024,p.dark);
 for(const [x,z] of [[-6.12,-1.25],[-6.12,1.25],[6.1,-1.25],[6.1,1.25]])box(body,x,.025,z,.39,.16,.33,p.rubber);
 // V3.7.1: fixed longitudinal rails; the entire upright gantry moves
 // along scene X (feed direction). Scene Z is the transverse motor axis;
 // scene Y is height. All gantry geometry is local to its moving origin.
 for(let i=0;i<2;i++){
  const {x,y}=STATIONS[i],g=.42,gantry=mesh();
  for(const z of [-1.16,1.16]){box(body,x,y+.026,z,2.38,.045,.13,p.steel);for(const dx of [-.95,.95])bolt(body,x+dx,y+.055,z,[0,1,0],.033);}
  for(const z of [-1.36,1.36]){
   box(gantry,g-.10,.105,z,.95,.12,.45,p.edge);
   polygonPlate(gantry,[[g-.78,.13],[g+.48,.13],[g+.48,2.10],[g+.14,2.27],[g-.23,2.27],[g-.34,.92]],z,.19,p.shell);
   for(const yy of [.30,1.15,1.72,2.08])bolt(gantry,g+.19,yy,z+(z>0?.105:-.105),[0,0,Math.sign(z)],.055);
  }
  box(gantry,g+.06,2.14,0,.66,.18,2.95,p.shell);
  for(const yy of [1.11,1.75])cylinder(gantry,[g-.18,yy,-1.5],[g-.18,yy,1.5],.060,p.metal,12);
  cylinder(gantry,[g+.02,1.45,-1.62],[g+.02,1.45,1.63],.064,p.steel,12);
  for(let k=0;k<15;k++){const z=-1.4+k*.20;cylinder(gantry,[g+.02,1.45,z],[g+.02,1.45,z+.035],.074,p.metal,6);}
  motor(gantry,g+.02,1.45,1.61,'z');
  gantries.push(gantry);
  // On/off push button and small station nameplate face the operator.
  cylinder(body,[x-.88,y+.055,1.23],[x-.88,y+.09,1.23],.118,p.dark,12);cylinder(body,[x-.88,y+.09,1.23],[x-.88,y+.115,1.23],.086,p.green,12);
  box(body,x-.05,y-.28,1.56,.82,.25,.035,p.dark);box(body,x-.05,y-.28,1.582,.72,.16,.012,'#557177');
  // Fixed deck, narrow slot and sliding central pusher. No moving work table.
  const mech=MECHANISMS[i];
  const tableMesh=mesh();table.push(tableMesh);
  box(body,(mech.home+mech.stop)/2,y+.008,0,mech.home-mech.stop+.15,.020,.38,p.dark);
  for(const z of [-.23,.23])box(body,(mech.home+mech.stop)/2,y+.022,z,mech.home-mech.stop+.15,.044,.045,p.steel);
  for(const z of [-.79,.79]){box(body,mech.stop,y+.006,z,.25,.019,.35,p.dark);box(body,mech.stop-.10,y-.025,z,.14,.045,.28,p.steel);}
  const push=mesh();box(push,0,-.03,0,.34,.09,.37,p.metal);box(push,0,.09,0,.17,.23,.55,p.shell);box(push,-.096,.09,0,.035,.18,.50,p.dark);pushers.push(push);
  const stop=mesh();for(const z of [-.79,.79]){box(stop,0,.08,z,.075,.21,.30,'#b2bfc0');box(stop,.048,.025,z,.12,.075,.30,p.steel);}
  stoppers.push(stop);
  const c=mesh();box(c,.36,1.44,0,.35,.86,.65,p.shell);box(c,.16,1.91,0,.83,.12,.71,p.shell);box(c,.05,.99,0,.58,.11,.65,p.shell);
  for(const z of [-.23,.23])cylinder(c,[.08,.88,z],[.08,1.95,z],.042,p.metal,10);
  cylinder(c,[.25,.96,0],[.25,2.03,0],.052,p.steel,10);for(let k=0;k<7;k++)cylinder(c,[.25,1.02+k*.135,0],[.25,1.045+k*.135,0],.061,p.metal,6);
  motor(c,.19,2.15,0,'y');
  wire(c,[[.32,2.36,-.09],[.56,2.46,-.12],[.81,2.38,-.17],[.88,2.25,-.24],[.72,2.19,-.33]],.029,p.dark);
  // No cantilever X-slide: the marker follows the moving upright gantry.
  // Cross-axis and vertical guide rods / stepper motors remain intact.
  carriages.push(c);
  const pen=mesh();box(pen,.105,.82,0,.5,.13,.66,p.dark);box(pen,.12,1.01,0,.4,.13,.58,p.shell);
  cylinder(pen,[0,.16,0],[0,1.25,0],.105,'#d7d8cc',12);cylinder(pen,[0,1.25,0],[0,1.40,0],.11,i===0?p.black:p.red,12);
  cylinder(pen,[0,.10,0],[0,.21,0],.073,p.black,10);cylinder(pen,[0,.025,0],[0,.105,0],.031,i===0?p.black:p.red,10);
  for(let k=0;k<3;k++)box(pen,0,.50+k*.085,.103,.115,.025,.009,p.dark);
  pens.push(pen);
 }
 // Mirror the sensor assembly, including bracket, sensing face, connector and cable.
 for(const {x,y} of SENSORS){
  const at=(dx,dy,z)=>[x+dx,y+dy,z*SENSOR_SIDE];
  box(body,...at(0,.06,1.36),.31,.10,.27,p.shell);
  cylinder(body,at(0,.19,1.12),at(0,.19,1.49),.13,p.yellow,12);
  cylinder(body,at(0,.19,1.08),at(0,.19,1.16),.14,p.dark,12);
  cylinder(body,at(0,.19,1.06),at(0,.19,1.085),.088,'#52676e',12);
  cylinder(body,at(0,.19,1.49),at(0,.19,1.61),.089,p.dark,10);
  wire(body,[at(0,.19,1.6),at(-.13,.17,1.75),at(-.20,-.02,1.74),at(-.20,-.20,1.54)],.026,p.dark);
  const lamp=mesh();cylinder(lamp,[0,0,0],[0,0,-.018*SENSOR_SIDE],.075,'#81f4ca',12);lamps.push(lamp);
 }
 // Output tray end lip, finished workpiece mesh, floor accents.
 box(body,-6.43,.78,0,.10,.20,3.1,p.edge);
 box(plate,0,.0,0,1.48,.085,2.12,p.paper);box(plate,0,.044,0,1.41,.012,2.04,'#f8f7ed');
 const ink=mesh();box(ink,0,0,0,1,1,1,'#22272c');const redInk=mesh();box(redInk,0,0,0,1,1,1,'#b52d3d');
 // Ground grid and direction strips: one static batch.
 for(let x=-7;x<=7;x+=.5)box(grid,x,-.018,0,.009,.006,4.3,'#71858e');
 for(let z=-2;z<=2;z+=.5)box(grid,0,-.018,z,14.5,.006,.009,'#71858e');
 for(let x=-6.9;x<7;x+=.49)for(const z of [-2.05,2.05])box(grid,x,-.008,z,.25,.008,.05,'#ba9e64');
 return {body,floor,grid,gantries,carriages,pens,lamps,table,pushers,stoppers,plate,ink,redInk};
}
// Draw paths in the local plate coordinates (u = across the rails; v = feed axis).
// Separate strokes carry a pen-up move; progress is estimated from active cycle time.
const makePath=strokes=>{let len=0,segments=[];let prev=null;for(const stroke of strokes){if(prev){const d=Math.hypot(stroke[0][0]-prev[0],stroke[0][1]-prev[1]);if(d>.001){segments.push({a:prev,b:stroke[0],draw:false,start:len,end:len+d*.65});len+=d*.65;}}for(let i=1;i<stroke.length;i++){const a=stroke[i-1],b=stroke[i],d=Math.hypot(b[0]-a[0],b[1]-a[1]);segments.push({a,b,draw:true,start:len,end:len+d});len+=d;}prev=stroke.at(-1);}return {segments,len};};
export const PATHS=[makePath([[[-.83,-.40],[.83,-.40],[.83,.40],[-.83,.40],[-.83,-.40]]]),makePath([[[-.59,-.29],[-.28,-.29]],[[-.435,-.29],[-.435,.29]],[[-.59,.29],[-.28,.29]],[[.62,-.29],[.11,-.29],[.11,.29],[.62,.29]],[[.11,0],[.53,0]]])];
export function pathAt(path,progress){const d=clamp(progress)*path.len,ink=[];let pos=path.segments[0].a,down=false;for(const seg of path.segments){if(d<=seg.start)break;const f=clamp((d-seg.start)/(seg.end-seg.start)),b=[mix(seg.a[0],seg.b[0],f),mix(seg.a[1],seg.b[1],f)];if(seg.draw)ink.push({a:seg.a,b});pos=b;down=seg.draw&&f<1;if(f<1)break;}return {pos,down,ink};}
export function svgPath(path){return path.segments.filter(s=>s.draw).map(s=>`M${110+s.a[0]*100} ${64+s.a[1]*100}L${110+s.b[0]*100} ${64+s.b[1]*100}`).join(' ');}
const eventTime=m=>{const n=Number(String(m.twinEventId||'').split('_')[0]);return n>0?n:0;};
// Visual allocation only. Live phase transitions remain authoritative; never
// issue motor commands or advance a real cycle from an animation.
const release=(i,u,mechanisms)=>{
 const k=MECHANISMS[i],m=mechanisms[i];u=clamp(u);
 m.headReturn=ease(u/.36);m.stop=1-ease(u/.17);m.push=mix(k.seat+.85,k.edge+.83,ease((u-.17)/.34));m.lift=1;
 if(u>=.53){m.push=mix(k.edge+.83,k.home,ease((u-.53)/.47));m.lift=1-ease((u-.53)/.3);}
 if(u>=.88)m.stop=ease((u-.88)/.12);
 return u<.53?mix(k.seat,k.edge+.05,ease((u-.17)/.36)):mix(k.edge+.05,k.edge-.96,ease((u-.53)/.35));
};
function singleFrame(data={},now=Date.now()){
 const m=data.machine||{},s=data.settings||{},phase=m.cyclePhase||'IDLE',online=data.connected===true,demo=data.demo===true;
 const status=String(m.status||'PAUSED'),moving=(online||demo)&&status==='RUNNING'&&!m.manualStop&&!m.recoveryPending&&!data.demoPaused;
 const tNow=(online||demo)&&(moving||status==='MINOR_STOP')?now:finite(data.receivedAt,now),std=[Math.max(.1,finite(s.stdS1,10)||10),Math.max(.1,finite(s.stdS2,12)||12)],allow=Math.max(0,finite(s.speedLossThreshold,2));
 const elapsed=[1,2].map(n=>Math.max(0,(finite(m[`s${n}AccumulatedMs`])+(m[`s${n}StartTs`]!=null?Math.max(0,((status==='RUNNING'&&(online||demo))?tNow:finite(data.receivedAt,tNow))-finite(m[`s${n}StartTs`],tNow)):0))/1000));
 const mechanisms=MECHANISMS.map(k=>({push:k.home,stop:1,lift:0,headReturn:1}));
 let progress=[0,0],actual=[null,null],active=-1,x=FEED_X,y=deckY(x)+.08,transfer=false,plateVisible=true,states=['WAITING','WAITING'],sensor=[false,false,false],action='READY / รอชิ้นงาน';
 if(phase==='S1_ENTER'){const animNow=moving?tNow:finite(data.receivedAt,tNow);const u=clamp((animNow-(eventTime(m)||animNow))/1000);x=mix(FEED_X,4.6,ease(u));states[0]='FEEDING';action='FEED / รับชิ้นงาน';transfer=u<1;}
 if(phase==='S1_RUN'||phase==='S2_RUN'){
  active=phase==='S1_RUN'?0:1;const k=MECHANISMS[active],mech=mechanisms[active],time=elapsed[active],travel=Math.min(active===0?1.9:3.2,std[active]*.30),u=clamp(time/Math.max(.015,travel));
  if(active===1){progress[0]=1;actual[0]=finite(m.recordedT1);states[0]='COMPLETE';}
  actual[active]=time;transfer=u<1;
  if(active===1&&u<.36){x=release(0,u/.36,mechanisms);action=u<.065?'GATE DOWN / ลดตัวกั้น S1':'PUSH & RETURN / ส่งชิ้นงาน S1';}
  else if(u<(active===0?.69:.83)){
   const start=active===0?0:.36,end=active===0?.69:.83;
   x=mix(active===0?4.6:MECHANISMS[0].edge-.96,k.seat+.21,ease((u-start)/(end-start)));action='FEED / ไหลผ่านเซ็นเซอร์';
  }else if(transfer){const f=ease((u-(active===0?.69:.83))/(active===0?.31:.17));x=mix(k.seat+.21,k.seat,f);mech.push=mix(k.home,k.seat+.85,f);mech.lift=ease(f*3);action='LOCATE / ดันชิ้นงานแนบตัวกั้น';}
  else{x=k.seat;mech.push=k.seat+.85;mech.lift=1;progress[active]=clamp((time-travel)/Math.max(.01,std[active]-travel));action=progress[active]>=1?'HOLD / รอสัญญาณจบสถานี':'DRAW / วาดชิ้นงาน';}
  // A stopped run freezes the estimated mechanism pose and the pen.
  states[active]=m.recoveryPending?'WAIT CONFIRM':!moving?(online||demo?(status==='MINOR_STOP'?'MINOR STOP':data.demoPaused?'DEMO PAUSED':status):'OFFLINE'):transfer?'TRANSFERRING':progress[active]>=1?'WAIT SENSOR':'DRAWING';
 }
 if(phase==='DONE'){
  progress=[1,1];states=['COMPLETE','COMPLETE'];actual=[finite(m.recordedT1),finite(m.lastRecordedT2)];const t=eventTime(m),end=moving?tNow:m.manualMinorStartedAt?Math.min(finite(data.receivedAt,tNow),finite(m.manualMinorStartedAt,tNow)):finite(data.receivedAt,tNow);const u=t?clamp((end-t)/2400):1;
  if(u<.62){x=release(1,u/.62,mechanisms);action=u<.105?'GATE DOWN / ลดตัวกั้น S2':'PUSH & RETURN / ส่งชิ้นงาน S2';}else{x=mix(MECHANISMS[1].edge-.96,EXIT_X,ease((u-.62)/.38));action=u<1?'DISCHARGE / ชิ้นงานออกจากไลน์':'COMPLETE / จบรอบ';}transfer=u<1;
 }
 y=deckY(x)+.08;for(let i=0;i<3;i++)sensor[i]=Math.abs(x-SENSORS[i].x)<.73&&phase!=='IDLE';
 if(m.recoveryMode==='ARMED'&&m.recoveryArmSensor){const i=m.recoveryArmSensor-1;if(i>=0&&i<2){sensor[i]=!!m.recoveryArmSeen;states[i]='WAIT S'+m.recoveryArmSensor;}}
 if(!online&&!demo){for(let i=0;i<2;i++)if(i===active)states[i]='OFFLINE';}
 const speed=actual.map((t,i)=>t==null?0:Math.max(0,Math.round((t-std[i])*100)/100)>allow?Math.max(0,t-std[i]):0);
 const minor=finite(m.manualMinorSeconds)+(m.manualStop&&status==='MINOR_STOP'&&m.manualMinorStartedAt?Math.max(0,tNow-finite(m.manualMinorStartedAt))/1000:0);
 const frame={status,phase,online,demo,moving,progress,actual,active,x,y,transfer,plateVisible,states,sensor,speed,std,minor,mechanisms,action,metrics:data.metrics||{},count:finite(data.count),id:data.partId||'',demoPaused:data.demoPaused===true};
 frame.heads=STATIONS.map((_,i)=>plotterPose(frame,i));
 return frame;
}
// One shared kinematic pose for the whole moving head, the marker, and hotspot.
// The fixed deck, workpiece, sensors, pushers and gates are never translated.
export function plotterPose(frame,i){
 const st=STATIONS[i],k=MECHANISMS[i],p=frame.mechanisms[i],path=pathAt(PATHS[i],frame.progress[i]);
 let x=st.x,z=.10,lower=false;
 if(frame.active===i){
  if(frame.transfer){
   const f=clamp((k.home-p.push)/(k.home-k.seat-.85));
   x=mix(st.x,k.seat+path.pos[1],f);z=mix(.10,path.pos[0],f);
  }else{x=k.seat+path.pos[1];z=path.pos[0];lower=path.down&&frame.progress[i]<1;}
 }else if(p.headReturn<1){
  x=mix(k.seat+path.pos[1],st.x,p.headReturn);z=mix(path.pos[0],.10,p.headReturn);
 }
 return {x,z,penY:lower?frame.y+.032:st.y+.47,lower};
}
export function demoData(seconds,now=Date.now(),settings={},paused=false){const a=Math.max(2,finite(settings.stdS1,10)||10),b=Math.max(2,finite(settings.stdS2,12)||12),t=seconds%(1.3+a+b+2.4),m={status:'RUNNING',cyclePhase:'S1_ENTER',twinEventId:`${now-t*1000}_demo`,manualStop:false};if(t>=1.3&&t<1.3+a){m.cyclePhase='S1_RUN';m.s1AccumulatedMs=(t-1.3)*1000;}else if(t>=1.3+a&&t<1.3+a+b){m.cyclePhase='S2_RUN';m.recordedT1=a;m.s2AccumulatedMs=(t-1.3-a)*1000;}else if(t>=1.3+a+b){m.cyclePhase='DONE';m.recordedT1=a;m.lastRecordedT2=b;m.twinEventId=`${now-(t-1.3-a-b)*1000}_demo`;}return {demo:true,demoPaused:paused,connected:false,machine:m,settings:{stdS1:a,stdS2:b,speedLossThreshold:2},receivedAt:now,count:0,partId:'DEMO'};}

// Compose independent station poses. S2 plate contains completed S1 ink; S1 plate is separate.
export function deriveFrame(data={},now=Date.now()){
 const m=data.machine||{},v=m.flow;if(!v||data.demo)return singleFrame(data,now);
 const f=singleFrame({...data,machine:{...m,cyclePhase:'IDLE'}},now),slots=[v.s1,v.s2];f.plates=[];f.ids=slots.map(p=>p?'P'+String(p.id).padStart(3,'0'):'');f.progress=[0,0];f.actual=[null,null];f.active=-1;f.activeStations=[];f.states=['WAITING','WAITING'];f.speed=[0,0];f.transfer=false;f.plateVisible=false;f.sensor=[1,2,4].map(b=>!!(v.mask&b));f.moving=data.connected===true&&v.mode==='RUN';f.action=v.mode==='FAULT'?'FAULT / ตรวจชิ้นงาน':slots.some(Boolean)?'FLOW / สองสถานีอิสระ':'READY / รอชิ้นงาน';
 for(let i=0;i<2;i++){const p=slots[i];if(!p)continue;const phase=i===0?(p.phase==='IN_S1'?'S1_ENTER':'S1_RUN'):'S2_RUN';const g=singleFrame({...data,machine:{...m,cyclePhase:phase,s1AccumulatedMs:p.t1||0,s2AccumulatedMs:p.t2||0,s1StartTs:null,s2StartTs:null,recordedT1:(p.t1||0)/1000}},now);
  // On transfer S2 never moves S1's mechanism; use its own stationary/receiving geometry.
  if(i===1&&g.transfer&&g.x>MECHANISMS[1].home){g.x=MECHANISMS[1].home;g.y=deckY(g.x)+.08;}
  f.progress[i]=g.progress[i];f.actual[i]=i===0?(p.t1||0)/1000:(p.t2||0)/1000;f.speed[i]=g.speed[i];f.mechanisms[i]=g.mechanisms[i];f.heads[i]=g.heads[i];f.states[i]=v.mode==='FAULT'?'OFFLINE':g.states[i];f.activeStations.push(i);f.active=i;f.transfer||=g.transfer;f.plates.push({x:g.x,y:g.y,transfer:g.transfer,phase,progress:i===0?[g.progress[0],0]:[1,g.progress[1]]});
 }
 f.id=f.ids.filter(Boolean).join(' / ');f.phase=slots.every(Boolean)?'FLOW_BOTH':slots[0]?'S1_RUN':slots[1]?'S2_RUN':'IDLE';return f;
}
