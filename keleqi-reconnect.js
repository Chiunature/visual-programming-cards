(function(root,factory){
  const api=factory(root);
  if(typeof module==='object'&&module.exports)module.exports=api;else root.KeleqiReconnect=api;
})(globalThis,function(root){
  'use strict';
  let serial=0;
  const error=(code,message)=>Object.assign(new Error(message),{code});
  const aborted=()=>Object.assign(error('ABORTED','已取消重新搜索。'),{name:'AbortError'});
  const address=value=>typeof value==='string'?value.trim().toUpperCase():'';
  function freshId(){
    let random;
    if(root.crypto?.randomUUID)random=root.crypto.randomUUID();
    else if(root.crypto?.getRandomValues){
      const bytes=root.crypto.getRandomValues(new Uint8Array(16));
      random=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
    }else random=Math.random().toString(36).slice(2)+Math.random().toString(36).slice(2);
    return 'klq-recovery-'+Date.now().toString(36)+'-'+(++serial).toString(36)+'-'+random;
  }
  // The caller reserves the native scanner for this operation. A scanStop keeps
  // SparkBle's freshly observed device map; a subsequent startScan clears it.
  async function findDevice(native,{deviceId,signal,timeoutMs=4500}={}){
    const expected=address(deviceId);
    if(!expected)throw error('IDENTITY_REQUIRED','缺少原设备的完整蓝牙标识。');
    if(!Number.isFinite(timeoutMs)||timeoutMs<=0)throw error('INVALID_TIMEOUT','重新搜索时限无效。');
    if(signal?.aborted)throw aborted();
    const scanId=freshId(),handles=[],cleanupErrors=[];
    let done=false,failure=null,observed=null,resolveDecision;
    const decision=new Promise(resolve=>{resolveDecision=resolve;});
    const finish=(cause,row)=>{
      if(done)return;
      done=true;failure=cause||null;observed=row||null;resolveDecision();
    };
    const onAbort=()=>finish(aborted());
    const onResult=row=>{
      if(row?.scanId===scanId&&address(row.deviceId)===expected)finish(null,row);
    };
    const onStopped=row=>{
      if(row?.scanId===scanId)finish(error('SCAN_STOPPED','未重新发现原设备：'+(row.reason||'扫描结束')));
    };
    signal?.addEventListener('abort',onAbort,{once:true});
    const timer=setTimeout(()=>finish(error('SCAN_TIMEOUT','未重新发现原设备，请保持设备开机后重试。')),timeoutMs);
    try{
      // Await each registration before native start. If cancellation occurs in
      // a pending registration, its eventual handle is still removed below.
      for(const [name,listener] of [['scanResult',onResult],['scanStopped',onStopped]]){
        if(done)break;
        const handle=await native.addListener(name,listener);
        if(!handle||typeof handle.remove!=='function')throw error('LISTENER_FAILED','无法订阅蓝牙扫描反馈。');
        handles.push(handle);
      }
      if(signal?.aborted)onAbort();
      if(!done){
        // Native start is not abortable. Drain it before final stop so a late
        // resolve cannot resurrect an abandoned scanner or stop a later owner.
        await native.startScan({scanId,includeUnnamed:true});
      }
      if(!done)await decision;
    }catch(cause){finish(cause);}
    finally{
      clearTimeout(timer);
      // Mark completion before stopScan emits our own scanStopped event.
      done=true;
      try{await native.stopScan();}catch(cause){cleanupErrors.push(cause);}
      const removed=await Promise.allSettled(handles.map(handle=>Promise.resolve().then(()=>handle.remove())));
      for(const result of removed)if(result.status==='rejected')cleanupErrors.push(result.reason);
      signal?.removeEventListener('abort',onAbort);
    }
    if(signal?.aborted)failure=aborted();
    if(cleanupErrors.length){
      failure=failure||error('SCAN_CLEANUP_FAILED','重新搜索结束时未能完整清理蓝牙扫描。');
      failure.cleanupErrors=cleanupErrors;
    }
    if(failure)throw failure;
    if(!observed)throw error('DEVICE_NOT_FOUND','未重新发现原设备。');
    // Use the observed spelling with native.connect: found.get is case-sensitive.
    return observed;
  }
  return Object.freeze({findDevice});
});
