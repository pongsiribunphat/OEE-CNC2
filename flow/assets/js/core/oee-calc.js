import { createFlowController, flowPerformance } from "./flow-controller.js?v=4.0.13";
import { rollbackCandidate, rollbackRoot, completionRoot, stationChoices, resumeStationRoot } from "./cycle-rollback.js?v=3.4";
import { parseBoardSnapshot, parseBoardDone, boardPatch, activeSensor, nextPieceNumber, partKey, recoveryStale, RECOVERY_HEARTBEAT_MS } from "./cycle-recovery.js?v=3.4";
import { createResetGuard } from "../ui/reset-guard.js";
import { initWorkspace, renderWorkspace, logEvent } from "../ui/workspace-v8.js?v=4.0.9";
import { inspectionState } from "./analytics-v8.js?v=4.0.9";
import { buildSheetDetails } from "../ui/sheet-export.js?v=3.8";
import { FLOW_ROOT,  db, ref, set, update, onValue, runTransaction } from "./firebase-config.js";
import {
  initQC,
  renderQC,
  getPartScoreS1,
  getPartScoreS2,
  formatBadge,
  resetQCSelection,
  openEvidenceModal
} from "../qc/qc.js";
import { initChartsAndModal, updateDashboardCharts } from "../ui/charts-detail.js?v=4.0.10";
import { initManagerQC, renderManagerQC } from "../qc/manager-qc.js?v=3.8";
import { idleStatus, speedLoss, calculatePerformance, summarizeSpeedLoss, activeMinorStopSeconds, totalMinorStopSeconds, minorStopPatch, resumePatch, recordedStationSeconds, calculateAvailability, machineTickPatch, stationElapsedMs } from "./loss-metrics.js";

const rootRef = ref(db, `${FLOW_ROOT}`);
// Load the root for atomic rollback/completion. No root data is sent elsewhere.
let ledgerReady=false,sheetRoot=null,onSheetRootChanged=()=>{};
onValue(rootRef, snap=>{ledgerReady=true;sheetRoot=snap.val();onSheetRootChanged();}, err=>{ledgerReady=false;sheetRoot=null;console.error("Production ledger:",err);});
function ledgerTransaction(fn){if(!ledgerReady)throw new Error("Firebase: กรุณารอโหลดข้อมูลหลัก หรือตรวจสิทธิ์อ่าน/เขียน cnc_oee_flow_v40");return runTransaction(rootRef,fn,{applyLocally:false});}

// =========================================================
// ตัวแปรสถานะหลักของระบบ OEE (ซิงค์ข้ามทุกหน้าจอผ่าน Firebase)
// =========================================================
let state = {
  settings: {
    stdS1: 10,
    lslS1: 8,
    uslS1: 12,
    stdS2: 12,
    lslS2: 10,
    uslS2: 14,
    speedLossThreshold: 2,
    qcPassThreshold: 90,
    setupThreshold: 15,
    breakdownThreshold: 30,
    managerPin: "1234",
    googleSheetUrl: ""
  },
  machine: {
    status: "PAUSED",
    manualStop: false,
    hasStarted: false,
    runSeconds: 0,
    manualMinorSeconds: 0,
    manualMinorCount: 0,
    pendingMinorStopSec: 0,
    manualMinorStartedAt: null,
    manualMinorReason: "",
    manualMinorCycleSec: 0,
    minorAffectedS1: false,
    minorAffectedS2: false,
    setupSeconds: 0,
    breakdownSeconds: 0,
    idleSeconds: 0,
    setupCount: 0,
    breakdownCount: 0,
    normalPartsCount: 0,
    expectedSensor: 1,
    cyclePhase: "IDLE",
    s1AccumulatedMs: 0,
    s1StartTs: null,
    s2AccumulatedMs: 0,
    s2StartTs: null,
    recordedT1: 0,
    lastRecordedT2: 0,
    twinEvent: "RESET",
    twinEventId: "",
    lastTickTs: 0
  },
  parts: {}
};

let expectedSensor = 1;
let s1AccumulatedMs = 0;
let s1SegmentStart = null;
let s2AccumulatedMs = 0;
let s2SegmentStart = null;
let recordedT1 = 0;
let currentCycleInterrupted = false;

let cycleRunSec = 0;
let cycleSetupSec = 0;
let cycleBreakdownSec = 0;

let serialPort = null;
let serialWriter = null;
// V3.4: exactly one USB-connected Manager tab sends physical sensor-timer commands.
const recoveryOwner = `usb_${Date.now()}_${Math.random().toString(36).slice(2)}`;
let boardClaimed = false, boardConnecting = false, boardInfo = null, boardPortReader = null, boardPortWriter = null, boardPersistedMachine = null;
const queuedBoardDone=new Set();
let boardQueue = Promise.resolve(), boardLastWrite = 0, boardLastRevision = -1;
let boardHandshake = null, boardHandshakeReject = null, boardSeq = 0, pendingMinorReason = "ไม่ระบุ";
const boardAcks = new Map();
const usbOwner = () => boardClaimed && !!serialWriter && state.machine.recoveryOwner === recoveryOwner;
const usbLocked = () => !!state.machine.recoveryUsb || boardConnecting || boardClaimed;
const canUsbCommand = () => usbOwner() && isFirebaseConnected && !recoveryStale(state.machine) && !!window.OEE_UI?.isManager;
const monitorNow = () => Number(state.machine.flowHeartbeat||Date.now());


const dirtySettings = new Set();
let isInitialMachineLoad = true;
let lastHandledTwinEventId = "";
let lastSyncedTickTs = 0;
let machineCommandPending = false;

