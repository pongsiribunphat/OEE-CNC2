import { rollbackCandidate, rollbackRoot, completionRoot } from "./cycle-rollback.js?v=3.3";
import { parseBoardSnapshot, parseBoardDone, boardPatch, activeSensor, nextPieceNumber, partKey, recoveryStale, RECOVERY_HEARTBEAT_MS } from "./cycle-recovery.js?v=3.3";
import { createResetGuard } from "../ui/reset-guard.js";
import { initWorkspace, renderWorkspace, logEvent } from "../ui/workspace-v8.js";
import { inspectionState } from "./analytics-v8.js";
import { buildSheetDetails } from "../ui/sheet-export.js";
import { db, ref, set, update, onValue, runTransaction } from "./firebase-config.js";
import {
  initQC,
  renderQC,
  getPartScoreS1,
  getPartScoreS2,
  formatBadge,
  resetQCSelection,
  openEvidenceModal
} from "../qc/qc.js";
import { initChartsAndModal, updateDashboardCharts } from "../ui/charts-detail.js";
import { initManagerQC, renderManagerQC } from "../qc/manager-qc.js";
import { idleStatus, speedLoss, calculatePerformance, summarizeSpeedLoss, activeMinorStopSeconds, totalMinorStopSeconds, minorStopPatch, resumePatch, recordedStationSeconds, calculateAvailability, machineTickPatch, stationElapsedMs } from "./loss-metrics.js";

const rootRef = ref(db, "cnc_oee_project");
// Load the root for atomic rollback/completion. No root data is sent elsewhere.
let ledgerReady=false;
onValue(rootRef, snap=>{ledgerReady=!!snap.val();}, err=>{ledgerReady=false;console.error("Production ledger:",err);});
function ledgerTransaction(fn){if(!ledgerReady)throw new Error("Firebase: กรุณารอโหลดข้อมูลหลัก หรือตรวจสิทธิ์อ่าน/เขียน cnc_oee_project");return runTransaction(rootRef,fn,{applyLocally:false});}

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
// V3.3: exactly one USB-connected Manager tab sends physical sensor-timer commands.
const recoveryOwner = `usb_${Date.now()}_${Math.random().toString(36).slice(2)}`;
let boardClaimed = false, boardConnecting = false, boardInfo = null, boardPortReader = null, boardPortWriter = null, boardPersistedMachine = null;
const queuedBoardDone=new Set();
let boardQueue = Promise.resolve(), boardLastWrite = 0, boardLastRevision = -1;
let boardHandshake = null, boardHandshakeReject = null, boardSeq = 0, pendingMinorReason = "ไม่ระบุ";
const boardAcks = new Map();
const usbOwner = () => boardClaimed && !!serialWriter && state.machine.recoveryOwner === recoveryOwner;
const usbLocked = () => !!state.machine.recoveryUsb || boardConnecting || boardClaimed;
const canUsbCommand = () => usbOwner() && isFirebaseConnected && !recoveryStale(state.machine) && !!window.OEE_UI?.isManager;
const monitorNow = () => recoveryStale(state.machine)?Number(state.machine.recoveryHeartbeatTs||Date.now()):Date.now();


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
    connected: isFirebaseConnected && twinMachineReceived && !recoveryStale(state.machine),
    receivedAt: recoveryStale(state.machine) ? Number(state.machine.recoveryHeartbeatTs || twinOfflineAt) : isFirebaseConnected ? Date.now() : twinOfflineAt,
    machine: { ...state.machine },
    settings: { stdS1: state.settings.stdS1, stdS2: state.settings.stdS2, speedLossThreshold: state.settings.speedLossThreshold },
    count: keys.length, partId: current, metrics: { ...twinMetrics }
  };
  window.OEE3TwinTelemetry = data;
  window.dispatchEvent(new CustomEvent("oee3:twin-telemetry", { detail: data }));
}


onValue(ref(db, ".info/connected"), (snap) => {
  const wasConnected = isFirebaseConnected;
  isFirebaseConnected = snap.val() === true;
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
  ref(db, "cnc_oee_project/settings"),
  (snapshot) => {
    const s = snapshot.val();
    resetSettingsReady = true;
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
  ref(db, "cnc_oee_project/machine"),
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
      recoveryCycleSetupSec:Number(m.recoveryCycleSetupSec||0),recoveryCycleBreakdownSec:Number(m.recoveryCycleBreakdownSec||0)
    };

    if (state.machine.lastTickTs > lastSyncedTickTs) {
      lastSyncedTickTs = state.machine.lastTickTs;
    }

    // ซิงค์สถานะตัวจับเวลาและลำดับเซ็นเซอร์ให้ตรงกันทุกหน้าจอ
    expectedSensor = state.machine.expectedSensor;
    s1AccumulatedMs = state.machine.s1AccumulatedMs;
    s1SegmentStart = state.machine.s1StartTs;
    s2AccumulatedMs = state.machine.s2AccumulatedMs;
    s2SegmentStart = state.machine.s2StartTs;
    recordedT1 = state.machine.recordedT1;

    const isManualMinor = state.machine.manualStop && state.machine.status === "MINOR_STOP";
    const isPaused = state.machine.status === "PAUSED" || isManualMinor;
    const phase = state.machine.cyclePhase;

    if (phase === "S1_RUN") {
      if (isPaused) {
        setText("liveTimerS1", `${(s1AccumulatedMs / 1000).toFixed(2)} วินาที`);
        setText("statusTimerS1", isManualMinor ? "Minor Stop: พักเวลาผลิต Station 1..." : "หยุดชั่วคราวระหว่างทำงาน Station 1...");
      } else {
        setText("statusTimerS1", "กำลังจับเวลา Station 1...");
      }
      setText("liveTimerS2", "0.00 วินาที");
      setText("statusTimerS2", "รอวัตถุออกจาก Sensor 2...");
    } else if (phase === "S2_RUN") {
      setText("liveTimerS1", `${recordedT1.toFixed(2)} วินาที`);
      setText("statusTimerS1", `เสร็จสิ้น Station 1 (ใช้เวลา ${recordedT1.toFixed(2)} วิ)`);
      if (isPaused || state.machine.recoveryPending) {
        setText("liveTimerS2", `${(s2AccumulatedMs / 1000).toFixed(2)} วินาที`);
        setText("statusTimerS2", state.machine.recoveryPending ? "กำลังบันทึกชิ้นงานจาก S3..." : isManualMinor ? "Minor Stop: พักเวลาผลิต Station 2..." : "หยุดชั่วคราวระหว่างทำงาน Station 2...");
      } else {
        setText("statusTimerS2", "กำลังจับเวลา Station 2...");
      }
    } else if (phase === "DONE") {
      setText("liveTimerS1", `${recordedT1.toFixed(2)} วินาที`);
      setText("statusTimerS1", `เสร็จสิ้น Station 1 (ใช้เวลา ${recordedT1.toFixed(2)} วิ)`);
      setText("liveTimerS2", `${state.machine.lastRecordedT2.toFixed(2)} วินาที`);
      setText("statusTimerS2", `เสร็จสิ้น Station 2 (ใช้เวลา ${state.machine.lastRecordedT2.toFixed(2)} วิ)`);
    } else {
      setText("liveTimerS1", "0.00 วินาที");
      setText("liveTimerS2", "0.00 วินาที");
      setText("statusTimerS1", "รอวัตถุออกจาก Sensor 1...");
      setText("statusTimerS2", "รอวัตถุออกจาก Sensor 2...");
    }

    // สั่งแอนิเมชัน Digital Twin บนทุกหน้าจอที่เปิดเว็บอยู่
    if (window.DigitalTwinCNC) {
      if (typeof window.DigitalTwinCNC.setMachineRunningState === "function") {
        window.DigitalTwinCNC.setMachineRunningState(state.machine.recoveryPending?"PAUSED":state.machine.status);
      }

      if (isInitialMachineLoad) {
        isInitialMachineLoad = false;
        lastHandledTwinEventId = state.machine.twinEventId;
        if (typeof window.DigitalTwinCNC.syncSnapshot === "function") {
          window.DigitalTwinCNC.syncSnapshot(phase, isPaused||state.machine.recoveryPending);
        }
      } else if ((wasManualMinor !== isManualMinor || wasRecoveryPending !== state.machine.recoveryPending || (!wasRestored && !!state.machine.recoveryRestoredId)) && typeof window.DigitalTwinCNC.syncSnapshot === "function") {
        window.DigitalTwinCNC.syncSnapshot(phase, isPaused||state.machine.recoveryPending);
      } else if (
        state.machine.twinEventId &&
        state.machine.twinEventId !== lastHandledTwinEventId
      ) {
        lastHandledTwinEventId = state.machine.twinEventId;
        const evt = state.machine.twinEvent;
        if (evt === "S1_ENTER") {
          window.DigitalTwinCNC.onSensor1Enter();
        } else if (evt === "S1_START") {
          window.DigitalTwinCNC.onStation1Start();
        } else if (evt === "S2_ENTER") {
          window.DigitalTwinCNC.onSensor2Enter();
        } else if (evt === "CYCLE_DONE") {
          window.DigitalTwinCNC.onCycleDone();
        } else if (evt === "RESET") {
          window.DigitalTwinCNC.reset();
        }
      }
    } else {
      isInitialMachineLoad = false;
    }

    calculateAndRender();
  },
  (err) => {
    twinMachineReceived = false;
    publishTwin3D();
    console.error("Firebase Machine Error:", err);
  }
);

let lastSyncedPartsSignature = null;

function buildPartsSignature(partsObj) {
  const list = Object.values(partsObj || {});
  return list
    .map(p => `${p.id}:${p.t1}:${p.t2}:${p.qScoreS1}:${p.qScoreS2}:${p.note || ""}:${p.qImage ? p.qImage.length : 0}:${p.qUpdatedAt || ""}:${p.qInspectionId || ""}`)
    .join("|");
}

onValue(
  ref(db, "cnc_oee_project/parts"),
  (snapshot) => {
    state.parts = snapshot.val() || {};
    calculateAndRender();

    const currentSig = buildPartsSignature(state.parts);
    if (lastSyncedPartsSignature === null) {
      lastSyncedPartsSignature = currentSig;
    } else if (currentSig !== lastSyncedPartsSignature) {
      lastSyncedPartsSignature = currentSig;
      scheduleAutoSyncToSheet();
    }
  },
  (err) => {
    console.error("Firebase Parts Error:", err);
  }
);

