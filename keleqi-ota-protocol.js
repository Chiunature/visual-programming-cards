(function(root,factory){
  const api=factory(typeof module==='object'&&module.exports?require('./keleqi-protocol.js'):root.KeleqiProtocol);
  if(typeof module==='object'&&module.exports)module.exports=api;else root.KeleqiOtaProtocol=api;
})(globalThis,function(P){
  'use strict';
  if(!P)throw new Error('KeleqiProtocol is required.');
  const HOST=Object.freeze({INFO:1,RUN:5,RESET:7,BEGIN:0x10,DATA:0x11,END:0x12});
  const EMPTY=new Uint8Array(),HOST_BASE=0x08008000;
  const fail=(code,message,extra={})=>Object.assign(new Error(message),{code,...extra});
  const bytes=b=>{if(b instanceof Uint8Array)return b;if(ArrayBuffer.isView(b))return new Uint8Array(b.buffer,b.byteOffset,b.byteLength);if(b instanceof ArrayBuffer)return new Uint8Array(b);throw fail('PACKAGE','固件必须是完整二进制文件。');};
  const read32=P.read32,u32=P.u32;
  const concat=(...parts)=>{const out=new Uint8Array(parts.reduce((n,b)=>n+b.length,0));let at=0;for(const part of parts){out.set(part,at);at+=part.length;}return out;};
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const numeric=(info,key)=>{const value=info.fields?.[key];return typeof value==='string'&&/^(?:0x[0-9a-f]+|\d+)$/i.test(value)?Number(value):NaN;};
  const empty=(data,label)=>{if(bytes(data).length)throw fail('RESPONSE',label+'应答长度无效。');};
  function vector(image,base,ramTop,minReset){
    const sp=read32(image),reset=read32(image,4),entry=(reset&0xfffffffe)>>>0;
    if(sp<=0x20000000||sp>ramTop||sp%8||!(reset&1)||entry<base+minReset||entry>=base+image.length)throw fail('VECTOR','固件入口向量不符合目标设备布局。');
  }
  function validateHostImage(value){
    const image=bytes(value).slice();if(image.length<8||image.length>0x77800)throw fail('PACKAGE','主控固件长度必须为8～489472字节。');
    vector(image,HOST_BASE,0x20020000,8);return{kind:'host',bytes:image,length:image.length,crc32:P.crc32(image),appBase:HOST_BASE};
  }
  function approvedPackage(pkg){
    if(!pkg||typeof pkg.id!=='string'||!pkg.id)throw fail('PACKAGE','请使用正式发布清单中的主控固件。');
    if(pkg.kind!==undefined&&pkg.kind!=='host')throw fail('PACKAGE','此功能仅支持科乐奇主控固件。');
    const image=validateHostImage(pkg.bytes),version=pkg.version;
    if(typeof version!=='string'||!/^\d+(?:\.\d+){1,2}$/.test(version))throw fail('PACKAGE','主控正式固件缺少有效目标版本。');
    return{...image,id:pkg.id,version};
  }
  function assertHostBoot(info){
    if(info.mode!=='boot'||info.downloadAbi!==2||!/^\d+\.\d+(?:\.\d+)?$/.test(info.version)||Number(info.version.split('.')[0])===0&&Number(info.version.split('.')[1])<6)throw fail('BOOT_VERSION','需要科乐奇 BOOT0.6 或更新版本及 DL_ABI=2。',{info});
    if(numeric(info,'APP')!==HOST_BASE||numeric(info,'MAX')!==0x77800||numeric(info,'PAGE')!==2048||![0,1].includes(numeric(info,'VALID')))throw fail('LAYOUT','主控 BOOT 布局或有效标志不匹配。',{info});return info;
  }
  const uncertain=e=>['TIMEOUT','DISCONNECTED','RECONNECT_REQUIRED','RUN_UNCONFIRMED','DOWNLOAD_UNCONFIRMED'].includes(e?.code)||e?.ambiguous===true;
  class Updater {
    constructor({client,onProgress=()=>{},now=()=>Date.now(),sleep:wait=sleep}={}){
      if(!client||typeof client.acquireUpgrade!=='function')throw fail('CLIENT','固件升级需要独占的科乐奇通信客户端。');
      this.client=client;this.onProgress=onProgress;this.now=now;this.wait=wait;this.busy=false;
    }
    check(logicalOnly=false){if(this.options?.signal?.aborted||this.options?.isCurrent?.()===false)throw fail('CANCELLED','更新已取消，待重新确认设备状态。',{ambiguous:this.state?.writeStarted===true});if(!logicalOnly)this.lease?.check();}
    emit(phase,extra={}){this.state={...this.state,...extra,phase};this.onProgress({...this.state});this.options.onProgress?.({...this.state});}
    async pause(ms){this.check();await this.wait(ms);this.check();}
    async reserve(){this.check(true);this.lease=await this.client.acquireUpgrade(this.kind,{signal:this.options.signal,isCurrent:this.options.isCurrent});this.check();}
    release(){this.lease?.release();this.lease=null;}
    async request(command,payload=EMPTY,options){this.check();const data=await this.lease.request(command,payload,options);this.check();return data;}
    async info(){this.check();const info=await this.lease.info();this.check();this.state.info=info;return info;}
    modeSwitch(){this.check();const result=this.options.onBeforeModeSwitch?.({kind:this.kind,port:this.state.port,uid:this.state.uid,packageId:this.pkg.id});if(result&&typeof result.then==='function')throw fail('PERSIST','更新恢复记录必须在模式切换前同步保存。');this.check();}
    async execute(pkg,options,kind,body){
      if(kind!=='host')throw fail('COMMAND','此功能仅支持科乐奇主控固件。');
      if(this.busy)throw fail('BUSY','已有固件更新任务。');this.pkg=approvedPackage(pkg);this.options=options||{};this.kind=kind;this.busy=true;
      this.state={kind,packageId:this.pkg.id,phase:'checking',writeStarted:false,commitKnown:Boolean(options?.commitKnown),received:0,total:this.pkg.length,info:null};
      try{this.emit('checking');await this.reserve();const result=await body();this.check();return{...this.state,...result};}
      catch(error){Object.assign(error,{kind,packageId:this.pkg.id,writeStarted:this.state.writeStarted,commitKnown:this.state.commitKnown,received:this.state.received,total:this.state.total,observedInfo:this.state.info});this.emit('error',{message:error.message});throw error;}
      finally{this.release();this.busy=false;}
    }
  }
  class HostUpdater extends Updater {
    constructor(options={}){super(options);this.reconnect=options.reconnect;this.verifyHost=options.verifyHost;this.previous=options.previous;}
    async verify(info,stage){this.check();if(typeof this.verifyHost!=='function'||await this.verifyHost({client:this.client,info,previous:this.previous,stage,signal:this.options.signal})!==true)throw fail('IDENTITY','无法确认仍是原来的科乐奇主机。');this.check();}
    async reconnectTo(mode){
      this.check(true);if(typeof this.reconnect!=='function')throw fail('DISCONNECTED','请重新连接原来的科乐奇主机。',{ambiguous:true});
      this.release();const next=await this.reconnect({mode,previous:this.previous,signal:this.options.signal});this.check(true);
      if(!next||typeof next.acquireUpgrade!=='function')throw fail('CLIENT','重新连接未返回科乐奇客户端。');this.client=next;await this.reserve();
    }
    async observe(mode,budget=12000){
      const deadline=this.now()+budget;let last=null,lastError=null,reconnected=false;
      for(;;){
        this.check(true);
        try{last=await this.info();lastError=null;if(!mode||last.mode===mode)return last;}
        catch(error){
          if(!uncertain(error)||error.code==='CANCELLED')throw error;
          lastError=error;
          if(!reconnected&&this.reconnect){reconnected=true;await this.reconnectTo(mode||'any');continue;}
        }
        if(this.now()>=deadline)break;
        // A disconnect between INFO polls is expected during a mode switch.
        // Let the next INFO pass use the same bounded reconnection path.
        await this.wait(200);
      }
      throw fail('MODE_UNCONFIRMED','设备模式尚未确认，请重新连接后读取实际状态。',{cause:lastError,info:last,ambiguous:true});
    }
    async confirmedApp(){
      this.emit('confirming');const info=await this.observe('app');await this.verify(info,'app-confirmation');
      if(info.downloadAbi!==2||info.version!==this.pkg.version||numeric(info,'VALID')!==1)throw fail('STARTUP','系统已响应，但目标固件版本或有效状态尚未确认。',{info,ambiguous:true});
      this.emit('completed',{info,received:this.pkg.length});return{status:'completed'};
    }
    async startKnown(info,recovery=false){
      assertHostBoot(info);if(numeric(info,'VALID')!==1)throw fail('NO_VALID_IMAGE','主控没有可启动的有效固件。');
      await this.verify(info,recovery?'recovery-start':'boot-before-start');this.emit('starting');
      try{empty(await this.request(HOST.RUN,EMPTY,{retries:0}),'启动');}catch(error){if(!uncertain(error))throw error;}
      return this.confirmedApp();
    }
    run(pkg,options={}){return this.execute(pkg,options,'host',async()=>{
      let info=await this.info();await this.verify(info,'before-reset');
      if(options.confirmationOnly){
        if(!options.commitKnown)throw fail('COMMIT_UNCONFIRMED','尚未确认该镜像已提交，不能只按版本确认写入。',{ambiguous:true});
        if(info.mode==='boot'){assertHostBoot(info);this.emit('written-pending-start');return{status:'written-pending-start'};}
        return this.confirmedApp();
      }
      if(options.commitKnown){
        if(!options.recovery)throw fail('RECOVERY_REQUIRED','已提交更新只能通过明确的恢复操作继续。');
        if(info.mode==='app')return this.confirmedApp();
        return this.startKnown(info,true);
      }
      if(info.mode==='app'){
        if(info.downloadAbi!==2)throw fail('CAPABILITY','主控需要配套的科乐奇引导程序。');
        this.emit('switching-boot');this.modeSwitch();try{empty(await this.request(HOST.RESET,EMPTY,{retries:0}),'模式切换');}catch(error){if(!uncertain(error))throw error;}
        info=await this.observe('boot');
      }else if(info.mode==='boot'&&!options.recovery)throw fail('RECOVERY_REQUIRED','主控处于 BOOT，请明确选择恢复更新。');
      this.emit('checking-boot');assertHostBoot(info);await this.verify(info,'boot-before-write');
      this.emit('writing',{writeStarted:true});empty(await this.request(HOST.BEGIN,concat(u32(this.pkg.length),u32(this.pkg.crc32))),'开始写入');
      for(let offset=0;offset<this.pkg.length;offset+=256){const chunk=this.pkg.bytes.slice(offset,offset+256),ack=await this.request(HOST.DATA,concat(u32(offset),chunk));if(ack.length!==4||read32(ack)!==offset+chunk.length)throw fail('OFFSET','主控写入偏移与当前数据不一致。');this.emit('writing',{received:offset+chunk.length});}
      this.emit('committing');try{empty(await this.request(HOST.END,EMPTY,{retries:1}),'提交');}
      catch(cause){if(!uncertain(cause))throw cause;let observedInfo=null;try{observedInfo=await this.observe(null);}catch(error){if(error.code==='CANCELLED')throw error;}throw fail('COMMIT_UNCONFIRMED','提交应答未确认；VALID1或版本相同不能证明目标文件已写入，请明确恢复并完整重写。',{cause,observedInfo,ambiguous:true});}
      this.emit('committing',{commitKnown:true});info=await this.observe('boot');assertHostBoot(info);
      if(numeric(info,'VALID')!==1)throw fail('COMMIT_UNCONFIRMED','主控尚未确认有效镜像。',{ambiguous:true});
      if(options.start===false){this.emit('written-pending-start');return{status:'written-pending-start'};}return this.startKnown(info);
    });}
  }
  return{HOST,validateHostImage,HostUpdater};
});
