OEE3 V3 - Interactive 3D Digital Twin
===================================
ฐานโค้ด: OEE3 V2.1 - Optimized Vision QC
V3 เป็นเวอร์ชันทดลองแยกต่างหาก ไม่ต้อง Reset Firebase และไม่ต้องแก้ Google Apps Script

วิธีติดตั้ง (แนะนำ)
1. เก็บโฟลเดอร์ V2.1 เดิมและ Git Tag ของรุ่นที่ผ่านไว้ก่อน
2. ถ้าใช้งาน V2.1 อยู่แล้ว ให้แตกไฟล์ OEE3-V3-3D-Update-Only.zip ลงในโฟลเดอร์ OEE3 เดิม
   อนุญาตให้แทนที่ไฟล์ index.html และ oee-calc.js อย่าลบโฟลเดอร์ .git
3. เปิด index.html ผ่าน VS Code Live Server แล้ว Ctrl+F5
4. เข้าหน้าผู้จัดการ > ควบคุมเครื่อง > Digital Twin
5. กด 3D / 2D เดิม เพื่อสลับแบบแสดงผลได้โดยไม่เปลี่ยนข้อมูลเครื่อง
6. ทดลองปุ่ม "ทดลองวาด (เฉพาะภาพ)" เมื่อเครื่องไม่ได้ทำงาน ปุ่มนี้ไม่เขียน Firebase,
   ไม่ส่งคำสั่ง Arduino และไม่บันทึกชิ้นงาน/OEE/QC
7. ทดสอบเซ็นเซอร์จริงและ Minor Stop หลังสำรองข้อมูลจริงแล้ว
8. เมื่อพอใจ จึง git add . / git commit -m "OEE3 V3 - 3D Digital Twin" / git push
   Vercel จะ deploy อัตโนมัติเมื่อเชื่อมกับ main ตามเดิม

ทดลองแบบไม่เชื่อมฐานข้อมูล
- เปิด twin3d-preview.html ผ่าน Live Server (หรือเปิดไฟล์ OEE3-V3-Interactive-Demo.html ที่แนบแยกได้เลย)
- หน้า Demo ไม่มี Firebase หรือ Arduino ไม่ใช่หน้าควบคุมเครื่องจริง
- สลับ Dark / Light ได้ และกดทดลองวาดเพื่อดูชิ้นงานผ่าน S1 และ S2

การควบคุมโมเดล
- ลากเมาส์/นิ้ว: หมุนรอบเครื่อง 360 องศาในแนวราบ
- กด Shift + ลาก (หรือเลื่อนสองนิ้ว): Pan
- จีบสองนิ้ว หรือคลิกโฟกัสโมเดลแล้วหมุนล้อเมาส์: Zoom
- ปุ่ม + / - : Zoom โดยตรง
- ภาพรวม / มุมบน / S1 / S2 : กลับมุมกล้องหรือโฟกัสสถานี
- คีย์ลูกศร / + / - / Home เมื่อโฟกัสโมเดล
- เลือกกราฟิก Auto, ประหยัด/Mobile, ละเอียด/High
- เลื่อนหน้าบนมือถือจากพื้นที่นอกกรอบโมเดลเพื่อไม่ให้ชนกับ gesture หมุน 3D

ไฟล์ที่เพิ่ม
- twin3d-model.js: geometry, path drawing, model timeline (pure functions)
- twin3d-renderer.js: native WebGL + perspective Canvas 3D fallback
- twin3d.js: viewer UI, orbit/pan/zoom, demo, responsive frame scheduling
- twin3d.css: Dark/Light, moving factory backdrop, responsive styles
- twin3d-preview.html: demo page without database
- V3-3D-README.txt: this file
ไฟล์ที่แก้: index.html, oee-calc.js (read-only telemetry bridge only)
ไฟล์ QC, Vision engine, OEE/loss formulas, Firebase config, Google Sheets export ไม่เปลี่ยน

ข้อมูล realtime และข้อจำกัด
- รับ snapshot ของ cyclePhase, machine.status, station timers และ settings จากระบบเดิม
- S1 วาดสี่เหลี่ยม / S2 วาด IE ต่อบนชิ้นงาน; สีปากกาในโมเดลเป็นตัวอย่าง
- ใช้เวลาสะสมและ timestamp เดิมในการคำนวณความคืบหน้าจำลอง
- Minor Stop และ Pause ใช้เวลาที่หยุดสะสมจริงจาก snapshot ไม่เดินภาพวาดต่อ
- เมื่อเกินเวลามาตรฐานจะถึงปลายลายจำลองและรอ Sensor; ไม่ข้ามไปอีก Station เอง
- เมื่อ offline ไม่เดินเวลาผลิตจำลองต่อจาก snapshot ล่าสุด
- เครื่องจริงไม่ได้ส่งพิกัด X/Y/Z, G-code หรือความคืบหน้าการวาดจริง
  ดังนั้นตำแหน่งชิ้นงาน หัวปากกา และรูปที่วาดเป็นภาพจำลอง ไม่ใช่การยืนยันผลทางกายภาพหรือ QC
- รูปทรง/ขนาด/ฝาครอบจากการประมาณด้วยภาพถ่าย ไม่ใช่ CAD สำหรับผลิตชิ้นส่วน
- Native WebGL ไม่ต้องโหลด Three.js ภายนอก; Canvas 3D fallback และ 2D เดิมเป็นทางเลือก
- Auto ใช้กราฟิกเบาลงบนมือถือ จำกัดความละเอียดและ FPS; หยุดเรนเดอร์โมเดลเมื่อเลื่อนพ้นกรอบ
- ยังไม่ยืนยัน FPS บนโทรศัพท์จริง และไม่ได้เชื่อม Firebase/Arduino/Vercel จริงในการทดสอบนี้

ผลทดสอบ
- node --check ทุกไฟล์ JS
- Browser preview: Chromium (inline module bundle, Canvas 3D; WebGL ถูกปิดในสภาพแวดล้อม)
- ทดสอบ mouse orbit, สลับธีม, demo play/pause/reset, snapshot S1/S2, Minor Stop,
  Speed Loss/wait sensor, offline freeze, complete cycle, responsive width 320/390/1440
- ภาพ preview เป็นภาพรันตัว viewer จริงด้วยข้อมูลทดสอบ ไม่ใช่การเชื่อมเครื่องจริง
- ยังไม่ได้ทดสอบครบวงจรในหน้า index.html ผ่าน HTTP เนื่องจากนโยบาย browser ของเครื่องทดสอบ

ย้อนกลับ
- กด 2D เดิมเพื่อใช้กราฟิกเดิมทันทีโดยไม่ต้องเปลี่ยนโค้ด
- หากไม่อนุมัติ V3 ให้กลับไปใช้ ZIP/commit/tag V2.1 ที่สำรองไว้
- V3 ไม่เปลี่ยนโครงสร้างฐานข้อมูล การย้อนโค้ดไม่ย้อนข้อมูลผลิตที่บันทึกไว้
