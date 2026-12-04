import { getPartScoreS1, getPartScoreS2, formatBadge } from "../qc/qc.js";
import { calculatePerformance } from "../core/loss-metrics.js";
import { stationDetails, filterStationRows } from "./station-detail-metrics.js";
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const sec=v=>v==null||!Number.isFinite(v)?"—":v.toFixed(2)+" วิ";
const pct=v=>v==null||!Number.isFinite(v)?"—":(v*100).toFixed(1)+"%";
let lastModalTableKey="", modalTrigger=null;

let activeModalStation = null;
let latestContext = {
  partsList: [],
  settings: { stdS1: 10, stdS2: 12 },
  metrics: {
    availability: 0,
    perfS1: 0,
    perfS2: 0,
    perfTotal: 0,
    qualityS1: 1,
    qualityS2: 1,
    qualityTotal: 1,
    oeeS1: 0,
    oeeS2: 0,
    oeeTotal: 0
  }
};

function getThemeColors() {
  const styles = getComputedStyle(document.documentElement);
  return {
    grid: styles.getPropertyValue("--chart-grid").trim() || "#334155",
    text: styles.getPropertyValue("--chart-text").trim() || "#94a3b8",
    label: styles.getPropertyValue("--chart-label").trim() || "#f8fafc"
  };
}

function setupCanvas(canvasId) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return null;
  const rect = canvas.parentElement.getBoundingClientRect();
  const width = Math.max(rect.width || 320, 240);
  const height = Math.max(rect.height || 220, 180);
  const dpr = window.devicePixelRatio || 1;

  canvas.width = width * dpr;
  canvas.height = height * dpr;
  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, width, height);
  return { ctx, width, height };
}

function drawCompareBarChart(metrics) {
  const setup = setupCanvas("oeeCompareChart");
  if (!setup) return;
  const { ctx, width, height } = setup;
  const colors = getThemeColors();

  const pad = { top: 22, right: 14, bottom: 32, left: 38 };
  const chartW = width - pad.left - pad.right;
  const chartH = height - pad.top - pad.bottom;

  ctx.strokeStyle = colors.grid;
  ctx.fillStyle = colors.text;
  ctx.font = "11px sans-serif";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";

  for (let i = 0; i <= 4; i++) {
    const val = i * 25;
    const y = pad.top + chartH - (val / 100) * chartH;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + chartW, y);
    ctx.stroke();
    ctx.fillText(`${val}%`, pad.left - 6, y);
  }

  const groups = ["Availability", "Performance", "Quality", "OEE รวม"];
  const series = [
    {
      color: "#22c55e",
      values: [
        metrics.availability * 100,
        metrics.perfTotal * 100,
        metrics.qualityTotal * 100,
        metrics.oeeTotal * 100
      ]
    },
    {
      color: "#0ea5e9",
      values: [
        metrics.availability * 100,
        metrics.perfS1 * 100,
        metrics.qualityS1 * 100,
        metrics.oeeS1 * 100
      ]
    },
    {
      color: "#f59e0b",
      values: [
        metrics.availability * 100,
        metrics.perfS2 * 100,
        metrics.qualityS2 * 100,
        metrics.oeeS2 * 100
      ]
    }
  ];

  const groupWidth = chartW / groups.length;
  const barWidth = Math.min(20, (groupWidth - 18) / 3);

  groups.forEach((label, gIdx) => {
    const groupCenter = pad.left + groupWidth * gIdx + groupWidth / 2;

    ctx.fillStyle = colors.label;
    ctx.font = "600 11px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText(label, groupCenter, pad.top + chartH + 10);

    series.forEach((s, sIdx) => {
      const val = Math.max(0, Math.min(100, s.values[gIdx] || 0));
      const barH = (val / 100) * chartH;
      const x = groupCenter - (barWidth * 1.5 + 3) + sIdx * (barWidth + 3);
      const y = pad.top + chartH - barH;

      ctx.fillStyle = s.color;
      ctx.fillRect(x, y, barWidth, barH);

      if (val > 0) {
        ctx.fillStyle = colors.label;
        ctx.font = "600 10px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "bottom";
        ctx.fillText(`${val.toFixed(0)}%`, x + barWidth / 2, y - 2);
      }
    });
  });
}

