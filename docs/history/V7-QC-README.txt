OEE-CNC V7 — Automatic Vision QC (experimental)

Install:
1. Back up the V6 directory and Firebase data. Keep the original V6 ZIP separately.
2. Extract the V7 ZIP into a new directory; open index.html through Live Server. Do not run V6 and V7 simultaneously against the same machine state.
3. Choose Operator. Select a completed part (or try photo analysis without saving). Use Take photo or Choose image. The mobile capture button requests the rear camera through the native file input; desktop typically opens a file chooser.
4. Use the original 100% / 50% sample photos for the first trial. Photograph the complete black frame, as straight-on as possible, under diffuse and consistent light. Avoid blur, glare, shadows, and clutter. If auto-alignment fails, use Adjust 4 corners, tap the outer corners of the black frame, and analyze. If the frame is too damaged to identify, grade manually. No score is written until both final numeric fields are valid and the user confirms and presses Save.
5. Save only after checking the photo and the two proposed scores. The confirmed score updates qScoreS1, qScoreS2, qScore, and existing QC evidence fields. qInspectionMethod/qInspectionId/qVision record provenance. The existing V6 OEE formulas, Firebase paths, and Apps Script payload are retained. The automatic sync signature also detects each QC save; the latest Original + Loss Fixed Apps Script does not require changes.

V7 implementation:
- vision-engine.js: local browser-side color analysis, connected-component candidates for the black frame, orientation, quadrilateral rectification, template comparison; no paid vision API or external CV service.
- vision-template.js: compact numerical reference mask derived from the intact sample, not the original photograph.
- qc.js: photo capture and analysis, manual corners, result preview, numeric override, confirmation, save; dynamic numeric badges throughout the app.
- vision-qc.css and index.html: responsive QC interface using existing V6 theme.
- oee-calc.js: only change is QC sync signature, no changes to the machine/loss/OEE calculation.

Calibration and limitations:
The template is derived from the intact reference, separately for the black frame and red IE. The mean shape support and ink retention are computed on the expected printed regions; raw score = (shape support + ink retention)/2. A piecewise linear calibration uses intact-reference raw scores (0.9936411189 and 0.9897686907) as 100% and a shared normalized midpoint 0.7385 as ~50%. Automatic scores are integer 1–100; manual 0 is retained for total rejects and legacy records. The 50% sample is calibration, not an independent accuracy test. Shape and color percentages are measured indicators, not direct defect area. The method is not a certified quality inspection and requires validation against further images, lighting, print variation, and human scores. Auto detection can fail or misalign; manual adjustment and human confirmation are required. Analysis runs on the device; a compressed evidence image is sent only on saving under the existing Firebase/Sheets process. V6 uses its existing provisional Q=100 for uninspected parts in aggregate OEE; this was intentionally not changed. The QC page distinguishes checked/pending counts; counts by grade refer to station scores, including provisional values, as before.

Tests performed locally (Node, decoded reference images and mock DOM/database):
- intact source: S1 100, S2 100; damaged source: approximately 50 overall; rotated intact and synthetic dimmed intact; manual alignment; synthetic intermediate score not restricted to 25% steps; blank image rejected automatically.
- numerical score override, no write before confirmation, data sent to mocked Firebase update, numeric values retained in V6 Sheets schema; all JS syntax checks passed.
- Browser navigation was blocked by the environment's managed browser policy. Actual desktop/mobile layout, real camera behavior, actual Firebase Security Rules, actual Apps Script/Sheets synchronization, and hardware were not tested in this session. Use your real browser for the first trial. V7 does not change the physical machine control.

Rollback:
Use the original V6 ZIP (unchanged) if V7 is not satisfactory. Simply close V7 and reopen V6; no data reset is needed if you did not save experimental results. If you already saved new intermediate scores, they remain in Firebase; old V6 badges/score selectors were designed for 0/25/50/75/100 and may display intermediate values incorrectly. Back up data before experimenting and do not delete historical records. A code rollback is not a database rollback.
