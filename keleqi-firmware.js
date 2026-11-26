(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.KeleqiFirmware=api;
})(globalThis,function(){
  'use strict';

  // Each entry must come from the firmware release owner. Never populate this list
  // with compiler output or the protocol handoff's test fixtures.
  const RELEASES=Object.freeze([]);
  const STORAGE_KEY='keleqi.firmware.pending.v1';
  const PHASE_MESSAGES={
    checking:'正在核对设备与固件包…',
    'switching-boot':'正在进入更新模式…',
    'checking-boot':'正在核对引导状态…',
    writing:'正在写入固件…',
    committing:'正在校验并提交固件…',
    starting:'正在启动更新后的设备…',
    confirming:'正在核对设备版本与启动状态…',
    completed:'正在确认更新结果…',
    'written-pending-start':'固件已写入，正在确认启动状态…'
  };

  function compareHostVersions(current,target){
    const format=/^\d+(?:\.\d+){1,2}$/;
    if(typeof current!=='string'||typeof target!=='string'||!format.test(current)||!format.test(target))return null;
    const a=current.split('.').map(Number),b=target.split('.').map(Number);
    for(let i=0;i<3;i++)if((a[i]||0)!==(b[i]||0))return (a[i]||0)-(b[i]||0);
    return 0;
  }

  const mac=value=>typeof value==='string'&&/^(?:[0-9A-F]{2}:){5}[0-9A-F]{2}$/i.test(value);
  const error=(code,message)=>Object.assign(new Error(message),{code});

  function releaseEntries(entries){
    if(!Array.isArray(entries)||entries.length>1)throw error('RELEASE','科乐奇固件清单只能绑定一个主机版本。');
    return entries.map(entry=>{
      if(!entry||entry.kind!=='host'||typeof entry.id!=='string'||!entry.id||
        !/^[0-9a-f]{64}$/.test(entry.sha256)||!Number.isSafeInteger(entry.size)||entry.size<8||entry.size>489472||
        compareHostVersions(entry.version,entry.version)!==0){
        throw error('RELEASE','科乐奇主机固件发布清单无效。');
      }
      return Object.freeze({...entry,asset:`assets/keleqi-firmware/${entry.sha256}.bin`});
    });
  }

  async function loadRelease(release,fetchAsset=globalThis.fetch,cryptoApi=globalThis.crypto){
    const response=await fetchAsset(release.asset);
    if(!response.ok)throw error('PACKAGE','无法读取本 App 的正式固件包。');
    const bytes=new Uint8Array(await response.arrayBuffer());
    if(bytes.length!==release.size)throw error('PACKAGE','固件包长度与发布清单不符。');
    const digest=new Uint8Array(await cryptoApi.subtle.digest('SHA-256',bytes));
    const sha256=Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('');
    if(sha256!==release.sha256)throw error('PACKAGE','固件包校验失败。');
    return {...release,bytes};
  }

  class Service {
    constructor(adapter,{releases=RELEASES,storage=null,ota=globalThis.KeleqiOtaProtocol,readRelease=loadRelease}={}){
      this.adapter=adapter;
      this.ota=ota;
      this.storage=storage;
      [this.release]=releaseEntries(releases);
      this.readRelease=readRelease;
      this.listeners=new Set();
      this.pending=this.restore();
      this.state={phase:'idle',busy:false,...this.versions(null),message:'连接科乐奇后读取主机固件版本。'};
    }

    snapshot(){return this.state;}

    subscribe(listener){
      this.listeners.add(listener);
      listener(this.state);
      return ()=>this.listeners.delete(listener);
    }

    update(fields){
      this.state={...this.state,...fields};
      for(const listener of this.listeners)listener(this.state);
    }

    restore(){
      try{
        const record=JSON.parse(this.storage?.getItem(STORAGE_KEY)||'null');
        if(!record||!mac(record.deviceId)||record.key!=='host'||!['writing','committed'].includes(record.stage)||
           !this.release||this.release.id!==record.releaseId||this.release.sha256!==record.sha256)return null;
        return record;
      }catch{return null;}
    }

    save(record){
      if(!this.storage)throw error('STORAGE','无法保存升级恢复记录。');
      if(record)this.storage.setItem(STORAGE_KEY,JSON.stringify(record));
      else this.storage.removeItem(STORAGE_KEY);
      this.pending=record;
    }

    versions(info){
      const currentVersion=info?.mode==='app'?info.version:null;
      const targetVersion=this.release?.version??null;
      const ready=info?.mode==='app'&&info.downloadAbi===2&&info.hostStatus;
      const diff=ready&&targetVersion?compareHostVersions(currentVersion,targetVersion):null;
      let reason;
      if(!info)reason='待连接';
      else if(info.mode==='boot')reason='主机处于引导模式';
      else if(!ready)reason='当前主机固件不支持此更新流程';
      else if(!targetVersion)reason='暂无正式主机固件包';
      else if(diff===null)reason='无法核对主机版本';
      else if(diff===0)reason='已是目标版本';
      else if(diff>0)reason='当前版本较新';
      else reason='可更新';
      return {currentVersion,targetVersion,reason,canUpgrade:diff!==null&&diff<0&&!this.pending};
    }

    hasRecovery(deviceId){return Boolean(this.pending&&(!deviceId||this.pending.deviceId===deviceId));}

    connectionChanged(){
      if(this.action)return;
      const live=this.adapter.getConnection();
      const info=live?.client.lastInfo;
      this.update({phase:this.pending?'recovery':live?'idle':'disconnected',
        busy:false,...this.versions(info),
        canRetry:Boolean(this.pending),message:this.pending?'有一次更新待确认，请连接原主机检查。':live?'可以检查主机固件版本。':'连接科乐奇后读取主机固件版本。'});
    }

    perform(phase,message,work){
      if(this.action)return this.action.promise;
      const action={controller:new AbortController()};
      this.action=action;
      this.update({phase,message,busy:true,canCancel:false,canRetry:false,progress:null});
      action.promise=(async()=>{
        try{return await work(action.controller.signal);}
        catch(cause){
          this.update({phase:this.pending?'recovery':'error',message:cause.message||'未能完成固件检查。',canRetry:true});
          return false;
        }finally{
          if(this.action===action)this.action=null;
          this.update({busy:false,canCancel:false});
        }
      })();
      return action.promise;
    }

    async read(live){
      const info=await live.client.info();
      if(!this.adapter.isCurrent(live))throw error('CONNECTION','连接已变化，请重新检查。');
      return info;
    }

    check(){
      return this.perform('checking','正在读取固件版本…',async()=>{
        const live=this.adapter.getConnection();
        if(!live){this.connectionStateWithoutDevice();return false;}
        const info=await this.read(live);
        this.update({phase:this.pending?'recovery':'ready',...this.versions(info),canRetry:Boolean(this.pending),
          message:this.pending?'有一次主机更新待确认。':info.mode==='boot'?'主机处于引导模式。':'已读取主机固件版本。'});
        return true;
      });
    }

    connectionStateWithoutDevice(){
      this.update({phase:this.pending?'recovery':'disconnected',...this.versions(null),canRetry:Boolean(this.pending),
        message:this.pending?'有一次更新待确认，请连接原主机。':'请先在蓝牙页面连接科乐奇。'});
    }

    upgrade(){
      if(this.pending)return this.check();
      return this.perform('checking','正在核对主机和固件包…',signal=>this.execute(null,signal));
    }

    retry(){
      if(!this.pending)return this.check();
      return this.perform('reconnecting','正在确认原主机的更新状态…',signal=>this.execute(this.pending,signal));
    }

    cancel(){
      if(this.state.canCancel)this.action?.controller.abort();
    }

    interrupt(){
      this.action?.controller.abort();
    }

    async stopForUpgrade(live,signal){
      // Use port state as a safety check before rebooting the host.
      await live.client.stop();
      const deadline=Date.now()+2500;
      do{
        if(signal.aborted||!this.adapter.isCurrent(live))throw error('CONNECTION','原设备已断开，请重新检查。');
        const status=await live.client.hostStatus();
        if(signal.aborted||!this.adapter.isCurrent(live))throw error('CONNECTION','原设备已断开，请重新检查。');
        const active=status.ports.some(port=>port.motorState!==0||port.goalPwm!==0||port.ackPwm!==0);
        if(!active&&status.userState!==3&&!status.upgradeActive&&!status.shutdownPending)return;
        await new Promise(resolve=>setTimeout(resolve,120));
      }while(Date.now()<deadline);
      throw error('STOP','主控尚未确认程序和电机停止，请检查设备后重试。');
    }

    async execute(record,signal){
      let live=this.adapter.getConnection();
      if(record&&(!live||live.deviceId!==record.deviceId)){
        if(live)throw error('IDENTITY','当前连接与之前更新的科乐奇不是同一台。');
        live=await this.adapter.reconnect(record.deviceId,{signal});
      }
      if(!live?.verified||!mac(live.deviceId)||record&&record.deviceId!==live.deviceId)
        throw error('IDENTITY','请先连接可确认身份的科乐奇主机。');
      const info=await this.read(live);
      const release=this.release;
      const versions=this.versions(info);
      if(!release||!record&&!versions.canUpgrade)throw error('RELEASE',versions.reason);

      const pkg=await this.readRelease(release);
      if(signal.aborted||!this.adapter.isCurrent(live))throw error('CONNECTION','连接已变化，请重新检查。');
      const writing={deviceId:live.deviceId,key:'host',releaseId:release.id,sha256:release.sha256,stage:'writing'};
      const current=()=>!signal.aborted;
      const remember=()=>{
        if(!this.pending||this.pending.stage!=='writing')this.save(writing);
      };
      const report=progress=>{
        if(progress.writeStarted&&!progress.commitKnown)remember();
        if(progress.commitKnown&&this.pending?.stage!=='committed')this.save({...writing,stage:'committed'});
        const {phase,received,total}=progress;
        this.update({phase,message:PHASE_MESSAGES[phase]||this.state.message,progress:total>0?{received,total}:null});
      };
      // Boot can report a valid image without identifying its bytes. A committed
      // record only permits confirmation of an already started, matching device.
      const started=info.mode==='app'&&info.version===release.version&&info.fields?.VALID==='1';
      const resume=record?.stage==='committed'&&started;
      if(!resume){
        if(info.mode==='app')await this.stopForUpgrade(live,signal);
        if(signal.aborted||!this.adapter.isCurrent(live))throw error('IDENTITY','原设备已断开，请重新检查。');
      }
      const updater=new this.ota.HostUpdater({client:live.client,previous:live,
        reconnect:async({signal:operationSignal})=>(await this.adapter.reconnect(writing.deviceId,{signal:operationSignal})).client,
        verifyHost:({client})=>{
          const connection=this.adapter.getConnection();
          return current()&&connection?.verified&&connection.deviceId===writing.deviceId&&connection.client===client;
        }});
      const result=await updater.run(pkg,{signal,isCurrent:current,recovery:Boolean(record),commitKnown:resume,
        confirmationOnly:resume,onProgress:report,onBeforeModeSwitch:remember});
      if(result.status!=='completed')throw error('STARTUP','固件已写入，启动状态待确认。');
      const verified=this.adapter.getConnection();
      if(!verified||verified.deviceId!==writing.deviceId)throw error('IDENTITY','正在等待原设备重新连接。');
      const after=await this.read(verified);
      if(after.mode!=='app'||after.version!==release.version||after.downloadAbi!==2||after.fields?.VALID!=='1'){
        throw error('STARTUP','固件已写入，主机启动版本尚未确认。');
      }
      this.save(null);
      this.update({phase:'success',progress:null,...this.versions(after),message:'主机更新完成，可以继续编程。'});
      return true;
    }
  }

  return {Service,RELEASES,releaseEntries,loadRelease};
});
