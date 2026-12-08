# OEE3 V4.0.5 - Fault History

Based on V4.0.4. Diagnostic-only update; it does not change the production ledger, fault thresholds, sensor sequence, OEE, QC/SPC, minor stop, Arduino protocol, 2D/3D, Firebase paths, or Apps Script.

Stop the physical machine safely and end the session before updating. Overlay the update files on V4.0.4, deploy, and hard-refresh. In Flow > Machine Control > Cycle Recovery, FAULT HISTORY shows the latest recorded cause. Download FAULT Log (.json) to save the last eight reports, each with up to 180 recent serial frames from the controlling browser, the sensor mask and WIP timers. A remote-only report has no local serial trace. Real/demo histories are separate.

Reports survive PIN release, web Reset, and refresh when browser localStorage is available. They cannot recover an old fault already deleted before installing this update, and clearing browser site data or switching browser/device/origin may remove or hide them. When storage is unavailable, export before reloading. Existing FAULT safety/data-integrity conditions are unchanged; the physical machine must be stopped and inspected safely if a fault occurs. Do not deliberately provoke a physical collision to test the logger.

Tests: Node logger tests; six existing recovery/overlap regression cases; Chromium with mocked Firebase/Web Serial, duplicated S1 signal, fault report export, PIN release and full Flow reset, V3.8 mock root unchanged. No live hardware/database testing.
