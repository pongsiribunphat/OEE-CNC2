import {sortProduction,stationSpc,MIN_CAPABILITY_SAMPLE} from '../core/spc-metrics.js?v=3.8';
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=(v,d=2)=>v==null||!Number.isFinite(v)?'—':v.toFixed(d), sec=v=>v==null?'—':`${fmt(v)} s`, pct=v=>v==null?'—':`${fmt(v,1)}%`;
const name=s=>s===0?'T1 + T2':`Station ${s}`;
const color={data:'var(--spc-teal)',range:'var(--spc-blue)',spec:'var(--spc-red)',control:'var(--spc-amber)',mean:'var(--spc-green)',target:'var(--spc-blue)'};
let active='BOTH',range='all',lastKey='',lastArgs=null,bound=false;
export function initManagerQC(onStationChange){
 if(bound)return;bound=true;
 for(const b of document.querySelectorAll('[data-qc-station]'))b.addEventListener('click',()=>{active=b.dataset.qcStation;for(const x of document.querySelectorAll('[data-qc-station]')){x.classList.toggle('active',x===b);x.setAttribute('aria-pressed',String(x===b));}lastKey='';if(lastArgs)renderManagerQC(...lastArgs);else onStationChange?.();});
 $('spcRange')?.addEventListener('change',e=>{range=e.target.value;lastKey='';if(lastArgs)renderManagerQC(...lastArgs);});
}
const svg=(label,body,w=680,h=258)=>`<svg class="spc-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
const empty=msg=>`<div class="spc-empty">${esc(msg)}</div>`;
const limit=(value,label,stroke,dash='')=>({value,label,stroke,dash});
function bounds(vals){const a=vals.filter(v=>v!=null&&Number.isFinite(v));if(!a.length)return [0,1];let lo=Math.min(...a),hi=Math.max(...a);const span=hi-lo||Math.max(Math.abs(hi)*.15,1);return [lo-span*.085,hi+span*.085];}
const graphDims={L:54,R:574,T:23,B:214,W:680,H:258};
function legend(lines){return `<div class="spc-legend">${lines.map(a=>`<span><i style="background:${a.stroke}"></i>${esc(a.label)}${a.value==null?'':` ${fmt(a.value)}`}</span>`).join('')}</div>`;}
function lineChart(stats,isMr=false){
 const rows=stats.observations.slice(-120),field=isMr?'mr':'value',actual=rows.map(r=>r[field]);
 const ls=isMr?[limit(stats.uclMr,'UCL MR',color.control,'5 4'),limit(stats.mrBar,'MR̄',color.mean),limit(stats.lclMr,'LCL MR',color.control,'5 4')]:[limit(stats.usl,'USL',color.spec,'7 4'),limit(stats.lsl,'LSL',color.spec,'7 4'),limit(stats.ucl,'UCL',color.control,'3 4'),limit(stats.lcl,'LCL',color.control,'3 4'),limit(stats.mean,'CL',color.mean),limit(stats.target,'Target',color.target,'2 4')];
 // Invalid specs must never be shown as valid limit lines.
 const lines=ls.filter(x=>x.value!=null&&(stats.specValid||!['USL','LSL'].includes(x.label)));
 if(!actual.some(v=>v!=null))return empty(isMr?'ยังไม่มีคู่ชิ้นงานที่มีข้อมูลต่อเนื่องสำหรับ MR':'ยังไม่มีเวลาผลิตที่บันทึก');
 const {L,R,T,B,W,H}=graphDims,raw=bounds([...actual,...lines.map(x=>x.value)]),lo=isMr?0:raw[0],hi=Math.max(lo+.001,raw[1]),X=i=>L+(rows.length===1?.5:i/(rows.length-1))*(R-L),Y=v=>B-(v-lo)/(hi-lo)*(B-T);
 let body=`<text x="${L}" y="13" class="spc-axis">sec</text>`;
 for(let i=0;i<=4;i++){const v=lo+(hi-lo)*i/4,y=Y(v);body+=`<line class="spc-gridline" x1="${L}" x2="${R}" y1="${y}" y2="${y}"/><text class="spc-axis" x="${L-7}" y="${y+4}" text-anchor="end">${fmt(v,1)}</text>`;}
 for(const l of lines)body+=`<line x1="${L}" x2="${R}" y1="${Y(l.value)}" y2="${Y(l.value)}" stroke="${l.stroke}" stroke-width="1.4" stroke-dasharray="${l.dash}" opacity=".85"/>`;
 // Place limit labels in distinct rows even if multiple limits coincide.
 let last=T-15;const sorted=lines.map(l=>({...l,y:Y(l.value)})).sort((a,b)=>a.y-b.y);for(const l of sorted){l.labelY=Math.max(l.y,last+13);last=l.labelY;}if(last>B+9){let over=last-B-9;for(const l of sorted)l.labelY-=over;}
 for(const l of sorted)body+=`<path d="M${R} ${l.y} L${R+7} ${l.labelY}" stroke="${l.stroke}" fill="none" stroke-width=".7"/><text x="${R+10}" y="${l.labelY+3.5}" font-size="10" fill="${l.stroke}">${esc(l.label)} ${fmt(l.value,1)}</text>`;
 let path='',connected=false;rows.forEach((r,i)=>{const v=r[field];if(v==null){connected=false;return;}const prev=rows[i-1],gap=prev?.seq!=null&&r.seq!=null&&r.seq!==prev.seq+1;path+=`${connected&&!gap?'L':'M'}${X(i).toFixed(2)} ${Y(v).toFixed(2)} `;connected=true;});
 body+=`<path d="${path}" stroke="${isMr?color.range:color.data}" stroke-width="2.2" fill="none" stroke-linejoin="round"/>`;
 rows.forEach((r,i)=>{const v=r[field];if(v==null)return;const badSpec=!isMr&&(r.spec==='low'||r.spec==='high'),badCtrl=isMr?r.mrOut:r.iOut,fill=badSpec?color.spec:badCtrl?color.control:isMr?color.range:color.data;body+=`<circle cx="${X(i)}" cy="${Y(v)}" r="${rows.length>60?2.5:3.6}" fill="${fill}" stroke="var(--spc-panel)" stroke-width=".8"><title>${esc(r.id)}: ${fmt(v)} s${badSpec?' · หลุดสเปก':''}${badCtrl?' · หลุดควบคุม':''}</title></circle>`;});
 const ticks=new Set(Array.from({length:Math.min(6,rows.length)},(_,i)=>rows.length===1?0:Math.round(i*(rows.length-1)/(Math.min(6,rows.length)-1))));for(const i of ticks)body+=`<text class="spc-axis" x="${X(i)}" y="${B+21}" text-anchor="middle">${esc(rows[i].id)}</text>`;
 return `<div class="spc-plot-scroll">${svg(isMr?'Moving range chart':'Individuals chart',body,W,H)}</div>${legend([{label:isMr?'MR':'เวลาจริง',stroke:isMr?color.range:color.data},...lines])}${stats.total>120?'<p class="spc-small">แสดง 120 ชิ้นล่าสุดในช่วงที่เลือก · เส้นคำนวณจากข้อมูลทั้งช่วง</p>':''}`;
}
function histogram(s){
 const values=s.observations.map(r=>r.value).filter(v=>v!=null);if(!values.length)return empty('ยังไม่มีข้อมูลสำหรับ Histogram');
 let vmin=values.reduce((a,b)=>Math.min(a,b),Infinity),vmax=values.reduce((a,b)=>Math.max(a,b),-Infinity);
 if(vmin===vmax){const d=Math.max(.5,Math.abs(vmin)*.03);vmin=Math.max(0,vmin-d);vmax+=d;}
 const count=Math.max(1,Math.min(18,Math.ceil(Math.sqrt(values.length)))),step=(vmax-vmin)/count;
 const bins=Array.from({length:count},(_,i)=>({lo:vmin+i*step,hi:vmin+(i+1)*step,inside:0,outside:0}));
 values.forEach(v=>{const b=bins[Math.max(0,Math.min(count-1,Math.floor((v-vmin)/step)))];if(s.specValid&&(v<s.lsl||v>s.usl))b.outside++;else b.inside++;});
 const [low,hi]=bounds([vmin,vmax,s.specValid?s.lsl:null,s.specValid?s.usl:null,s.target,s.mean]);const lo=Math.max(0,low);const L=48,R=650,T=24,B=196,W=680,H=244,max=Math.max(1,...bins.map(b=>b.inside+b.outside)),X=v=>L+(v-lo)/(hi-lo)*(R-L),Y=v=>B-v/max*(B-T);
 let body='<text x="48" y="13" class="spc-axis">pieces</text>';
 for(const v of [...new Set([0,Math.round(max/2),max])])body+=`<line class="spc-gridline" x1="${L}" x2="${R}" y1="${Y(v)}" y2="${Y(v)}"/><text class="spc-axis" x="${L-6}" y="${Y(v)+3}" text-anchor="end">${v}</text>`;
 if(s.specValid)body+=`<rect x="${X(s.lsl)}" y="${T}" width="${X(s.usl)-X(s.lsl)}" height="${B-T}" fill="${color.mean}" opacity=".055"/>`;
 for(const b of bins){const x=X(b.lo)+1,width=Math.max(1,X(b.hi)-X(b.lo)-2),both=b.inside+b.outside;body+=`<g><rect x="${x}" y="${Y(b.inside)}" width="${width}" height="${B-Y(b.inside)}" rx="2" fill="${color.data}" opacity=".84"/><rect x="${x}" y="${Y(both)}" width="${width}" height="${Y(b.inside)-Y(both)}" fill="${color.spec}" opacity=".85"/><title>${fmt(b.lo)} – ${fmt(b.hi)} s: ${both} ชิ้น${s.specValid?` / หลุดสเปก ${b.outside}`:''}</title></g>`;}
 const ls=[...(s.specValid?[limit(s.lsl,'LSL',color.spec,'5 4'),limit(s.usl,'USL',color.spec,'5 4')]:[]),limit(s.mean,'Mean',color.mean),limit(s.target,'Target',color.target,'3 4')].filter(l=>l.value!=null);
 for(const l of ls)body+=`<line x1="${X(l.value)}" x2="${X(l.value)}" y1="${T}" y2="${B}" stroke="${l.stroke}" stroke-dasharray="${l.dash}" stroke-width="1.7"><title>${l.label}: ${fmt(l.value)} s</title></line>`;
 for(let i=0;i<=5;i++){const v=lo+(hi-lo)*i/5;body+=`<text class="spc-axis" x="${X(v)}" y="${B+19}" text-anchor="middle">${fmt(v,1)}</text>`;}body+='<text x="650" y="236" text-anchor="end" class="spc-axis">sec</text>';
 return `<div class="spc-plot-scroll">${svg('Histogram เวลาผลิตและสเปก',body,W,H)}</div>${legend([{label:s.specValid?'อยู่ในสเปก':'ข้อมูลเวลา',stroke:color.data},...(s.specValid?[{label:'หลุดสเปก',stroke:color.spec}]:[]),...ls])}`;
}
function capabilityChart(s){
 const rows=[['Cp',s.cp],['Cpk',s.cpk],['Pp',s.pp],['Ppk',s.ppk]];
 if(rows.every(r=>r[1]==null))return empty('ยังคำนวณดัชนีไม่ได้ (ข้อมูลไม่พอ สเปกไม่ถูกต้อง หรือความแปรปรวนเป็นศูนย์)');
 const vals=rows.map(r=>r[1]).filter(v=>v!=null),lo=Math.min(0,...vals),hi=Math.max(1.5,...vals)*1.1,L=61,R=565,X=v=>L+(v-lo)/(hi-lo)*(R-L),H=226;
 let body=`<line x1="${X(0)}" x2="${X(0)}" y1="19" y2="197" class="spc-gridline"/><line x1="${X(1.33)}" x2="${X(1.33)}" y1="19" y2="197" stroke="${color.control}" stroke-dasharray="4 4"/><text x="${X(1.33)}" y="12" text-anchor="middle" class="spc-axis">1.33</text>`;
 rows.forEach(([label,v],i)=>{const y=31+i*44;body+=`<text x="51" y="${y+18}" text-anchor="end" class="spc-axis" font-weight="700">${label}</text>`;if(v!=null){const start=Math.min(X(0),X(v)),width=Math.abs(X(v)-X(0));body+=`<rect x="${start}" y="${y}" width="${width}" height="25" rx="3" fill="${i<2?color.data:color.range}" opacity=".8"/><text x="650" y="${y+17}" text-anchor="end" fill="currentColor" font-size="12">${fmt(v)}</text>`;}else body+=`<text x="${L+8}" y="${y+17}" class="spc-axis">—</text>`;});
 return `<div class="spc-plot-scroll">${svg('เปรียบเทียบ Cp Cpk Pp Ppk',body,680,H)}</div>`+`<p class="spc-small">เส้น 1.33 เป็นค่าอ้างอิงที่ใช้กันทั่วไป ไม่ใช่การรับรองว่ากระบวนการผ่าน</p>`;
}
function status(s){if(!s.specValid)return ['warn','ตรวจสอบ USL / LSL'];if(s.n<2||s.sigma==null)return ['neutral','ข้อมูลไม่พอ'];if(s.sigma===0)return ['warn','MR̄ = 0 · คำนวณ Cp/Cpk ไม่ได้'];if(s.preliminary)return ['warn','ผลเบื้องต้น · ตัวอย่างน้อย'];if(s.outOfControlCount>0||s.mrOutOfControlCount>0)return ['warn','พบจุดหลุดควบคุม · ตรวจสอบก่อนสรุป'];return ['neutral','ประเมินดัชนี · ยังไม่ยืนยันความนิ่ง'];}
const metric=(title,value,detail='')=>`<div class="spc-metric"><small>${esc(title)}</small><strong>${esc(value)}</strong>${detail?`<span>${esc(detail)}</span>`:''}</div>`;
function overview(s,station){const [tone,label]=status(s);return `<article class="spc-overview-card"><div class="spc-overview-top"><span class="spc-index">0${station}</span><div><strong>${name(station)}</strong><small>${station===1?'Rectangle / T1':'IE lettering / T2'}</small></div><span class="spc-chip ${tone}">${esc(label)}</span></div><div class="spc-overview-values">${metric('Cpk',fmt(s.cpk),'Within')}${metric('Ppk',fmt(s.ppk),'Overall')}${metric('ในสเปก',pct(s.specValid&&s.n?100*s.inSpec/s.n:null),`${s.n} ตัวอย่าง`)}</div><div class="spc-spec-track"><span>LSL <b>${fmt(s.lsl)}</b></span><span>Target <b>${fmt(s.target)}</b></span><span>USL <b>${fmt(s.usl)}</b></span></div></article>`;}
function table(s){const rows=s.observations.slice(-100).reverse();if(!rows.length)return empty('ยังไม่มีชิ้นงาน');return `<div class="table-wrap"><table><thead><tr><th>ชิ้นงาน</th><th>เวลาจริง (s)</th><th>MR (s)</th><th>สเปก</th><th>I-Chart</th><th>MR-Chart</th></tr></thead><tbody>${rows.map(r=>`<tr><td><strong>${esc(r.id)}</strong></td><td>${fmt(r.value)}</td><td>${fmt(r.mr)}</td><td><span class="spc-chip ${r.spec==='in'?'ok':r.spec?'bad':'neutral'}">${r.spec==='in'?'ในสเปก':r.spec==='low'?'ต่ำกว่า LSL':r.spec==='high'?'สูงกว่า USL':'—'}</span></td><td>${r.iOut==null?'—':r.iOut?'หลุด UCL/LCL':'ไม่เกินขอบเขต'}</td><td>${r.mrOut==null?'—':r.mrOut?'หลุด UCL MR':'ไม่เกินขอบเขต'}</td></tr>`).join('')}</tbody></table></div>${s.total>100?'<p class="spc-small">แสดงตาราง 100 ชิ้นล่าสุด · สถิติและ Histogram ใช้ข้อมูลทั้งหมดในช่วงที่เลือก</p>':''}`;}
const chart=(num,title,desc,body,wide=false)=>`<article class="spc-chart${wide?' spc-wide':''}"><div class="spc-chart-title"><div><small>${num}</small><h3>${title}</h3></div><span>${desc}</span></div>${body}</article>`;
function panel(s,station){const [tone,label]=status(s),out=s.outOfSpecCount;return `<section class="spc-station" data-spc-panel="${station}"><div class="spc-station-head"><div><div class="eyebrow-label">${station===0?'COMBINED TIME':`STATION 0${station} / CYCLE TIME`}</div><h2>${name(station)} <small>${station===1?'วาดกรอบ':station===2?'วาด IE':'เวลารวม'}</small></h2></div><span class="spc-chip ${tone}">${esc(label)}</span></div>${station===0?'<p class="spc-explain">สเปกรวมเป็น LSL₁ + LSL₂ และ USL₁ + USL₂ เพื่อเปรียบเทียบเวลารวมเท่านั้น ไม่ได้หมายความว่าทั้งสองสถานีอยู่ในสเปกแยกกัน</p>':''}<div class="spc-metrics">${metric('Sample size',String(s.n),`ขาดข้อมูล ${s.missing} / ${s.total}`)}${metric('Mean / CL',sec(s.mean),`Target ${sec(s.target)}`)}${metric('LSL',sec(s.lsl),'Setting ปัจจุบัน')}${metric('USL',sec(s.usl),'Setting ปัจจุบัน')}${metric('σ within',sec(s.sigma),`MR̄ ${fmt(s.mrBar)} s · ${s.rangeCount} คู่`)}${metric('s overall',sec(s.sd),'Sample SD (n−1)')}${metric('Cp / Cpk',`${fmt(s.cp)} / ${fmt(s.cpk)}`,'Within variation')}${metric('Pp / Ppk',`${fmt(s.pp)} / ${fmt(s.ppk)}`,'Overall variation')}</div><div class="spc-limit-strip"><span>LCL <b>${fmt(s.lcl)}</b></span><span>UCL <b>${fmt(s.ucl)}</b></span><span>UCL MR <b>${fmt(s.uclMr)}</b></span><span>ต่ำกว่า LSL <b>${s.specValid?s.low:'—'}</b></span><span>สูงกว่า USL <b>${s.specValid?s.high:'—'}</b></span><span>หลุด I / MR <b>${s.outOfControlCount??'—'} / ${s.mrOutOfControlCount??'—'}</b></span></div>${s.preliminary&&s.n>=2?`<p class="spc-explain">ข้อมูลน้อย: ใช้ดูแนวโน้มเบื้องต้น (${s.n} ชิ้น / ${s.rangeCount} MR) ควรเก็บข้อมูลเพิ่มก่อนสรุปความสามารถกระบวนการ</p>`:''}<div class="spc-charts">${chart('01 / INDIVIDUALS','I-Chart','Actual / Spec / Control',lineChart(s),true)}${chart('02 / MOVING RANGE','MR-Chart','ความแปรปรวนระหว่างชิ้น',lineChart(s,true),true)}${chart('03 / DISTRIBUTION','Histogram','จำนวนชิ้น / วินาที',histogram(s))}${chart('04 / CAPABILITY','Cp · Cpk · Pp · Ppk','ดัชนีความสามารถ',capabilityChart(s))}</div><details class="spc-table"><summary>ตารางตรวจสอบรายชิ้น <span>${out==null?'ยังไม่ทราบสเปก':`หลุดสเปก ${out} ชิ้น`} ↘</span></summary>${table(s)}</details></section>`;}
export function renderManagerQC(parts,settings){
 lastArgs=[parts,settings];if(!$('spcPanels')||!$('page-manager-qc')?.classList.contains('active')||document.hidden)return;
 const signature=JSON.stringify([active,range,...[1,2].flatMap(i=>[settings[`lslS${i}`],settings[`uslS${i}`],settings[`stdS${i}`]]),parts.map(p=>[p.id,p.t1,p.t2,p.completedAtIso])]);if(signature===lastKey)return;lastKey=signature;
 const sorted=sortProduction(parts),selected=range==='all'?sorted:sorted.slice(-Number(range));
 const opened=new Set([...$('spcPanels').querySelectorAll('.spc-table[open]')].map(el=>el.closest('[data-spc-panel]').dataset.spcPanel));
 const a=stationSpc(selected,settings,1),b=stationSpc(selected,settings,2);$('spcOverview').innerHTML=overview(a,1)+overview(b,2);
 $('spcRangeNote').textContent=`ช่วงวิเคราะห์ ${selected.length} / ${sorted.length} ชิ้น · เรียงตามเลขชิ้นงาน · ไม่เติม 0 เมื่อข้อมูลหาย · USL/LSL ใช้ค่าที่บันทึกใน Setting ล่าสุด (ไม่ได้ใช้สเปกย้อนหลัง)`;
 const panels=active==='BOTH'?[[a,1],[b,2]]:active==='S1'?[[a,1]]:active==='S2'?[[b,2]]:[[stationSpc(selected,settings,0),0]];
 $('spcPanels').innerHTML=panels.map(([s,i])=>panel(s,i)).join('');for(const el of $('spcPanels').querySelectorAll('.spc-table'))el.open=opened.has(el.closest('[data-spc-panel]').dataset.spcPanel);
}