function drawTrendLineChart(partsList, settings, metrics) {
  const setup = setupCanvas("oeeTrendChart");
  if (!setup) return;
  const { ctx, width, height } = setup;
  const colors = getThemeColors();

  const pad = { top: 22, right: 18, bottom: 32, left: 38 };
  const chartW = width - pad.left - pad.right;
  const chartH = height - pad.top - pad.bottom;

  ctx.strokeStyle = colors.grid;
  ctx.fillStyle = colors.text;
  ctx.font = "11px sans-serif";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";

  for (let i = 0; i <= 4; i++) {
    const val = i * 25;
    const y = pad.top + chartH - (val / 100) * chartH;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + chartW, y);
    ctx.stroke();
    ctx.fillText(`${val}%`, pad.left - 6, y);
  }

  if (partsList.length === 0) {
    ctx.fillStyle = colors.text;
    ctx.font = "13px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("ยังไม่มีข้อมูลชิ้นงาน (กดจำลองเซ็นเซอร์ 1 ➔ 2 ➔ 3)", pad.left + chartW / 2, pad.top + chartH / 2);
    return;
  }

  const labels = [];
  const totalArr = [];
  const s1Arr = [];
  const s2Arr = [];

  let cumT1 = 0;
  let cumT2 = 0;
  let cumQS1 = 0;
  let cumQS2 = 0;

  partsList.forEach((p, idx) => {
    const n = idx + 1;
    cumT1 += Number(p.t1 || 0);
    cumT2 += Number(p.t2 || 0);
    cumQS1 += getPartScoreS1(p);
    cumQS2 += getPartScoreS2(p);

    const { perfS1: p1, perfS2: p2, perfTotal: pTot } = calculatePerformance(cumT1, cumT2, n, settings, Number(p.manualMinorTotalAtCompletion) || 0);

    const q1Avg = cumQS1 / (n * 100);
    const q2Avg = cumQS2 / (n * 100);
    const qTotAvg = (q1Avg + q2Avg) / 2;

    const historicalA = typeof p.availabilityAtCompletion === "number" ? p.availabilityAtCompletion : metrics.availability;
    labels.push(p.id);
    totalArr.push(historicalA * pTot * qTotAvg * 100);
    s1Arr.push(historicalA * p1 * q1Avg * 100);
    s2Arr.push(historicalA * p2 * q2Avg * 100);
  });

  const stepX = labels.length > 1 ? chartW / (labels.length - 1) : 0;
  const getX = (idx) => (labels.length === 1 ? pad.left + chartW / 2 : pad.left + idx * stepX);
  const getY = (val) => pad.top + chartH - (Math.max(0, Math.min(100, val)) / 100) * chartH;

  ctx.fillStyle = colors.label;
  ctx.font = "11px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  labels.forEach((lbl, idx) => {
    if (labels.length <= 10 || idx % Math.ceil(labels.length / 8) === 0 || idx === labels.length - 1) {
      ctx.fillText(lbl, getX(idx), pad.top + chartH + 10);
    }
  });

  const drawSeries = (arr, color, lineWidth) => {
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = lineWidth;

    if (arr.length > 1) {
      ctx.beginPath();
      arr.forEach((v, idx) => {
        const x = getX(idx);
        const y = getY(v);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }

    arr.forEach((v, idx) => {
      const x = getX(idx);
      const y = getY(v);
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
    });
  };

  drawSeries(s1Arr, "#0ea5e9", 2);
  drawSeries(s2Arr, "#f59e0b", 2);
  drawSeries(totalArr, "#22c55e", 3);
}

function drawStationModalChart(rows, stdTime) {
  const shown=rows.filter(r=>r.actual!=null).slice(-20);
  const setup = setupCanvas("stationDetailChart");
  if (!setup) return;
  const { ctx, width, height } = setup;
  const colors = getThemeColors();

  const pad = { top: 20, right: 18, bottom: 30, left: 40 };
  const chartW = width - pad.left - pad.right;
  const chartH = height - pad.top - pad.bottom;

  const times = shown.map(r => r.actual);
  const maxVal = Math.max(Number(stdTime || 0) * 1.4, ...times, 10);

  ctx.strokeStyle = colors.grid;
  ctx.fillStyle = colors.text;
  ctx.font = "11px sans-serif";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";

  for (let i = 0; i <= 4; i++) {
    const val = (maxVal / 4) * i;
    const y = pad.top + chartH - (val / maxVal) * chartH;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + chartW, y);
    ctx.stroke();
    ctx.fillText(`${val.toFixed(0)}s`, pad.left - 6, y);
  }

  const stdY = pad.top + chartH - (stdTime / maxVal) * chartH;
  ctx.save();
  ctx.strokeStyle = "#ef4444";
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.moveTo(pad.left, stdY);
  ctx.lineTo(pad.left + chartW, stdY);
  ctx.stroke();
  ctx.restore();

  if (shown.length === 0) {
    ctx.fillStyle = colors.text;
    ctx.font = "13px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("ยังไม่มีข้อมูลชิ้นงานในสถานีนี้", pad.left + chartW / 2, pad.top + chartH / 2);
    return;
  }

  const slotW = chartW / shown.length;
  const barW = Math.min(34, slotW * 0.6);

  shown.forEach((r, idx) => {
    const t = times[idx];
    const barH = (t / maxVal) * chartH;
    const x = pad.left + slotW * idx + (slotW - barW) / 2;
    const y = pad.top + chartH - barH;

    ctx.fillStyle = r.speed==null ? "#94a3b8" : r.speed>0 ? "#f59e0b" : "#0ea5e9";
    ctx.fillRect(x, y, barW, barH);

    ctx.fillStyle = colors.label;
    ctx.font = "600 10px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    if (slotW >= 28) ctx.fillText(`${t.toFixed(1)}s`, x + barW / 2, y - 2);

    ctx.fillStyle = colors.label;
    ctx.textBaseline = "top";
    if(idx % Math.max(1,Math.ceil(42/slotW))===0) ctx.fillText(r.p.id, x + barW / 2, pad.top + chartH + 8);
  });
}