// =========================================================
// 2. นาฬิกาหลักทำงานทุก 0.1 วินาที (แสดงตัวเลขวิ่งพร้อมกันทุกหน้าจอ)
// =========================================================
function renderLiveSpeedLoss() {
  const phase = state.machine.cyclePhase;
  const paused = state.machine.status === "PAUSED";
  const minor = state.machine.manualStop && state.machine.status === "MINOR_STOP";
  const now = recoveryStale(state.machine) ? Number(state.machine.recoveryHeartbeatTs || Date.now()) : Date.now();
  const allowance = state.settings.speedLossThreshold;
  const t1 = phase === "S1_RUN" ? (s1AccumulatedMs + (s1SegmentStart ? Math.max(0, now - s1SegmentStart) : 0)) / 1000 : phase === "S2_RUN" || phase === "DONE" ? recordedT1 : null;
  const t2 = phase === "S2_RUN" ? (s2AccumulatedMs + (s2SegmentStart ? Math.max(0, now - s2SegmentStart) : 0)) / 1000 : phase === "DONE" ? state.machine.lastRecordedT2 : null;
  [[1, t1, state.settings.stdS1], [2, t2, state.settings.stdS2]].forEach(([station, actual, standard]) => {
    const el = document.getElementById(`liveSpeedLossS${station}`);
    if (!el) return;
    // The completed part's classification is frozen in its table row.
    if (phase === "DONE") {
      el.textContent = "Speed Loss: ดูผลที่บันทึกในตารางชิ้นงาน";
      el.classList.remove("loss-active");
      return;
    }
    const loss = actual == null ? 0 : speedLoss(actual, standard, allowance);
    el.classList.toggle("loss-active", loss > 0);
    el.textContent = `Speed Loss: ${actual == null ? "รอข้อมูล" : loss > 0 ? `+${loss.toFixed(2)} วิ` : "ยังไม่เกินเกณฑ์"} | เกณฑ์ > ${(standard + allowance).toFixed(2)} วิ${minor ? " (Minor Stop)" : paused ? " (Pause)" : ""}`;
  });
}
let tickCounter = 0;
let tickWritePending = false;
setInterval(() => {
  const isPaused = state.machine.status === "PAUSED" || recoveryStale(state.machine);

  const manualMinor = state.machine.manualStop && state.machine.status === "MINOR_STOP";
  if (!isPaused && !manualMinor) {
    if (s1SegmentStart !== null) {
      const totalMs1 = s1AccumulatedMs + Math.max(0, Date.now() - s1SegmentStart);
      setText("liveTimerS1", `${(totalMs1 / 1000).toFixed(2)} วินาที`);
    }
    if (s2SegmentStart !== null) {
      const totalMs2 = s2AccumulatedMs + Math.max(0, Date.now() - s2SegmentStart);
      setText("liveTimerS2", `${(totalMs2 / 1000).toFixed(2)} วินาที`);
    }
  }

  if(recoveryStale(state.machine)){
    if(state.machine.cyclePhase==="S1_RUN")setText("liveTimerS1",`${(state.machine.s1AccumulatedMs/1000).toFixed(2)} วินาที`);
    if(state.machine.cyclePhase==="S2_RUN")setText("liveTimerS2",`${(state.machine.s2AccumulatedMs/1000).toFixed(2)} วินาที`);
  }
  renderLiveSpeedLoss();
  if (state.machine.recoveryUsb || boardConnecting || state.machine.recoverySimArm) renderRecoveryControls();
  if (recoveryStale(state.machine)) publishTwin3D();
  if (manualMinor) renderMinorTimer();
  tickCounter++;
  if (tickCounter >= 10) {
    tickCounter = 0;
    if (manualMinor) { renderOeeOnly(); return; }
    if (!state.machine.hasStarted || isPaused || !isFirebaseConnected || machineCommandPending || state.machine.recoveryPending || (state.machine.recoveryUsb && !usbOwner())) return;

    const now = Date.now();
    if (tickWritePending || now - Math.max(lastSyncedTickTs, state.machine.lastTickTs || 0) < 920) return;
    tickWritePending = true;
    let previousStatus;
    runTransaction(ref(db, "cnc_oee_project/machine"), current => {
      previousStatus = current?.status;
      const patch = machineTickPatch(current, state.settings, now);
      return patch ? { ...current, ...patch } : undefined;
    }, { applyLocally: false }).then(result => {
      if (!result.committed) return;
      const m = result.snapshot.val();
      lastSyncedTickTs = Number(m.lastTickTs) || now;
      if (previousStatus && previousStatus !== m.status) {
        const title = m.status === "SETUP" ? "เข้าสู่ Setup" : m.status === "BREAKDOWN" ? "เข้าสู่ Breakdown" : "กลับสู่ Running";
        logEvent("machine",title,`เวลารอ ${m.idleSeconds || 0} วิ · เกณฑ์อัตโนมัติ`,m.status === "BREAKDOWN" ? "danger" : m.status === "SETUP" ? "warn" : "info",`tick_${now}`,now);
      }
      if (m.status === "SETUP") { cycleSetupSec += 1; currentCycleInterrupted = true; }
      else if (m.status === "BREAKDOWN") { cycleBreakdownSec += 1; currentCycleInterrupted = true; }
      else if (m.s1StartTs != null || m.s2StartTs != null) cycleRunSec += 1;
    }).catch(err => console.warn("Machine tick not saved:", err)).finally(() => { tickWritePending = false; });
  }
}, 100);

// =========================================================
// 3. ปุ่มควบคุมเครื่องจักร: Start / Stop / Pause (ซิงค์ทุกหน้าจอ)
// =========================================================
async function writeMachineCommand(makePatch) {
  if (machineCommandPending || usbLocked()) return false;
  if (!isFirebaseConnected) { alert("กรุณารอการเชื่อมต่อ Firebase ก่อนครับ"); return false; }
  const now = Date.now();
  machineCommandPending = true;
  [btnStartMachine, btnStopMachine, btnPauseSystem].forEach(btn => { if (btn) btn.disabled = true; });
  try {
    let before;
    const result = await runTransaction(ref(db, "cnc_oee_project/machine"), current => {
      const machine = current || { ...state.machine };
      if(machine.recoveryUsb)return;
      before = machine;
      const patch = makePatch(machine, now);
      return patch ? { ...machine, ...patch } : undefined;
    }, { applyLocally: false });
    if (result.committed) {
      const m = result.snapshot.val();
      if (m.status === "MINOR_STOP" && before?.status !== "MINOR_STOP") logEvent("machine","เริ่ม Minor Stop",`กดหยุดด้วยตนเอง · ${m.manualMinorReason || "ไม่ระบุ"}`,"warn",`minor_${now}`,now);
      else if (m.status === "PAUSED") logEvent("machine","Pause ระบบ","ไม่นับเวลา OEE","info",`pause_${now}`,now);
      else if (m.status === "RUNNING" && before?.status !== "RUNNING") logEvent("machine",before?.status === "MINOR_STOP" ? "สิ้นสุด Minor Stop / Start" : "Start เดินเครื่อง",before?.status === "MINOR_STOP" ? `หยุด ${activeMinorStopSeconds(before,now).toFixed(2)} วิ · ${before.manualMinorReason || "ไม่ระบุ"}` : "เริ่มจับเวลาผลิต", "info",`start_${now}`,now);
      return true;
    }
    return false;
  } catch (err) {
    alert("เปลี่ยนสถานะเครื่องไม่สำเร็จ: " + err.message);
    return false;
  } finally {
    machineCommandPending = false;
    calculateAndRender();
  }
}

const btnStartMachine = document.getElementById("btnStartMachine");
const btnStopMachine = document.getElementById("btnStopMachine");
const btnPauseSystem = document.getElementById("btnPauseSystem");
// Choose re-entry only for a cycle in progress. Normal stops can use immediate resume.
function recoveryChoice() {return document.getElementById("recoveryResumeMode")?.value || "sensor";}
btnStartMachine?.addEventListener("click", async () => {
  const wasMinor = state.machine.manualStop && state.machine.status === "MINOR_STOP";
  if (usbLocked()) {
    if (!canUsbCommand()) return;
    if(boardInfo&&boardLastRevision!==boardInfo.revision){alert("รอซิงค์สถานะบอร์ดกับ Firebase ก่อน Start");return;}
    const sensor = activeSensor(boardInfo?.phase);
    const arm = sensor && (state.machine.recoveryRestoredId || recoveryChoice()==="sensor" || boardInfo?.phase==="IN_S1");
    if (wasMinor) await recoveryAction(arm ? "ARM" : "CONTINUE", arm ? sensor : undefined);
    else await recoveryAction("START");
    return;
  }
  const choice = recoveryChoice();
  if (wasMinor && (choice === "sensor" || state.machine.recoveryRestoredId) && activeSensor(state.machine.cyclePhase)) {
    const armed = await writeMachineCommand(m => {
      const sensor = activeSensor(m.cyclePhase);
      return m.manualStop && sensor ? {recoverySimArm:sensor} : null;
    });
    if (armed) setText("arduinoSerialLog", `โหมดจำลอง · กด Sensor ${activeSensor(state.machine.cyclePhase)} อีกครั้งเพื่อจับเวลาชิ้นงานเดิมต่อ`);
    return;
  }
  if (await writeMachineCommand((m,now)=>{const patch=resumePatch(m,now);return patch?{...patch,manualMinorReason:"",recoverySimArm:0}:null;})) {
    if (!wasMinor) sendToArduino(`N,${Object.keys(state.parts).length + 1}`);
    else scheduleAutoSyncToSheet();
  }
});
btnStopMachine?.addEventListener("click", async () => {
  const reason=document.getElementById("minorReason")?.value || "ไม่ระบุ";
  const choice=document.getElementById("recoveryResumeMode");if(choice)choice.value="sensor";
  if (usbLocked()) {if(canUsbCommand()){pendingMinorReason=reason;await recoveryAction("MINOR");}return;}
  await writeMachineCommand((m,now)=>{const patch=minorStopPatch(m,now);return patch?{...patch,manualMinorReason:reason,recoverySimArm:0}:null;});
});
btnPauseSystem?.addEventListener("click", async () => {
  if(usbLocked()){if(canUsbCommand())await recoveryAction("PAUSE");return;}
  await writeMachineCommand((machine, now) => {
    if (machine.manualStop || machine.status === "PAUSED" || machine.status === "MINOR_STOP") return null;
    return {
      status: "PAUSED", lastTickTs: now,
      s1AccumulatedMs: stationElapsedMs(machine.s1AccumulatedMs, machine.s1StartTs, now),
      s2AccumulatedMs: stationElapsedMs(machine.s2AccumulatedMs, machine.s2StartTs, now),
      s1StartTs: null, s2StartTs: null
    };
  });
});
async function resumeSimSensor(sensor){
  if(usbLocked()||!state.machine.manualStop||state.machine.recoverySimArm!==sensor)return false;
  if(await writeMachineCommand((m,now)=>{
    if(!m.manualStop || Number(m.recoverySimArm)!==sensor || activeSensor(m.cyclePhase)!==sensor)return null;
    const patch=resumePatch(m,now);
    if(!patch)return null;
    // The S1-enter phase has not started a timer yet.
    if(m.cyclePhase==="S1_ENTER")Object.assign(patch,{cyclePhase:"S1_RUN",expectedSensor:2,s1StartTs:now,manualMinorCycleSec:patch.manualMinorCycleSec+activeMinorStopSeconds(m,now),minorAffectedS1:true,twinEvent:"S1_START",twinEventId:makeTwinEventId()});
    return {...patch,recoverySimArm:0,manualMinorReason:""};
  })){
    scheduleAutoSyncToSheet();setText("arduinoSerialLog",`จำลองวางชิ้นงานเดิมที่ Sensor ${sensor} · จับเวลาต่อจากค่าเดิม`);return true;
  }
  return false;
}

