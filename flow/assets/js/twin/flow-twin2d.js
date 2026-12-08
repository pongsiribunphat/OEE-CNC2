// V3.8 SVG scene, with two independently tracked pieces. Display only.
(() => {
  const $=id=>document.getElementById(id),svg=$('digitalTwinSvg'),section=$('digitalTwinSection'),template=$('workpieceObj');
  if(!svg||!template||!section)return;
  const ns='http://www.w3.org/2000/svg', points=[[982,165],[815,165],[715,240],[485,240],[385,315],[185,315],[145,345],[75,345]];
  let end=0;const segments=points.slice(1).map((p,i)=>{const a=points[i],len=Math.hypot(p[0]-a[0],p[1]-a[1]),start=end;end+=len;return {a,p,len,start,end};});
  const D={feed:0,s1:97,work1:436,s2:465,work2:766,s3:895,exit:end};
  const txt=(id,x)=>{const e=$(id);if(e&&e.textContent!==x)e.textContent=x;};
  const mk=()=>{const g=template.cloneNode(true);g.removeAttribute('id');g.removeAttribute('filter');g.setAttribute('visibility','hidden');const t=document.createElementNS(ns,'text');t.setAttribute('x','0');t.setAttribute('y','-21');t.setAttribute('text-anchor','middle');t.setAttribute('font-size','12');t.setAttribute('font-weight','700');t.setAttribute('fill','#f5ffff');t.setAttribute('stroke','#172c37');t.setAttribute('stroke-width','2.5');t.setAttribute('paint-order','stroke');g.append(t);svg.append(g);return {g,t,id:null,pos:0,target:0,from:0,elapsed:0,duration:1,exit:false};};
  const pieces=[mk(),mk()];template.remove();let live=null,visual=false,visible=true,raf=0,last=0,previewClock=0,manual=false;
  const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches||document.documentElement.classList.contains('motion-off');
  function draw(p){const s=segments.find(s=>p.pos<=s.end)||segments.at(-1),u=Math.max(0,Math.min(1,(p.pos-s.start)/s.len)),x=s.a[0]+(s.p[0]-s.a[0])*u,y=s.a[1]+(s.p[1]-s.a[1])*u,angle=Math.atan((s.p[1]-s.a[1])/(s.p[0]-s.a[0]))*180/Math.PI;p.g.setAttribute('transform',`translate(${x.toFixed(2)},${y.toFixed(2)}) rotate(${angle.toFixed(2)})`);}
  function clear(p){p.id=null;p.exit=false;p.g.setAttribute('visibility','hidden');}
  function assign(p,id,at=0){p.id=id;p.pos=p.target=p.from=at;p.elapsed=0;p.exit=false;p.t.textContent=id;p.g.setAttribute('visibility','visible');draw(p);}
  function target(p,d,ms=1000){if(p.target===d)return;p.from=p.pos;p.target=d;p.elapsed=0;p.duration=reduced()?1:ms;}
  const move=(p,dt)=>{if(p.pos!==p.target){p.elapsed=Math.min(p.duration,p.elapsed+dt);const t=p.elapsed/p.duration,u=t*t*(3-2*t);p.pos=p.from+(p.target-p.from)*u;if(t===1)p.pos=p.target;draw(p);}if(p.exit&&p.pos===p.target)clear(p);};
  const occupied=()=>!!live?.machine?.flowOwner;
  function sensors(mask,updateBadges){for(let i=1;i<=3;i++){const on=!!(mask&(1<<(i-1)));$('sensorNode'+i)?.classList.toggle('active',on);if(updateBadges){$('badgeSensor'+i)?.classList.toggle('detected',on);txt('badgeState'+i,on?'ON':'OFF');}$('btnS'+i+'In')?.classList.toggle('active',on);$('btnS'+i+'Out')?.classList.toggle('active',!on);}}
  function drill(a,b){$('cncHead1')?.classList.toggle('drilling',!!a);$('cncHead2')?.classList.toggle('drilling',!!b);}
  function resetVisual(){visual=false;manual=false;for(const p of pieces)clear(p);previewClock=0;txt('btnToggleAutoFlow','▶ จำลองชิ้นงานไหลอัตโนมัติ (เฉพาะภาพ)');}
  function apply(data){live=data;const m=data.machine||{},v=m.flow;if(!occupied()){if(!visual&&!manual){pieces.forEach(clear);sensors(0,false);drill(false,false);txt('stageLineStateTag','LINE: STANDBY');txt('stageZoneText','ZONE: รอเชื่อมต่อ');txt('stageCoordText','WIP: 0');}controls();return;}
    if(visual||manual)resetVisual();controls();const run=v?.mode==='RUN'&&data.connected,slots=[v?.s1,v?.s2],ids=slots.filter(Boolean).map(p=>'P'+String(p.id).padStart(3,'0'));
    const completed=v?.lastCompletedId?'P'+String(v.lastCompletedId).padStart(3,'0'):null;
    for(const p of pieces)if(p.id&&!ids.includes(p.id)){if(p.id===completed&&run&&!p.exit){p.exit=true;target(p,D.exit,1450);}else if(!p.exit||!run)clear(p);}
    slots.forEach((part,i)=>{if(!part)return;const id='P'+String(part.id).padStart(3,'0');let p=pieces.find(x=>x.id===id);if(!p){p=pieces.find(x=>!x.id)||pieces.find(x=>x.exit);if(!p)return;assign(p,id,i===0?(part.phase==='IN_S1'?D.feed:D.s1):part.phase==='IN_S2'?D.work1:D.s2);}
      p.exit=false;const d=i===0?(part.phase==='IN_S1'?D.s1:v.seen2&&!v.s2?D.s2:D.work1):(part.phase==='IN_S2'?D.s2:v.seen3?D.s3:D.work2);target(p,d,i===0?1000:1500);
      // A paused recovery updates the logical positions only after Start, not via a pretend sensor event.
    });
    sensors(v?.mask||0,true);drill(run&&slots[0]?.phase==='T1'&&!v.seen2,run&&slots[1]?.phase==='T2'&&!v.seen3);section.dataset.lineState=m.status||'PAUSED';txt('stageLineStateTag',!data.connected?'LINE: OFFLINE / CHECK':`LINE: ${v?.mode||'READY'}`);$('stageLineStateTag')?.classList.toggle('line-online',!!run);txt('stageZoneText',`S1: ${slots[0]?'P'+String(slots[0].id).padStart(3,'0'):'—'} | S2: ${slots[1]?'P'+String(slots[1].id).padStart(3,'0'):'—'}`);txt('stageCoordText',`WIP: ${ids.length} / 2`);schedule();
  }
  function controls(){const disabled=occupied();for(const id of ['btnToggleAutoFlow','btnResetTwin','btnS1In','btnS1Out','btnS2In','btnS2Out','btnS3In','btnS3Out'])if($(id))$(id).disabled=disabled;}
  function demoFrame(dt){previewClock+=dt;const cycle=18000;for(let i=0;i<2;i++){const p=pieces[i],t=(previewClock+i*9000)%cycle;const at=t<3000?D.feed+(D.work1-D.feed)*t/3000:t<8500?D.work1:t<11500?D.work1+(D.work2-D.work1)*(t-8500)/3000:t<16500?D.work2:D.work2+(D.exit-D.work2)*(t-16500)/1500;if(!p.id)assign(p,`DEMO ${i+1}`,at);p.pos=at;draw(p);}drill(pieces.some(p=>Math.abs(p.pos-D.work1)<1),pieces.some(p=>Math.abs(p.pos-D.work2)<1));txt('stageLineStateTag','LINE: VISUAL DEMO');txt('stageZoneText','DEMO · ไม่บันทึกข้อมูล');txt('stageCoordText','2 PIECES · PREVIEW');}
  function schedule(){if(raf||!visible||document.hidden)return;const run=occupied()&&live?.connected&&live.machine.flow?.mode==='RUN';if(visual||run&&pieces.some(p=>p.id&&p.pos!==p.target)){raf=requestAnimationFrame(frame);}}
  function frame(now){raf=0;const dt=last?Math.min(70,now-last):16;last=now;if(visual&&!occupied())demoFrame(dt);else if(occupied()&&live.connected&&live.machine.flow?.mode==='RUN')pieces.forEach(p=>{if(p.id)move(p,dt);});schedule();if(!raf)last=0;}
  $('btnToggleAutoFlow')?.addEventListener('click',()=>{if(occupied())return;if(visual){resetVisual();drill(false,false);return;}manual=false;visual=true;previewClock=0;pieces.forEach(clear);txt('btnToggleAutoFlow','■ หยุดจำลองภาพ');schedule();});
  $('btnResetTwin')?.addEventListener('click',()=>{if(occupied())return;resetVisual();drill(false,false);sensors(0,false);if(live)apply(live);});
  window.testSensorStep=(s,on)=>{if(occupied())return;resetVisual();manual=true;assign(pieces[0],'DEMO',on?D['s'+s]:Math.min(end,D['s'+s]+48));sensors(on?1<<(s-1):0,false);drill(false,false);txt('stageLineStateTag','LINE: VISUAL TEST');txt('stageZoneText','DEMO · ไม่บันทึกข้อมูล');};
  window.addEventListener('oee3:twin-telemetry',e=>apply(e.detail));if(window.OEE3TwinTelemetry)apply(window.OEE3TwinTelemetry);else controls();
  if('IntersectionObserver'in window)new IntersectionObserver(([e])=>{visible=e.isIntersecting;if(!visible){cancelAnimationFrame(raf);raf=0;last=0;}else schedule();}).observe(section);
  document.addEventListener('visibilitychange',()=>{if(document.hidden){cancelAnimationFrame(raf);raf=0;last=0;}else schedule();});
})();
