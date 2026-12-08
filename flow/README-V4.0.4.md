# OEE3 V4.0.4 — Smooth Motion 3D

ฐาน: OEE3 V4.0.3 (Feature Recovery) เว็บไซต์ฉบับเต็ม

## ติดตั้ง

- สำรองโฟลเดอร์เว็บไซต์ก่อนอัปเดต และหยุดเครื่อง/ปลด Session เมื่อสะดวกและปลอดภัย
- แตก ZIP Update Only ที่ root ของเว็บไซต์ V4.0.3 ให้โฟลเดอร์ `flow/` ทับของเดิม ไม่ใช่สร้าง flow ซ้อน flow
- Push GitHub / Deploy Vercel แล้ว Ctrl+F5 ที่หน้า Flow
- ไม่ต้องอัปโหลด Arduino ใหม่ ไม่ต้องเปลี่ยน Apps Script, Firebase Rules, USL/LSL หรือ Standard Time
- ทดลองภาพได้ในหน้า Digital Twin 3D ด้วยปุ่ม “ทดลองกลไก (เฉพาะภาพ)” เมื่อไม่มีรอบจริงค้าง หรือเปิด `flow/preview/twin3d-preview.html` ผ่าน Live Server โดยไม่เชื่อม Firebase/USB

## การเคลื่อนไหวใหม่

- คำนวณตำแหน่งระหว่าง Heartbeat ด้วย requestAnimationFrame และเวลาภาพแยกตามหมายเลขชิ้นงาน
- Standard Time ของแต่ละรอบใช้ค่าที่บันทึกกับชิ้นงาน (std1/std2) และใช้ Setting เป็น fallback; แบ่งช่วงไหลลงทางลาด, ดันเข้าตำแหน่ง, หัวเขียนเคลื่อน, ลดปากกา, วาด, ยกปากกา, ลดตัวกั้น/ส่งชิ้นงาน และถอยตัวดัน รวมกันเท่ากับ Standard Time
- ระยะของแต่ละช่วงเป็นค่าจำลอง ไม่ใช่เวลา actuator ที่วัดจริง; หากสัญญาณจริงมาเร็ว/ช้า ภาพจะปรับช่วงส่งต่ออย่างนุ่มนวล หรือรอเซ็นเซอร์ ไม่เปลี่ยนสถานี/บันทึกชิ้นเสร็จเอง
- เพิ่มการยกปากการะหว่าง stroke ตัว IE และเอียงชิ้นงานตามทางลาด
- การออกจากไลน์มีภาพเคลื่อนต่อสั้น ๆ หลังเหตุการณ์จบจริงเท่านั้น ไม่บวกเวลาเพิ่ม
- ภาพหยุดเมื่อ Pause, Minor Stop, Fault หรือ Offline; การคาดคะเนระหว่างข้อมูลจำกัด 1.4 วินาที และไม่สะสมเวลาเข้า ledger
- แผงเวลาจริงอ่าน T1/T2 จาก telemetry โดยตรง ไม่ใช้ visual clock
- Canvas cache Path2D สำหรับผิวคงที่ ลดการสร้าง array ระหว่างจัดลำดับความลึก และปรับเป้าหมาย Canvas เป็น 30 FPS เมื่อเครื่องรองรับ; WebGL คง adaptive resolution/quality (สูงสุดเป้าหมาย 60 FPS)
- ไม่มีการเขียนข้อมูล Firebase, USB หรือควบคุมมอเตอร์จากแอนิเมชัน และการเว้นระยะในภาพไม่ใช่ interlock ทางกายภาพ

## การตรวจสอบ

- ตรวจชุดเวลา 0.1, 2, 10, 12, 85 และ 180 วินาทีทั้งสองสถานี: ช่วงเวลารวมถูกต้อง, ไม่มีตำแหน่งกระโดดระหว่าง sample, pen/ink ตรงตำแหน่ง, progressive drawing
- จำลอง 60 Hz: สองชิ้นเลื่อนอิสระระหว่าง snapshot, หยุด/เริ่มใหม่, stale telemetry, handoff ซ้อน, discharge หลัง sensor ยืนยัน, recovery, offline; ตรวจ scene transform 2,400 เฟรมของ demo
- Chromium แบบ offline bundle ใช้โมดูลจริงและ telemetry จำลอง: Canvas 3D เดสก์ท็อปและ viewport มือถือ 390 px ผ่าน, 23 เฟรม render ในช่วง 750 ms ในการทดสอบ, ไม่มี page error
- สภาพแวดล้อมทดสอบไม่รองรับ WebGL จริง (fallback Canvas), ไม่ได้วัดประสิทธิภาพ GPU/มือถือจริงหรือทดสอบกับเครื่องจักรจริง
- ตรวจ diff เทียบ ZIP V4.0.3: แก้เฉพาะไฟล์ Flow 3D, script import/version และเอกสารนี้; 2D, flow-engine, Arduino, OEE, QC/SPC, Minor Stop/recovery, Firebase และ Apps Script ไม่ถูกแก้
