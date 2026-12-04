import { inspect } from './vision-engine.js?v=2.1';
// Keep the multi-scale search off the UI thread, especially on mobile.
self.onmessage=({data})=>{
  try{
    const result=inspect(data.frame,data.corners||null);
    // Diagnostics are for offline calibration only; no need to copy them to the UI.
    delete result.diagnostics;
    self.postMessage({ok:true,result});
  }catch(error){self.postMessage({ok:false,error:String(error?.message||error)});}
};
