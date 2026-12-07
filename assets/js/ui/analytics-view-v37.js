// V3.7 read-only visualization. Uses existing OEE / QC helpers, no database writes.
import { lossAnalysis, qualitySummary } from '../core/analytics-v8.js';
import { calculatePerformance } from '../core/loss-metrics.js';
import { getPartScoreS1,getPartScoreS2 } from '../qc/qc.js';
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const numeric=v=>v!=null&&v!==''&&Number.isFinite(Number(v))?Number(v):null;
const known=v=>numeric(v)!=null&&Number(v)>=0;
const pct=v=>v==null?'—':v.toFixed(1)+'%';
const fmt=v=>v==null?'—':Number(v).toFixed(2);
const txt=(id,v)=>{const e=$(id);if(e&&e.textContent!==String(v))e.textContent=String(v);};
const html=(id,v)=>{const e=$(id);if(e&&e.innerHTML!==v)e.innerHTML=v;};
const colors={oee:'var(--v37-teal)',a:'var(--v37-blue)',p:'var(--v37-amber)',q:'var(--v37-violet)',s1:'var(--v37-blue)',s2:'var(--v37-amber)'};
const names={oee:'OEE รวม',a:'Availability',p:'Performance',q:'Quality',s1:'OEE S1',s2:'OEE S2'};
let current=null, lastData='', lastLoss='',lastTrend='',lastView='',bound=false;
const sortParts=parts=>parts.slice().sort((a,b)=>String(a.id??'').localeCompare(String(b.id??''),undefined,{numeric:true}));
// Historical A/minor are required, not substituted from the current machine.
// Historical Q is a recalculation from current stored QC scores (including the
// established default in the main OEE calculation), not an original QC snapshot.
export function trendRows(parts,settings){
 let t1=0,t2=0,q1=0,q2=0,validTimes=true;
 return sortParts(parts).map((part,i)=>{
   const n=i+1;validTimes=validTimes&&known(part.t1)&&known(part.t2);t1+=Number(part.t1)||0;t2+=Number(part.t2)||0;q1+=getPartScoreS1(part);q2+=getPartScoreS2(part);
   const a=known(part.availabilityAtCompletion)&&Number(part.availabilityAtCompletion)<=1?Number(part.availabilityAtCompletion)*100:null;
   const perf=validTimes&&known(part.manualMinorTotalAtCompletion)&&known(settings.stdS1)&&known(settings.stdS2)?calculatePerformance(t1,t2,n,settings,Number(part.manualMinorTotalAtCompletion)):null;
   const p=perf?perf.perfTotal*100:null, q=(q1+q2)/(2*n);
   return {id:String(part.id??n),a,p,q,oee:a==null||p==null?null:a*p*q/10000,s1:a==null||!perf?null:a*perf.perfS1*(q1/n)/100,s2:a==null||!perf?null:a*perf.perfS2*(q2/n)/100};
 });
}
function segments(values,x,y){const result=[];let run=[];values.forEach((v,i)=>{if(v==null){if(run.length)result.push(run);run=[];}else run.push([x(i),y(v),i,v]);});if(run.length)result.push(run);return result;}
function spark(id,values,color){const valid=values.filter(v=>v!=null);if(!valid.length){html(id,'<text x="100" y="27" text-anchor="middle" font-size="11" fill="currentColor" opacity=".6">ไม่มีข้อมูล</text>');return;}
 const max=Math.max(...valid,1),x=i=>5+i*190/Math.max(1,values.length-1),y=v=>40-v/max*33;
 html(id,`<path d="M5 40H195" stroke="currentColor" opacity=".1"/>`+segments(values,x,y).map(run=>`<path d="M${run[0][0]} 40 ${run.map(p=>`L${p[0]} ${p[1]}`).join(' ')} L${run.at(-1)[0]} 40Z" fill="${color}" opacity=".11"/><polyline points="${run.map(p=>p.slice(0,2).join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${run.at(-1)[0]}" cy="${run.at(-1)[1]}" r="2.5" fill="${color}"/>`).join(''));
}
function renderTrend(){if(!current||!$('oeeTrendChart'))return;const mode=$('v37TrendMetric')?.value||'oee',limit=Number($('v37TrendRange')?.value)||12;const rows=current.rows.slice(-limit),series=mode==='stations'?['oee','s1','s2']:[mode];const signature=JSON.stringify([mode,limit,rows]);if(signature===lastTrend)return;lastTrend=signature;
 const x=i=>rows.length===1?328:48+i*548/Math.max(1,rows.length-1),y=v=>194-Math.max(0,Math.min(100,v))*1.7;
 const ticks=[0,25,50,75,100].map(v=>`<line x1="48" y1="${y(v)}" x2="596" y2="${y(v)}" stroke="currentColor" opacity=".12" stroke-dasharray="3 5"/><text x="38" y="${y(v)+4}" text-anchor="end" font-size="11" fill="currentColor" opacity=".65">${v}%</text>`).join('');
 const labels=rows.map((r,i)=>i===0||i===rows.length-1||i%Math.max(1,Math.ceil(rows.length/6))===0?`<text x="${x(i)}" y="216" text-anchor="middle" fill="currentColor" font-size="10" opacity=".72">${esc(r.id)}</text>`:'').join('');
 let paths='';for(const key of series){for(const run of segments(rows.map(r=>r[key]),x,y)){if(mode!=='stations')paths+=`<path d="M${run[0][0]} 194 ${run.map(p=>`L${p[0]} ${p[1]}`).join(' ')} L${run.at(-1)[0]} 194Z" fill="${colors[key]}" opacity=".12"/>`;paths+=`<polyline points="${run.map(p=>p.slice(0,2).join(',')).join(' ')}" fill="none" stroke="${colors[key]}" stroke-width="${key==='oee'?3:2.2}" stroke-linecap="round" stroke-linejoin="round"/>`;paths+=run.map(([px,py,i,v])=>`<circle cx="${px}" cy="${py}" r="${rows.length>24?2:3.3}" fill="${colors[key]}" stroke="var(--bg-card)" stroke-width="1"><title>${esc(rows[i].id)} · ${names[key]} ${pct(v)}</title></circle>`).join('');}}
 html('oeeTrendChart',ticks+labels+paths+(!paths?'<text x="322" y="110" text-anchor="middle" font-size="14" fill="currentColor" opacity=".75">ยังไม่มีข้อมูลย้อนหลังครบสำหรับค่านี้</text>':''));
 const key=mode==='stations'?'oee':mode,last=rows.at(-1);txt('v37TrendLast',pct(last?.[key]??null));txt('v37TrendCaption',last?`${names[key]} · ${last.id} · ${rows.length} ชิ้นที่แสดง`:'ยังไม่มีชิ้นงาน');html('v37TrendLegend',series.map(k=>`<span><i style="background:${colors[k]}"></i>${names[k]}</span>`).join(''));
 html('v37TrendTable',rows.length?rows.slice().reverse().map(r=>`<tr><td>${esc(r.id)}</td>${['oee','a','p','q','s1','s2'].map(k=>`<td>${pct(r[k])}</td>`).join('')}</tr>`).join(''):'<tr><td colspan="7">ยังไม่มีชิ้นงาน</td></tr>');
}
function renderLoss(d){const signature=JSON.stringify(d.rows.map(r=>[r.name,r.seconds]));if(signature===lastLoss)return;lastLoss=signature;let offset=0;const circumference=2*Math.PI*82;
 html('v37LossDonut',`<circle cx="110" cy="110" r="82" stroke="currentColor" opacity=".09" stroke-width="23" fill="none"/>`+d.rows.map(r=>{const size=d.total?circumference*r.seconds/d.total:0;const result=size>0?`<circle cx="110" cy="110" r="82" fill="none" stroke="${r.color}" stroke-width="23" stroke-dasharray="${size} ${circumference-size}" stroke-dashoffset="${-offset}" transform="rotate(-90 110 110)"><title>${r.name} ${fmt(r.seconds)} s (${r.percent.toFixed(1)}%)</title></circle>`:'';offset+=size;return result;}).join('')+`<text x="110" y="106" text-anchor="middle" fill="currentColor" font-weight="700" font-size="${fmt(d.total).length>7?20:27}">${fmt(d.total)}</text><text x="110" y="126" text-anchor="middle" fill="currentColor" font-size="11" opacity=".62">SECONDS</text>`);
 html('v37LossLegend',d.rows.map(r=>`<div><span><i style="background:${r.color}"></i>${r.name}</span><strong>${fmt(r.seconds)} s</strong><small>${r.percent.toFixed(1)}%</small></div>`).join(''));
}
function renderData(parts,settings){const sorted=sortParts(parts),q=qualitySummary(sorted,settings.qcPassThreshold??90).counts;const sig=JSON.stringify([settings.stdS1,settings.stdS2,settings.qcPassThreshold,sorted.map(p=>[p.id,p.t1,p.t2,p.manualMinorCycleSec,p.manualMinorTotalAtCompletion,p.speedLossS1,p.speedLossS2,p.availabilityAtCompletion,getPartScoreS1(p),getPartScoreS2(p)]),q]);if(sig===lastData)return;lastData=sig;current={rows:trendRows(sorted,settings)};
 const recent=sorted.slice(-20),n=sorted.length;txt('v37Output',n);txt('v37QcDone',q.pass+q.fail);txt('v37QcDoneOf',`/ ${n} ชิ้น`);txt('v37QcPending',`รอตรวจ ${q.pending} · ไม่ผ่าน ${q.fail}`);
 spark('v37OutputSpark',recent.map((_,i)=>n-recent.length+i+1),'var(--v37-teal)');spark('v37MinorSpark',recent.map(p=>known(p.manualMinorCycleSec)?Number(p.manualMinorCycleSec):null),'var(--v37-blue)');spark('v37SpeedSpark',recent.map(p=>known(p.speedLossS1)&&known(p.speedLossS2)?Number(p.speedLossS1)+Number(p.speedLossS2):null),'var(--v37-amber)');
 const cats=[['pass','ผ่าน','var(--v37-teal)'],['fail','ไม่ผ่าน','var(--v37-red)'],['pending','รอตรวจ','var(--v37-neutral)']];const band=cats.map(([k,label,c])=>q[k]?`<i style="width:${100*q[k]/Math.max(1,n)}%;background:${c}" title="${label} ${q[k]} ชิ้น"></i>`:'').join('');html('v37QcMini',band);html('v37QcBand',band);html('v37QcLegend',cats.map(([k,label,c])=>`<div><span><i style="background:${c}"></i>${label}</span><strong>${q[k]}<small> ชิ้น</small></strong><small>${n?(100*q[k]/n).toFixed(1):'0.0'}%</small></div>`).join(''));txt('v37QcRule',`ผ่านเมื่อยืนยัน QC และ S1/S2 ≥ ${settings.qcPassThreshold??90}% ทั้งคู่ · ค่า Q ในสูตร OEE คงเดิม; รอตรวจไม่ใช่ชิ้นผ่าน`);
 const stats=[1,2].map(i=>{const vals=sorted.map(p=>numeric(p[`t${i}`])).filter(v=>v!=null&&v>=0);return {i,n:vals.length,avg:vals.length?vals.reduce((a,b)=>a+b,0)/vals.length:null,std:numeric(settings[`stdS${i}`])};});const max=Math.max(1,...stats.flatMap(r=>[r.avg||0,r.std||0]));html('v37CycleChart',stats.map(r=>`<div class="v37-cycle-row"><div><strong>Station ${r.i}</strong><small>${r.n} ชิ้นที่มีเวลา</small></div><div class="v37-cycle-pair"><div><span>จริง</span><div><i style="width:${100*(r.avg||0)/max}%;background:var(--v37-teal)"></i></div><b>${fmt(r.avg)} s</b></div><div><span>เป้า</span><div><i style="width:${100*(r.std||0)/max}%;background:var(--v37-amber)"></i></div><b>${fmt(r.std)} s</b></div></div><span class="v37-cycle-gap">${r.avg==null||r.std==null?'—':(r.avg-r.std>=0?'+':'')+fmt(r.avg-r.std)+' s'}</span></div>`).join(''));renderTrend();
}
export function renderAnalyticsView(machine,parts,settings,minor){if(!$('dashboard-analysis'))return;if(!bound){bound=true;$('v37TrendMetric')?.addEventListener('change',renderTrend);$('v37TrendRange')?.addEventListener('change',renderTrend);}
 if(!$('page-dashboard')?.classList.contains('active')||document.hidden)return;
 const data=lossAnalysis(machine,parts,minor);txt('v37Minor',fmt(minor));txt('v37Speed',fmt(data.speed1+data.speed2));renderData(parts,settings);renderLoss(data);
}