// =========================================================
// 4. ฟังก์ชันทำงานอัตโนมัติเมื่อรับสัญญาณ Sensor 1 -> 2 -> 3
// =========================================================
function updateSimulatorButtons() {
  const btnS1 = document.getElementById("btnSimSensor1");
  const btnS2 = document.getElementById("btnSimSensor2");
  const btnS3 = document.getElementById("btnSimSensor3");
  const btnResetCyc = document.getElementById("btnSimResetCycle");
  if (!btnS1 || !btnS2 || !btnS3) return;

  const isPausedOrStopped = state.machine.status === "PAUSED" || state.machine.manualStop || machineCommandPending;

  btnS1.classList.remove("sim-step-ready");
  btnS2.classList.remove("sim-step-ready");
  btnS3.classList.remove("sim-step-ready");
  const labels=["1️⃣ กด Sensor 1 (เริ่มจับเวลา S1)","2️⃣ กด Sensor 2 (จบ S1 ➔ เริ่ม S2)","3️⃣ กด Sensor 3 (จบ S2 ➔ บันทึกชิ้นงาน)"];
  [btnS1,btnS2,btnS3].forEach((btn,i)=>{if(btn.textContent.trim()!==labels[i])btn.textContent=labels[i];});

  if (usbLocked()) {
    btnS1.disabled=btnS2.disabled=btnS3.disabled=true;
    if(btnResetCyc)btnResetCyc.disabled=!canUsbCommand()||machineCommandPending||state.machine.manualStop||state.machine.recoveryPending||!activeSensor(state.machine.cyclePhase);
    return;
  }
  if(state.machine.recoverySimArm && state.machine.manualStop&&!machineCommandPending){
    const sensor=state.machine.recoverySimArm;
    btnS1.disabled=sensor!==1;btnS2.disabled=sensor!==2;btnS3.disabled=true;
    const target=sensor===1?btnS1:sensor===2?btnS2:null;
    if(target){target.textContent=`↻ Sensor ${sensor} · วางชิ้นงานกลับ / จับเวลาต่อ`;target.classList.add("sim-step-ready");}
    if(btnResetCyc)btnResetCyc.disabled=true;
    return;
  }
  if (isPausedOrStopped) {
    btnS1.disabled = true;
    btnS2.disabled = true;
    btnS3.disabled = true;
    if (btnResetCyc) btnResetCyc.disabled = state.machine.manualStop || machineCommandPending || expectedSensor === 1;
    return;
  }

  btnS1.disabled = expectedSensor !== 1;
  btnS2.disabled = expectedSensor !== 2;
  btnS3.disabled = expectedSensor !== 3;
  if (btnResetCyc) btnResetCyc.disabled = (expectedSensor === 1);

  if (expectedSensor === 1) btnS1.classList.add("sim-step-ready");
  else if (expectedSensor === 2) btnS2.classList.add("sim-step-ready");
  else if (expectedSensor === 3) btnS3.classList.add("sim-step-ready");
}

function triggerSensor1Enter() {
  if(usbLocked()) return;
  const evtId = makeTwinEventId();
  lastHandledTwinEventId = evtId;

  if (window.DigitalTwinCNC) {
    window.DigitalTwinCNC.onSensor1Enter();
  }

  update(ref(db, "cnc_oee_project/machine"), {
    cyclePhase: "S1_ENTER",
    twinEvent: "S1_ENTER",
    twinEventId: evtId
  });
}

async function triggerSensor1() {
  if(usbLocked()||expectedSensor!==1)return;
  const evtId=makeTwinEventId();
  await writeMachineCommand((m,now)=>{
    if(m.manualStop||m.status==="PAUSED"||m.expectedSensor!==1||m.recoveryRestoredId)return null;
    return {status:"RUNNING",idleSeconds:0,expectedSensor:2,cyclePhase:"S1_RUN",s1AccumulatedMs:0,s1StartTs:now,s2AccumulatedMs:0,s2StartTs:null,recordedT1:0,lastRecordedT2:0,manualMinorCycleSec:0,minorAffectedS1:false,minorAffectedS2:false,recoveryCycleKey:evtId,recoveryLastCompletedId:"",recoveryLastCompletedKey:"",recoveryLastCompletedPiece:0,recoveryCycleSetupSec:0,recoveryCycleBreakdownSec:0,twinEvent:"S1_START",twinEventId:evtId,lastTickTs:now};
  });
  currentCycleInterrupted=false;cycleRunSec=cycleSetupSec=cycleBreakdownSec=0;
}
async function triggerSensor2(exactT1=null) {
  if(usbLocked()||expectedSensor!==2)return;
  const evtId=makeTwinEventId();
  await writeMachineCommand((m,now)=>{
    if(m.manualStop||m.status==="PAUSED"||m.expectedSensor!==2||m.cyclePhase!=="S1_RUN")return null;
    const t1=recordedStationSeconds(exactT1,m.s1AccumulatedMs,m.s1StartTs,m.minorAffectedS1,now);
    return {expectedSensor:3,cyclePhase:"S2_RUN",s1AccumulatedMs:0,s1StartTs:null,s2AccumulatedMs:0,s2StartTs:now,recordedT1:t1,twinEvent:"S2_ENTER",twinEventId:evtId,lastTickTs:now};
  });
}
async function triggerSensor3(exactT1=null,exactT2=null) {
  if(usbLocked()||expectedSensor!==3||machineCommandPending||!isFirebaseConnected)return false;
  machineCommandPending=true;calculateAndRender();const now=Date.now(),evtId=makeTwinEventId();
  try{
    const result=await ledgerTransaction(root=>{
      const m=root?.machine;if(!m||m.recoveryUsb||m.manualStop||m.status==="PAUSED"||m.expectedSensor!==3||m.cyclePhase!=="S2_RUN")return;
      const id=m.recoveryRestoredId||partKey(nextPieceNumber(root.parts));
      const t1=!m.minorAffectedS1&&exactT1!==null&&Number.isFinite(exactT1)?Number(exactT1.toFixed(2)):Number(m.recordedT1||0);
      const t2=recordedStationSeconds(exactT2,m.s2AccumulatedMs,m.s2StartTs,m.minorAffectedS2,now);
      const prior=root.recoveryArchive?.[id];
      return completionRoot(root,{id,key:m.recoveryCycleKey||evtId,t1,t2,minor:Number(m.manualMinorCycleSec||0),setup:Number(prior?.cycleSetupSec||0)+cycleSetupSec,breakdown:Number(prior?.cycleBreakdownSec||0)+cycleBreakdownSec,run:t1+t2,now,eventId:evtId,attempt:Number(prior?.recoveryAttempt||0)+1});
    });
    if(!result.committed)throw new Error("รอบการผลิตไม่ตรงกัน · ไม่บันทึกชิ้นงานซ้ำ");
    const m=result.snapshot.val().machine,id=m.recoveryLastCompletedId;
    cycleRunSec=cycleSetupSec=cycleBreakdownSec=0;currentCycleInterrupted=false;
    logEvent("production",`ผลิต ${id} สำเร็จ`,`Station 2 ${m.lastRecordedT2.toFixed(2)} วิ · บันทึกทันที`,"info",evtId,now);
    setText("arduinoSerialLog",`บันทึก ${id} สำเร็จ · หาก S3 ตรวจผิด ให้กด Minor Stop แล้วกู้คืนชิ้นล่าสุด`);
    scheduleAutoSyncToSheet();return true;
  }catch(err){alert("บันทึกไม่สำเร็จ: "+err.message);return false;}
  finally{machineCommandPending=false;calculateAndRender();}
}