export function initChartsAndModal() {
  const modal=document.getElementById("stationDetailModal"),btnClose=document.getElementById("btnCloseModal");
  const filter=document.getElementById("v81DetailFilter");
  function open(station,trigger){activeModalStation=station;modalTrigger=trigger;lastModalTableKey="";filter.value="all";modal.classList.add("open");modal.scrollTop=0;btnClose.focus();requestAnimationFrame(renderStationModal);}
  function close(){if(activeModalStation===null)return;modal.classList.remove("open");activeModalStation=null;modalTrigger?.focus();modalTrigger=null;}
  document.getElementById("btnDetailS1")?.addEventListener("click",e=>open(1,e.currentTarget));
  document.getElementById("btnDetailS2")?.addEventListener("click",e=>open(2,e.currentTarget));
  btnClose?.addEventListener("click",close);
  modal?.addEventListener("click",e=>{if(e.target===modal)close();});
  filter?.addEventListener("change",renderStationModal);
  document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!document.getElementById("resetGuardDialog")?.open)close();});
  document.addEventListener("oee-role-change",close);
  window.addEventListener("resize",()=>{drawCompareBarChart(latestContext.metrics);drawTrendLineChart(latestContext.partsList,latestContext.settings,latestContext.metrics);if(activeModalStation!==null)renderStationModal();});
}

export function updateDashboardCharts(partsList, settings, metrics) {
  latestContext = { partsList, settings, metrics };

  drawCompareBarChart(metrics);
  drawTrendLineChart(partsList, settings, metrics);

  if (activeModalStation !== null) {
    renderStationModal();
  }
}

