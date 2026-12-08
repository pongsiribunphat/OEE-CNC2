// Read-only diagnostics. Never changes a production ledger or sends commands.
const LIMIT=180, KEEP=8;
export function createFaultLog(root,{storage,now=()=>Date.now()}={}){
 const key=`${root}_fault_reports_v405`;
 let reports=[], frames=[], durable=true;
 function store(){try{if(!storage)throw Error('No storage');storage.setItem(key,JSON.stringify(reports));durable=true;}catch{durable=false;}}
 try{if(!storage)throw Error('No storage');const raw=JSON.parse(storage.getItem(key)||'[]');if(Array.isArray(raw))reports=raw.filter(x=>x&&typeof x==='object'&&typeof x.reason==='string').slice(0,KEEP);}catch{durable=false;}
 function push(line){const value=String(line||'');if(!value)return;const frame=/^(F40,|READY,F40$|READY,V34$)/.test(value)?value.slice(0,180):`[non-F40 line, ${value.length} chars]`;frames.push({at:now(),frame});if(frames.length>LIMIT)frames.splice(0,frames.length-LIMIT);}
 function capture({owner='',ledger={},clock=null,lastRx=0,connected=false,source='local'}={}){
  if(ledger.mode!=='FAULT'&&!ledger.sensorWarning)return null;
  const severity=ledger.mode==='FAULT'?'FAULT':'SENSOR_WARNING';
  const part=p=>p?{id:p.id,phase:p.phase,t1Ms:p.t1,t2Ms:p.t2,minorMs:p.minor}:null;
  const at=now(), report={schema:'OEE3-flow-fault-v1',at,atIso:new Date(at).toISOString(),root,owner,source,severity,warningSeq:ledger.sensorWarningSeq||0,reason:String(severity==='FAULT'?ledger.fault||ledger.notice||'Unknown fault':ledger.sensorWarning).slice(0,1000),firebaseConnected:!!connected,clock:clock?{raw:clock.raw,seq:clock.seq,t:clock.t,mask:clock.mask}:null,lastRxAgeMs:lastRx?Math.max(0,at-lastRx):null,ledger:{mode:ledger.mode,mask:ledger.mask,sensorWarningScope:ledger.sensorWarningScope||'',seen2:!!ledger.seen2,seen3:!!ledger.seen3,ignoreS1Release:!!ledger.ignoreS1Release,ignoreS2Release:!!ledger.ignoreS2Release,s1:part(ledger.s1),s2:part(ledger.s2),next:ledger.next,runMs:ledger.runMs,minorMs:ledger.minorMs},frames:source==='local'?frames.map(f=>({...f})):[]};
  // A read-only viewer may revisit the same already archived remote fault.
  const signature=r=>r.severity==='SENSOR_WARNING'?JSON.stringify([r.owner,r.severity,r.warningSeq,r.reason]):JSON.stringify([r.owner,r.reason,r.ledger]);
  if(source==='remote'&&reports.some(r=>signature(r)===signature(report)))return reports.find(r=>signature(r)===signature(report));
  reports=[report,...reports].slice(0,KEEP);store();return report;
 }
 return {push,capture,trace:()=>frames.map(f=>({...f})),resetTrace(){frames=[];},latest:()=>reports[0]||null,all:()=>reports.slice(),durable:()=>durable};
}
