OEE3 V2 — Independent Shape Vision QC (trial)
Base: OEE-CNC V8.1 / OEE3 V1, unchanged outside the QC page and its CV implementation.

Install / rollback:
- Close V1 and any duplicate live control tab. Back up production data and the working project.
- For an existing Git project, copy the five files in the QC update ZIP into its root (keep .git): index.html, qc.js, vision-engine.js, vision-worker.js, vision-qc.css. Or copy all files from the full ZIP into a new folder for testing.
- No changes to Firebase configuration, Arduino, OEE formula, Sheets export, or Apps Script are required. Test with real images without confirming first; if testing saving use a separate test DB or a test part.
- To revert, restore the original V1 files (or use its Git tag/commit). Code rollback does not undo already saved QC results.

Changes:
- S1 is recognized as a rectangle; S2 as the IE letter pair. No fixed pen hue or position relative to the other mark. Each has its own location, orientation, scale and aspect fitting. An approximate board locator helps exclude background clutter; when uncertain, manually select the WHITE PLATE's four corners, not the ink rectangle.
- Multi-scale oriented stroke search followed by reference-mask refinement and per-mark local color-contrast measurement. A sufficiently recognized mark is scored continuously from 1 to 100. If one mark cannot be recognized, it is proposed as 0; user must check that the mark is actually missing and not simply undetected. If neither is recognized, automatic mode requests a new photo/manual white plate selection. A bright blank manually selected plate can yield 0/0.
- Cyan/purple overlays show detected bounds, orange/red areas show estimated ink defects. Worker performs the local computation without a paid API or separate server; fallback runs on the UI thread if a module worker is unavailable. Photos are compressed as before; nothing new is sent for analysis.
- Confirmed scores remain qScoreS1/qScoreS2/qScore in the same database schema. qVision adds version V2-independent-shapes-1 and foundS1/foundS2. Existing confirmation gate and manual override retained. Existing score of 0 is valid, not null.

Limitations:
- Recognition is template-based, not general OCR or an independently trained model; the expected geometry is still the same rectangular frame and IE glyph design. Large perspective distortion, changes of font, extreme pen faintness, overlapping marks, cropped plates, strong shadows, and background clutter can produce missed/false matches. A proposed zero is not proof that the mark is absent. Always inspect and confirm. Take pictures straight-on in consistent lighting on a dark plain surface.
- Two supplied photos were used for calibration, not independent accuracy verification. Synthetic edits below are simulations, not additional real parts. Phone camera, real Firebase/Sheets, and production deployment not tested in this run.

Node engine regression checks (900-pixel photo input):
- Real intact reference: S1 100 / S2 100; real worn reference: 52 / 49.
- Simulated removal of rectangle from intact photo: 0 / 100; removal of IE: 100 / 0.
- Simulated removal of rectangle from worn photo: 0 / 47; removal of IE: 52 / 0.
- Simulated IE moved outside original rectangle: 97 / 100; moved relative to original: 100 / 100.
- Simulated shifted rectangle: 100 / 100; shifted IE only: 0 / 100; shifted rectangle only: 100 / 0.
- Simulated both-blue and green/yellow: 100 / 100; simulated rotations 15 and 90 degrees: 100 / 100.
- Blank photo: automatic rejects; selected blank white plate: 0 / 0 (confirmation required).
