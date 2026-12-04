/* Password confirmation for destructive UI actions. Not a server authorization layer. */
export function createResetGuard({getPin,canRequest}){
  const dialog=document.getElementById('resetGuardDialog'),form=document.getElementById('resetGuardForm');
  const input=document.getElementById('resetGuardPin'),error=document.getElementById('resetGuardError');
  const title=document.getElementById('resetGuardTitle'),description=document.getElementById('resetGuardDescription');
  let action=null,trigger=null;
  const showError=message=>{error.textContent=message;input.setAttribute('aria-invalid','true');input.focus();};
  function clear(){input.value='';error.textContent='';input.removeAttribute('aria-invalid');}
  function close(){action=null;clear();if(dialog.open)dialog.close();}
  document.getElementById('resetGuardCancel').addEventListener('click',close);
  dialog.addEventListener('close',()=>{action=null;clear();trigger?.focus();trigger=null;});
  dialog.addEventListener('cancel',()=>{action=null;clear();});
  input.addEventListener('input',()=>{error.textContent='';input.removeAttribute('aria-invalid');});
  document.addEventListener('oee-role-change',close);
  form.addEventListener('submit',e=>{
    e.preventDefault();if(!action)return;
    const blocked=canRequest();if(blocked){showError(blocked);return;}
    const pin=getPin();if(pin==null){showError('ยังอ่านรหัสจาก Firebase ไม่สำเร็จ');return;}
    if(input.value.trim()!==String(pin)){input.value='';showError('รหัสผู้จัดการไม่ถูกต้อง');return;}
    const run=action;close();Promise.resolve().then(run).catch(err=>alert('Reset ไม่สำเร็จ: '+err.message));
  });
  return function request({heading,message,run}){
    const blocked=canRequest();if(blocked){alert(blocked);return;}
    if(dialog.open)return;trigger=document.activeElement;clear();title.textContent=heading;description.textContent=message;action=run;dialog.showModal();input.focus();
  };
}
