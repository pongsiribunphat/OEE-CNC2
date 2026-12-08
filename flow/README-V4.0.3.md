# V4.0.3 - V3.8 Feature Recovery

## ติดตั้ง
- หยุดเครื่องจริงอย่างปลอดภัย จบชิ้นงานค้าง กด Pause และปลด Session ด้วย PIN ก่อนอัปเดต อย่ารีเซ็ตข้อมูลสะสมถ้าไม่จำเป็น
- แตก Web Update Only วางทับ V4.0.2 ที่รากเว็บไซต์ (มีโฟลเดอร์ flow/) แล้ว Deploy และ Ctrl+F5 หรือใช้ Website Full เป็นเว็บไซต์ทั้งหมด
- ไม่ต้องแฟลช Arduino ใหม่ ใช้ OEE3_V40_Flow.ino โปรโตคอล F40 115200 เหมือนเดิม ไม่ใช้ Arduino V3.4 บนหน้า Flow
- Firebase paths / Rules เดิมไม่เปลี่ยน V3.8 อยู่ที่ /, Flow อยู่ที่ /flow/, Demo อยู่ที่ /flow/?demo=1
- หากใช้ Sheets ของ Flow ให้แทนโค้ด Apps Script ด้วยไฟล์ V4.0.3 ที่แนบแยก แล้ว Save > Deploy > Manage deployments > Edit > New version > Deploy เพื่อคง URL /exec เดิมและ Sheet/Drive เดิม ไม่ต้อง setupFlow ซ้ำถ้าเคยตั้งแล้ว ห้ามแทนที่ Script ของ V3.8

## Minor Stop / Cycle Recovery
- นับ Minor Stop เฉพาะปุ่ม Minor Stop พัก T1/T2 ทั้งไลน์ และสะสมเวลาไลน์เพียงครั้งเดียว ไม่เพิ่มจากเซ็นเซอร์หรือ Fault
- เลือกชิ้นงานและ Station ที่ต้องการจับต่อ หรือคงตำแหน่งเดิมทั้งสองชิ้น ตรวจว่าหยุดเครื่องจริงอย่างปลอดภัยและจัดตำแหน่งจริงถูกต้อง ติ๊กยืนยันแล้ว Start ต่อทันที ไม่ต้องผ่าน Sensor ต้นทางอีกครั้ง
- กรณี S2 เริ่มจับ T2 ผิด เลือกชิ้นเดิมกลับ Station 1 ได้เมื่อ S1 ว่างเท่านั้น; รักษา T1 ที่สะสม ล้าง T2 ผิด และปรับจำนวนผ่าน S1 ชิ้นอื่นไม่ถูกล้างเวลา
- กรณีจบผิดที่ Sensor 3 เลือกชิ้นล่าสุดกลับ S1/S2 ตามตัวเลือกที่แสดง เมื่อสถานีว่างและลำดับไม่ขัดกับ WIP. ฐานข้อมูลย้าย record ไป recoveryArchive ใน transaction เดียวกับสถานะ WIP; ตัดจาก OEE/SPC/Collection ชั่วคราว แล้วบันทึกกลับ ID และ cycle key เดิม เพิ่ม recoveryAttempt, เก็บ QC/evidence เดิม (แนะนำตรวจ QC ใหม่ถ้ามีการแก้ชิ้นงานจริง)
- Sheets V4.0.3 ทำเครื่องหมายแถวเดิม Recovery / not completed เมื่อได้รับ recoveryPendingKeys จากเว็บ และอัปเดตแถวเดิมเมื่อเสร็จซ้ำ ไม่ลบประวัติรอบ Reset. ถ้าไม่อัปเดต Apps Script รายงาน Sheets เดิมอาจแสดงชิ้นที่ย้อนรอบเป็นเสร็จแล้วจนกว่าจะเสร็จซ้ำ
- ห้ามเลือกย้ายไปสถานีที่มีอีกชิ้น และไม่เดาเมื่อ S2 ON กับ WIP 2 ชิ้นที่ไม่สามารถระบุเจ้าของได้. ถ้าลำดับจริงไม่ตรงหรือสัญญาณขาดให้หยุดอย่างปลอดภัย ตรวจ WIP และปลด session ตามขั้นตอนเดิม ไม่ฝืน Start ใน FAULT

## 2D Twin
- คืน SVG V3.8 ทั้งรางลาด, เครื่อง, zoom, ฉาก Light/Dark; ชิ้นงานแยก ID สูงสุดสองชิ้น เคลื่อนตามสถานะและ sensor events; พักการเคลื่อนไหวเมื่อ Minor Stop / Pause / Offline. โหมดทดสอบภาพไม่เขียน Firebase และปิดเมื่อมี session จริง. ภาพเป็นการประมาณ ไม่ใช่ตำแหน่งจริง

## สิ่งที่คงเดิม / ข้อจำกัด
- หน้า V3.8 เดิมและฐานเดิมไม่ถูกเปลี่ยนจาก V4.0.2, USL/LSL, QC engine, SPC, สูตร OEE Flow, Speed Loss, 3D, Collection, PIN และการเชื่อม USB F40 เดิมไม่เปลี่ยน. ระบบ Flow ไม่ใช้สูตรเวลาซ้อนแบบทีละชิ้นของ V3.8
- ปุ่มเว็บหยุดเวลา ไม่หยุดมอเตอร์; D9 ยัง inactive เหมือน V4.0.2; ยังไม่รองรับการกู้เหตุการณ์ที่ขาดระหว่าง USB/Firebase หลุดหรือทำงานแบบ offline. ไม่รองรับ WIP มากกว่า 2 ชิ้น
- QA: Node ผ่าน 6 กรณีกู้คืน/overlap/rollback/ID, Chromium + Web Serial และ Firebase mock ผ่าน 2 ชิ้น, Minor Stop 8 วินาทีครั้งเดียว, 2D 2 ชิ้น, เลือก Station, ย้อนชิ้นล่าสุดและบันทึกซ้ำ, SPC 8 panels, Collection, mobile และฐาน V3.8 ไม่เปลี่ยน; Apps Script mock ผ่าน upsert/mark recovery/re-completion. ยังไม่ได้ทดสอบกับเครื่องจริง/Arduino/Firebase/Sheets จริง
