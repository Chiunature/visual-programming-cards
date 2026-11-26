// KLQ2 has its own KLQ1 RPC owner; it never enters the Xiaobai C2/OTA path.
window.createKeleqiBluetooth=({model})=>{
  if(!window.CardPlatform?.isAndroid){
    const preview=createModelBluetoothPreview(model);
    const page=document.querySelector('.bt-browser-preview[data-model-id="keleqi"]');
    const service=new KeleqiFirmware.Service({getConnection:()=>null});
    const ui=KeleqiFirmwareUI.create({service});
    addFirmwareButton(page,()=>ui.open());
    const dispose=preview.dispose;
    return {...preview,firmwareBack:()=>ui.back?.(),async dispose(){ui.dispose();await dispose();}};
  }
  const native=Capacitor.registerPlugin('SparkBle'),prefs=XiaobaiDevicePreferences.create(localStorage,model.id);
  const life=new AbortController(),handles=[],rows=new Map(),subscribers=new Set();
  const page=CardBluetoothPage.create(model,{className:'keleqi-page'}),$=s=>page.querySelector(s);
  document.body.append(page);
  const trigger=document.getElementById('bluetoothBtn');
  let disposed=false,generation=0,current=null,connecting=null,client=null,wireId=null,state=null;
  let scanId=null,scanning=false,auto=false,timer=null,lastPhase='idle';
  let suspending=null;
  const valid=t=>!disposed&&!document.hidden&&t===generation;
  const tell=text=>{if(!disposed)$('.bt-message').textContent=text;};
  const bytesFrom=b64=>Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
  const live=()=>current&&client&&!client.closed&&current.connectionId===wireId
    ?{deviceId:current.deviceId,connectionId:current.connectionId,client,verified:current.verified}:null;
  const isCurrent=connection=>Boolean(connection&&live()?.client===connection.client&&live()?.deviceId===connection.deviceId);
  const firmware=new KeleqiFirmware.Service({getConnection:live,isCurrent,reconnect:reconnectFirmware},{storage:localStorage});
  const firmwareUI=KeleqiFirmwareUI.create({service:firmware});
  const firmwareButton=addFirmwareButton(page,()=>firmwareUI.open());
  const updating=()=>firmware.snapshot().busy;
  const programReady=()=>client?.lastInfo?.mode==='app'&&client.lastInfo.downloadAbi===2&&!firmware.hasRecovery(current?.deviceId);
  function phase(value){
    lastPhase=value.phase||lastPhase;
    if(!disposed){window.dispatchEvent(new CustomEvent('device-execution-state',{detail:{modelId:model.id,...value}}));draw();}
  }
  function draw(){
    if(disposed)return;
    const ready=state?.available&&state.permissionsGranted&&state.bluetoothEnabled&&(!state.requiresLocation||state.locationEnabled);
    $('#btReadySummary').textContent=!state?'正在检查手机状态':ready?'手机已准备好':!state.bluetoothEnabled?'请开启手机蓝牙':!state.permissionsGranted?'请允许扫描权限':'请开启系统定位';
    $('.bt-ready').classList.toggle('is-ready',Boolean(ready));
    $('#btRadioState').textContent=state?.bluetoothEnabled?'已开启':'未开启';
    $('#btPermissionState').textContent=state?.permissionsGranted?'已允许':'待授权';
    $('.bt-location').hidden=!state?.requiresLocation||state.locationEnabled;
    $('.bt-current').hidden=!current&&!connecting;
    $('.bt-current h2').textContent=prefs.displayName(current||connecting?.device||{});
    $('.bt-current p').textContent=current?(updating()?'已连接 · 正在检查或更新固件':programReady()?'已连接 · 编程就绪':
      client?.lastInfo?.mode==='boot'?'已连接 · 引导模式':'已连接 · 请检查固件状态'):'正在连接并核对主机…';
    $('.bt-rename-current').hidden=!current;
    $('#btDisconnect').hidden=!current&&!connecting;
    $('#btDisconnect').textContent=connecting?'取消连接':'断开';
    $('#btDisconnect').disabled=updating();
    firmwareButton.disabled=Boolean(connecting||window.CardProgram?.running);
    $('.bt-search').disabled=Boolean(current||connecting||updating());$('.bt-search').textContent=scanning?'停止扫描':'扫描设备';
    $('.bt-empty').hidden=Boolean(rows.size||current);$('.bt-empty strong').textContent=scanning?'正在扫描…':'尚未发现科乐奇';
    $('.bt-scan-description').textContent=scanning?'正在查找科乐奇主机…':'选择蓝牙名称为 KLQ2 的主机';
    CardBluetoothPage.status(page,{connected:Boolean(current),connecting:Boolean(connecting),scanning,count:rows.size});
    page.classList.toggle('is-scanning',scanning);
    trigger.classList.toggle('is-connected',Boolean(current));trigger.classList.toggle('is-connecting',Boolean(connecting||scanning));
    trigger.setAttribute('aria-label',current?'蓝牙已连接：'+prefs.displayName(current):'蓝牙未连接');
    const status=document.getElementById('deviceStatus');status.dataset.state=current?'stop':connecting||scanning?'connecting':'disconnected';
    status.textContent=current?prefs.displayName(current)+' 已连接':connecting?'正在连接':scanning?'正在搜索设备':'设备未连接';
    $('.bt-list').replaceChildren(...[...rows.values()].filter(d=>d.deviceId!==current?.deviceId).map(device=>{
      const row=document.createElement('li');row.className='bt-device';row.dataset.deviceId=device.deviceId;
      const label=document.createElement('div');label.className='bt-device-info';
      const title=document.createElement('strong');title.textContent=prefs.displayName(device);
      const sub=document.createElement('small');sub.textContent=device.deviceId;label.append(title,sub);
      const actions=document.createElement('div');actions.className='bt-device-actions';
      const rename=document.createElement('button');rename.className='bt-button bt-rename';rename.textContent='重命名';rename.onclick=()=>renameDevice(device);
      const button=document.createElement('button');button.className='bt-button bt-connect';button.textContent='连接';button.disabled=Boolean(current||connecting||updating());
      button.onclick=()=>connect(device).catch(error=>tell(error.message));actions.append(rename,button);row.append(label,actions);
      CardBluetoothPage.device(row,device,{name:prefs.displayName(device),isDefault:prefs.getDefault()===device.deviceId});return row;
    }));
    window.CardProgram?.refresh();
  }
  function renameDevice(device){if(!device)return;const dialog=$('.bt-rename-dialog');dialog.returnValue='';dialog.dataset.deviceId=device.deviceId;dialog.querySelector('input').value=prefs.customName(device.deviceId)||'';dialog.showModal();}
  $('.bt-rename-dialog').onclose=()=>{const d=$('.bt-rename-dialog');if(!disposed&&d.returnValue==='confirm'){try{prefs.rename(d.dataset.deviceId,d.querySelector('input').value);draw();}catch(e){tell(e.message);}}};
  async function cancelAuto(){generation++;clearTimeout(timer);timer=null;auto=false;const wasScanning=scanning;scanning=false;const pending=connecting;connecting=null;
    if(pending?.id===wireId){wireId=null;client?.close();client=null;subscribers.clear();}
    await Promise.allSettled([wasScanning?native.stopScan():Promise.resolve(),pending?native.disconnect({connectionId:pending.id}):Promise.resolve()]);draw();}
  async function disconnect({stop=false}={}){
    await cancelAuto();const old=current,oldClient=client;
    // A complete RAM program survives link loss. Only a confirmed STOP proves stopping.
    if(stop&&!updating()&&oldClient?.lastInfo?.mode==='app'&&!oldClient.closed){try{await oldClient.stop();}catch(e){tell(e.message);}}
    current=null;client=null;wireId=null;subscribers.clear();oldClient?.close();lastPhase='idle';draw();
    if(old)await native.disconnect({connectionId:old.connectionId});
    firmware.connectionChanged();
  }
  async function connect(device,automatic=false,ticket,{recovery=false,signal}={}){
    if(disposed||signal?.aborted||!recovery&&updating())return null;
    if(!automatic){const cancellation=cancelAuto();ticket=generation;await cancellation;}
    await ready;
    if(!valid(ticket)||signal?.aborted)return null;
    await native.stopScan();if(!valid(ticket)||signal?.aborted)return null;scanning=false;clearTimeout(timer);
    const id=crypto.randomUUID();connecting={id,device};wireId=id;draw();tell('正在连接并读取主机信息…');
    let candidate;
    try{
      const result=await native.connect({deviceId:device.deviceId,connectionId:id,profile:'keleqi'});
      const verified=result?.deviceId?.toUpperCase()===device.deviceId.toUpperCase();
      if(result?.deviceId&&!verified||recovery&&!verified)throw new Error('蓝牙连接并非原科乐奇主机。');
      if(!valid(ticket)||signal?.aborted)throw new Error('连接已取消。');
      const transport={write:bytes=>{if(wireId!==id||disposed)throw new Error('科乐奇连接已变化');return native.write({connectionId:id,data:btoa(String.fromCharCode(...bytes))});},
        subscribe(fn){subscribers.add(fn);return()=>subscribers.delete(fn);},close(){if(wireId===id)native.disconnect({connectionId:id}).catch(()=>{});}};
      candidate=new KeleqiProtocol.Client(transport,{onStatus:value=>{if(wireId===id&&client===candidate)phase(value);}});client=candidate;
      await native.subscribe({connectionId:id});if(!valid(ticket)||signal?.aborted)throw new Error('连接已取消');
      if(!recovery)await candidate.initialize({allowBoot:true,allowLegacyApp:true});
      if(!valid(ticket)||wireId!==id||signal?.aborted)throw new Error('连接已取消');
      current={...device,connectionId:id,verified};prefs.setDefault(device.deviceId);tell('已连接 '+prefs.displayName(current));
      firmware.connectionChanged();
      return live();
    }catch(e){candidate?.close();if(client===candidate)client=null;if(wireId===id){wireId=null;subscribers.clear();}if(current?.connectionId===id)current=null;await native.disconnect({connectionId:id}).catch(()=>{});if(valid(ticket))tell(e.message);throw e;}
    finally{if(connecting?.id===id)connecting=null;draw();}
  }
  async function reconnectFirmware(deviceId,{signal}={}){
    const known=live();
    if(known&&known.deviceId!==deviceId)throw new Error('请断开其他主机，再恢复原设备更新。');
    let failure;
    for(let attempt=0;attempt<3;attempt++){
      if(disposed||document.hidden||signal?.aborted)break;
      await disconnect();
      if(attempt)await new Promise(resolve=>setTimeout(resolve,700));
      try{
        const device=await KeleqiReconnect.findDevice(native,{deviceId,signal});
        const attached=await connect(device,false,null,{recovery:true,signal});
        if(attached?.verified&&attached.deviceId===deviceId)return attached;
      }catch(cause){failure=cause;}
    }
    if(signal?.aborted)throw new Error('更新已中断。请保持主机供电，稍后检查更新状态。');
    throw new Error(failure?'重新连接原科乐奇失败：'+failure.message:'未能重新连接原科乐奇，请保持主机供电后重试。');
  }
  async function scan(automatic=false){
    if(disposed||current||connecting||scanning||document.hidden||updating())return;
    const ticket=++generation;auto=automatic;
    try{await ready;state=await native.requestAccess();if(!valid(ticket))return;
      if(!state.permissionsGranted||!state.bluetoothEnabled||state.requiresLocation&&!state.locationEnabled)throw new Error('请开启蓝牙并允许扫描权限；旧版安卓还需开启定位。');
      rows.clear();scanId=crypto.randomUUID();scanning=true;draw();tell('正在扫描科乐奇…');await native.startScan({scanId,includeUnnamed:true});
      if(!valid(ticket))return;
      timer=setTimeout(async()=>{if(!valid(ticket)||!scanning)return;scanning=false;await native.stopScan().catch(()=>{});if(!valid(ticket))return;
        const saved=prefs.getDefault(),candidates=[...rows.values()].filter(d=>saved?d.deviceId===saved:model.bluetooth.accepts(d)).sort((a,b)=>(b.rssi||-100)-(a.rssi||-100));
        if(automatic&&candidates.length)connect(candidates[0],true,ticket).catch(e=>tell(e.message));else{auto=false;tell(automatic?'未找到默认科乐奇，请手动扫描选择。':'扫描完成，请选择科乐奇主机。');draw();}
      },automatic&&!prefs.getDefault()?3000:10000);
    }catch(e){if(valid(ticket)){scanning=false;auto=false;tell(e.message);draw();}}
  }
  const ready=(async()=>{
    async function on(name,fn){const h=await native.addListener(name,event=>{if(!disposed)fn(event);});if(disposed)await h.remove();else handles.push(h);}
    await on('scanResult',d=>{if(!scanning||d.scanId!==scanId||!model.bluetooth.accepts(d)&&d.deviceId!==prefs.getDefault())return;rows.set(d.deviceId,d);draw();
      if(auto&&d.deviceId===prefs.getDefault()){clearTimeout(timer);scanning=false;connect(d,true,generation).catch(e=>tell(e.message));}});
    await on('notification',e=>{if(e.connectionId===wireId)for(const fn of [...subscribers])fn(bytesFrom(e.data));});
    await on('disconnected',e=>{
      if(e.connectionId!==wireId)return;
      generation++;wireId=null;current=null;connecting=null;
      const old=client;client=null;subscribers.clear();old?.close();
      firmware.connectionChanged();
      if(updating()){tell('升级连接已断开，正在检查原设备。');draw();return;}
      lastPhase='unknown';tell('连接已断开。主机可能继续执行完整程序，请重新连接确认或按主机停止键。');
      phase({phase:'unknown',busy:false,message:'连接已断开，请确认主机实际运行状态。'});
    });
    await on('scanStopped',e=>{if(e.scanId===scanId&&!['finished','cancelled','connecting'].includes(e.reason)){scanning=false;auto=false;tell(e.reason||'扫描已停止');draw();}});
    await on('adapterState',s=>{state=s;draw();});
    state=await native.getState();draw();
  })().catch(e=>tell(e.message));
  function route(){if(disposed)return;page.hidden=location.hash!=='#bluetooth';document.body.classList.toggle('bluetooth-open',!page.hidden);if(page.hidden)CardBluetoothPage.closePanels(page);
    if(location.hash==='#editor'&&CardModelSession.selected&&!CardModelSession.switching)scan(true).catch(e=>tell(e.message));}
  $('.bt-back').onclick=()=>CardBluetoothBack();$('.bt-search').onclick=()=>scanning?cancelAuto():scan(false);
  $('#btDisconnect').onclick=()=>disconnect({stop:true}).catch(e=>tell(e.message));$('.bt-rename-current').onclick=()=>renameDevice(current);
  $('#btAccess').onclick=async()=>{try{if(state?.permissionsGranted||state?.permissionState==='denied')await native.openSettings({target:'app'});else{state=await native.requestAccess();draw();}}catch(e){tell(e.message);}};
  $('#btSystemSettings').onclick=()=>native.openSettings({target:'bluetooth'}).catch(e=>tell(e.message));
  $('#btLocationSettings').onclick=()=>native.openSettings({target:'location'}).catch(e=>tell(e.message));
  trigger.onclick=()=>CardOpenBluetooth('#editor');window.addEventListener('hashchange',route,{signal:life.signal});window.addEventListener('card-bluetooth-route',route,{signal:life.signal});
  function suspend(){
    if(suspending)return suspending;
    firmware.interrupt();
    suspending=disconnect({stop:true}).finally(()=>{suspending=null;});
    return suspending;
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden)suspend().catch(()=>{});},{signal:life.signal});
  const connection=()=>{
    if(!live()||updating()||!programReady())return null;
    const owner=client;
    return {id:current.connectionId,client:owner,stopProgram:()=>owner.stop(),stopNeedsConfirmation:false};
  };
  const unsubscribeFirmware=firmware.subscribe(draw);
  draw();route();return{remoteConnection:connection,ensureConnected:()=>scan(true),enterProgram:async()=>{},cancelAuto,disconnect,
    firmwareBack:()=>firmwareUI.back?.(),suspendFirmware:()=>{if(updating())suspend().catch(()=>{});},
    get connected(){return Boolean(live());},get busy(){return Boolean(connecting||client?.busy||updating());},get executionPhase(){return lastPhase;},get defaultDeviceId(){return prefs.getDefault();},
    async dispose(){if(disposed)return;firmware.interrupt();await disconnect({stop:true});disposed=true;life.abort();unsubscribeFirmware();firmwareUI.dispose();await Promise.allSettled(handles.map(h=>h.remove()));page.remove();trigger.classList.remove('is-connected','is-connecting');document.body.classList.remove('bluetooth-open');}};
};

function addFirmwareButton(page,open){
  const button=document.createElement('button');
  button.type='button';
  button.className='bt-button bt-keleqi-firmware';
  button.textContent='固件更新';
  button.addEventListener('click',open);
  page.querySelector('.bt-search').before(button);
  return button;
}