function resetCycleState(syncToFirebase = true) {
  const evtId = makeTwinEventId();
  const resetLocal = () => {
    lastHandledTwinEventId = evtId;
    expectedSensor = 1;
    s1AccumulatedMs = 0; s1SegmentStart = null;
    s2AccumulatedMs = 0; s2SegmentStart = null; recordedT1 = 0;
    updateSimulatorButtons();
    setText("liveTimerS1", "0.00 วินาที");
    setText("liveTimerS2", "0.00 วินาที");
    setText("statusTimerS1", "รอวัตถุออกจาก Sensor 1...");
    setText("statusTimerS2", "รอวัตถุออกจาก Sensor 2...");
    window.DigitalTwinCNC?.reset();
  };
  if (!syncToFirebase) { resetLocal(); return Promise.resolve(); }
  if(state.machine.recoveryRestoredId)return Promise.reject(new Error("มีชิ้นงานกู้คืนค้างอยู่ กรุณาผลิตต่อให้เสร็จก่อน Reset รอบ"));
  return update(ref(db, "cnc_oee_project/machine"), {
    expectedSensor: 1,cyclePhase: "IDLE",s1AccumulatedMs: 0,s1StartTs: null,
    s2AccumulatedMs: 0,s2StartTs: null,recordedT1: 0,lastRecordedT2: 0,
    manualMinorCycleSec: 0,minorAffectedS1: false,minorAffectedS2: false,recoverySimArm:0,recoveryLastCompletedId:"",recoveryLastCompletedKey:"",recoveryLastCompletedPiece:0,
    twinEvent: "RESET",twinEventId: evtId
  }).then(resetLocal);
}

// ผูกเหตุการณ์ปุ่มกดจำลองเซ็นเซอร์ 1 -> 2 -> 3
const btnSimSensor1 = document.getElementById("btnSimSensor1");
const btnSimSensor2 = document.getElementById("btnSimSensor2");
const btnSimSensor3 = document.getElementById("btnSimSensor3");
const btnSimResetCycle = document.getElementById("btnSimResetCycle");

if (btnSimSensor1) {
  btnSimSensor1.addEventListener("click", async () => {
    if(usbLocked())return;
    if(state.machine.manualStop && state.machine.recoverySimArm){await resumeSimSensor(1);return;}
    if (state.machine.status === "PAUSED" || state.machine.manualStop || machineCommandPending) return;
    await triggerSensor1();
    setText("arduinoSerialLog", "🧪 [โหมดจำลอง] กด Sensor 1 ➔ เริ่มจับเวลา Station 1... (กด Sensor 2 เมื่อพร้อมส่งต่อ)");
  });
}

if (btnSimSensor2) {
  btnSimSensor2.addEventListener("click", async () => {
    if(usbLocked())return;
    if(state.machine.manualStop && state.machine.recoverySimArm){await resumeSimSensor(2);return;}
    if (state.machine.status === "PAUSED" || state.machine.manualStop || machineCommandPending) return;
    await triggerSensor2();
    setText("arduinoSerialLog", `🧪 [โหมดจำลอง] กด Sensor 2 ➔ จบ S1 (${recordedT1.toFixed(2)} วิ) และเริ่มจับเวลา Station 2...`);
  });
}

if (btnSimSensor3) {
  btnSimSensor3.addEventListener("click", async () => {
    if(usbLocked())return;
    if(state.machine.manualStop && state.machine.recoverySimArm){await resumeSimSensor(3);return;}
    if (state.machine.status === "PAUSED" || state.machine.manualStop || machineCommandPending) return;
    setText("arduinoSerialLog", "🧪 [โหมดจำลอง] กด Sensor 3 ➔ จบงาน · กำลังบันทึกชิ้นงาน");
    await triggerSensor3();
  });
}

// Confirm against the loaded Manager PIN on each user-initiated data reset.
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
if (btnSimResetCycle) {
  btnSimResetCycle.addEventListener("click", () => {
    if (state.machine.manualStop || machineCommandPending) return;
    if(state.machine.recoveryRestoredId){alert("กรุณาผลิตชิ้นงานที่กู้คืนให้เสร็จก่อนรีเซ็ตรอบ");return;}
    requestReset({heading:"รีเซ็ตรอบการผลิตปัจจุบัน",message:"ยืนยันการล้างรอบที่กำลังจับเวลาอยู่ ไม่ลบชิ้นงานที่ผลิตเสร็จแล้ว",run:()=>withResetLock(async()=>{
      if(state.machine.manualStop)throw new Error("กรุณาออกจาก Minor Stop ก่อนรีเซ็ตรอบ");
      if(usbLocked()){
        if(!canUsbCommand())throw new Error("ต้องรีเซ็ตจากคอมที่ต่อ USB เท่านั้น");
        await boardCommand("RESET");await boardQueue;
      }else await resetCycleState(true);
      cycleRunSec=0;cycleSetupSec=0;cycleBreakdownSec=0;currentCycleInterrupted=false;
      setText("arduinoSerialLog", "↺ รีเซ็ตรอบปัจจุบันเรียบร้อย พร้อมเริ่มกด Sensor 1 ใหม่ครับ");
      logEvent("machine","Reset รอบปัจจุบัน","ยืนยันด้วยรหัสผู้จัดการ · ไม่ลบชิ้นงานที่ผลิตเสร็จแล้ว","warn");
    })});
  });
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

    if (std1 <= 0 || std2 <= 0 || setupT <= 0 || breakdownT <= 0) {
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

    update(ref(db, "cnc_oee_project/settings"), {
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
    }).then(() => {
      dirtySettings.clear();
      alert("บันทึกการตั้งค่าทั้งหมด รวม Speed Loss เรียบร้อยแล้ว!");
    }).catch(err => alert("บันทึกไม่สำเร็จ: " + err.message));
  });
}

const btnResetAllData = document.getElementById("btnResetAllData");
if (btnResetAllData) {
  btnResetAllData.addEventListener("click", () => {
    requestReset({heading:"ล้างข้อมูลการผลิตทั้งหมด",message:"ข้อมูลเวลาและชิ้นงานทั้งหมดจะถูกล้าง รวมถึงรายงาน Google Sheets เมื่อซิงค์ครั้งถัดไป ควรสำรองข้อมูลก่อนดำเนินการ ประวัติเหตุการณ์และค่าตั้งจะยังอยู่",run:()=>withResetLock(async()=>{
    if(usbLocked())throw new Error("กรุณาหยุดอย่างปลอดภัยและออกจากโหมด USB ก่อนล้างข้อมูลทั้งหมด");
    const evtId = makeTwinEventId();
    lastHandledTwinEventId = evtId;

    await update(rootRef, {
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
        twinEventId: evtId,
        lastTickTs: Date.now()
      },
      parts: null, recoveryArchive: null
    });
    resetCycleState(false);
    currentCycleInterrupted = false;
    cycleRunSec = 0;
    cycleSetupSec = 0;
    cycleBreakdownSec = 0;
    resetQCSelection();
    sendToArduino("N,1");

    setText("arduinoSerialLog", "สถานะเซ็นเซอร์: กดปุ่ม '▶ เดินเครื่อง (Start)' ด้านบน แล้วกดปุ่มจำลอง Sensor 1 ➔ 2 ➔ 3 เพื่อทดสอบได้ทันทีครับ");

    logEvent("machine","Reset การผลิต","ยืนยันด้วยรหัสผู้จัดการ · ล้างตัวนับและชิ้นงานตามคำสั่ง · ประวัติ V8 ยังอยู่","warn",evtId);
    alert("รีเซ็ตข้อมูลการผลิตเรียบร้อยแล้ว");
    })});
  });
}

