OEE-CNC V5 | Factory Floor - Cinematic Industrial Dashboard

การอัปเดตจาก V4
- ใช้โค้ดคำนวณ OEE, Minor Stop, Speed Loss, QC, Firebase และ Arduino ของ V4 เดิมทั้งหมด ไม่เปลี่ยนสูตรหรือฐานข้อมูล
- เพิ่ม factory-hall.svg, factory-ui.css และ factory-ui.js สำหรับฉากโรงงาน แอนิเมชันคนเดิน ไอน้ำ แสงตามเมาส์ และการเลื่อนอย่างนุ่มนวล
- Motion on/off ใช้เปิดหรือปิดลูกเล่นการเคลื่อนไหวของฉาก (เก็บการตั้งค่าไว้ในเบราว์เซอร์) และรองรับการตั้งค่า Reduced Motion ของอุปกรณ์
- ฉากโรงงานเป็นภาพประกอบ SVG จำลอง ไม่ใช่ภาพสดหรือการควบคุมเครื่องจักรจริง; Digital Twin เดิมยังแสดงสถานะตามข้อมูลจริงเช่นเดิม
- มือถือใช้แอนิเมชันที่ลดจำนวนองค์ประกอบลง ปิดแสงตามเมาส์ และปรับปุ่มสำหรับการสัมผัส
- หากใช้งาน V4 อยู่แล้ว ให้แทนที่ index.html และเพิ่มไฟล์ใหม่ทั้งสามไว้ที่โฟลเดอร์เดียวกัน หรือใช้ ZIP ทั้งชุด ไม่ต้อง Reset Firebase และค่าตัวนับ V4 ไม่เริ่มใหม่
- หากอัปเดตจากรุ่นก่อน V4 ให้อ่านหมายเหตุเกี่ยวกับการย้ายตัวนับ Minor Stop ด้านล่าง
- ทดสอบใน Chromium ด้วย Firebase จำลอง: ขนาด 1440, 768, 390, 320 px, Dark/Light, Motion, mouse parallax, เลื่อนข้ามส่วน, เมนู, Operator, การหยุด/เริ่มและสูตร OEE, ไม่พบ JavaScript runtime errors ในชุดทดสอบดังกล่าว
- ยังไม่ได้ทดสอบกับเครื่องโทรศัพท์จริง (รวมถึง Safari บน iOS), Firebase จริง, Arduino จริง และ Google Sheets จริง
- เมื่อเปิดจากมือถือ ให้ใช้เว็บโฮสต์หรือ URL ที่มือถือเข้าถึงได้; การต่อ Arduino โดยตรงผ่าน Web Serial ยังขึ้นกับเบราว์เซอร์และระบบปฏิบัติการ เช่น iOS Safari ไม่รองรับ Web Serial ตามสภาพแวดล้อมทั่วไป ไม่ได้เพิ่มวิธีเชื่อมต่อฮาร์ดแวร์ใหม่ใน V5

รายละเอียดการทำงานจาก V4 (คงเดิม)

วิธีใช้งาน
1. สำรองไฟล์เว็บไซต์เดิมและข้อมูล Firebase ก่อนอัปเดต
2. หากกำลังหยุด Minor Stop อยู่ ให้กด Start ในเวอร์ชันเดิมก่อน แล้วปิดเว็บเดิมทุกแท็บ/ทุกเครื่อง
3. นำไฟล์ทั้งหมดใน ZIP ไปไว้ในโฟลเดอร์เดียวกัน
4. เปิดผ่าน Live Server หรือเว็บโฮสต์เดิม แล้วรีเฟรชแบบไม่ใช้ cache (Ctrl+F5)
5. เข้าหน้า Dashboard ของผู้จัดการและทดลองปุ่มจำลองเซ็นเซอร์ก่อนต่อ Arduino

