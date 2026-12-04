// Manual Minor Stop: only the explicit stop command can open a timing session.
// V4 uses dedicated fields so legacy automatic/ambiguous counters cannot leak in.
export function idleStatus(seconds, settings) {
  if (seconds > Number(settings.breakdownThreshold ?? 30)) return "BREAKDOWN";
  if (seconds > Number(settings.setupThreshold ?? 15)) return "SETUP";
  return "RUNNING";
}

// A manual stop is measured by timestamps, not by counting browser ticks.
export function activeMinorStopSeconds(machine, now = Date.now()) {
  const start = Number(machine.manualMinorStartedAt);
  return machine.manualStop && machine.status === "MINOR_STOP" && start > 0
    ? Math.max(0, now - start) / 1000 : 0;
}

export function totalMinorStopSeconds(machine, now = Date.now()) {
  return (Number(machine.manualMinorSeconds) || 0) + activeMinorStopSeconds(machine, now);
}

export function stationElapsedMs(accumulated, started, now = Date.now()) {
  return (Number(accumulated) || 0) + (started != null ? Math.max(0, now - Number(started)) : 0);
}

export function minorStopPatch(machine, now = Date.now()) {
  if (!machine.hasStarted || machine.status === "PAUSED" || machine.manualStop || machine.status === "MINOR_STOP") return null;
  return {
    status: "MINOR_STOP", manualStop: true, manualMinorStartedAt: now,
    manualMinorCount: (Number(machine.manualMinorCount) || 0) + 1,
    s1AccumulatedMs: stationElapsedMs(machine.s1AccumulatedMs, machine.s1StartTs, now),
    s2AccumulatedMs: stationElapsedMs(machine.s2AccumulatedMs, machine.s2StartTs, now),
    s1StartTs: null, s2StartTs: null,
    minorAffectedS1: Boolean(machine.minorAffectedS1 || machine.cyclePhase === "S1_RUN"),
    minorAffectedS2: Boolean(machine.minorAffectedS2 || machine.cyclePhase === "S2_RUN"),
    lastTickTs: now
  };
}

export function resumePatch(machine, now = Date.now()) {
  if (!machine.manualStop && machine.status !== "PAUSED" && machine.status !== "MINOR_STOP") return null;
  const elapsed = activeMinorStopSeconds(machine, now);
  const inCycle = ["S1_RUN", "S2_RUN"].includes(machine.cyclePhase);
  return {
    status: "RUNNING", manualStop: false, hasStarted: true, idleSeconds: 0,
    manualMinorStartedAt: null,
    manualMinorSeconds: (Number(machine.manualMinorSeconds) || 0) + elapsed,
    manualMinorCycleSec: (Number(machine.manualMinorCycleSec) || 0) + (inCycle ? elapsed : 0),
    pendingMinorStopSec: 0, // Never carry an old automatic loss into a new part.
    minorStopStartTs: null,
    s1StartTs: machine.cyclePhase === "S1_RUN" ? (machine.s1StartTs ?? now) : null,
    s2StartTs: machine.cyclePhase === "S2_RUN" ? (machine.s2StartTs ?? now) : null,
    lastTickTs: now
  };
}

// For a station interrupted by a web stop, use the active web timer instead of
// the Arduino's wall-clock cycle time, which may include the stopped interval.
export function recordedStationSeconds(exact, accumulated, started, affected, now = Date.now()) {
  const value = !affected && exact != null && Number.isFinite(Number(exact))
    ? Number(exact) : stationElapsedMs(accumulated, started, now) / 1000;
  return Number(value.toFixed(2));
}

export function speedLoss(actual, standard, allowance) {
  const excess = Math.round((Number(actual) - Number(standard)) * 100) / 100;
  return excess > Number(allowance) ? excess : 0;
}

// Shared line loss is apportioned by the standard cycle times, not counted twice.
export function calculatePerformance(t1, t2, count, settings, minorSeconds = 0) {
  const s1 = Number(settings.stdS1), s2 = Number(settings.stdS2);
  const loss = Math.max(0, Number(minorSeconds) || 0);
  const share1 = s1 + s2 > 0 ? s1 / (s1 + s2) : 0.5;
  const ratio = (ideal, actual) => actual > 0 ? Math.max(0, Math.min(1, ideal / actual)) : 0;
  return {
    perfS1: ratio(s1 * count, t1 + loss * share1),
    perfS2: ratio(s2 * count, t2 + loss * (1 - share1)),
    perfTotal: ratio((s1 + s2) * count, t1 + t2 + loss),
  };
}

// Minor stop belongs to operating time for Availability, but reduces Performance.
export function calculateAvailability(machine, minorSeconds = 0) {
  const operating = (Number(machine.runSeconds) || 0) + Math.max(0, Number(minorSeconds) || 0);
  const planned = operating + (Number(machine.setupSeconds) || 0) + (Number(machine.breakdownSeconds) || 0);
  return planned > 0 ? operating / planned : 0;
}

// The normal ticker NEVER opens or accumulates a manual stop. Use a transaction
// on the machine record so multiple dashboards cannot overwrite a stop command.
export function machineTickPatch(machine, settings, now = Date.now()) {
  if (!machine || !machine.hasStarted || machine.manualStop || machine.recoveryPending ||
      (machine.recoveryUsb && now - Number(machine.recoveryHeartbeatTs || 0) > 8000) ||
      machine.status === "PAUSED" || machine.status === "MINOR_STOP" ||
      now - (Number(machine.lastTickTs) || 0) < 920) return null;
  const processing = machine.s1StartTs != null || machine.s2StartTs != null;
  const idle = processing ? 0 : (Number(machine.idleSeconds) || 0) + 1;
  const status = processing ? "RUNNING" : idleStatus(idle, settings);
  const setup = status === "SETUP", breakdown = status === "BREAKDOWN";
  return {
    status, idleSeconds: idle, lastTickTs: now,
    runSeconds: (Number(machine.runSeconds) || 0) + Number(processing),
    setupSeconds: (Number(machine.setupSeconds) || 0) + Number(setup),
    breakdownSeconds: (Number(machine.breakdownSeconds) || 0) + Number(breakdown),
    setupCount: (Number(machine.setupCount) || 0) + Number(setup && machine.status !== status),
    breakdownCount: (Number(machine.breakdownCount) || 0) + Number(breakdown && machine.status !== status),
    ...(machine.recoveryUsb && machine.recoveryPiece ? {
      recoveryCycleSetupSec: (Number(machine.recoveryCycleSetupSec)||0)+Number(setup),
      recoveryCycleBreakdownSec: (Number(machine.recoveryCycleBreakdownSec)||0)+Number(breakdown)
    } : {})
  };
}

export function summarizeSpeedLoss(parts) {
  let s1 = 0, s2 = 0, count = 0;
  for (const part of parts) {
    const a = Math.max(0, Number(part.speedLossS1) || 0);
    const b = Math.max(0, Number(part.speedLossS2) || 0);
    s1 += a; s2 += b; count += Number(a > 0) + Number(b > 0);
  }
  return { s1, s2, count, total: s1 + s2 };
}
