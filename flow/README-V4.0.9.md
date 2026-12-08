# OEE3 V4.0.9 — Loss Analytics + Current Run Sheets

## การติดตั้ง (อัปเดตจาก V4.0.8)
1. สำรองเว็บไซต์และ **Google Sheets ของ Flow เดิม** ไว้ก่อน การซิงค์ครั้งแรกหลังอัปเดตจะล้างแถวประวัติรอบเก่าที่ไม่ได้อยู่ในฐานข้อมูลรอบปัจจุบันแล้ว (ไม่สามารถกู้ข้อมูลที่ลบจาก Sheet ได้ด้วยโค้ดนี้)
2. หยุดเครื่องจริงอย่างปลอดภัย จบ WIP / Pause และปลด Session เดิมก่อนอัปเดตเพื่อไม่ทำสัญญาณ Arduino สูญหาย ไม่จำเป็นต้อง Reset ข้อมูลเพื่ออัปเดต
3. แตก Web Update Only ลง root เว็บไซต์ V4.0.8 ที่มีโฟลเดอร์ flow/ แล้ว Deploy ตามเดิม; หรือใช้ Website Full เป็นโฟลเดอร์ใหม่ อย่าลบ .git หรือ config ส่วนตัว
4. เปิด Apps Script ที่ผูกกับ Google Sheets **V4.0 Flow เท่านั้น** ไม่ใช่ V3.8. สำรองโค้ดเก่า แล้ววาง OEE3-V4.0.9-Apps-Script.txt แทนทั้งหมด, Save, Deploy > Manage deployments > Edit (ดินสอ) > Version: New version > Deploy. คง URL /exec เดิมและสิทธิ์เดิม. หากเคย Run setupFlow แล้ว ไม่ต้องรันซ้ำ; สำหรับ Sheet ใหม่ให้ Run setupFlow จาก Editor ก่อน Deploy.
5. กลับเว็บ Flow, Ctrl+F5, ตรวจ URL ใน Setting และเปิดประวัติ > ซิงค์ลง Sheets ตอนนี้. เว็บจะตรวจว่าปลายทางเป็น Current Run V4.0.9 ก่อนส่งข้อมูล. Demo ไม่ส่ง Sheets. ไม่ต้องแก้ Arduino หรือ Firebase Rules เพิ่ม.

## กราฟความสูญเสีย
- Donut และ Pareto แสดง Minor Stop, Speed Loss, Setup, Breakdown จากข้อมูลที่บันทึกจริง; ตัวเลือกภาพรวมบันทึก / Station 1 / Station 2 ซิงค์กันทั้งสองกราฟ.
- ภาพรวม: Minor Stop, Setup, Breakdown นับระดับสายครั้งเดียว; Speed Loss = ผลรวม Speed Loss S1 + S2 ของชิ้นที่ผลิตเสร็จตามเกณฑ์ที่บันทึก (หน่วยวินาทีสถานี). ยอดรวมเป็นผลรวมเพื่อวิเคราะห์ ไม่ใช่เวลาสูญเสียจริงของสายหรือ Six Losses ที่แบ่ง Operating Time แบบไม่ซ้อน เพราะสถานีอาจผลิตพร้อมกัน. ไม่ใช้ยอดกราฟหักซ้ำใน OEE.
- รายสถานี: Speed Loss ของสถานีนั้นจากชิ้นที่เสร็จ, Minor Stop ที่จัดสรรจริงจากชิ้นที่เสร็จและ WIP ปัจจุบัน (ไม่ประมาณงานเก่าที่ไม่มีข้อมูลแยก); Setup/Breakdown เป็นเวลาร่วมระดับสายและไม่ใช่ค่าที่จัดสรรเฉพาะสถานี. ห้ามบวกยอดจากมุมมองสองสถานีเพื่อหาเวลาเสียรวมของสาย.
- สูตร OEE, Speed Loss threshold, USL/LSL, QC/SPC, Flow engine, Minor Stop recovery และโมเดล 2D/3D ไม่เปลี่ยน.