function makeTwinEventId() {
  return `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function setText(id, text) {
  const el = document.getElementById(id);
  if (el && el.textContent !== String(text)) el.textContent = text;
}

async function sendToArduino(cmd) {
  if (!serialWriter || boardClaimed || boardConnecting) return;
  try {
    await serialWriter.write(`${cmd}\n`);
  } catch (err) {
    console.warn("Send to Arduino failed:", err);
  }
}

try {
  initQC();
} catch (err) {
  console.error("initQC error:", err);
}

try {
  initChartsAndModal();
} catch (err) {
  console.error("initChartsAndModal error:", err);
}

try {
  initManagerQC(() => calculateAndRender());
} catch (err) {
  console.error("initManagerQC error:", err);
}

if (window.OEE_UI) {
  window.OEE_UI.onRender = () => calculateAndRender();
}

// =========================================================
// 1. ระบบเชื่อมต่อ Firebase Realtime Database
// =========================================================
try { initWorkspace(); } catch (err) { console.error("V8 workspace init:",err); }
const statusEl = document.getElementById("firebaseStatus");
let isFirebaseConnected = false;
let resetSettingsReady = false;

// V3: read-only view bridge. Publish only the fields needed by the 3D model.
// No change to the Firebase schema, sensor events, OEE calculation or hardware commands.
let twinMetrics = {};
let twinMachineReceived = false;
let twinOfflineAt = Date.now();
function publishTwin3D(metrics) {
  if (metrics) twinMetrics = { oeeTotal: metrics.oeeTotal };
  const keys = Object.keys(state.parts);
  const current = state.machine.recoveryRestoredId || (state.machine.recoveryUsb && state.machine.recoveryPiece ? partKey(state.machine.recoveryPiece) : state.machine.cyclePhase === "DONE" ? (keys.at(-1) || "") :
    ["S1_ENTER", "S1_RUN", "S2_RUN"].includes(state.machine.cyclePhase) ? `P${String(nextPieceNumber(state.parts)).padStart(3, "0")}` : "");
  const data = {
    connected: isFirebaseConnected && twinMachineReceived && !!state.machine.flowOwner && Date.now()-state.machine.flowHeartbeat<3500 && state.machine.flowMode!=="FAULT",
    receivedAt: Number(state.machine.flowHeartbeat||Date.now()),
    machine: { ...state.machine },
    settings: { stdS1: state.settings.stdS1, stdS2: state.settings.stdS2, speedLossThreshold: state.settings.speedLossThreshold },
    count: keys.length, partId: [state.machine.flow?.s1?.id,state.machine.flow?.s2?.id].filter(Boolean).map(partKey).join(" / "), metrics: { ...twinMetrics }
  };
  window.OEE3TwinTelemetry = data;
  window.dispatchEvent(new CustomEvent("oee3:twin-telemetry", { detail: data }));
}


onValue(ref(db, ".info/connected"), (snap) => {
  const wasConnected = isFirebaseConnected;
  isFirebaseConnected = snap.val() === true;
  if(isFirebaseConnected&&!wasConnected)onSheetRootChanged(true);
  if (wasConnected && !isFirebaseConnected) twinOfflineAt = Date.now();
  publishTwin3D();
  if (!statusEl) return;
  if (isFirebaseConnected) {
    statusEl.textContent = "เชื่อมต่อสำเร็จ";
    statusEl.classList.add("online");
  } else {
    statusEl.textContent = "กำลังเชื่อมต่อใหม่...";
    statusEl.classList.remove("online");
  }
});

onValue(
  ref(db, `${FLOW_ROOT}/settings`),
  (snapshot) => {
    const s = snapshot.val();
    resetSettingsReady = !!s;
    if (s) {
      state.settings = {
        stdS1: Number(s.stdS1 || 10),
        lslS1: s.lslS1 !== undefined ? Number(s.lslS1) : 8,
        uslS1: s.uslS1 !== undefined ? Number(s.uslS1) : 12,
        stdS2: Number(s.stdS2 || 12),
        lslS2: s.lslS2 !== undefined ? Number(s.lslS2) : 10,
        uslS2: s.uslS2 !== undefined ? Number(s.uslS2) : 14,
        speedLossThreshold: Number.isFinite(Number(s.speedLossThreshold ?? 2)) && Number(s.speedLossThreshold ?? 2) >= 0 ? Number(s.speedLossThreshold ?? 2) : 2,
        qcPassThreshold: Number.isFinite(Number(s.qcPassThreshold)) && Number(s.qcPassThreshold)>=1 && Number(s.qcPassThreshold)<=100 ? Number(s.qcPassThreshold) : 90,
        setupThreshold: Number(s.setupThreshold || 15),
        breakdownThreshold: Number(s.breakdownThreshold || 30),
        managerPin: String(s.managerPin || "1234"),
        googleSheetUrl: String(s.googleSheetUrl || "")
      };

      if (window.OEE_UI) {
        window.OEE_UI.managerPin = state.settings.managerPin;
      }

      updateAutoSheetBadge(
        state.settings.googleSheetUrl
          ? "🟢 ซิงค์อัตโนมัติ: พร้อมทำงาน"
          : "☁️ ซิงค์อัตโนมัติ: ยังไม่ใส่ URL ใน Setting"
      );
      calculateAndRender();
    }
  },
  (err) => {
    resetSettingsReady = false;
    console.error("Firebase Settings Error:", err);
    if (statusEl) {
      statusEl.textContent = `หลุดการเชื่อมต่อ (${err.code || "Error"})`;
      statusEl.classList.remove("online");
    }
  }
);

onValue(
  ref(db, `${FLOW_ROOT}/machine`),
  (snapshot) => {
    const m = snapshot.val();
    if (!m) return;
    twinMachineReceived = true;

    const wasManualMinor = state.machine.manualStop && state.machine.status === "MINOR_STOP";
    const wasRecoveryPending=state.machine.recoveryPending;
    const wasRestored=state.machine.recoveryRestoredId;
    state.machine = {
      status: m.manualStop && (Number(m.manualMinorStartedAt) > 0 || Number(m.minorStopStartTs) > 0) ? "MINOR_STOP" : (m.status || "PAUSED"),
      manualStop: Boolean(m.manualStop),
      hasStarted: Boolean(m.hasStarted),
      runSeconds: Number(m.runSeconds || 0),
      manualMinorSeconds: Number(m.manualMinorSeconds || 0),
      manualMinorCount: Number(m.manualMinorCount || 0),
      pendingMinorStopSec: Number(m.pendingMinorStopSec || 0),
      manualMinorStartedAt: m.manualMinorStartedAt ? Number(m.manualMinorStartedAt) : null,
      manualMinorReason: String(m.manualMinorReason || ""),
      manualMinorCycleSec: Number(m.manualMinorCycleSec || 0),
      minorAffectedS1: Boolean(m.minorAffectedS1),
      minorAffectedS2: Boolean(m.minorAffectedS2),
      setupSeconds: Number(m.setupSeconds || 0),
      breakdownSeconds: Number(m.breakdownSeconds || 0),
      idleSeconds: Number(m.idleSeconds || 0),
      setupCount: Number(m.setupCount || 0),
      breakdownCount: Number(m.breakdownCount || 0),
      normalPartsCount: Number(m.normalPartsCount || 0),
      expectedSensor: Number(m.expectedSensor || 1),
      cyclePhase: m.cyclePhase || "IDLE",
      s1AccumulatedMs: Number(m.s1AccumulatedMs || 0),
      s1StartTs: m.s1StartTs ? Number(m.s1StartTs) : null,
      s2AccumulatedMs: Number(m.s2AccumulatedMs || 0),
      s2StartTs: m.s2StartTs ? Number(m.s2StartTs) : null,
      recordedT1: Number(m.recordedT1 || 0),
      lastRecordedT2: Number(m.lastRecordedT2 || 0),
      twinEvent: m.twinEvent || "RESET",
      twinEventId: String(m.twinEventId || ""),
      lastTickTs: Number(m.lastTickTs || 0),
      recoveryUsb: Boolean(m.recoveryUsb), recoveryOwner: String(m.recoveryOwner || ""),
      recoveryHeartbeatTs: Number(m.recoveryHeartbeatTs || 0), recoveryMode: String(m.recoveryMode || ""),
      recoveryBoardPhase: String(m.recoveryBoardPhase || ""), recoveryPiece: Number(m.recoveryPiece || 0),
      recoveryArmSensor: Number(m.recoveryArmSensor || 0), recoveryArmSeen: Boolean(m.recoveryArmSeen),
      recoveryPending: Boolean(m.recoveryPending), recoveryWaitAck: Boolean(m.recoveryWaitAck),
      recoverySimArm: Number(m.recoverySimArm || 0), recoveryCycleKey: String(m.recoveryCycleKey || ""),
      recoveryRestoredId:String(m.recoveryRestoredId||""),recoveryLastCompletedId:String(m.recoveryLastCompletedId||""),recoveryAttempt:Number(m.recoveryAttempt||0),recoveryBoardRollbackPiece:Number(m.recoveryBoardRollbackPiece||0),recoveryLastCompletedPiece:Number(m.recoveryLastCompletedPiece||0),recoveryLastCompletedKey:String(m.recoveryLastCompletedKey||""),
      recoveryCycleSetupSec:Number(m.recoveryCycleSetupSec||0),recoveryCycleBreakdownSec:Number(m.recoveryCycleBreakdownSec||0), flow:m.flow||null, flowOwner:String(m.flowOwner||""), flowHeartbeat:Number(m.flowHeartbeat||0), flowMode:String(m.flowMode||"READY"), flowS1Count:Number(m.flowS1Count||0), flowStationMs:m.flowStationMs||[0,0], flowFault:String(m.flowFault||"")
    };

    if (state.machine.lastTickTs > lastSyncedTickTs) {
      lastSyncedTickTs = state.machine.lastTickTs;
    }

    s1AccumulatedMs=state.machine.s1AccumulatedMs;s2AccumulatedMs=state.machine.s2AccumulatedMs;
    s1SegmentStart=null;s2SegmentStart=null;
    recordedT1=state.machine.recordedT1;
    calculateAndRender();
  },
  (err) => {
    twinMachineReceived = false;
    publishTwin3D();
    console.error("Firebase Machine Error:", err);
  }
);

onValue(
  ref(db, `${FLOW_ROOT}/parts`),
  (snapshot) => {
    state.parts = snapshot.val() || {};
    calculateAndRender();


  },
  (err) => {
    console.error("Firebase Parts Error:", err);
  }
);

// =========================================================
// 2. นาฬิกาหลักทำงานทุก 0.1 วินาที (แสดงตัวเลขวิ่งพร้อมกันทุกหน้าจอ)
// =========================================================
const btnStartMachine=document.getElementById("btnStartMachine"),btnStopMachine=document.getElementById("btnStopMachine"),btnPauseSystem=document.getElementById("btnPauseSystem");
let flowController=null;
function updateSimulatorButtons(){flowController?.render();}
function renderRecoveryControls(){flowController?.render();}
const requestReset = createResetGuard({
  getPin: () => resetSettingsReady ? state.settings.managerPin : null,
  canRequest: () => !window.OEE_UI?.isManager ? "เฉพาะผู้จัดการเท่านั้น" :
    !isFirebaseConnected || !resetSettingsReady ? "กรุณารอการเชื่อมต่อและโหลดการตั้งค่าจาก Firebase" :
    machineCommandPending || boardConnecting ? "กำลังบันทึกคำสั่งเครื่อง กรุณาลองอีกครั้ง" : ""
});
async function withResetLock(run) {
  if (!window.OEE_UI?.isManager || !isFirebaseConnected || !resetSettingsReady || machineCommandPending) throw new Error("ไม่พร้อม Reset กรุณาลองใหม่");
  machineCommandPending=true;
  const btn=document.getElementById("btnResetAllData");if(btn)btn.disabled=true;
  try { calculateAndRender(); await run(); }
  finally { machineCommandPending=false;if(btn)btn.disabled=false;calculateAndRender(); }
}
// =========================================================
// 5. หน้า Setting (ผู้จัดการ)
// =========================================================
document.querySelectorAll("#page-settings input").forEach(el => {
  el.addEventListener("input", () => dirtySettings.add(el.id));
});
const btnSaveSettings = document.getElementById("btnSaveSettings");
if (btnSaveSettings) {
  btnSaveSettings.addEventListener("click", () => {
    if(state.machine.flowOwner || !window.OEE_UI?.isManager){alert("ปลด session Flow ก่อนแก้ Setting");return;}
    const std1 = Number(document.getElementById("inputStdS1")?.value);
    const lsl1 = Number(document.getElementById("inputLslS1")?.value);
    const usl1 = Number(document.getElementById("inputUslS1")?.value);
    const std2 = Number(document.getElementById("inputStdS2")?.value);
    const lsl2 = Number(document.getElementById("inputLslS2")?.value);
    const usl2 = Number(document.getElementById("inputUslS2")?.value);
    const speedInput = document.getElementById("inputSpeedLossTime");
    const speedT = speedInput.valueAsNumber;
    const qcPass = document.getElementById("inputQcPass").valueAsNumber;
    if(!Number.isFinite(qcPass)||qcPass<1||qcPass>100){alert("เกณฑ์ผ่าน QC ต้องอยู่ระหว่าง 1–100%");return;}
    const setupT = Number(document.getElementById("inputSetupTime")?.value);
    const breakdownT = Number(document.getElementById("inputBreakdownTime")?.value);
    const newPin = (document.getElementById("inputManagerPin")?.value || "").trim();
    const sheetUrl = (document.getElementById("inputSheetWebhook")?.value || "").trim();
    if(flowController&&!flowController.sheetAllowed(sheetUrl)){alert("ใช้ URL Apps Script แยกจาก V3.8 เพื่อป้องกันการเขียนทับข้อมูลเดิม");return;}

    if (![std1,lsl1,usl1,std2,lsl2,usl2,setupT,breakdownT].every(Number.isFinite)||lsl1<0||lsl2<0||std1 <= 0 || std2 <= 0 || setupT <= 0 || breakdownT <= 0) {
      alert("กรุณากรอกค่าเวลาทั้งหมดมากกว่า 0 วินาทีครับ");
      return;
    }
    if (usl1 <= lsl1 || usl2 <= lsl2) {
      alert("ค่า USL ต้องมากกว่าค่า LSL ในทุก Station ครับ");
      return;
    }
    if (!Number.isInteger(setupT) || !Number.isInteger(breakdownT)) {
      alert("Setup/Breakdown ต้องเป็นจำนวนเต็มครับ");
      return;
    }
    if (!Number.isFinite(speedT) || speedT < 0) {
      alert("ค่า Speed Loss ต้องเป็นตัวเลขตั้งแต่ 0 วินาทีขึ้นไปครับ");
      return;
    }
    if (breakdownT <= setupT) {
      alert("เวลา Breakdown ต้องมากกว่าเวลา Setup ครับ (เช่น Setup 15 วิ, Breakdown 30 วิ)");
      return;
    }
    if (!newPin || newPin.length < 4) {
      alert("กรุณากำหนดรหัสผ่านผู้จัดการอย่างน้อย 4 ตัวอักษรครับ");
      return;
    }

    const settingsPatch = {
      stdS1: std1,
      lslS1: lsl1,
      uslS1: usl1,
      stdS2: std2,
      lslS2: lsl2,
      uslS2: usl2,
      speedLossThreshold: speedT,
      qcPassThreshold: qcPass,
      setupThreshold: setupT,
      breakdownThreshold: breakdownT,
      managerPin: newPin,
      googleSheetUrl: sheetUrl
    };
    runTransaction(rootRef,r=>r&&!r.machine?.flowOwner?{...r,settings:{...r.settings,...settingsPatch}}:undefined,{applyLocally:false}).then(result => {
      if(!result.committed)throw Error("Flow session active");
      dirtySettings.clear();
      alert("บันทึกการตั้งค่าทั้งหมด รวม Speed Loss เรียบร้อยแล้ว!");
    }).catch(err => alert("บันทึกไม่สำเร็จ: " + err.message));
  });
}

const btnResetAllData=document.getElementById("btnResetAllData");
// =========================================================
// 6. คำนวณสูตร OEE และอัปเดตหน้าจอทั้งหมด
// =========================================================
function renderMinorTimer() {
  const now = monitorNow();
  const active = state.machine.manualStop && state.machine.status === "MINOR_STOP";
  setText("displayMinorStopTime", totalMinorStopSeconds(state.machine, now).toFixed(2));
  setText("displayMinorStopCount", state.machine.manualMinorCount);
  setText("minorCurrentTime", (Number(state.machine.flow?.minorActiveMs||0)/1000).toFixed(2));
  const tracked = active;
  const waitText = "กำลังจับเวลา • ยืนยันตำแหน่งชิ้นงานแล้วกด Start";
  setText("minorStopSummary", tracked ? waitText : active ? "การหยุดจากรุ่นเดิม • กด Start ก่อนเริ่มนับใหม่" : "นับจากปุ่ม Minor Stop เท่านั้น • รวมใน Performance");
  setText("minorLiveState", tracked ? "กำลังนับเวลา" : active ? "สถานะเดิม" : "พร้อมบันทึก");
  document.getElementById("minorLossPanel")?.classList.toggle("is-timing", tracked);
  if (active) setText("idleMonitorText", tracked ? `Minor Stop: ${(Number(state.machine.flow?.minorActiveMs||0)/1000).toFixed(2)} วิ | ยืนยันตำแหน่งชิ้นงานแล้วกด Start เพื่อผลิตต่อ` : "กด Start เพื่อออกจากสถานะหยุดของรุ่นเดิม");
}

function renderOeeValues(metrics) {
  publishTwin3D(metrics);
  const { availability, perfS1, perfS2, perfTotal, qualityS1, qualityS2, qualityTotal, oeeS1, oeeS2, oeeTotal } = metrics;
  const values = { aS1: availability, aS2: availability, aTotal: availability,
    pS1: perfS1, pS2: perfS2, pTotal: perfTotal, qS1: qualityS1, qS2: qualityS2, qTotal: qualityTotal,
    oeeS1, oeeS2, oeeTotal };
  Object.entries(values).forEach(([id, v]) => {
    setText(id, `${(v * 100).toFixed(1)}%`);
    const el = document.getElementById(id);
    el?.closest(".apq-item")?.style.setProperty("--progress", `${Math.max(0, Math.min(100, v * 100))}%`);
  });
  setText("goodPartsSummary", `Q1: ${(qualityS1 * 100).toFixed(0)}% | Q2: ${(qualityS2 * 100).toFixed(0)}%`);
}

function renderOeeOnly() {
  const partsList = Object.values(state.parts);
  const n = partsList.length;
  let t1 = 0, t2 = 0, q1 = 0, q2 = 0;
  for (const p of partsList) { t1 += Number(p.t1 || 0); t2 += Number(p.t2 || 0); q1 += getPartScoreS1(p); q2 += getPartScoreS2(p); }
  const minorTotal = totalMinorStopSeconds(state.machine,monitorNow());
  const availability = calculateAvailability(state.machine, minorTotal);
  const { perfS1, perfS2, perfTotal } = flowPerformance(state.machine,n,state.settings,minorTotal);
  const qualityS1 = n ? q1 / (100 * n) : 1, qualityS2 = n ? q2 / (100 * n) : 1;
  const qualityTotal = (qualityS1 + qualityS2) / 2;
  const metrics = { availability, perfS1, perfS2, perfTotal, qualityS1, qualityS2, qualityTotal,
    oeeS1: availability * perfS1 * qualityS1, oeeS2: availability * perfS2 * qualityS2,
    oeeTotal: availability * perfTotal * qualityTotal, minorStopSeconds: minorTotal };
  renderOeeValues(metrics);
  flowController?.render();
  try { renderWorkspace(state.machine, partsList, state.settings, minorTotal, openEvidenceModal); } catch(err) { console.warn("V8 analytics:",err); }
  try { updateDashboardCharts(partsList, state.settings, metrics); } catch (err) { console.warn("Live chart error:", err); }
}

function calculateAndRender() {
  const lampGreen = document.getElementById("lampGreen");
  const lampYellow = document.getElementById("lampYellow");
  const lampRed = document.getElementById("lampRed");

  if (lampGreen) lampGreen.classList.remove("active");
  if (lampYellow) lampYellow.classList.remove("active");
  if (lampRed) lampRed.classList.remove("active");

  const st = state.machine.status;
  document.getElementById("machineControlPanel")?.setAttribute("data-state", st);
  setText("lineStatusLabel", ({ RUNNING: "RUNNING", MINOR_STOP: "MINOR STOP", SETUP: "SETUP", BREAKDOWN: "BREAKDOWN", PAUSED: "STANDBY" })[st] || "STANDBY");

  if (st === "RUNNING") {
    if (lampGreen) lampGreen.classList.add("active");
    setText("machineStateText", "สถานะ: กำลังเดินเครื่อง (RUNNING)");
    if (btnStartMachine) btnStartMachine.disabled = true;
    if (btnStopMachine) btnStopMachine.disabled = false;
    if (btnPauseSystem) btnPauseSystem.disabled = false;
  } else if (st === "MINOR_STOP") {
    if (lampYellow) lampYellow.classList.add("active");
    setText("machineStateText", "สถานะ: หยุดเครื่อง (MINOR STOP)");
    if (btnStartMachine) btnStartMachine.disabled = !state.machine.manualStop;
    if (btnStopMachine) btnStopMachine.disabled = state.machine.manualStop;
    if (btnPauseSystem) btnPauseSystem.disabled = state.machine.manualStop;
  } else if (st === "SETUP") {
    if (lampYellow) lampYellow.classList.add("active");
    setText("machineStateText", "สถานะ: กำลังตั้งค่า / รอชิ้นงาน (SETUP)");
    if (btnStartMachine) btnStartMachine.disabled = true;
    if (btnStopMachine) btnStopMachine.disabled = false;
    if (btnPauseSystem) btnPauseSystem.disabled = false;
  } else if (st === "BREAKDOWN") {
    if (lampRed) lampRed.classList.add("active");
    setText(
      "machineStateText",
      state.machine.manualStop
        ? "สถานะ: เครื่องหยุดทำงาน (กดหยุดเอง - BREAKDOWN)"
        : "สถานะ: เครื่องขัดข้อง / รอนานเกินกำหนด (BREAKDOWN)"
    );
    if (btnStartMachine) btnStartMachine.disabled = !state.machine.manualStop;
    if (btnStopMachine) btnStopMachine.disabled = state.machine.manualStop;
    if (btnPauseSystem) btnPauseSystem.disabled = false;
  } else {
    setText(
      "machineStateText",
      state.machine.hasStarted
        ? "สถานะ: หยุดระบบชั่วคราว (ไม่นับเวลา / ไม่ลด OEE)"
        : "สถานะ: หยุดระบบ (พร้อมเริ่มงาน)"
    );
    if (btnStartMachine) btnStartMachine.disabled = false;
    if (btnStopMachine) btnStopMachine.disabled = true;
    if (btnPauseSystem) btnPauseSystem.disabled = true;
  }

  setText("btnStartMachine", state.machine.manualStop && st === "MINOR_STOP" ? "▶ เดินเครื่องต่อ (Start)" : "▶ เดินเครื่อง (Start)");
  if (machineCommandPending) [btnStartMachine, btnStopMachine, btnPauseSystem].forEach(btn => { if (btn) btn.disabled = true; });
  updateSimulatorButtons();
  renderRecoveryControls();

  const minorTotal = totalMinorStopSeconds(state.machine,monitorNow());
  setText("displayRunTime", state.machine.runSeconds.toFixed(2));
  setText("displayMinorStopTime", minorTotal.toFixed(2));
  setText("displayMinorStopCount", state.machine.manualMinorCount);
  renderMinorTimer();
  setText("displaySetupTime", state.machine.setupSeconds.toFixed(2));
  setText("displayBreakdownTime", state.machine.breakdownSeconds.toFixed(2));

  setText("displayNormalParts", state.machine.normalPartsCount);
  setText("displaySetupCount", state.machine.setupCount);
  setText("displayBreakdownCount", state.machine.breakdownCount);

  const isProcessingPart = (s1SegmentStart !== null || s2SegmentStart !== null);
  const idleText = state.machine.manualStop && st === "MINOR_STOP"
    ? (state.machine.manualMinorStartedAt ? `Minor Stop: ${activeMinorStopSeconds(state.machine,monitorNow()).toFixed(2)} วิ | กด Start เพื่อผลิตต่อ` : "กด Start เพื่อออกจากสถานะหยุดของรุ่นเดิม")
    : st === "PAUSED"
    ? "ระบบหยุดชั่วคราว • ไม่นับเวลา Run / Minor Stop / Setup / Breakdown"
    : isProcessingPart
    ? "กำลังผลิตชิ้นงานอยู่ในสถานี (นับเวลา Run เข้า OEE)..."
    : `รอชิ้นงานออก S1: ${state.machine.idleSeconds} วิ (Setup > ${state.settings.setupThreshold} วิ / Breakdown > ${state.settings.breakdownThreshold} วิ)`;
  setText("idleMonitorText", idleText);

  setText("stdTimeLabel1", `มาตรฐาน: ${state.settings.stdS1} วิ`);
  setText("stdTimeLabel2", `มาตรฐาน: ${state.settings.stdS2} วิ`);

  const activeId = document.activeElement?.id || "";
  const syncInputVal = (id, val) => {
    const el = document.getElementById(id);
    if (el && activeId !== id && !dirtySettings.has(id)) el.value = val;
  };
  syncInputVal("inputStdS1", state.settings.stdS1);
  syncInputVal("inputLslS1", state.settings.lslS1);
  syncInputVal("inputUslS1", state.settings.uslS1);
  syncInputVal("inputStdS2", state.settings.stdS2);
  syncInputVal("inputLslS2", state.settings.lslS2);
  syncInputVal("inputUslS2", state.settings.uslS2);
  syncInputVal("inputSpeedLossTime", state.settings.speedLossThreshold);
  syncInputVal("inputQcPass", state.settings.qcPassThreshold);
  syncInputVal("inputSetupTime", state.settings.setupThreshold);
  syncInputVal("inputBreakdownTime", state.settings.breakdownThreshold);
  syncInputVal("inputManagerPin", state.settings.managerPin);
  syncInputVal("inputSheetWebhook", state.settings.googleSheetUrl || "");

  const partsList = Object.values(state.parts);
  const totalParts = partsList.length;

  const counts = { c100: 0, cPartial: 0, c0: 0 };
  let sumQS1 = 0;
  let sumQS2 = 0;
  let sumActualT1 = 0;
  let sumActualT2 = 0;

  partsList.forEach(p => {
    const sc1 = getPartScoreS1(p);
    const sc2 = getPartScoreS2(p);
    sumQS1 += sc1;
    sumQS2 += sc2;

    [sc1, sc2].forEach(sc => {
      if (sc === 100) counts.c100++;
      else if (sc === 0) counts.c0++;
      else counts.cPartial++;
    });

    sumActualT1 += Number(p.t1 || 0);
    sumActualT2 += Number(p.t2 || 0);
  });

  setText("displayTotalParts", totalParts);
  const lossSummary = summarizeSpeedLoss(partsList);
  setText("displaySpeedLossTime", lossSummary.total.toFixed(2));
  setText("displaySpeedLossCount", lossSummary.count);
  setText("speedLossSummary", `S1: ${lossSummary.s1.toFixed(2)} วิ | S2: ${lossSummary.s2.toFixed(2)} วิ (เฉพาะที่บันทึกแล้ว)`);

  const availability = calculateAvailability(state.machine, minorTotal);

  const { perfS1, perfS2, perfTotal } = flowPerformance(state.machine,totalParts,state.settings,minorTotal);

  const qualityS1 = totalParts > 0 ? (sumQS1 / (totalParts * 100)) : 1;
  const qualityS2 = totalParts > 0 ? (sumQS2 / (totalParts * 100)) : 1;
  const qualityTotal = (qualityS1 + qualityS2) / 2;

  setText("goodPartsSummary", `Q1: ${(qualityS1 * 100).toFixed(0)}% | Q2: ${(qualityS2 * 100).toFixed(0)}%`);

  const oeeS1 = availability * perfS1 * qualityS1;
  const oeeS2 = availability * perfS2 * qualityS2;
  const oeeTotal = availability * perfTotal * qualityTotal;

  renderOeeValues({ availability, perfS1, perfS2, perfTotal, qualityS1, qualityS2, qualityTotal, oeeS1, oeeS2, oeeTotal });

  flowController?.render();
  try { renderWorkspace(state.machine, partsList, state.settings, minorTotal, openEvidenceModal); } catch(err) { console.warn("V8 analytics:",err); }
  const tbody = document.getElementById("partsTableBody");
  if (tbody) {
    if (totalParts === 0) {
      tbody.innerHTML = `<tr><td colspan="10" class="empty-cell">ยังไม่มีข้อมูลการผลิต</td></tr>`;
    } else {
      tbody.innerHTML = partsList.slice().reverse().map(p => {
        const totalT = (Number(p.t1) + Number(p.t2)).toFixed(2);
        const sc1 = getPartScoreS1(p);
        const sc2 = getPartScoreS2(p);
        const pendingQC = inspectionState(p,state.settings.qcPassThreshold).status === "pending";
        const evidenceHtml = p.qImage
          ? `<button type="button" class="btn-evidence-thumb" data-dash-img="${p.id}">
               <img src="${p.qImage}" alt="${p.id}" />
               <span>ดูรูป</span>
             </button>`
          : `<span class="no-evidence-tag">ไม่มีรูป</span>`;

        return `
          <tr>
            <td><strong>${p.id}</strong></td>
            <td>${p.createdAt || "-"}</td>
            <td>${Number(p.t1).toFixed(2)}</td>
            <td>${Number(p.t2).toFixed(2)}</td>
            <td>${totalT}</td>
            <td>${p.speedLossS1 == null || p.speedLossS2 == null ? "-" : `${Number(p.speedLossS1).toFixed(2)} / ${Number(p.speedLossS2).toFixed(2)}`}</td>
            <td>${pendingQC ? "รอตรวจ" : formatBadge(sc1)}</td>
            <td>${pendingQC ? "รอตรวจ" : formatBadge(sc2)}</td>
            <td>${evidenceHtml}</td>
            <td>${p.note || "-"}</td>
          </tr>
        `;
      }).join("");

      tbody.querySelectorAll("[data-dash-img]").forEach(btn => {
        btn.addEventListener("click", () => openEvidenceModal(btn.dataset.dashImg));
      });
    }
  }

  try {
    renderQC(state.parts, partsList, qualityS1, qualityS2, qualityTotal, counts, state.settings.qcPassThreshold);
  } catch (err) {
    console.error("renderQC error:", err);
  }

  try {
    updateDashboardCharts(partsList, state.settings, {
      availability,
      perfS1,
      perfS2,
      perfTotal,
      qualityS1,
      qualityS2,
      qualityTotal,
      oeeS1,
      oeeS2,
      oeeTotal,
      minorStopSeconds: minorTotal
    });
  } catch (err) {
    console.error("updateDashboardCharts error:", err);
  }

  try {
    renderManagerQC(partsList, state.settings);
  } catch (err) {
    console.error("renderManagerQC error:", err);
  }
}

let resizeDebounceTimer = null;
window.addEventListener("resize", () => {
  clearTimeout(resizeDebounceTimer);
  resizeDebounceTimer = setTimeout(() => {
    calculateAndRender();
  }, 150);
});

// =========================================================
// 7. ระบบเชื่อมต่อบอร์ด Arduino (Baud 115200 | โปรโตคอล EVT,...)
// =========================================================
// =========================================================
// 8. ระบบซิงค์ข้อมูล + ลิงก์รูปลง Google Sheets อัตโนมัติ
// =========================================================
// V4.0.9: current-run snapshot, never append historical rows.
// A committed root transaction reserves a monotonically increasing revision
// and returns a coherent snapshot (parts + machine + settings + reset marker).
// No per-frame / per-second transaction is added to the production timer.
const SHEET_MODE="CURRENT_RUN_V1";
let isSyncingSheet=false,pendingSheetSync=false,autoSyncTimer=null,observedSheetSig="",lastSuccessfulSheetSig="",retryMs=5000;
let checkedSheetUrl="",checkedSheetAt=0;
function updateAutoSheetBadge(text,isSuccess=false){
  const badge=document.getElementById("autoSheetStatus");if(!badge)return;
  badge.textContent=text;badge.style.color=isSuccess?"var(--green)":"";
}
function currentSheetSignature(root){
  if(!root?.settings||!root?.machine)return "";
  const m=root.machine,s=root.settings;
  // Exclude per-heartbeat counters, event logs and the export revision itself.
  // QC inspection IDs change with each confirmed inspection, including new photos.
  const parts=Object.values(root.parts||{}).sort((a,b)=>String(a.id).localeCompare(String(b.id),undefined,{numeric:true}));
  return JSON.stringify([root.flowSheetResetGeneration||0,s.googleSheetUrl||"",s.stdS1,s.stdS2,s.lslS1,s.uslS1,s.lslS2,s.uslS2,s.qcPassThreshold,s.speedLossThreshold,s.setupThreshold,s.breakdownThreshold,m.flowOwner,m.flowMode,m.status,m.manualMinorCount,m.setupCount,m.breakdownCount,parts.map(p=>[p.id,p.recoveryCycleKey,p.recoveryAttempt,p.t1,p.t2,p.speedLossS1,p.speedLossS2,p.speedLossStdS1,p.speedLossStdS2,p.speedLossThreshold,p.manualMinorCycleSec,p.flowMinorS1Sec,p.flowMinorS2Sec,p.qScoreS1,p.qScoreS2,p.qScore,p.qUpdatedAt,p.qInspectionId,p.note,p.noteS1,p.noteS2,p.customNote,p.qImageUrl,Boolean(p.qImage),p.qImage?.length,p.flowTimingWarning])]);
}
function sheetReady(){return !FLOW_ROOT.endsWith("_demo")&&isFirebaseConnected&&ledgerReady&&!!sheetRoot?.settings&&!!sheetRoot?.machine&&!!flowController;}
function scheduleAutoSyncToSheet(delayMs=1500){
  if(FLOW_ROOT.endsWith("_demo")||!sheetRoot?.settings?.googleSheetUrl)return;
  clearTimeout(autoSyncTimer);autoSyncTimer=setTimeout(()=>{autoSyncTimer=null;void syncToGoogleSheets(true);},delayMs);
}
function sheetObserve(force=false){
  if(FLOW_ROOT.endsWith("_demo"))return;
  const sig=currentSheetSignature(sheetRoot);
  if(sig&&(force||sig!==observedSheetSig)){observedSheetSig=sig;if(sig!==lastSuccessfulSheetSig||force)scheduleAutoSyncToSheet();}
}
async function sheetFetch(url,options={}){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),45000);
  try{const r=await fetch(url,{...options,signal:controller.signal,cache:"no-store"});if(!r.ok)throw Error("HTTP "+r.status);return await r.json();}finally{clearTimeout(timer);}
}
async function verifySheetEndpoint(url){
  if(checkedSheetUrl===url&&Date.now()-checkedSheetAt<60000)return;
  const info=await sheetFetch(url);
  if(info?.status!=="success"||info?.mode!=="CONTINUOUS_FLOW"||info?.snapshotMode!==SHEET_MODE||info?.sourceRoot!==FLOW_ROOT)throw Error("กรุณา Deploy Apps Script V4.0.9 ของ Flow (Current Run) ก่อนซิงค์");
  checkedSheetUrl=url;checkedSheetAt=Date.now();
}
async function syncToGoogleSheets(isAuto=true){
  if(FLOW_ROOT.endsWith("_demo")){if(!isAuto)alert("Demo ไม่ส่ง Google Sheets");return;}
  if(!isAuto&&!window.OEE_UI?.isManager)return;
  const url=String(sheetRoot?.settings?.googleSheetUrl||"").trim();
  if(!url){if(!isAuto)alert("กรุณาตั้ง URL Apps Script (/exec) ของ Flow ก่อน");return;}
  if(!sheetReady()||!flowController.sheetAllowed(url)){
    updateAutoSheetBadge("⚠️ รอ Firebase / ตรวจ URL แยกจาก V3.8");
    if(!isAuto)alert("รอ Firebase โหลดข้อมูลครบ และใช้ URL ของ Flow แยกจาก V3.8");
    else scheduleAutoSyncToSheet(5000);
    return;
  }
  // While a physical session is active, its controlling tab is the only auto
  // exporter. Operator QC edits arrive at that tab through the root listener.
  if(sheetRoot.machine.flowOwner&&!flowController.ownsSession()){
    updateAutoSheetBadge("☁️ ซิงค์จากหน้าจอควบคุมเครื่อง");if(!isAuto)alert("ใช้ปุ่มซิงค์จากหน้าจอที่ควบคุม Session นี้");return;
  }
  if(isSyncingSheet){pendingSheetSync=true;return;}
  if(isAuto&&currentSheetSignature(sheetRoot)===lastSuccessfulSheetSig)return;
  isSyncingSheet=true;const btnManual=document.getElementById("btnExportGoogleSheet");if(btnManual)btnManual.disabled=true;
  updateAutoSheetBadge("⏳ กำลังซิงค์ข้อมูลรอบปัจจุบัน...");let failed=false;
  try{
    await verifySheetEndpoint(url);
    if(!sheetReady())throw Error("Firebase disconnected");
    // Never assemble a destructive snapshot from separate child listeners or
    // default zero data. The transaction must be confirmed by Firebase.
    const tx=await runTransaction(rootRef,r=>{
      if(!r?.settings||!r?.machine||String(r.settings.googleSheetUrl||"").trim()!==url||!flowController.sheetAllowed(url)||!isFirebaseConnected)return;
      if(r.machine.flowOwner&&!flowController.ownsSession(r.machine.flowOwner))return;
      const rev=Number(r.flowSheetRevision||0);if(!Number.isSafeInteger(rev)||rev<0||rev>=Number.MAX_SAFE_INTEGER)return;
      return {...r,flowSheetRevision:rev+1};
    },{applyLocally:false});
    if(!tx.committed)throw Error("ข้อมูล/URL/Session เปลี่ยน · รอซิงค์ใหม่");
    const root=tx.snapshot.val();
    if(!root?.settings||!root?.machine||!sheetReady())throw Error("Firebase snapshot not ready");
    const sig=currentSheetSignature(root),settings={...state.settings,...root.settings},machine=root.machine;
    const partsList=Object.values(root.parts||{}).sort((a,b)=>String(a.id).localeCompare(String(b.id),undefined,{numeric:true}));
    const totalParts=partsList.length;
    const minorTotal=totalMinorStopSeconds(machine,Number(machine.flowHeartbeat||Date.now()));
    const availability=calculateAvailability(machine,minorTotal);
    const {perfS1,perfS2,perfTotal}=flowPerformance(machine,totalParts,settings,minorTotal);
    const qualityS1=totalParts?partsList.reduce((a,p)=>a+getPartScoreS1(p),0)/(totalParts*100):1;
    const qualityS2=totalParts?partsList.reduce((a,p)=>a+getPartScoreS2(p),0)/(totalParts*100):1;
    const qualityTotal=(qualityS1+qualityS2)/2;
    const payload={snapshotMode:SHEET_MODE,sourceRoot:FLOW_ROOT,snapshotRevision:Number(root.flowSheetRevision),resetGeneration:Number(root.flowSheetResetGeneration||0),settings:Object.fromEntries(Object.entries(settings).filter(([key])=>!["managerPin","googleSheetUrl"].includes(key))),machine:{...machine,minorStopSeconds:minorTotal,minorStopCount:machine.manualMinorCount},metrics:{availability,minorStopSeconds:minorTotal,minorStopCount:machine.manualMinorCount,speedLoss:summarizeSpeedLoss(partsList),perfS1,perfS2,perfTotal,qualityS1,qualityS2,qualityTotal,oeeS1:availability*perfS1*qualityS1,oeeS2:availability*perfS2*qualityS2,oeeTotal:availability*perfTotal*qualityTotal},parts:partsList};
    Object.assign(payload,buildSheetDetails(partsList,settings,payload.machine,payload.metrics));
    // The receiver already has these Drive links; avoid resending base64 on
    // every update. The QC writer clears qImageUrl when the photo changes.
    payload.parts=partsList.map(p=>typeof p.qImageUrl==="string"&&/^https:\/\/drive\.google\.com\/(?:file\/d\/[A-Za-z0-9_-]+(?:\/view)?|open\?id=[A-Za-z0-9_-]+)(?:[?&#][A-Za-z0-9_=&%.-]+)?$/.test(p.qImageUrl)?{...p,qImage:null}:p);
    const result=await sheetFetch(url,{method:"POST",headers:{"Content-Type":"text/plain;charset=utf-8"},body:JSON.stringify(payload)});
    if(result.status!=="success"||result.snapshotMode!==SHEET_MODE||Number(result.snapshotRevision)!==payload.snapshotRevision||Number(result.resetGeneration)!==payload.resetGeneration)throw Error(result.message||"Apps Script ยังไม่ใช่ Current Run / snapshot ไม่ตรง");
    lastSuccessfulSheetSig=sig;retryMs=5000;
    if(result.imageLinks){for(const [partId,link] of Object.entries(result.imageLinks)){
      const exported=partsList.find(p=>p.id===partId);
      if(!exported||!link)continue;
      // Late image responses must never attach old-run evidence to a reused ID.
      runTransaction(ref(db,`${FLOW_ROOT}/parts/${partId}`),old=>old?.id===partId&&old.recoveryCycleKey===exported.recoveryCycleKey&&old.qImage===exported.qImage&&String(old.qInspectionId||"")===String(exported.qInspectionId||"")&&Number(old.recoveryAttempt||0)===Number(exported.recoveryAttempt||0)&&old.qImageUrl!==link?{...old,qImageUrl:link}:undefined,{applyLocally:false}).catch(err=>console.warn("Sheet evidence link:",err));
    }}
    updateAutoSheetBadge(`🟢 Sheets ล่าสุด: ${new Date().toLocaleTimeString("th-TH")} · ${totalParts} ชิ้น`,true);
    logEvent("sync","ซิงค์ Google Sheets รอบปัจจุบันสำเร็จ",`${totalParts} ชิ้น · revision ${payload.snapshotRevision}`);
    if(!isAuto)alert("ซิงค์ข้อมูลรอบปัจจุบันสำเร็จ");
  }catch(err){failed=true;checkedSheetUrl="";console.warn("Flow current-run Sheets:",err);updateAutoSheetBadge("⚠️ Sheets: "+String(err.message||err));if(!isAuto)alert("ซิงค์ไม่สำเร็จ: "+String(err.message||err));}
  finally{
    isSyncingSheet=false;if(btnManual)btnManual.disabled=false;
    const changed=currentSheetSignature(sheetRoot)!==lastSuccessfulSheetSig;
    if(failed){scheduleAutoSyncToSheet(retryMs);retryMs=Math.min(retryMs*2,60000);}
    else if(pendingSheetSync||changed)scheduleAutoSyncToSheet(800);
    pendingSheetSync=false;
  }
}

const btnExportGoogleSheet = document.getElementById("btnExportGoogleSheet");
if (btnExportGoogleSheet) {
  btnExportGoogleSheet.addEventListener("click", () => syncToGoogleSheets(false));
}
flowController=createFlowController({db,ref,update,runTransaction,onValue,rootRef,rootPath:FLOW_ROOT,state:()=>state,ready:()=>isFirebaseConnected&&ledgerReady&&resetSettingsReady,manager:()=>!!window.OEE_UI?.isManager,requestReset,logEvent,render:calculateAndRender});
onSheetRootChanged=sheetObserve;sheetObserve(true);
document.addEventListener("oee-role-change",()=>sheetObserve(true));
// Retry after owner changes, or when a manager opens a stale report. Only
// dirty snapshots trigger export; no polling requests during normal timing.
setInterval(()=>{if(sheetReady()&&!isSyncingSheet&&!autoSyncTimer&&currentSheetSignature(sheetRoot)!==lastSuccessfulSheetSig)scheduleAutoSyncToSheet();},15000);
calculateAndRender();

// Remote viewers must mark the last snapshot offline even when Firebase itself stays connected.
let lastFlowFresh=null;setInterval(()=>{const fresh=isFirebaseConnected&&!!state.machine.flowOwner&&Date.now()-state.machine.flowHeartbeat<3500&&state.machine.flowMode!=="FAULT";if(fresh!==lastFlowFresh){lastFlowFresh=fresh;publishTwin3D();}},1000);
