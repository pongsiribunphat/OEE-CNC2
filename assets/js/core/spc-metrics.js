// SPC on recorded station cycle times (seconds), not image QC scores.
// All functions are pure and use the current saved specification.
export const D2=1.128, D4=3.267, MIN_CAPABILITY_SAMPLE=20;
export const finiteNumber=v=>v==null||typeof v==='boolean'||(typeof v==='string'&&!v.trim())||!Number.isFinite(Number(v))?null:Number(v);
export const duration=v=>{const n=finiteNumber(v);return n!=null&&n>=0?n:null;};
const average=a=>a.length?a.reduce((s,v)=>s+v,0)/a.length:null;
const partNo=p=>{const m=/^P(\d+)$/i.exec(String(p?.id??''));return m?Number(m[1]):null;};
export function sortProduction(parts){return [...parts].sort((a,b)=>{const x=partNo(a),y=partNo(b);if(x!=null&&y!=null&&x!==y)return x-y;const ta=Date.parse(a.completedAtIso||''),tb=Date.parse(b.completedAtIso||'');if(Number.isFinite(ta)&&Number.isFinite(tb)&&ta!==tb)return ta-tb;return String(a.id??'').localeCompare(String(b.id??''),undefined,{numeric:true});});}
function validSpec(lsl,usl){return lsl!=null&&usl!=null&&lsl>=0&&usl>lsl;}
export function stationSpec(settings,station){
 const one=i=>({lsl:duration(settings[`lslS${i}`]),usl:duration(settings[`uslS${i}`]),target:duration(settings[`stdS${i}`])});
 const a=one(1),b=one(2);
 if(station===1||station===2){const x=station===1?a:b;return {...x,valid:validSpec(x.lsl,x.usl)};}
 const sum=(x,y)=>x==null||y==null?null:x+y;
 const valid=validSpec(a.lsl,a.usl)&&validSpec(b.lsl,b.usl);
 return {lsl:valid?sum(a.lsl,b.lsl):null,usl:valid?sum(a.usl,b.usl):null,target:sum(a.target,b.target),valid};
}
export function stationValues(parts,station){return sortProduction(parts).map(p=>{const a=duration(p.t1),b=duration(p.t2),value=station===1?a:station===2?b:a!=null&&b!=null?a+b:null;return {id:String(p.id??'—'),part:p,value,seq:partNo(p)};});}
export function spcStats(rows,lslInput,uslInput){
 const lsl=duration(lslInput),usl=duration(uslInput),specValid=validSpec(lsl,usl);
 const values=rows.map(r=>duration(r.value)),valid=values.filter(v=>v!=null),n=valid.length,mean=average(valid);
 // Never bridge a missing reading or a missing sequential piece ID.
 const ranges=values.map((v,i)=>{const prev=values[i-1],a=rows[i-1]?.seq,b=rows[i]?.seq;return i&&v!=null&&prev!=null&&(a==null||b==null||b===a+1)?Math.abs(v-prev):null;});
 const validRanges=ranges.filter(v=>v!=null),mrBar=average(validRanges),sigma=mrBar==null?null:mrBar/D2;
 const sd=n>=2?Math.sqrt(valid.reduce((s,v)=>s+(v-mean)**2,0)/(n-1)):null;
 const ucl=sigma!=null&&sigma>0?mean+3*sigma:null,lcl=ucl!=null?mean-3*sigma:null;
 const uclMr=mrBar!=null&&mrBar>0?D4*mrBar:null,lclMr=uclMr!=null?0:null;
 const indices=s=>specValid&&s!=null&&s>0&&mean!=null?{p:(usl-lsl)/(6*s),pu:(usl-mean)/(3*s),pl:(mean-lsl)/(3*s)}:{p:null,pu:null,pl:null};
 const c=indices(sigma),p=indices(sd),minIndex=x=>x.p==null?null:Math.min(x.pu,x.pl);
 const observations=rows.map((r,i)=>{const v=values[i],mr=ranges[i];return {...r,value:v,mr,spec:v==null||!specValid?null:v<lsl?'low':v>usl?'high':'in',iOut:v==null||ucl==null?null:v<lcl||v>ucl,mrOut:mr==null||uclMr==null?null:mr>uclMr};});
 const low=observations.filter(r=>r.spec==='low').length,high=observations.filter(r=>r.spec==='high').length,inSpec=observations.filter(r=>r.spec==='in').length;
 const iOut=ucl==null?null:observations.filter(r=>r.iOut).length,mrOut=uclMr==null?null:observations.filter(r=>r.mrOut).length;
 return {n,total:rows.length,missing:rows.length-n,rangeCount:validRanges.length,lsl,usl,specValid,mean,mrBar,sigma,sd,ucl,lcl,uclMr,lclMr,cp:c.p,cpu:c.pu,cpl:c.pl,cpk:minIndex(c),pp:p.p,ppu:p.pu,ppl:p.pl,ppk:minIndex(p),low,high,inSpec,outOfSpecCount:specValid?low+high:null,outOfControlCount:iOut,mrOutOfControlCount:mrOut,observations,preliminary:n<MIN_CAPABILITY_SAMPLE||validRanges.length<MIN_CAPABILITY_SAMPLE-1};
}
export function stationSpc(parts,settings,station){const spec=stationSpec(settings,station);return {...spcStats(stationValues(parts,station),spec.lsl,spec.usl),target:spec.target};}