## Sheets แบบ snapshot รอบปัจจุบัน
- ซิงค์อัตโนมัติหลังเริ่มเปิดเว็บ/โหลด Firebase, ผลิตเสร็จ, ตรวจ QC, กู้คืน, แก้ Setting, เปลี่ยนสถานะสำคัญ และ Reset. รอรวมการเปลี่ยนแปลงประมาณ 1.5 วินาที แล้วส่งข้อมูล; เวลาเครือข่ายและ Apps Script เพิ่มเติม. ไม่ส่งทุกเฟรมหรือทุกวินาที. ต้องมีหน้า Flow เปิดอยู่และอินเทอร์เน็ตทำงาน; หากมี Session ควบคุมจริงจะให้หน้าจอที่ครอง Session ส่ง. หากไม่สำเร็จจะมีสถานะเตือนและลองซิงค์ข้อมูลล่าสุดซ้ำ. ไม่มีการรับประกัน latency หรือทำงานขณะทุกเว็บปิด.
- เว็บใช้ root transaction เพื่อรับ snapshot เดียวกันและจอง flowSheetRevision แบบเพิ่มลำดับ. เพิ่ม flowSheetResetGeneration เฉพาะเมื่อ Reset สำเร็จ. ข้อมูลเครื่อง/ชิ้นงาน/Settings ไม่ถูกเปลี่ยนโดยการจอง revision; ไม่ทำ transaction ทุก heartbeat. Apps Script ใช้ lock, ตรวจ mode/source/revision/generation, ปฏิเสธคำขอเก่าที่มาช้าหลัง Reset. หาก API เขียนไม่สำเร็จระหว่างสามชีตอาจเห็นข้อมูลไม่ครบชั่วคราว; การ retry ใช้ snapshot ล่าสุดทั้งหมด. ใช้ Reset ผ่านเว็บเท่านั้น อย่าลบ root/metadata ด้วย Firebase Console เพราะอาจทำให้ revision ย้อนกลับและต้องแก้การเชื่อมต่อ.
- Flow_Parts แสดงเฉพาะชิ้นงานที่เสร็จใน Firebase ปัจจุบัน. Reset แล้วเหลือหัวตาราง; รอบใหม่เริ่มจากเลข P001 ใหม่. กู้คืนชิ้นล่าสุดจะเอาแถวนั้นออกจนกว่าจะผลิตเสร็จใหม่. QC อัปเดตแถวตามข้อมูลปัจจุบัน ไม่ append ประวัติเก่า.
- Flow_Summary แสดงตัวเลขรอบปัจจุบัน (หลัง Reset จำนวน/เวลาสะสมเป็น 0, ค่าที่ไม่มีข้อมูลใช้ค่าเริ่มต้นตามระบบ). Flow_SPC เหลือ n=0 และค่าสถิติที่คำนวณไม่ได้เป็นช่องว่าง โดยยังเก็บชื่อสถานี/USL/LSL. คงหัวตาราง/รูปแบบ/ชีตอื่น. ไม่ลบรูปหลักฐานใน Drive, event log หรือข้อมูล V3.8.
- Deployment แบบ Anyone ของระบบเดิมยังไม่ใช่การยืนยันตัวตนที่ปลอดภัย ใช้ทดลองที่ควบคุมได้เท่านั้น. ห้ามใช้ข้อมูลสำคัญหรือเผยแพร่ URL; ควรเพิ่ม authentication ก่อนใช้งานจริงระยะยาว.

## ตรวจสอบ
- Node: loss scopes, ตัวส่งออกเดิม + Apps Script mock, QC / evidence link, rollback/recompletion, Reset ว่าง, ปฏิเสธ revision/generation เก่า, P001 ใหม่, ปฏิเสธ demo/เว็บรุ่นเก่า, เก็บหัวตาราง/ชีตอื่น/รูปเดิม.
- Chromium offline + Firebase/HTTP mock: เลือก scope กราฟ, ซิงค์ครั้งแรก, QC, Reset ผ่าน PIN, snapshot ว่าง, ชิ้นใหม่, revision 1–4, ไม่เปลี่ยน V3.8. Regression test ของ Flow engine V4.0.8 ผ่าน.
- ยังไม่ได้เชื่อม Apps Script, Firebase หรือ Arduino จริง. ภาพตัวอย่างใช้ข้อมูลสมมติ.