function renderStationModal() {
  if(!activeModalStation)return;
  const station=activeModalStation,isS1=station===1,{partsList,settings,metrics}=latestContext;
  const d=stationDetails(partsList,settings,metrics,station);
  const $=id=>document.getElementById(id),txt=(id,v)=>{const el=$(id);if(el&&el.textContent!==String(v))el.textContent=v;};
  const vals={modalStationTitle:`รายละเอียด Station ${station}`,modalStationSubtitle:`มาตรฐานปัจจุบัน ${sec(d.std)} / ชิ้น · ข้อมูลจากรอบการผลิตปัจจุบัน`,modalChartTitle:`Cycle time / Station ${station}`,
    modalOeeVal:pct(isS1?metrics.oeeS1:metrics.oeeS2),modalPerfVal:pct(isS1?metrics.perfS1:metrics.perfS2),v81DetailA:pct(metrics.availability),v81DetailQ:pct(isS1?metrics.qualityS1:metrics.qualityS2),modalAvgTime:sec(d.avg),modalMinMaxTime:d.min==null?"—":`${d.min.toFixed(1)} / ${d.max.toFixed(1)} วิ`,
    v81DetailParts:`${partsList.length} ชิ้น`,v81DetailSpeed:sec(d.loss),v81DetailTotal:sec(d.knownTimes?d.total:null),v81DetailSpeedCount:`${d.speedCount} / ${d.speedKnown} ชิ้นที่มีข้อมูล`,v81DetailSpeedLimit:d.std!=null&&d.allowance!=null?`> ${(d.std+d.allowance).toFixed(2)} วิ`:"—",v81DetailMinor:sec(d.minorShare),v81DetailCoverage:`Speed Loss มีข้อมูล ${d.speedKnown}/${partsList.length} ชิ้น · Minor Stop จัดสรรตามสัดส่วนเวลามาตรฐานทั้งสาย ไม่ใช่เวลาหยุดที่วัดแยกเครื่อง`,
    v81DetailQcAvg:d.qcAvg==null?"—":d.qcAvg.toFixed(1)+"%",v81DetailPass:d.counts.pass,v81DetailFail:d.counts.fail,v81DetailPending:d.counts.pending,v81DetailQcLimit:d.threshold+"%",v81DetailSpec:d.specValid?`${d.lsl.toFixed(2)} / ${d.usl.toFixed(2)} วิ`:"—",v81DetailSpecOut:d.specKnown?`${d.specOut} / ${d.specKnown} ชิ้น`:"—",v81DetailCpk:d.cpk==null?"—":d.cpk.toFixed(2)};
  for(const [id,v] of Object.entries(vals))txt(id,v);
  drawStationModalChart(d.rows,d.std);
  const shown=filterStationRows(d.rows,$("v81DetailFilter").value).slice().reverse();
  txt("v81DetailShown",`${shown.length} / ${d.rows.length} ชิ้น`);
  const sig=JSON.stringify([station,shown.map(r=>[r.p.id,r.p.createdAt,r.actual,r.standard,r.a,r.perf,r.q,r.oee,r.speed,r.allocated,r.spec,r.status,r.approxA,r.approxP,isS1?r.p.noteS1:r.p.noteS2])]);
  if(sig===lastModalTableKey)return;lastModalTableKey=sig;
  $("modalPartsTableBody").innerHTML=shown.length?shown.map(r=>{
    const qNote=r.status==='pending'?"ยังไม่ได้ยืนยันผล":(isS1?r.p.noteS1:r.p.noteS2)||"—";
    const qcStatus=({pending:"รอตรวจ",pass:"ผ่าน",fail:"ไม่ผ่าน"})[r.status];
    const spec=({in:"ในสเปก",out:"หลุดสเปก",unknown:"—"})[r.spec];
    return `<tr><td><strong>${esc(r.p.id)}</strong></td><td>${esc(r.p.createdAt||"—")}</td><td><strong>${sec(r.actual)}</strong><small style="color:var(--text-muted)"> (เป้า ${sec(r.standard)})</small></td><td>${pct(r.a)}${r.approxA?"*":""}</td><td>${pct(r.perf)}${r.approxP&&r.perf!=null?"*":""}</td><td>${r.q==null?"—":formatBadge(r.q)}</td><td>${pct(r.oee)}${r.oee!=null&&(r.approxA||r.approxP)?"*":""}</td><td>${sec(r.speed)}</td><td>${sec(r.allocated)}</td><td><span class="${r.spec==='out'?"text-red":""}">${spec}</span></td><td><span class="v8-status ${r.status}">${qcStatus}</span></td><td>${esc(qNote)}</td></tr>`;
  }).join(""):'<tr><td colspan="12" class="empty-cell">ไม่มีข้อมูลตามตัวกรอง</td></tr>';
}
