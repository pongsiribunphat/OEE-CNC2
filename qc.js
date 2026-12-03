import { inspectionState } from "./analytics-v8.js";
import { logEvent } from "./workspace-v8.js";
import { db, ref, update } from './firebase-config.js';
import { inspect } from './vision-engine.js';

const $=id=>document.getElementById(id);
const MAX_SIDE=900;
let cachedPartsMap={}, currentImageBase64='', currentFrame=null, currentResult=null;
let activePartId='', imageVersion=0, busy=false, saving=false, points=[], lastOptions='';
let scoreSource='manual';
const percent=v=>Number.isFinite(Number(v))?Math.max(0,Math.min(100,Number(v))):0;
export function getPartScoreS1(p){return typeof p.qScoreS1==='number'?percent(p.qScoreS1):typeof p.qScore==='number'?percent(p.qScore):p.quality==='NG'?0:100;}
export function getPartScoreS2(p){return typeof p.qScoreS2==='number'?percent(p.qScoreS2):typeof p.qScore==='number'?percent(p.qScore):p.quality==='NG'?0:100;}
export function getPartScore(p){return (getPartScoreS1(p)+getPartScoreS2(p))/2;}
export function formatBadge(score){const q=percent(score),c=q===100?100:q>=75?75:q>=50?50:q>0?25:0;return `<span class="badge badge-${c}">${Number(q.toFixed(2))}%</span>`;}
function setBadge(n,v){const e=$('badgeSelectedS'+n);if(!e)return;const q=percent(v);e.className='badge badge-'+(q===100?100:q>=75?75:q>=50?50:q>0?25:0);e.textContent=v===''?'—':`${Number(q.toFixed(2))}%`;}
function scoreValue(n){const e=$('qcManualS'+n),v=e.value.trim(),num=Number(v);return v!==''&&Number.isFinite(num)&&num>=0&&num<=100?num:null;}
function refreshSave(){const a=scoreValue(1),b=scoreValue(2);$('btnSaveQC').disabled=busy||saving||!activePartId||!cachedPartsMap[activePartId]||!currentImageBase64||a===null||b===null||!$('visionConfirm').checked;}
function resetConfirm(){ $('visionConfirm').checked=false;refreshSave(); }
function setStatus(text,state=''){const e=$('visionStatus');e.textContent=text;e.dataset.state=state;}
function setScores(a,b,source='manual'){
  $('qcManualS1').value=a;$('qcManualS2').value=b;setBadge(1,a);setBadge(2,b);scoreSource=source;
  $('visionScoreSource').textContent=source==='vision'?'คะแนนจาก Computer Vision · ตรวจและแก้ไขได้':source==='existing'?'คะแนนที่เคยบันทึก · ตรวจสอบก่อนแก้ไข':'คะแนนที่พนักงานกำหนด · 0 ใช้ได้กรณีของเสียทั้งหมด';resetConfirm();
}
function showEvidence(data,label='รูปหลักฐานพร้อมใช้งาน'){
  currentImageBase64=data;$('qcImagePreview').src=data||'';$('qcImagePreviewWrap').style.display=data?'block':'none';$('qcUploadZone').style.display=data?'none':'flex';$('qcImageStatus').textContent=label;
  refreshSave();
}
function clearVision(){currentFrame=null;currentResult=null;points=[];$('visionAlign').hidden=true;$('visionTools').hidden=true;$('visionResult').hidden=true;}
function clearImage(){if(saving)return;imageVersion++;busy=false;clearVision();showEvidence('');$('qcImageInput').value='';$('qcCameraInput').value='';setScores('','','manual');setStatus('รอภาพชิ้นงาน (ทดลองวิเคราะห์ได้โดยไม่เลือกชิ้นงาน)');}
function loadPartIntoForm(id){
  if(saving)return;
  imageVersion++;busy=false;clearVision();activePartId=id||'';const p=cachedPartsMap[activePartId];
  $('qcPieceInfo').textContent=p?`ชิ้นงาน ${p.id} | Station 1: ${Number(p.t1||0).toFixed(2)} วิ | Station 2: ${Number(p.t2||0).toFixed(2)} วิ`:'เลือกชิ้นงานเพื่อบันทึก หรือทดลองตรวจภาพก่อน';
  $('qcCustomNote').value=p?.customNote||'';
  const old=p&&(p.qUpdatedAt||p.qImage||p.qImageUrl);
  setScores(old?getPartScoreS1(p):'',old?getPartScoreS2(p):'',old?'existing':'manual');
  showEvidence(p?.qImage||'',p?.qImage?'ภาพหลักฐานที่เคยบันทึก':'');
  $('qcCameraInput').value='';$('qcImageInput').value='';
  if(p?.qImage){setStatus('ภาพเดิมของชิ้นงาน · เลือกตรวจอัตโนมัติอีกครั้งได้');$('visionTools').hidden=false;}
  else setStatus('รอภาพชิ้นงาน');resetConfirm();
}
function loadImage(src){return new Promise((res,rej)=>{const img=new Image();img.onload=()=>res(img);img.onerror=()=>rej(Error('Invalid image'));img.src=src;});}
function frameFromImage(img){
  const s=Math.min(1,MAX_SIDE/Math.max(img.naturalWidth,img.naturalHeight));const c=document.createElement('canvas');c.width=Math.max(1,Math.round(img.naturalWidth*s));c.height=Math.max(1,Math.round(img.naturalHeight*s));const ctx=c.getContext('2d',{willReadFrequently:true});ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(img,0,0,c.width,c.height);return {frame:ctx.getImageData(0,0,c.width,c.height),evidence:c.toDataURL('image/jpeg',.88)};
}
async function importPhoto(file){
  if(!file||saving)return;if(file.type&&!file.type.startsWith('image/')){alert('กรุณาเลือกไฟล์ภาพ');return;}
  const token=++imageVersion;clearVision();busy=true;setScores('','','manual');showEvidence('');setStatus('กำลังเตรียมภาพและตรวจสอบ…');refreshSave();
  const url=URL.createObjectURL(file);
  try{const img=await loadImage(url);if(token!==imageVersion)return;const {frame,evidence}=frameFromImage(img);if(Math.min(frame.width,frame.height)<160)throw Error('ภาพเล็กเกินไป');currentFrame=frame;showEvidence(evidence,'รูปหลักฐานต้นฉบับ (บีบอัดแล้ว)');$('visionTools').hidden=false;await analyze(token);}
  catch(e){if(token===imageVersion){setStatus('ไม่สามารถอ่านภาพได้ กรุณาถ่ายหรือเลือกรูปใหม่','warn');}}
  finally{URL.revokeObjectURL(url);if(token===imageVersion){busy=false;refreshSave();}}
}
async function ensureFrame(token){if(currentFrame)return true;if(!currentImageBase64)return false;const img=await loadImage(currentImageBase64);if(token!==imageVersion)return false;currentFrame=frameFromImage(img).frame;return true;}
function showAlign(){if(!currentFrame)return;points=[];$('visionAlign').hidden=false;drawAlign();}
function drawAlign(){const c=$('visionAlignCanvas'),f=currentFrame;c.width=f.width;c.height=f.height;const ctx=c.getContext('2d');ctx.putImageData(new ImageData(f.data,f.width,f.height),0,0);const radius=Math.max(7,c.width*.011);ctx.lineWidth=radius*.27;ctx.strokeStyle='#38bdf8';ctx.fillStyle='#0c4a6e';ctx.font=`bold ${radius*1.6}px sans-serif`;points.forEach((p,i)=>{ctx.beginPath();ctx.arc(p.x,p.y,radius,0,2*Math.PI);ctx.fill();ctx.stroke();ctx.fillStyle='#fff';ctx.fillText(i+1,p.x+radius,p.y-radius);ctx.fillStyle='#0c4a6e';});$('btnAlignApply').disabled=points.length!==4||busy;}
function drawResult(result){const c=$('visionResultCanvas'),f=result.frame;c.width=f.width;c.height=f.height;const ctx=c.getContext('2d');ctx.putImageData(new ImageData(f.data,f.width,f.height),0,0);for(const s of result.stations)for(const d of s.defects){ctx.fillStyle=d.strength<.20?'rgba(235,45,59,.65)':'rgba(245,158,11,.43)';ctx.fillRect(d.x,d.y,8,8);}result.stations.forEach((s,i)=>{const n=i+1;$('visionAutoS'+n).textContent=s.score+'%';$('visionBarS'+n).style.width=s.score+'%';$('visionDetailS'+n).textContent=`รูปทรง ${(s.shape*100).toFixed(0)}% · ความสมบูรณ์สี ${(s.ink*100).toFixed(0)}% เทียบต้นแบบ`;});$('visionAverage').textContent=((result.stations[0].score+result.stations[1].score)/2).toFixed(1)+'%';$('visionResult').hidden=false;}
function useVision(){if(!currentResult||saving)return;setScores(currentResult.stations[0].score,currentResult.stations[1].score,'vision');}
async function analyze(token=imageVersion,manual=null){
  busy=true;currentResult=null;$('visionResult').hidden=true;setScores('','','manual');setStatus('กำลังตรวจรูปทรงและพื้นที่สี…');refreshSave();
  try{if(!await ensureFrame(token)||token!==imageVersion)return;
    // Yield a paint before running the local, bounded image calculation.
    await new Promise(r=>setTimeout(r,40));if(token!==imageVersion)return;
    const r=inspect(currentFrame,manual);if(token!==imageVersion)return;
    if(!r.ok){setStatus('ระบบไม่มั่นใจตำแหน่งกรอบหรือรูปทรง IE กรุณาเลือก 4 มุม ถ่ายใหม่ หรือกรอกคะแนนเอง','warn');showAlign();return;}
    currentResult=r;$('visionAlign').hidden=true;drawResult(r);useVision();setStatus(r.manual?'ตรวจจากมุมที่เลือกแล้ว · โปรดตรวจผลก่อนบันทึก':'พบกรอบชิ้นงานแล้ว · ตรวจผลและแก้คะแนนได้ก่อนบันทึก','ok');
  }catch(e){if(token===imageVersion){setStatus('จัดแนวภาพไม่สำเร็จ กรุณาเลือก 4 มุมใหม่หรือกรอกคะแนนเอง','warn');showAlign();}}
  finally{if(token===imageVersion){busy=false;if(!$('visionAlign').hidden&&currentFrame)drawAlign();refreshSave();}}
}
export function openEvidenceModal(id){const p=cachedPartsMap[id];if(!p?.qImage){alert('ชิ้นงานนี้ยังไม่มีรูปหลักฐาน');return;}$('qcModalTitle').textContent=`หลักฐานรูปภาพ: ชิ้นงาน ${p.id}`;$('qcModalCaption').textContent=`Station 1: ${getPartScoreS1(p)}% | Station 2: ${getPartScoreS2(p)}% | บันทึกเวลา: ${p.qUpdatedAt||p.createdAt||'-'}`;$('qcModalImg').src=p.qImage;$('qcImageModal').classList.add('open');}
async function save(){
  const id=activePartId,p=cachedPartsMap[id],a=scoreValue(1),b=scoreValue(2);if(!p||!currentImageBase64||a===null||b===null||busy||saving||!$('visionConfirm').checked)return;
  const image=currentImageBase64,customNote=$('qcCustomNote').value.trim(),auto=currentResult?.stations.map(s=>s.score),source=currentResult?(a===auto[0]&&b===auto[1]&&scoreSource==='vision'?'vision_confirmed':'vision_adjusted'):'manual';
  const same=image===p.qImage;
  const now=new Date(),note1=`คุณภาพ ${a}%`,note2=`คุณภาพ ${b}%`;
  const payload={qScoreS1:a,qScoreS2:b,qScore:(a+b)/2,noteS1:note1,noteS2:note2,note:`S1: ${a}% | S2: ${b}%${customNote?' ('+customNote+')':''}`,customNote,qImage:image,qImageUrl:same?p.qImageUrl||'':'',qUpdatedAt:now.toLocaleString('th-TH',{timeZone:'Asia/Bangkok',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}),qInspectionId:`${Date.now()}_${Math.random().toString(36).slice(2,8)}`,qInspectionMethod:source};
  payload.qVision=currentResult?{version:'V8-geometry-contrast-1',alignment:currentResult.manual?'manual_corners':'auto',s1:auto[0],s2:auto[1],shapeS1:Number(currentResult.stations[0].shape.toFixed(4)),shapeS2:Number(currentResult.stations[1].shape.toFixed(4)),inkS1:Number(currentResult.stations[0].ink.toFixed(4)),inkS2:Number(currentResult.stations[1].ink.toFixed(4))}:same?p.qVision||null:null;
  saving=true;$('qcPieceSelect').disabled=true;$('btnSaveQC').textContent='กำลังบันทึก…';refreshSave();
  try{await update(ref(db,`cnc_oee_project/parts/${id}`),payload);logEvent('qc',`บันทึก QC ${id}`,`ยืนยัน S1 ${a}% · S2 ${b}% · ${source==='manual'?'กรอกเอง':source==='vision_adjusted'?'ปรับคะแนน':'ยืนยันคะแนนจากภาพ'}`,'info',payload.qInspectionId,now.getTime());alert(`บันทึก ${id} สำเร็จ · S1 ${a}% | S2 ${b}%`);resetConfirm();}
  catch(e){alert('บันทึกไม่สำเร็จ: '+e.message);}
  finally{saving=false;$('qcPieceSelect').disabled=false;$('btnSaveQC').textContent='ยืนยันผลและบันทึกค่า Q + รูปหลักฐาน';refreshSave();}
}
export function initQC(){
  $('qcPieceSelect').addEventListener('change',e=>loadPartIntoForm(e.target.value));
  $('btnQcCamera').addEventListener('click',()=>{$('qcCameraInput').value='';$('qcCameraInput').click();});
  $('btnQcGallery').addEventListener('click',()=>{$('qcImageInput').value='';$('qcImageInput').click();});
  for(const id of ['qcCameraInput','qcImageInput'])$(id).addEventListener('change',e=>{if(e.target.files?.[0])importPhoto(e.target.files[0]);});
  $('btnClearQcImage').addEventListener('click',clearImage);
  $('btnVisionRetry').addEventListener('click',()=>{if(!busy&&!saving)analyze();});
  $('btnVisionAlign').addEventListener('click',async()=>{if(busy||saving)return;const token=imageVersion;try{if(await ensureFrame(token)&&token===imageVersion)showAlign();}catch(e){setStatus('ไม่สามารถอ่านภาพได้','warn');}});
  $('btnAlignReset').addEventListener('click',()=>{points=[];if(currentFrame)drawAlign();});
  $('visionAlignCanvas').addEventListener('click',e=>{if(!currentFrame||busy||points.length>=4)return;const c=e.currentTarget,r=c.getBoundingClientRect();points.push({x:Math.max(0,Math.min(c.width-1,(e.clientX-r.left)*c.width/r.width)),y:Math.max(0,Math.min(c.height-1,(e.clientY-r.top)*c.height/r.height))});drawAlign();});
  $('btnAlignApply').addEventListener('click',()=>{if(points.length===4&&!busy&&!saving)analyze(imageVersion,points.slice());});
  $('btnUseVision').addEventListener('click',useVision);
  for(const n of [1,2])$('qcManualS'+n).addEventListener('input',()=>{const v=scoreValue(n);setBadge(n,v===null?'':v);scoreSource='manual';$('visionScoreSource').textContent='คะแนนที่พนักงานปรับเอง · ตรวจสอบก่อนบันทึก';resetConfirm();});
  $('visionConfirm').addEventListener('change',refreshSave);$('btnSaveQC').addEventListener('click',save);
  const modal=$('qcImageModal');$('btnCloseQcModal').addEventListener('click',()=>modal.classList.remove('open'));modal.addEventListener('click',e=>{if(e.target===modal)modal.classList.remove('open');});
  $('v8OperatorFilter')?.addEventListener('change',()=>{lastOptions='';if(lastRenderArgs)renderQC(...lastRenderArgs);});
  refreshSave();
}
export function resetQCSelection(){lastOptions='';activePartId='';clearImage();$('qcCustomNote').value='';$('qcPieceInfo').textContent='เลือกชิ้นงานเพื่อบันทึก หรือทดลองตรวจภาพก่อน';}
const esc=s=>String(s??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
let lastRenderArgs=null;
export function renderQC(partsObj,partsList,qualityS1,qualityS2,qualityTotal,counts,threshold=90){
  lastRenderArgs=[partsObj,partsList,qualityS1,qualityS2,qualityTotal,counts,threshold];
  cachedPartsMap=partsObj||{};const checked=partsList.filter(p=>inspectionState(p,threshold).status!=='pending').length;
  const filter=$('v8OperatorFilter')?.value||'all';const visible=partsList.filter(p=>filter==='all'||inspectionState(p,threshold).status===filter);
  $('qcBigPercent').textContent=(qualityTotal*100).toFixed(1)+'%';$('qcTotalCount').textContent=checked;$('qcPendingCount').textContent=` · รอตรวจ ${partsList.length-checked} ชิ้น`;
  $('qcAvgS1').textContent=(qualityS1*100).toFixed(1)+'%';$('qcAvgS2').textContent=(qualityS2*100).toFixed(1)+'%';const inspected=partsList.map(p=>inspectionState(p,threshold)).filter(r=>r.status!=='pending');const grade=inspected.flatMap(r=>[r.a,r.b]);$('countQ100').textContent=grade.filter(v=>v===100).length;$('countQPartial').textContent=grade.filter(v=>v>0&&v<100).length;$('countQ0').textContent=grade.filter(v=>v===0).length;
  const select=$('qcPieceSelect'),sig=JSON.stringify([threshold,filter,partsList.map(p=>[p.id,p.t1,p.t2,getPartScoreS1(p),getPartScoreS2(p),Boolean(p.qImage),p.qUpdatedAt||'',p.qInspectionId||''])]);
  if(sig!==lastOptions){lastOptions=sig;
    select.replaceChildren(new Option(partsList.length?'-- เลือกชิ้นงาน --':'-- ยังไม่มีชิ้นงานที่ผลิตเสร็จ --',''));
    partsList.slice().reverse().forEach(p=>select.add(new Option(`${p.id} (${inspectionState(p,threshold).status==='pending'?'รอตรวจ':`S1 ${getPartScoreS1(p)}% | S2 ${getPartScoreS2(p)}%`})`,p.id)));
    if(activePartId&&cachedPartsMap[activePartId])select.value=activePartId;
    else if(!saving){if(activePartId)loadPartIntoForm('');if(!currentImageBase64&&!busy&&partsList.length){select.value=partsList.at(-1).id;loadPartIntoForm(select.value);}}
    const tbody=$('qcPartsTableBody');tbody.innerHTML=visible.length?visible.slice().reverse().map(p=>{const status=inspectionState(p,threshold).status;return `<tr class="clickable-row" data-select-part="${esc(p.id)}"><td><strong>${esc(p.id)}</strong></td><td>${Number(p.t1||0).toFixed(1)}s / ${Number(p.t2||0).toFixed(1)}s</td><td>${status==='pending'?'—':formatBadge(getPartScoreS1(p))}</td><td>${status==='pending'?'—':formatBadge(getPartScoreS2(p))}</td><td><span class="v8-status ${status}">${({pending:'รอตรวจ',pass:'ผ่าน',fail:'ไม่ผ่าน'})[status]}</span></td><td>${p.qImage?`<button type="button" class="btn-evidence-thumb" data-view-img="${esc(p.id)}"><img src="${esc(p.qImage)}" alt="${esc(p.id)}"><span>ดูรูป</span></button>`:'<span class="no-evidence-tag">ยังไม่แนบรูป</span>'}</td></tr>`;}).join(''):'<tr><td colspan="6" class="empty-cell">ไม่มีชิ้นงานในสถานะนี้</td></tr>';
    tbody.querySelectorAll('[data-select-part]').forEach(row=>row.addEventListener('click',e=>{if(saving||e.target.closest('[data-view-img]'))return;select.value=row.dataset.selectPart;loadPartIntoForm(select.value);}));tbody.querySelectorAll('[data-view-img]').forEach(b=>b.addEventListener('click',e=>{e.stopPropagation();openEvidenceModal(b.dataset.viewImg);}));
  }refreshSave();
}