// =========================================================
// 6. คำนวณสูตร OEE และอัปเดตหน้าจอทั้งหมด
// =========================================================
function renderMinorTimer() {
  const now = monitorNow();
  const active = state.machine.manualStop && state.machine.status === "MINOR_STOP";
  setText("displayMinorStopTime", totalMinorStopSeconds(state.machine, now).toFixed(2));
  setText("displayMinorStopCount", state.machine.manualMinorCount);
  setText("minorCurrentTime", activeMinorStopSeconds(state.machine, now).toFixed(2));
  const tracked = active && Number(state.machine.manualMinorStartedAt) > 0;
  const armed = state.machine.recoveryMode==="ARMED" ? state.machine.recoveryArmSensor : state.machine.recoverySimArm;
  const waitText = armed ? `รอชิ้นงานผ่าน Sensor ${armed} • ยังนับ Minor Stop` : "กำลังจับเวลา • กด Start เพื่อเดินเครื่องต่อ";
  setText("minorStopSummary", tracked ? waitText : active ? "การหยุดจากรุ่นเดิม • กด Start ก่อนเริ่มนับใหม่" : "นับจากปุ่ม Minor Stop เท่านั้น • รวมใน Performance");
  setText("minorLiveState", tracked ? "กำลังนับเวลา" : active ? "สถานะเดิม" : "พร้อมบันทึก");
  document.getElementById("minorLossPanel")?.classList.toggle("is-timing", tracked);
  if (active) setText("idleMonitorText", tracked ? `Minor Stop: ${activeMinorStopSeconds(state.machine, now).toFixed(2)} วิ | ${armed ? `รอ Sensor ${armed}` : "กด Start เพื่อผลิตต่อ"}` : "กด Start เพื่อออกจากสถานะหยุดของรุ่นเดิม");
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
  const { perfS1, perfS2, perfTotal } = calculatePerformance(t1, t2, n, state.settings, minorTotal);
  const qualityS1 = n ? q1 / (100 * n) : 1, qualityS2 = n ? q2 / (100 * n) : 1;
  const qualityTotal = (qualityS1 + qualityS2) / 2;
  const metrics = { availability, perfS1, perfS2, perfTotal, qualityS1, qualityS2, qualityTotal,
    oeeS1: availability * perfS1 * qualityS1, oeeS2: availability * perfS2 * qualityS2,
    oeeTotal: availability * perfTotal * qualityTotal, minorStopSeconds: minorTotal };
  renderOeeValues(metrics);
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
  setText("displayRunTime", state.machine.runSeconds);
  setText("displayMinorStopTime", minorTotal.toFixed(2));
  setText("displayMinorStopCount", state.machine.manualMinorCount);
  renderMinorTimer();
  setText("displaySetupTime", state.machine.setupSeconds);
  setText("displayBreakdownTime", state.machine.breakdownSeconds);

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

  const { perfS1, perfS2, perfTotal } = calculatePerformance(sumActualT1, sumActualT2, totalParts, state.settings, minorTotal);

  const qualityS1 = totalParts > 0 ? (sumQS1 / (totalParts * 100)) : 1;
  const qualityS2 = totalParts > 0 ? (sumQS2 / (totalParts * 100)) : 1;
  const qualityTotal = (qualityS1 + qualityS2) / 2;

  setText("goodPartsSummary", `Q1: ${(qualityS1 * 100).toFixed(0)}% | Q2: ${(qualityS2 * 100).toFixed(0)}%`);

  const oeeS1 = availability * perfS1 * qualityS1;
  const oeeS2 = availability * perfS2 * qualityS2;
  const oeeTotal = availability * perfTotal * qualityTotal;

  renderOeeValues({ availability, perfS1, perfS2, perfTotal, qualityS1, qualityS2, qualityTotal, oeeS1, oeeS2, oeeTotal });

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
let isInitialTriggerLoad = true;
let lastFirebaseTriggerTs = null;

function handleArduinoSignal(rawText) {
  if(usbLocked())return;
  const clean = String(rawText || "").trim();
  if (!clean) return;

  const logEl = document.getElementById("arduinoSerialLog");
  const timeStr = new Date().toLocaleTimeString("th-TH");

  if (clean.startsWith("LIVE,")) {
    const liveParts = clean.split(",");
    if (logEl && !logEl.dataset.lockEvt) {
      logEl.textContent = `🟢 รับสัญญาณจากบอร์ดปกติ (${timeStr}) | สถานะบอร์ด: ${liveParts[2] || "-"} (Sec ${liveParts[1] || "0"})`;
    }
    return;
  }

  if (logEl) {
    logEl.dataset.lockEvt = "1";
    logEl.textContent = `📡 เหตุการณ์จากบอร์ด (${timeStr}): "${clean}"`;
    clearTimeout(logEl._unlockTimer);
    logEl._unlockTimer = setTimeout(() => {
      delete logEl.dataset.lockEvt;
    }, 3000);
  }

  if (clean === "READY") {
    const nextNum = Object.keys(state.parts).length + 1;
    sendToArduino(`N,${nextNum}`);
    if (logEl) logEl.textContent += ` ➔ ซิงค์เลขชิ้นงาน P${String(nextNum).padStart(4, "0")} ไปที่จอ LCD แล้ว`;
    return;
  }

  if (state.machine.status === "PAUSED" || state.machine.manualStop || machineCommandPending) {
    if (logEl) {
      logEl.textContent += " ⚠️ (กรุณากดปุ่ม '▶ เดินเครื่อง (Start)' สีเขียวด้านบนก่อนครับ)";
    }
    return;
  }

  const parts = clean.split(",");
  if (parts[0] === "EVT") {
    const evtName = parts[1];

    if (evtName === "SECTION" && parts[2] === "1") {
      triggerSensor1Enter();
      if (logEl) logEl.textContent += " ➔ วัตถุบัง Sensor 1 (รอปล่อยผ่านเพื่อเริ่มจับเวลา)";
    } else if (evtName === "T1_START") {
      expectedSensor = 1;
      triggerSensor1();
      if (logEl) logEl.textContent += " ➔ เริ่มจับเวลา Station 1";
    } else if (evtName === "T1_DONE") {
      const t1Val = parseFloat(parts[2]);
      expectedSensor = 2;
      triggerSensor2(t1Val);
      if (logEl) logEl.textContent += ` ➔ จบ S1 (${t1Val} วิ) เริ่มจับเวลา Station 2`;
    } else if (evtName === "T2_START") {
      if (expectedSensor === 2) triggerSensor2();
    } else if (evtName === "CYCLE_DONE") {
      const t1Val = parseFloat(parts[2]);
      const t2Val = parseFloat(parts[3]);
      expectedSensor = 3;
      triggerSensor3(t1Val, t2Val);
      if (logEl) logEl.textContent += ` ➔ จบชิ้นงาน (T1: ${t1Val}วิ, T2: ${t2Val}วิ) บันทึกแล้ว!`;
    } else if (evtName === "WARN") {
      const reason = parts[2] || "";
      if (reason === "S2_MISSED" || reason === "STUCK_RESET") {
        resetCycleState(true).catch(err=>console.warn("Automatic cycle recovery failed:",err));
      }
      if (logEl) logEl.textContent += ` ⚠️ แจ้งเตือน: ${reason}`;
    }
    return;
  }

  const upper = clean.toUpperCase();
  if (upper === "1" || upper === "S1") { expectedSensor = 1; triggerSensor1(); }
  else if (upper === "2" || upper === "S2") { expectedSensor = 2; triggerSensor2(); }
  else if (upper === "3" || upper === "S3") { expectedSensor = 3; triggerSensor3(); }
}

// V3.3 direct Web Serial: acknowledged commands + snapshots. Other tabs only observe.
function renderRecoveryControls(){
  const m=state.machine, locked=usbLocked(), ready=canUsbCommand(), stale=recoveryStale(m);
  const armed=m.recoveryMode==="ARMED"?m.recoveryArmSensor:m.recoverySimArm;
  const panel=document.getElementById("recoveryControls"), options=document.getElementById("recoveryResumeOptions");
  const candidate=rollbackCandidate({machine:m,parts:state.parts},locked);
  const rb=document.getElementById("btnRollbackLatest");
  if(rb){rb.hidden=!candidate;rb.disabled=machineCommandPending||!isFirebaseConnected||locked&&!ready; if(candidate)rb.textContent=`↶ กู้คืน ${candidate.id} · Station 2 (${Number(candidate.t2).toFixed(2)} วิ)`;}
  const rollbackHint=document.getElementById("rollbackHint");if(rollbackHint){rollbackHint.hidden=!candidate; if(candidate)rollbackHint.textContent=`หากชิ้นงานกระเด็นผ่าน S3 ให้กดกู้คืนก่อน Start · ถอนยอดผลิตชั่วคราวและใช้เลขเดิม${candidate.qUpdatedAt?" · มี QC เดิม ควรตรวจซ้ำหลังผลิตต่อ":""}`;}
  const choice=document.getElementById("recoveryResumeMode");if(choice){choice.disabled=!!m.recoveryRestoredId;if(m.recoveryRestoredId)choice.value="sensor";}
  if(panel)panel.hidden=!(locked||m.manualStop);
  if(options)options.hidden=!m.manualStop||!!armed||locked&&!ready||!activeSensor(m.cyclePhase);
  const simResume=document.getElementById("btnSimRecoveryResume");
  if(simResume){simResume.hidden=locked||!m.manualStop||!m.recoverySimArm;simResume.disabled=machineCommandPending||!isFirebaseConnected;simResume.textContent=`↻ จำลอง Sensor ${m.recoverySimArm} · วางชิ้นงานกลับ`;}
  const simHint=document.getElementById("simRecoveryHint");
  if(simHint){simHint.hidden=locked||!m.manualStop;simHint.textContent=m.recoverySimArm?`กด Sensor ${m.recoverySimArm} ที่เปิดอยู่เพื่อจับเวลาต่อทันที (จำลองชิ้นงานกลับ)` : activeSensor(m.cyclePhase)?"กด Start ด้านบนก่อน จากนั้นกดเซ็นเซอร์ของสถานีเดิมอีกครั้ง":"รอบก่อนจบแล้ว / ยังไม่มีชิ้นงาน · กด Start เพื่อเริ่มรอบใหม่";}
  const cancel=document.getElementById("btnDisarmRecovery");if(cancel){cancel.hidden=!armed;cancel.disabled=machineCommandPending||locked&&!ready;}
  const confirmBtn=document.getElementById("btnConfirmOutput");if(confirmBtn){confirmBtn.hidden=!m.recoveryPending||m.recoveryWaitAck;confirmBtn.disabled=!ready||machineCommandPending;}
  const detach=document.getElementById("btnReleaseRecoveryUsb");if(detach){detach.hidden=!m.recoveryUsb;detach.disabled=machineCommandPending||(!usbOwner()&&!stale)||(!window.OEE_UI?.isManager);}
  if(locked){
    if(!ready||machineCommandPending){[btnStartMachine,btnStopMachine,btnPauseSystem].forEach(b=>{if(b)b.disabled=true;});}
    else {
      btnStartMachine.disabled=!!armed||m.recoveryPending||(!m.manualStop&&m.status!=="PAUSED");
      btnStopMachine.disabled=m.manualStop||m.status==="PAUSED";
      btnPauseSystem.disabled=m.manualStop||m.status==="PAUSED"||m.recoveryPending;
    }
  }else if(armed){btnStartMachine.disabled=true;}
  if(armed){setText("btnStartMachine",`รอ Sensor ${armed} ...`);setText("machineStateText",`สถานะ: MINOR STOP · รอชิ้นงานเดิมผ่าน Sensor ${armed}`);}
  else if(m.recoveryPending){setText("machineStateText",m.recoveryWaitAck?"รอบเสร็จ · รอบันทึกฐานข้อมูล":"ตรวจพบ S3 · กำลังส่งข้อมูล");}
  else if(stale){setText("machineStateText","สัญญาณ USB ขาด / ข้อมูลไม่สด · ตรวจสอบที่เครื่องจริง");}
  let text="กด Minor Stop เพื่อพักเวลาของชิ้นงานเดิม";
  if(boardConnecting)text="กำลังเชื่อมต่อและตรวจเวอร์ชันเฟิร์มแวร์ V3.3...";
  else if(stale)text="สัญญาณบอร์ดขาด · หยุดเครื่องจริงอย่างปลอดภัย ตรวจสอบ USB แล้วเชื่อมต่อใหม่ ไม่สรุปชิ้นงานจากข้อมูลค้าง";
  else if(locked&&!ready)text="โหมดเครื่องจริง · ควบคุมการจับเวลาจากคอมที่ต่อ USB เท่านั้น";
  else if(m.recoveryWaitAck)text="บอร์ดกำลังบันทึก · กด Minor Stop ได้ทันที หากกระเด็นออกให้กู้คืนเมื่อบันทึกสำเร็จ";
  else if(m.recoveryPending)text="ตรวจพบ Sensor 3 · กำลังบันทึกชิ้นงาน";
  else if(armed)text=locked?`รอ Sensor ${armed} ตรวจพบชิ้นงานเดิม · จับเวลาต่อเมื่อพบชิ้นงาน ไม่ต้องรอปล่อยผ่าน`:`โหมดจำลอง · กด Sensor ${armed} ในแถบจำลอง หรือปุ่มด้านล่าง เพื่อจับเวลาต่อทันที`;
  else if(candidate)text="ชิ้นงานล่าสุดจบจาก S3 แล้ว · หากกระเด็นออกให้กดกู้คืนด้านล่างก่อน Start";
  else if(m.recoveryRestoredId&&m.manualStop)text="กู้คืนชิ้นงานเดิมแล้ว · กด Start แล้วเลื่อนชิ้นงานผ่าน Sensor 2";
  else if(m.manualStop&&!activeSensor(m.cyclePhase))text="ยังไม่มีรอบที่จับเวลาค้าง หรือรอบก่อนบันทึกเสร็จแล้ว · กด Start เพื่อเริ่มรอบใหม่";
  else if(m.manualStop)text=locked?"วางชิ้นงานอย่างปลอดภัย แล้วกด Start เพื่อรอเซ็นเซอร์ หรือเลือกจับต่อทันทีหากไม่ได้ย้ายชิ้นงาน":"กด Start แล้วกดปุ่ม Sensor ของสถานีเดิมอีกครั้งเพื่อจำลองวางชิ้นงานกลับ หรือเลือกจับเวลาต่อทันที";
  else if(locked)text="USB V3.3 · จับเวลาจาก Arduino · เซ็นเซอร์เดิม S1/S2/S3 · ไม่ใช่ระบบสั่งหยุดมอเตอร์";
  setText("recoveryStatus",text);
}
async function rollbackLatest(){
  if(machineCommandPending||!isFirebaseConnected||!window.OEE_UI?.isManager)return;
  const candidate=rollbackCandidate({machine:state.machine,parts:state.parts},usbLocked());if(!candidate)return;
  if(usbLocked()){
    if(!canUsbCommand())return;
    if(await recoveryAction("RECOVER",Number(candidate.id.slice(1))))setText("arduinoSerialLog",`กู้คืน ${candidate.id} · กด Start แล้ววางชิ้นงานผ่าน S2`);
    return;
  }
  const now=Date.now(),evtId=makeTwinEventId();machineCommandPending=true;calculateAndRender();
  try{
    const result=await ledgerTransaction(root=>rollbackCandidate(root,false)?.id===candidate.id?rollbackRoot(root,now,evtId):undefined);
    if(!result.committed)throw new Error("ไม่สามารถกู้คืนได้ · อาจมีชิ้นงานใหม่หรือสถานะเปลี่ยนแล้ว");
    cycleRunSec=cycleSetupSec=cycleBreakdownSec=0;currentCycleInterrupted=false;
    logEvent("production",`กู้คืน ${candidate.id}`,`ยกเลิกการจบจาก S3 · คืนเวลา ${candidate.t2} วิ`,"warn",evtId,now);
    scheduleAutoSyncToSheet();setText("arduinoSerialLog",`กู้คืน ${candidate.id} · กด Start แล้วกด Sensor 2`);
  }catch(err){alert(err.message);}finally{machineCommandPending=false;calculateAndRender();}
}
document.getElementById("btnRollbackLatest")?.addEventListener("click",rollbackLatest);
function enqueueBoard(task){
  boardQueue=boardQueue.then(task).catch(err=>{console.error("Cycle recovery:",err);setText("arduinoSerialLog",`V3.3 · ยังซิงค์ไม่สำเร็จ: ${err.message}`);});
  return boardQueue;
}
function boardCommand(action,arg){
  if(!serialWriter||!boardClaimed) return Promise.reject(new Error("ยังไม่เชื่อมต่อ Arduino V3.3"));
  const token=String(++boardSeq),writer=serialWriter;
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{boardAcks.delete(token);reject(new Error("บอร์ดไม่ตอบรับคำสั่ง "+action+" · ตรวจสอบสถานะก่อนลองอีกครั้ง"));},4000);
    boardAcks.set(token,{resolve,reject,timer});
    writer.write(`CMD,${token},${action}${arg===undefined?"":","+arg}\n`).catch(err=>{clearTimeout(timer);boardAcks.delete(token);reject(err);});
  });
}
async function recoveryAction(action,arg){
  if(machineCommandPending||!canUsbCommand())return false;
  machineCommandPending=true;calculateAndRender();
  try{
    await boardCommand(action,arg);await boardQueue;
    if(boardInfo&&boardLastRevision!==boardInfo.revision)throw new Error("บอร์ดตอบรับแล้ว แต่ Firebase ยังไม่ยืนยันสถานะ กรุณารอซิงค์");
    return true;
  }catch(err){alert(err.message);return false;}
  finally{machineCommandPending=false;calculateAndRender();}
}
async function applyBoardSnapshot(b){
  if(!boardClaimed||!isFirebaseConnected)return;
  const now=b.receivedAt||Date.now();
  if(b.revision<boardLastRevision||b.revision===boardLastRevision&&now-boardLastWrite<RECOVERY_HEARTBEAT_MS)return;
  const eventId=makeTwinEventId();let before=null,rolled=false;
  const persisted=boardPersistedMachine||state.machine;
  // RECOVER changes the attempt, not the piece number. Move the old row to an
  // archive and restore the running station in the same root transaction.
  const isRollback=b.phase==="RUN_T2"&&b.mode==="MINOR"&&b.piece>0&&persisted.recoveryLastCompletedId===partKey(b.piece)&&b.attempt>Number(persisted.recoveryAttempt||0);
  let result;
  if(isRollback){
    result=await ledgerTransaction(root=>{
      const m=root?.machine;before=m;rolled=false;
      if(!m?.recoveryUsb||m.recoveryOwner!==recoveryOwner)return;
      if(m.recoveryRestoredId===partKey(b.piece)&&m.recoveryAttempt===b.attempt)return root;
      if(rollbackCandidate(root,true)?.id!==partKey(b.piece))return;
      const r=rollbackRoot(root,now,eventId,true);if(!r)return;
      const restored={...r.machine,recoveryPiece:b.piece};rolled=true;
      return {...r,machine:{...restored,...boardPatch(restored,b,now,pendingMinorReason,eventId)}};
    });
    if(!result.committed)throw new Error("กู้คืน Firebase ไม่สำเร็จ · บอร์ดพักอยู่ ห้ามกด Start จนกว่าข้อมูลตรงกัน");
    const resultRootMachine=result.snapshot.val().machine;result={committed:true,snapshot:{val:()=>resultRootMachine}};
  }else{
    result=await runTransaction(ref(db,"cnc_oee_project/machine"),m=>{
      if(!m?.recoveryUsb||m.recoveryOwner!==recoveryOwner)return;
      before=m;
      const patch=boardPatch(m,b,now,pendingMinorReason,eventId);
      if(b.phase==="WAIT_ACK"&&m.recoveryLastCompletedId===partKey(b.piece)&&m.recoveryLastCompletedKey===m.recoveryCycleKey&&Number(m.recoveryAttempt)===b.attempt){
        // Saving is idempotent, including a MINOR command arriving during ACK.
        return {...m,...patch,cyclePhase:"DONE",expectedSensor:1,s1AccumulatedMs:0,s2AccumulatedMs:0,s1StartTs:null,s2StartTs:null,recordedT1:m.recordedT1,lastRecordedT2:m.lastRecordedT2,manualMinorCycleSec:0,minorAffectedS1:false,minorAffectedS2:false,twinEvent:m.twinEvent,twinEventId:m.twinEventId};
      }
      if(b.piece&&b.phase==="IN_S1"&&Number(m.recoveryPiece)!==b.piece)Object.assign(patch,{recoveryLastCompletedId:"",recoveryLastCompletedKey:"",recoveryLastCompletedPiece:0});
      if(b.phase==="WAIT_S1"&&!b.rollbackPiece&&m.recoveryBoardRollbackPiece)Object.assign(patch,{recoveryLastCompletedId:"",recoveryLastCompletedKey:"",recoveryLastCompletedPiece:0});
      return {...m,...patch};
    },{applyLocally:false});
  }
  if(!result.committed)throw new Error("USB owner ไม่ตรงกัน หรือ Firebase ไม่อนุญาต");
  boardLastRevision=b.revision;boardLastWrite=now;
  const m=result.snapshot.val();boardPersistedMachine=m;
  if(rolled){logEvent("production",`กู้คืน ${partKey(b.piece)}`,`คืนเวลา S2 ${b.t2Ms/1000} วิ · เลขชิ้นงานเดิม`,"warn",eventId,now);scheduleAutoSyncToSheet();}
  else if(before&&!before.manualStop&&m.manualStop)logEvent("machine","เริ่ม Minor Stop",pendingMinorReason,"warn",eventId,now);
  else if(before?.manualStop&&!m.manualStop){logEvent("machine","กู้คืนรอบ / เดินเครื่องต่อ",`Minor Stop ${(b.minorMs/1000).toFixed(2)} วิ · จับเวลาชิ้นงานเดิมต่อ`,"info",eventId,now);scheduleAutoSyncToSheet();}
  else if(before?.recoveryMode!==m.recoveryMode&&m.recoveryMode==="ARMED")logEvent("machine","รอวางชิ้นงานเดิม",`Sensor ${b.armSensor} · Minor Stop ยังนับ`,"warn",eventId,now);
}
async function saveBoardPart(done){
  if(!boardClaimed||!isFirebaseConnected)return;
  // A queued DONE from before rollback must never write the restored cycle.
  if(boardInfo?.phase!=="WAIT_ACK"||boardInfo.piece!==done.piece||boardInfo.attempt!==done.attempt)return;
  const now=Date.now(),evtId=makeTwinEventId(),id=partKey(done.piece);let fresh=false;
  const result=await ledgerTransaction(root=>{
    fresh=false;const m=root?.machine;
    if(!m?.recoveryUsb||m.recoveryOwner!==recoveryOwner||m.recoveryBoardPhase!=="WAIT_ACK"||Number(m.recoveryPiece)!==done.piece||Number(m.recoveryAttempt)!==done.attempt||!m.recoveryCycleKey)return;
    const old=root.parts?.[id];
    const r=completionRoot(root,{id,key:m.recoveryCycleKey,t1:Math.round(done.t1Ms/10)/100,t2:Math.round(done.t2Ms/10)/100,minor:done.cycleMinorMs/1000,setup:Number(m.recoveryCycleSetupSec||0),breakdown:Number(m.recoveryCycleBreakdownSec||0),run:(done.t1Ms+done.t2Ms)/1000,now,eventId:evtId,attempt:done.attempt,board:true});
    fresh=!!r&&!old;return r;
  });
  if(!result.committed)throw new Error("บันทึกไม่สำเร็จ / เลขชิ้นงานไม่ตรง · บอร์ดจะเก็บรอบเดิมไว้");
  boardPersistedMachine=result.snapshot.val().machine;
  if(fresh){logEvent("production",`ผลิต ${id} สำเร็จ`,`S2 ${(done.t2Ms/1000).toFixed(2)} วิ · Minor Stop ${(done.cycleMinorMs/1000).toFixed(2)} วิ`,"info",evtId,now);scheduleAutoSyncToSheet();}
  if(boardInfo?.phase==="WAIT_ACK"&&boardInfo.piece===done.piece&&boardInfo.attempt===done.attempt)await boardCommand("SAVED",done.piece);
}
function handleRecoveryLine(raw){
  const clean=String(raw||"").trim();if(!clean)return;
  // Do not overwrite an unfinished cycle with the boot defaults after a board reset.
  if(clean==="READY,V33"&&boardClaimed){boardClaimed=false;setText("arduinoSerialLog","Arduino เริ่มใหม่ · รอเชื่อมต่ออีกครั้งและตรวจสอบรอบที่ค้าง");void boardPortReader?.cancel().catch(()=>{});return;}
  if(["READY,V32","READY,V321"].includes(clean)&&boardHandshakeReject){boardHandshakeReject(new Error("พบ Arduino V3.2 เดิม · ต้องอัปโหลด V3.3"));return;}
  if(clean.startsWith("ACK33,")){
    const [,token,ack]=clean.split(","),p=boardAcks.get(token);if(p){boardAcks.delete(token);clearTimeout(p.timer);if(ack==="OK")p.resolve();else p.reject(new Error("Arduino: "+ack));}return;
  }
  const b=parseBoardSnapshot(clean);
  if(b){b.receivedAt=Date.now();boardInfo=b;if(boardHandshake){const resolve=boardHandshake;boardHandshake=null;boardHandshakeReject=null;resolve(b);}if(boardClaimed)enqueueBoard(()=>applyBoardSnapshot(b));return;}
  const done=parseBoardDone(clean);if(done&&boardClaimed){const key=`${done.piece}:${done.attempt}`;if(!queuedBoardDone.has(key)){queuedBoardDone.add(key);enqueueBoard(async()=>{try{await saveBoardPart(done);}finally{queuedBoardDone.delete(key);}});}return;}
  if(clean.startsWith("WARN33,")){setText("arduinoSerialLog",`Arduino V3.3 · ${clean.slice(7)}`);logEvent("machine","Arduino แจ้งเตือน",clean.slice(7),"warn");return;}
}
async function readBoardPort(port,reader){
  const decoder=new TextDecoder();let buffer="";
  try{while(true){const {value,done}=await reader.read();if(done)break;if(value){buffer+=decoder.decode(value,{stream:true});const lines=buffer.split(/\r?\n/);buffer=lines.pop();for(const line of lines)handleRecoveryLine(line);if(buffer.length>4096)buffer="";}}}
  catch(err){console.warn("USB disconnected",err);}
  finally{try{reader.releaseLock();}catch{}if(serialPort===port){boardClaimed=false;serialWriter=null;boardInfo=null;boardPortReader=null;const closingWriter=boardPortWriter;boardPortWriter=null;serialPort=null;try{closingWriter?.releaseLock();}catch{}try{await port.close();}catch{}boardHandshakeReject?.(new Error("USB หลุด"));boardHandshake=null;boardHandshakeReject=null;for(const p of boardAcks.values()){clearTimeout(p.timer);p.reject(new Error("USB หลุด"));}boardAcks.clear();const b=document.getElementById("btnConnectArduino");if(b){b.disabled=false;b.textContent="🔌 เชื่อมต่อ Arduino (USB)";}setText("arduinoStatusBadge","USB ขาดการเชื่อมต่อ");try{calculateAndRender();}catch{}}}
}
async function attachBoard(b){
  if(!isFirebaseConnected||!ledgerReady||lastSyncedPartsSignature===null)throw new Error("กรุณารอโหลด Firebase และข้อมูลชิ้นงานก่อนเชื่อมต่อ");
  const now=Date.now(),key=makeTwinEventId();let why="";
  const result=await runTransaction(ref(db,"cnc_oee_project/machine"),m=>{
    m=m||{...state.machine};why="";
    if(m.recoveryUsb&&m.recoveryOwner!==recoveryOwner&&!recoveryStale(m,now)){why="มีคอมอีกเครื่องควบคุม USB อยู่";return;}
    const active=!!activeSensor(m.cyclePhase)||!!m.recoveryPending;
    if(m.manualStop&&(!m.recoveryUsb||b.mode!=="MINOR"&&b.mode!=="ARMED")){why="มี Minor Stop ค้างจากรอบเดิม · อย่าล้างข้อมูลอัตโนมัติ";return;}
    if(active&&(!m.recoveryUsb||b.phase==="WAIT_S1"||Number(m.recoveryPiece)!==b.piece)){why="บอร์ดและเว็บมีรอบค้างไม่ตรงกัน · หยุดเครื่องจริงและยืนยันออกจากโหมด USB/รีเซ็ตรอบด้วย PIN ก่อน";return;}
    if(!active&&b.phase!=="WAIT_S1"){why="บอร์ดมีรอบค้างที่เว็บไม่รู้จัก · ตรวจสอบรอบเดิมก่อน";return;}
    const alreadySaved=b.phase==="WAIT_ACK"&&Number(m.recoveryLastCompletedPiece)===b.piece&&m.recoveryLastCompletedKey===m.recoveryCycleKey;
    return {...m,recoveryUsb:true,recoveryOwner,recoveryHeartbeatTs:now,...(alreadySaved?{recoveryPending:true,recoveryWaitAck:true}:boardPatch(m,b,now,pendingMinorReason,key))};
  },{applyLocally:false});
  if(!result.committed)throw new Error(why||"ไม่สามารถจองสิทธิ์ USB ได้");
  boardClaimed=true;boardLastWrite=now;boardLastRevision=b.revision;boardPersistedMachine=result.snapshot.val();
  // Match the LCD/firmware part number to the largest existing ID, not row count.
  if(b.phase==="WAIT_S1")await boardCommand("NUMBER",Math.max(b.nextPiece,nextPieceNumber(state.parts)));
  if(boardInfo) {const latest=boardInfo;enqueueBoard(()=>applyBoardSnapshot(latest));}
}
const btnConnectArduino=document.getElementById("btnConnectArduino");
btnConnectArduino?.addEventListener("click",async()=>{
  if(boardConnecting||boardClaimed)return;
  if(!window.OEE_UI?.isManager){alert("เฉพาะ Manager เชื่อมต่อ USB ได้");return;}
  if(!("serial" in navigator)){alert("กรุณาใช้ Chrome หรือ Edge บนคอมพิวเตอร์ (HTTPS / localhost)");return;}
  if(!isFirebaseConnected||!ledgerReady||lastSyncedPartsSignature===null){alert("กรุณารอโหลด Firebase ก่อน");return;}
  boardConnecting=true;btnConnectArduino.disabled=true;let port=null,writer=null,reader=null,helloTimer=null,helloRepeat=null;
  try{
    port=await navigator.serial.requestPort();await port.open({baudRate:115200});serialPort=port;boardInfo=null;
    const encoder=new TextEncoder();writer=port.writable.getWriter();boardPortWriter=writer;serialWriter={write:line=>writer.write(encoder.encode(line))};
    reader=port.readable.getReader();boardPortReader=reader;
    const handshake=new Promise((resolve,reject)=>{boardHandshake=resolve;boardHandshakeReject=reject;helloTimer=setTimeout(()=>reject(new Error("ไม่พบเฟิร์มแวร์ V3.3 · อัปโหลดไฟล์ Arduino ใหม่ก่อนเชื่อมต่อ")),7000);});
    void readBoardPort(port,reader);
    await serialWriter.write("HELLO\n");helloRepeat=setInterval(()=>serialWriter?.write("HELLO\n").catch(()=>{}),1000);
    const b=await handshake;clearTimeout(helloTimer);clearInterval(helloRepeat);await attachBoard(b);
    btnConnectArduino.textContent="🟢 USB V3.3 เชื่อมต่อแล้ว";setText("arduinoStatusBadge","🟢 Arduino V3.3 (115200)");setText("arduinoSerialLog","พร้อมรับคำสั่งพัก / กู้คืนเวลา · ใช้ปุ่ม Start บนเว็บ");
  }catch(err){
    boardClaimed=false;alert("เชื่อมต่อ V3.3 ไม่สำเร็จ: "+err.message);
    try{await reader?.cancel();}catch{}try{writer?.releaseLock();}catch{}try{await port?.close();}catch{}serialWriter=null;serialPort=null;boardInfo=null;btnConnectArduino.disabled=false;
  }finally{clearTimeout(helloTimer);clearInterval(helloRepeat);boardHandshake=null;boardHandshakeReject=null;boardConnecting=false;calculateAndRender();}
});
document.getElementById("btnConfirmOutput")?.addEventListener("click",()=>recoveryAction("FINALIZE"));
document.getElementById("btnSimRecoveryResume")?.addEventListener("click",async()=>{
  const sensor=state.machine.recoverySimArm;
  if(sensor===1||sensor===2)await resumeSimSensor(sensor);
});
document.getElementById("btnDisarmRecovery")?.addEventListener("click",async()=>{
  if(usbLocked()){if(canUsbCommand())await recoveryAction("DISARM");}else await writeMachineCommand(m=>m.manualStop?{recoverySimArm:0}:null);
});
// Leaving physical mode is deliberately PIN-protected and never deletes completed parts.
document.getElementById("btnReleaseRecoveryUsb")?.addEventListener("click",()=>{
  const stale=recoveryStale(state.machine),live=usbOwner()&&!stale;
  if(!live&&!stale)return;
  if(state.machine.recoveryRestoredId&&live){alert("มีชิ้นงานกู้คืนค้างอยู่ · กรุณาผลิตให้เสร็จก่อนออกจาก USB");return;}
  if(live&&(boardInfo?.phase!=="WAIT_S1"||state.machine.manualStop)){alert("ยังมีชิ้นงานค้างในบอร์ด · จบรอบหรือ Reset รอบด้วย PIN ก่อนออกจาก USB");return;}
  requestReset({heading:"ออกจากโหมด Arduino V3.3",message:stale?"ยืนยันว่าเครื่องจริงหยุดอย่างปลอดภัยแล้ว การออกจาก USB ที่ขาดสัญญาณจะเก็บชิ้นงานที่กู้คืนและเวลาล่าสุดไว้ในสถานะ Pause (รอบปกติที่ยังไม่กู้คืนจะถูกยกเลิก) · ไม่ลบชิ้นงานที่บันทึกแล้ว":"หยุดระบบจับเวลาและกลับสู่โหมดจำลอง (ไม่ลบชิ้นงาน)",run:()=>withResetLock(async()=>{
    if(live){await boardCommand("PAUSE");await boardQueue;}
    const now=Date.now();const result=await runTransaction(ref(db,"cnc_oee_project/machine"),m=>{
      if(!m?.recoveryUsb||(!recoveryStale(m,now)&&m.recoveryOwner!==recoveryOwner))return;
      const restored=!!m.recoveryRestoredId;const frozenAt=stale?Number(m.recoveryHeartbeatTs||now):now;
      return {...m,status:"PAUSED",manualStop:false,manualMinorSeconds:totalMinorStopSeconds(m,frozenAt),manualMinorStartedAt:null,manualMinorReason:"",manualMinorCycleSec:restored?Number(m.manualMinorCycleSec||0)+activeMinorStopSeconds(m,frozenAt):0,minorAffectedS1:false,minorAffectedS2:restored,
        recoveryUsb:false,recoveryOwner:"",recoveryMode:"",recoveryBoardPhase:"",recoveryPiece:0,recoveryArmSensor:0,recoveryArmSeen:false,recoveryPending:false,recoveryWaitAck:false,recoverySimArm:0,recoveryCycleKey:restored?m.recoveryCycleKey:"",recoveryHeartbeatTs:0,recoveryLastCompletedId:"",recoveryLastCompletedKey:"",recoveryLastCompletedPiece:0,recoveryBoardRollbackPiece:0,
        cyclePhase:restored?"S2_RUN":live&&m.cyclePhase==="DONE"?"DONE":"IDLE",expectedSensor:restored?3:1,s1StartTs:null,s2StartTs:null,s1AccumulatedMs:0,s2AccumulatedMs:restored?stationElapsedMs(m.s2AccumulatedMs,m.s2StartTs,frozenAt):0,lastTickTs:now,twinEvent:"RESET",twinEventId:makeTwinEventId()};
    },{applyLocally:false});if(!result.committed)throw new Error("ไม่สามารถออกจากโหมด USB ได้");
    boardClaimed=false;try{await boardPortReader?.cancel();}catch{}try{await serialPort?.close();}catch{}setText("arduinoStatusBadge","โหมดจำลอง");
  })});
});

