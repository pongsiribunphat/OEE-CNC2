OEE-CNC V8 / Production Workspace (trial)
=========================================

Installation / rollback
1. Keep the original V7 folder/ZIP and make a backup of current Firebase data.
2. Extract this ZIP to a NEW directory. Open index.html via Live Server. Close other OEE versions connected to the same machine. Do not use Reset for installation.
3. Manager: Overview, Machine, Analysis, QC/SPC, History, Settings. Operator: Vision QC and inspection status. The existing role gate, theme and motion settings remain.
4. Google Sheets: manual sync button moved to History. Existing Web App URL and latest Original + Loss Fixed Apps Script remain compatible; payload schema v2 is unchanged. New event records are not sent to the existing three report sheets. Export the event log as CSV if needed.
5. To return to V7, close V8 and reopen the unchanged V7 folder/ZIP. Code rollback does not undo confirmed QC, production records, settings, or event data written while running V8. Avoid confirming test QC on production records; use a backup/test database for full tests.

New pages / features
- Overview: existing OEE gauges, loss cards and counters, factory scene, quick links.
- Machine: existing Start/Minor Stop/Pause, station clocks, V6 Digital Twin, Arduino and sensor simulator. Select a Minor Stop reason before pressing the existing stop button. Reason is metadata; does not change timing or machine control. Start resumes the V7 timing system. No physical CNC stop command was introduced.
- Analysis: descending Pareto chart and cumulative share of the FOUR recorded time losses. Speed Loss includes recorded events over the configured allowance only; missing historical fields are not backfilled. This is not a complete OEE loss decomposition. Quality is not converted to seconds. Existing OEE charts remain.
- QC/SPC: inspected/pending/pass/fail counts and filter; comparison of suggested and confirmed scores; existing I-MR and capability charts. Default pass criterion is BOTH stations >=90% and confirmed/recorded QC; change in Settings (inputQcPass). Historical evidence + valid score qualifies as inspected. Uninspected parts do not count as QC passes. V7's provisional Q=100 for pending parts in the OEE calculation remains, explicitly labelled; pass criterion does not modify the OEE formula. The operator table also has a status filter; grading counts only inspected station scores.
- History: existing part list, evidence and manual Sheets sync, plus event log (up to 150 latest records, filter, CSV). V8-only events: successful Start/Stop/Pause and auto state changes, completion, confirmed QC, Reset, Sheets sync outcome. Log writes are separate from successful primary writes. No retroactive historical reconstruction. Reset does not erase eventsV8; V7 itself does not produce V8 log records. Times use device clocks, not a guaranteed server timestamp. No guarantee of audit completeness when offline or multiple clients race.
- Notifications: in-app bell with live QC pending/fail, machine states, recorded Speed Loss, Cpk below 1.33 (only from >=20 observations and nonzero estimated sigma), and recent sync errors. Cpk warning is preliminary, not a formal capability decision; check process stability. Read status stored locally, not synced across devices. No external push/SMS, no background service.

Firebase additions
- settings/qcPassThreshold (number 1-100, default 90)
- machine/manualMinorReason (string, cleared on Start)
- cnc_oee_project/eventsV8/<timestamp_key> {type,title,detail,level,ts}
- QC provenance qVision.version = V8-geometry-contrast-1
Existing Firebase config unchanged. Firebase Rules have not been changed or tested. If rules reject eventsV8 the primary app can continue, and the log UI shows a warning / session-only events. Do not loosen database rules to public for this feature. Existing Manager PIN is a UI gate, not secure server-side authorization. Retain existing access policy.

Vision / color-independent geometry
- Same 640 x 248 normalized shape template: S1 outer rectangle and S2 inner IE, not black/red color masks at runtime.
- Candidate detection uses contrast; no required hue. Background-relative RGB channel difference, separate robust ink scales per station, shape support and ink retention. Reference block weights regenerated from the intact original sample. Calibration uses both original photos: 100/100 and 53/49 (51% average). Numeric scores 1-100; manual 0 remains available. User confirms before saving. Manual 4-corner alignment fallback remains.
- Actual photo evidence and image processing remain on the device until Save; no paid AI API. Requires a clear pen/background contrast, same design and visible rectangle. Uniformly faded color may look like a lighter pen; very pale ink, glare, strong shadows, changed geometry and major damage can cause uncertainty or incorrect scoring. Validate with real examples of the new pens before using for QC. The two references are calibration, not independent accuracy validation.

Tests performed
- JS syntax (modules and inline scripts), unique HTML IDs; all V7 IDs retained; verified page group targets.
- Local Node image processing: original images 100/100 and 53/49; rotated intact 100/100; dimmed intact 100/100; manual corners damaged 53/49; synthetic intermediate 89/90; blank rejected.
- Synthetic recolor of aligned samples (not real new pen photos): blue/green intact 100/100, damaged 50/57; yellow/blue intact 100/100, damaged 52/58; both blue intact 100/100, damaged 50/57.
- Node mocked DOM/Firebase: QC confirmation gate, override, score export, event save, analytics/notification rendering and mark-read. Pure analytics and original manual stop timing/formula tests passed. loss-metrics.js, sheet-export.js, charts-detail.js, manager-qc.js, twin-v6.js/css and factory-hall.svg byte-identical to V7.
- Browser launch worked but local site navigation was blocked (ERR_BLOCKED_BY_ADMINISTRATOR). No real screenshot or responsive/browser layout test claimed. Responsive CSS retained/added; verify on your desktop and phone. Actual camera, Arduino, Firebase and Sheets require real-device testing. No production data modified during development.