Minor Stop
- เริ่มนับเฉพาะเมื่อกดปุ่ม Minor Stop หลัง Start แล้ว
- กด Start เพื่อบันทึกเวลาหยุดและเดินเครื่องต่อ
- ระหว่างหยุด ตัวจับเวลา Station 1/2 จะพัก และปุ่มจำลองเซ็นเซอร์/การรับสัญญาณการผลิตจะถูกระงับ
- เวลารอ, Setup, Breakdown และ Pause ไม่เพิ่มตัวนับ Minor Stop
- ค่า Minor Stop เป็นเวลาสะสมแยก ไม่แสดงเป็นคอลัมน์ในตารางหลักของชิ้นงาน
- ใช้ฟิลด์ manualMinorSeconds, manualMinorCount, manualMinorStartedAt ใน Firebase แยกจากตัวนับรุ่นเก่าเพื่อไม่ปนเวลาที่ไม่ยืนยันว่าเกิดจากการกดปุ่ม ข้อมูลชิ้นงานและฟิลด์เดิมไม่ได้ถูกล้าง แต่ค่า Minor Stop ของ V4 เริ่มนับใหม่

สูตรในโปรเจกต์ (ใช้รูปแบบ 2 สถานีเดิม)
A = (Run + Minor Stop) / (Run + Minor Stop + Setup + Breakdown)
P = ((Std S1 + Std S2) x Parts) / (ผลรวมเวลาผลิตจริง S1 + S2 + Minor Stop)
OEE = A x P x Q
P จำกัดสูงสุด 100% เช่นเดิม; Minor Stop รวมแบ่งตามสัดส่วนเวลามาตรฐานของแต่ละสถานีสำหรับ P รายสถานี
Speed Loss เป็นเวลาที่มากกว่ามาตรฐานเมื่อเข้าเกณฑ์ที่ตั้งไว้ ไม่หักซ้ำจาก P
กราฟแนวโน้มใหม่ใช้เวลาสะสม ณ จุดจบชิ้นงาน ส่วนข้อมูลเก่าไม่มี snapshot Minor Stop ที่เชื่อถือได้

ทดสอบก่อนใช้จริง
- กด Start แล้วรอโดยไม่กด Minor Stop: ตัวนับ Minor Stop ต้องเป็น 0 หรือคงที่
- กด Sensor 1 แล้ว Minor Stop: เวลาของ S1 ต้องคงที่ เวลาหยุดต้องเพิ่ม และ P รวมสะท้อนเวลาหยุด
- กด Start: เวลาหยุดต้องคงที่ และเวลาผลิตเดินต่อ
- กด Sensor 2 และ 3 เพื่อจบรอบ แล้วทดสอบ Pause และ Speed Loss ตามค่า Setting

ข้อจำกัด
- ผ่านการตรวจ syntax, ทดสอบฟังก์ชัน และทดสอบ UI ด้วย Chromium และ Firebase จำลอง ไม่ได้ทดสอบ Firebase, Arduino หรือ Google Sheets จริง
- การใช้ Firebase runTransaction ต้องมีสิทธิ์อ่านและเขียน machine ตาม Security Rules ของโปรเจกต์เดิม; ห้ามเปิดสิทธิ์สาธารณะเพียงเพื่อให้ใช้งานได้
- ยังไม่ได้ยืนยันการทำงานพร้อมกันหลายเครื่องและความคลาดเคลื่อนเวลาระหว่างเครื่องจริง
- ปุ่ม Minor Stop เป็นการบันทึกสถานะบนเว็บ ไม่ใช่สัญญาณหยุด CNC ทางกายภาพ หากเครื่องจริงยังทำงานระหว่าง Minor Stop ข้อมูลอาจคลาดเคลื่อน
- Google Apps Script เดิมอาจต้องปรับเพื่อให้รองรับฟิลด์ใหม่; payload ยังคงส่ง minorStopSeconds / minorStopCount
- ระบบ PIN ฝั่ง client และการกำหนดสิทธิ์ Firebase เดิมยังไม่ได้รับการปรับความปลอดภัยในเวอร์ชันนี้

V6: Digital Twin redesign + prepared Sheets schema v2.
New files: twin-v6.css, twin-v6.js, sheet-export.js, SHEETS-V6.md.
Use all files in the same folder. On mobile, swipe horizontally within Digital Twin; Zoom expands the model. Motion toggle disables ambient effects. The existing machine geometry and OEE/sensor engine remain unchanged. Tested Chromium with mock Firebase and mock Sheets endpoint at 320, 390, 768, 1440 px; not tested on physical hardware. Apps Script changes are pending. Existing export triggers and response protocol are preserved; PIN and webhook URL are excluded from settings payload.