onValue(ref(db, "cnc_oee_project/arduino_trigger"), (snapshot) => {
  const payload = snapshot.val();
  if (isInitialTriggerLoad) {
    isInitialTriggerLoad = false;
    if (payload && typeof payload === "object" && payload.ts) {
      lastFirebaseTriggerTs = payload.ts;
    }
    return;
  }
  if (!payload) return;

  if (typeof payload === "object") {
    if (payload.ts && payload.ts === lastFirebaseTriggerTs) return;
    lastFirebaseTriggerTs = payload.ts || Date.now();
    if (payload.sensor) handleArduinoSignal(payload.sensor);
  } else {
    handleArduinoSignal(String(payload));
  }
});

// =========================================================
// 8. ระบบซิงค์ข้อมูล + ลิงก์รูปลง Google Sheets อัตโนมัติ
// =========================================================
let isSyncingSheet = false;
let pendingSheetSync = false;
let autoSyncTimer = null;

function updateAutoSheetBadge(text, isSuccess = false) {
  const badge = document.getElementById("autoSheetStatus");
  if (!badge) return;
  badge.textContent = text;
  badge.style.color = isSuccess ? "var(--green)" : "";
}

function scheduleAutoSyncToSheet(delayMs = 1500) {
  if (!state.settings.googleSheetUrl) return;
  clearTimeout(autoSyncTimer);
  autoSyncTimer = setTimeout(() => {
    syncToGoogleSheets(true);
  }, delayMs);
}

async function syncToGoogleSheets(isAuto = true) {
  if(recoveryStale(state.machine)){updateAutoSheetBadge("⚠️ รอซิงค์ข้อมูลจากบอร์ดก่อนส่ง Sheets");if(!isAuto)alert("สัญญาณ Arduino ไม่สด กรุณาเชื่อมต่อและตรวจสอบข้อมูลก่อนส่ง Sheets");return;}
  const webhookUrl = (state.settings.googleSheetUrl || "").trim();
  if (!webhookUrl) {
    if (!isAuto) {
      alert("⚠️ กรุณานำ URL ของ Google Apps Script (/exec) ไปวางและกดบันทึกในหน้า '2. ตั้งค่ามาตรฐาน (Setting)' ก่อนครับ");
    }
    return;
  }

  if (isSyncingSheet) {
    pendingSheetSync = true;
    return;
  }

  isSyncingSheet = true;
  const btnManual = document.getElementById("btnExportGoogleSheet");
  if (btnManual) btnManual.disabled = true;
  updateAutoSheetBadge("⏳ กำลังซิงค์ลง Google Sheets...");

  const partsList = Object.values(state.parts);
  const totalParts = partsList.length;

  let sumQS1 = 0, sumQS2 = 0, sumActualT1 = 0, sumActualT2 = 0;
  partsList.forEach(p => {
    sumQS1 += getPartScoreS1(p);
    sumQS2 += getPartScoreS2(p);
    sumActualT1 += Number(p.t1 || 0);
    sumActualT2 += Number(p.t2 || 0);
  });

  const minorTotal = totalMinorStopSeconds(state.machine,monitorNow());
  const availability = calculateAvailability(state.machine, minorTotal);
  const { perfS1, perfS2, perfTotal } = calculatePerformance(sumActualT1, sumActualT2, totalParts, state.settings, minorTotal);
  const qualityS1 = totalParts > 0 ? (sumQS1 / (totalParts * 100)) : 1;
  const qualityS2 = totalParts > 0 ? (sumQS2 / (totalParts * 100)) : 1;
  const qualityTotal = (qualityS1 + qualityS2) / 2;

  const payload = {
    settings: Object.fromEntries(Object.entries(state.settings).filter(([key]) => !["managerPin", "googleSheetUrl"].includes(key))),
    machine: { ...state.machine, minorStopSeconds: minorTotal, minorStopCount: state.machine.manualMinorCount },
    metrics: {
      availability,
      minorStopSeconds: minorTotal,
      minorStopCount: state.machine.manualMinorCount,
      speedLoss: summarizeSpeedLoss(partsList),
      perfS1,
      perfS2,
      perfTotal,
      qualityS1,
      qualityS2,
      qualityTotal,
      oeeS1: availability * perfS1 * qualityS1,
      oeeS2: availability * perfS2 * qualityS2,
      oeeTotal: availability * perfTotal * qualityTotal
    },
    parts: partsList
  };

  Object.assign(payload, buildSheetDetails(partsList, state.settings, payload.machine, payload.metrics));

  try {
    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload)
    });

    const result = await response.json();
    if (result.status === "success") {
      if (result.imageLinks) {
        Object.entries(result.imageLinks).forEach(([partId, url]) => {
          if (url && state.parts[partId] && state.parts[partId].qImageUrl !== url) {
            runTransaction(ref(db, `cnc_oee_project/parts/${partId}`),old=>{const exported=partsList.find(p=>p.id===partId);return old?.id===partId&&exported&&old.qImage===exported.qImage&&String(old.qInspectionId||"")===String(exported.qInspectionId||"")&&Number(old.recoveryAttempt||0)===Number(exported.recoveryAttempt||0)?{...old,qImageUrl:url}:undefined;},{applyLocally:false}).catch(err=>console.warn("Sheet evidence link:",err));
          }
        });
      }
      const nowTime = new Date().toLocaleTimeString("th-TH");
      updateAutoSheetBadge(`🟢 ซิงค์อัตโนมัติล่าสุด: ${nowTime}`, true);
      logEvent("sync","ซิงค์ Google Sheets สำเร็จ",`${totalParts} ชิ้น · ${isAuto?"อัตโนมัติ":"ด้วยตนเอง"}`);
      if (!isAuto) {
        alert("✅ ซิงค์ข้อมูลลง Google Sheets สำเร็จเรียบร้อยแล้ว!");
      }
    } else {
      updateAutoSheetBadge("⚠️ ซิงค์ไม่สำเร็จ (เช็ก Apps Script)");
      logEvent("sync","ซิงค์ Google Sheets ไม่สำเร็จ",String(result.message || "ตรวจ Apps Script"),"danger");
      if (!isAuto) alert("❌ เกิดข้อผิดพลาด: " + (result.message || "ไม่ทราบสาเหตุ"));
    }
  } catch (err) {
    console.error("Auto Sync Google Sheets Error:", err);
    updateAutoSheetBadge("⚠️ เชื่อมต่อ Sheets ไม่ได้");
    logEvent("sync","เชื่อมต่อ Google Sheets ไม่สำเร็จ",String(err.message||"Connection error"),"danger");
    if (!isAuto) alert("❌ ไม่สามารถเชื่อมต่อ Google Sheets ได้: " + err.message);
  } finally {
    isSyncingSheet = false;
    if (btnManual) btnManual.disabled = false;

    if (pendingSheetSync) {
      pendingSheetSync = false;
      scheduleAutoSyncToSheet(800);
    }
  }
}

const btnExportGoogleSheet = document.getElementById("btnExportGoogleSheet");
if (btnExportGoogleSheet) {
  btnExportGoogleSheet.addEventListener("click", () => syncToGoogleSheets(false));
}