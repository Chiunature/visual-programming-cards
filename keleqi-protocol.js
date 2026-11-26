(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;else root.KeleqiProtocol=api;
})(globalThis,function(){
  'use strict';
  const OP=Object.freeze({INFO:1,BEGIN:2,DATA:3,END:4,RUN:5,ECHO:6,STOP:9,HOST_STATUS:0x57});
  // Only an exclusive upgrade lease can issue these commands.
  const upgradeCommands={
    host:new Set([OP.INFO,7,0x10,0x11,0x12,OP.RUN])
  };
  const UUID=Object.freeze({service:'0000fff0-0000-1000-8000-00805f9b34fb',notify:'0000fff1-0000-1000-8000-00805f9b34fb',write:'0000fff2-0000-1000-8000-00805f9b34fb'});
  const MAX_SOURCE=16384, MAGIC=[75,76,81,49], read32=(b,p=0)=>(b[p]|b[p+1]<<8|b[p+2]<<16|b[p+3]<<24)>>>0;
  const read16=(b,p=0)=>b[p]|b[p+1]<<8, signed=(n,bits)=>n>=2**(bits-1)?n-2**bits:n;
  const err=(code,message,extra={})=>Object.assign(new Error(message),{code,...extra});
  const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const concat=(...parts)=>{const n=parts.reduce((n,b)=>n+b.length,0),out=new Uint8Array(n);let p=0;for(const b of parts){out.set(b,p);p+=b.length;}return out;};
  const u32=n=>Uint8Array.of(n&255,n>>>8&255,n>>>16&255,n>>>24&255);
  function bytes(value){if(value instanceof Uint8Array)return value;if(ArrayBuffer.isView(value))return new Uint8Array(value.buffer,value.byteOffset,value.byteLength);if(value instanceof ArrayBuffer)return new Uint8Array(value);return Uint8Array.from(value||[]);}
  function utf8(text){if(typeof text!=='string')throw err('SOURCE','程序源码格式无效。');if(typeof TextEncoder!=='undefined')return new TextEncoder().encode(text);return Uint8Array.from(unescape(encodeURIComponent(text)),c=>c.charCodeAt(0));}
  function ascii(data){data=bytes(data);if(data.some(b=>b===0||b>127))throw err('INFO','主机信息编码无效。');return Array.from(data,b=>String.fromCharCode(b)).join('');}
  function crc32(data){let c=0xffffffff;for(const b of bytes(data)){c^=b;for(let i=0;i<8;i++)c=c&1?(c>>>1)^0xedb88320:c>>>1;}return(c^0xffffffff)>>>0;}
  function encodeFrame(sequence,command,payload=new Uint8Array(),{inner=false}={}){
    payload=bytes(payload);if(!Number.isInteger(sequence)||sequence<0||sequence>0xffffffff||!Number.isInteger(command)||command<0||command>0xffff)throw err('FRAME','报文编号无效。');
    const response=Boolean(command&0x8000),limit=inner?132:response?1032:1028;
    if(payload.length>limit||response&&payload.length<4)throw err('FRAME','报文长度无效。');
    const header=concat(Uint8Array.from(MAGIC),u32(sequence),Uint8Array.of(command&255,command>>>8,payload.length&255,payload.length>>>8));
    return concat(header,u32(crc32(concat(header,payload))),payload);
  }
  function decodeFrame(data,{inner=false}={}){
    const b=bytes(data);if(b.length<16||MAGIC.some((v,i)=>b[i]!==v))throw err('FRAME','报文头无效。');
    const command=read16(b,8),length=read16(b,10),limit=inner?132:command&0x8000?1032:1028;
    if(length>limit||b.length!==16+length||command&0x8000&&length<4)throw err('FRAME','报文长度无效。');
    if(read32(b,12)!==crc32(concat(b.slice(0,12),b.slice(16))))throw err('CRC','报文校验失败。');
    const payload=b.slice(16);return{sequence:read32(b,4),command,payload,status:command&0x8000?read32(payload):null,data:command&0x8000?payload.slice(4):payload};
  }
  class Receiver{
    constructor(onFrame,{inner=false}={}){this.onFrame=onFrame;this.inner=inner;this.buffer=[];this.peakBuffer=0;}
    clear(){this.buffer=[];}
    feed(data){for(const byte of bytes(data)){this.buffer.push(byte);this.peakBuffer=Math.max(this.peakBuffer,this.buffer.length);
      while(this.buffer.length>=4){let start=-1;for(let i=0;i<=this.buffer.length-4;i++)if(MAGIC.every((v,k)=>this.buffer[i+k]===v)){start=i;break;}
        if(start<0){this.buffer=this.buffer.slice(-3);break;}if(start)this.buffer.splice(0,start);if(this.buffer.length<16)break;
        const command=read16(this.buffer,8),length=read16(this.buffer,10),limit=this.inner?132:command&0x8000?1032:1028;
        if(length>limit){this.buffer.shift();continue;}if(this.buffer.length<16+length)break;
        const candidate=this.buffer.splice(0,16+length);let frame;try{frame=decodeFrame(candidate,{inner:this.inner});}catch{continue;}this.onFrame(frame);
      }
    }}
  }
  function parseInfo(data){
    const text=typeof data==='string'?data:ascii(data),parts=text.split(';'),head=parts.shift().trim();let mode,version;
    if(head.startsWith('KLQ ROBOT FW ')){mode='app';version=head.slice(13).trim();}
    else if(head.startsWith('KLQ USB BOOT ')){mode='boot';version=head.slice(13).trim();}
    else throw err('INFO','未识别到科乐奇主机协议，请检查所选设备。');
    if(!version)throw err('INFO','主机版本信息不完整。');const fields={};
    for(const part of parts){const i=part.indexOf('=');if(i<1)continue;const key=part.slice(0,i).trim(),value=part.slice(i+1).trim();if(Object.prototype.hasOwnProperty.call(fields,key)&&fields[key]!==value)throw err('INFO','主机能力信息存在冲突。');fields[key]=value;}
    const integer=key=>{const s=fields[key];if(s===undefined)return null;if(!/^(?:0x[0-9a-f]+|\d+)$/i.test(s))throw err('INFO','主机字段 '+key+' 无效。');const n=Number(s);if(!Number.isSafeInteger(n)||n<0||n>0xffffffff)throw err('INFO','主机字段超出范围。');return n;};
    const info={text,mode,version,fields,downloadAbi:integer('DL_ABI'),hostStatus:integer('HOST_STATUS')===1,userState:integer('USER_STATE'),userValid:integer('USER_VALID'),userLength:integer('USER_LENGTH'),userReceived:integer('USER_RECEIVED'),userMax:integer('USER_MAX'),ui:integer('UI'),pyError:integer('PY_ERROR'),pyLine:integer('PY_LINE')};
    if(info.userState!==null&&info.userState>3||info.userValid!==null&&info.userValid>1||info.ui!==null&&info.ui>6)throw err('INFO','主机程序状态无效。');return info;
  }
  function requireApp(info){if(info.mode!=='app')throw err('BOOT','科乐奇主机处于引导模式，需先恢复系统应用后再编程。',{info});if(info.downloadAbi!==2)throw err('UNSUPPORTED_ABI','主机不支持 DL_ABI=2，请先更新配套的科乐奇系统。',{info});return info;}
  function parseHostStatus(data){
    const b=bytes(data);if(b.length!==280||b[0]!==1||b[1]!==3||b[2]>6||b[3]>3||b[39])throw err('HOST_STATUS','主机状态快照格式或版本不受支持。');
    const age=n=>n===0xffffffff?null:n,i16=p=>signed(read16(b,p),16),i32=p=>signed(read32(b,p),32),flags=b[15];
    const result={abi:1,ui:b[2],userState:b[3],hostMs:read32(b,4),userLength:read16(b,8),userReceived:read16(b,10),pyLine:read16(b,12),pyError:b[14],userValid:Boolean(flags&1),powerPressed:Boolean(flags&2),userPressed:Boolean(flags&4),shutdownPending:Boolean(flags&8),upgradeActive:Boolean(flags&16),watchdog:Boolean(flags&32),powerShortCount:read16(b,36),imu:{valid:Boolean(flags&64),fresh:Boolean(flags&128),ageMs:age(read32(b,16)),xMg:i16(20),yMg:i16(22),zMg:i16(24),address:b[26],identity:b[27],rollDeg:i32(28)/100,pitchDeg:i32(32)/100,version:b[38]},ports:[]};
    for(let index=0;index<3;index++){const p=40+80*index;if(b[p]!==index+1||b[p+1]&~3||b[p+2]>1||read16(b,p+58)||b[p+52]>4)throw err('HOST_STATUS','端口状态快照无效。');
      result.ports.push({port:b[p],online:Boolean(b[p+1]&1),sampleValid:Boolean(b[p+1]&2),mode:b[p+2],deviceClass:b[p+3],deviceType:read16(b,p+4),board:read16(b,p+6),hw:read16(b,p+8),sampleStatus:b[p+10],quality:b[p+11],firmware:read32(b,p+12),capabilities:read32(b,p+16),uid:[read32(b,p+20),read32(b,p+24),read32(b,p+28)],sampleSequence:read32(b,p+32),captureTimeMs:read32(b,p+36),sampleAgeMs:age(read32(b,p+40)),distanceMm:read16(b,p+44),echoTicks:read16(b,p+46),irLeft:read16(b,p+48),irRight:read16(b,p+50),motorState:b[p+52],driverState:b[p+53],goalPwm:i16(p+54),ackPwm:i16(p+56),timeouts:read32(b,p+60),frameErrors:read32(b,p+64),uartErrors:read32(b,p+68),requests:read32(b,p+72),responses:read32(b,p+76)});
    }return result;
  }
  const STATUS=['成功','命令不受支持','参数格式错误','校验失败','主机忙或当前状态不允许','端口、范围或偏移无效','主控存储错误','程序内容或校验无效'];
  const PY_ERRORS=['','语法或缩进错误','未知积木函数','参数格式或数量错误','参数超出范围','循环嵌套超过8层','所选设备或端口不支持此功能','程序使用的设备离线、数据失效或运行资源异常'];
  class Client{
    constructor(transport,{rpcMs=10000,retries=1,chunkSize=20,chunkGapMs=20,pollMs=120,readyMs=5000,onStatus=()=>{},firstSequence}={}){
      if(!transport||typeof transport.write!=='function'||typeof transport.subscribe!=='function')throw new Error('科乐奇通信通道未配置。');
      if(!Number.isFinite(rpcMs)||rpcMs<=0||!Number.isInteger(retries)||retries<0||retries>2||!Number.isInteger(chunkSize)||chunkSize<1||chunkSize>20||!Number.isFinite(chunkGapMs)||chunkGapMs<0||!Number.isFinite(pollMs)||pollMs<0||!Number.isFinite(readyMs)||readyMs<=0)throw new Error('科乐奇通信参数无效。');
      this.transport=transport;this.timing={rpcMs,retries,chunkSize,chunkGapMs,pollMs,readyMs};this.onStatus=onStatus;this.generation=0;this.sequence=firstSequence===undefined?Math.floor(Math.random()*0x100000000)>>>0:firstSequence>>>0;this.wire=Promise.resolve();this.pending=null;this.closed=false;this.poisoned=false;this.operation=null;this.phase='connecting';this.lastInfo=null;this.lastHostStatus=null;
      this.receiver=new Receiver(frame=>this.receive(frame));this.ready=Promise.resolve(transport.subscribe(data=>this.notification(data))).then(fn=>{if(this.closed)fn?.();else this.unsubscribe=fn;});this.ready.catch(()=>{});
      this.offDisconnect=transport.onDisconnect?.(()=>this.close('蓝牙已断开，主机可能仍在运行。请重新连接确认状态。'));
    }
    get busy(){return Boolean(this.operation||this.stopPromise);}
    set(phase,message,extra={}){this.phase=phase;this.onStatus({phase,busy:this.busy,message,info:this.lastInfo,hostStatus:this.lastHostStatus,...extra});}
    active(epoch){if(this.closed)throw err('DISCONNECTED',this.closeMessage||'蓝牙连接已断开。');if(this.poisoned)throw err('RECONNECT_REQUIRED','上一帧发送未完成，请断开并重新连接科乐奇。');if(epoch!==null&&(epoch!==this.generation||this.operation?.epoch===epoch&&this.operation.guard()===false))throw err('CANCELLED','操作已取消，不会继续下载或启动程序。');}
    notification(data){if(this.closed)return;clearTimeout(this.partialTimer);this.receiver.feed(data);if(this.receiver.buffer.length)this.partialTimer=setTimeout(()=>this.receiver.clear(),2000);}
    receive(frame){const p=this.pending;if(!p||!p.started||frame.sequence!==p.sequence||frame.command!==(p.command|0x8000))return;p.resolve(frame);}
    request(command,payload=new Uint8Array(),{epoch=this.generation,retries=this.timing.retries,owner=null}={}){
      const upgrade=owner&&owner===this.operation&&upgradeCommands[owner.upgrade]?.has(command);
      if(!Object.values(OP).includes(command)&&!upgrade)return Promise.reject(err('COMMAND','未经授权的科乐奇命令。'));
      if(command===OP.STOP&&epoch!==null){if(bytes(payload).length)return Promise.reject(err('STOP','停止指令不能携带参数。'));return this.stop().then(()=>new Uint8Array());}
      const owned=()=>{
        if((upgrade&&owner!==this.operation)||(this.operation?.upgrade&&owner!==this.operation)||
           (command!==OP.STOP&&this.operation&&owner!==this.operation))throw err('BUSY','科乐奇正在处理其他任务。');
      };
      try{owned();}catch(e){return Promise.reject(e);}
      if(command===OP.RUN||command===OP.END||command===7)retries=0;
      const job=this.wire.then(()=>{this.active(epoch);owned();return this.rpc(command,bytes(payload),epoch,retries);});this.wire=job.catch(()=>{});return job;
    }
    async rpc(command,payload,epoch,retries){
      await this.ready;this.active(epoch);const sequence=this.sequence;this.sequence=(this.sequence+1)>>>0;const packet=encodeFrame(sequence,command,payload);
      const p={sequence,command,started:false,complete:false,resolve:null,reject:null,interrupted:null};let answer;
      const reset=()=>{answer=new Promise((resolve,reject)=>{p.resolve=resolve;p.reject=reject;});answer.catch(()=>{});this.receiver.clear();};reset();this.pending=p;
      try{for(let attempt=0;attempt<=retries;attempt++){
        this.active(epoch);p.started=true;p.complete=false;const deadline=Date.now()+this.timing.rpcMs;
        try{
          for(let at=0;at<packet.length;at+=this.timing.chunkSize){
            if(this.closed)throw err('DISCONNECTED',this.closeMessage||'连接已断开。');
            await this.withDeadline(Promise.resolve().then(()=>this.transport.write(packet.slice(at,at+this.timing.chunkSize))),deadline);
            if(at+this.timing.chunkSize<packet.length&&this.timing.chunkGapMs)await this.withDeadline(delay(this.timing.chunkGapMs),deadline);
          }p.complete=true;
        }catch(cause){this.poisoned=true;this.receiver.clear();Promise.resolve(this.transport.close?.()).catch(()=>{});throw err('RECONNECT_REQUIRED','蓝牙报文未完整发出，请重新连接后再操作；未继续发送停止或下载指令。',{cause,ambiguous:command===OP.RUN});}
        if(p.interrupted){if(command===OP.RUN)p.interrupted.ambiguous=true;throw p.interrupted;}this.active(epoch);
        try{
          const frame=await this.withDeadline(answer,deadline);this.active(epoch);
          if(frame.status)throw err('DEVICE',`科乐奇${STATUS[frame.status]||'拒绝请求'}（${frame.status}）。`,{status:frame.status,command});return frame.data;
        }catch(error){
          if(error.code!=='TIMEOUT')throw error;this.active(epoch);if(attempt===retries)throw err(command===OP.RUN?'RUN_UNCONFIRMED':command===OP.END?'DOWNLOAD_UNCONFIRMED':'TIMEOUT',command===OP.RUN?'启动应答未确认，请读取主机实际状态，不会重复启动。':command===OP.END?'下载完成应答未确认，不会自动启动；请重新发送整个作品。':'主机未返回有效应答，请重试。',{command,sequence,ambiguous:command===OP.RUN});reset();
        }
      }}finally{if(this.pending===p)this.pending=null;}
    }
    async withDeadline(promise,deadline){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(err('TIMEOUT','科乐奇通信超时。')),Math.max(0,deadline-Date.now()));})]);}finally{clearTimeout(timer);}}
    async info(options){const info=parseInfo(await this.request(OP.INFO,new Uint8Array(),options));this.lastInfo=info;this.onStatus({phase:this.phase,busy:this.busy,info,hostStatus:this.lastHostStatus});return info;}
    async hostStatus(options){const value=parseHostStatus(await this.request(OP.HOST_STATUS,new Uint8Array(),options));this.lastHostStatus=value;this.onStatus({phase:this.phase,busy:this.busy,info:this.lastInfo,hostStatus:value});return value;}
    acquireUpgrade(kind,{signal,isCurrent}={}){
      if(!Object.prototype.hasOwnProperty.call(upgradeCommands,kind))throw err('COMMAND','未知固件升级类型。');
      if(this.busy)throw err('BUSY','请等待科乐奇完成当前任务。');
      const epoch=this.generation;
      const owner={upgrade:kind,epoch,guard:()=>!signal?.aborted&&isCurrent?.()!==false};
      const check=()=>{
        this.active(epoch);
        if(this.operation!==owner||!owner.guard())throw err('CANCELLED','升级连接已变化。');
      };
      this.active(epoch);
      if(!owner.guard())throw err('CANCELLED','升级已取消。');
      this.operation=owner;
      const options={epoch,owner};
      return {
        check,
        request:(command,payload,{retries=this.timing.retries}={})=>{
          check();
          if(!upgradeCommands[kind].has(command))throw err('COMMAND','命令不适用于当前升级类型。');
          return this.request(command,payload,{...options,retries:Math.min(1,Math.max(0,retries))});
        },
        info:()=>{check();return this.info(options);},
        release:()=>{
          if(this.operation===owner)this.operation=null;
          this.onStatus({phase:this.phase,busy:this.busy,info:this.lastInfo,hostStatus:this.lastHostStatus});
        }
      };
    }
    async initialize({allowBoot=false,allowLegacyApp=false}={}){
      if(this.busy)throw err('BUSY','科乐奇正在处理程序任务。');
      this.set('connecting','正在识别科乐奇主机…');
      try{
        const info=await this.info();
        if(!(allowBoot&&info.mode==='boot')&&!(allowLegacyApp&&info.mode==='app'))requireApp(info);
        const probe=utf8('KLQ2'),echo=await this.request(OP.ECHO,probe);
        if(echo.length!==probe.length||echo.some((v,i)=>v!==probe[i]))throw err('ECHO','科乐奇通信回显核验失败。');
        if(info.mode==='app'&&info.hostStatus)await this.hostStatus();
        this.set('ready',info.mode==='boot'?'已连接科乐奇引导模式。':'科乐奇已连接。');
        return info;
      }catch(e){this.set('error',e.message);throw e;}
    }
    cancel(message='操作已取消。'){this.generation++;const p=this.pending;if(p){p.interrupted=err('CANCELLED',message,{ambiguous:p.command===OP.RUN&&p.complete});p.reject(p.interrupted);}return this.wire;}
    stop(){
      if(this.operation?.upgrade)return Promise.reject(err('BUSY','固件正在更新，请等待当前步骤完成。'));
      if(this.stopPromise)return this.stopPromise;this.cancel();this.set('stopping','正在停止科乐奇程序…');
      const promise=this.request(OP.STOP,new Uint8Array(),{epoch:null}).then(data=>{if(data.length)throw err('STOP','停止应答格式无效。');this.set('ready','主机已确认停止。');return true;}).catch(e=>{this.set('error','停止尚未确认：'+e.message);throw e;});
      this.stopPromise=promise.finally(()=>{this.stopPromise=null;this.onStatus({phase:this.phase,busy:this.busy,info:this.lastInfo,hostStatus:this.lastHostStatus});});return this.stopPromise;
    }
    mapLine(compiled,line){const map=compiled.lineMap;if(!map)return null;if(Array.isArray(map))return map.find(row=>row?.line===line)||map[line]||null;return map[line]||null;}
    programError(info,compiled){if(!info.pyError)return null;const mapped=this.mapLine(compiled,info.pyLine);return err('PROGRAM',`科乐奇程序第${info.pyLine||'?'}行：${PY_ERRORS[info.pyError]||'运行错误'}。`,{pyError:info.pyError,line:info.pyLine,errorLine:info.pyLine,path:mapped?.path,blockUid:mapped?.uid||mapped?.blockUid,info});}
    async runProgram(compiled,options={}){
      if(this.busy)throw err('BUSY','科乐奇已有程序任务，请先停止。');this.active(this.generation);
      if(!compiled||typeof compiled.source!=='string')throw err('SOURCE','科乐奇作品尚未生成有效程序。');
      const source=utf8(compiled.source);if(source.length<1||source.length>MAX_SOURCE||source[0]===0xef&&source[1]===0xbb&&source[2]===0xbf||source.includes(0))throw err('SOURCE','科乐奇程序须为不含 BOM 或 NUL 的1～16384字节源码。');
      const epoch=this.generation,operation={epoch,guard:()=>!options.signal?.aborted&&options.isCurrent?.()!==false};this.operation=operation;let lastLine=0;
      const check=()=>{this.active(epoch);if(options.signal?.aborted||options.isCurrent?.()===false)throw err('CANCELLED','程序已取消。');};
      const abort=()=>this.cancel('程序已取消。');options.signal?.addEventListener('abort',abort,{once:true});
      const progress=(phase,message,extra={})=>{this.set(phase,message,extra);options.onProgress?.(message);};
      const observe=info=>{const failure=this.programError(info,compiled);if(failure)throw failure;if(info.pyLine&&info.pyLine!==lastLine){lastLine=info.pyLine;const row=this.mapLine(compiled,lastLine);if(row)options.onStep?.(row.item,row.path);}};
      try{
        const rpcOptions={epoch,owner:operation};
        check();progress('checking','正在核对科乐奇编程能力…');const initial=requireApp(await this.info(rpcOptions));check();
        if(initial.userMax!==null&&source.length>initial.userMax)throw err('SOURCE','程序超过当前主机的源码容量。');
        progress('uploading','正在发送科乐奇程序…',{received:0,total:source.length});const begin=await this.request(OP.BEGIN,concat(u32(source.length),u32(crc32(source))),rpcOptions);if(begin.length)throw err('BEGIN','主机下载应答无效。');check();
        for(let at=0;at<source.length;at+=256){const part=source.slice(at,at+256),reply=await this.request(OP.DATA,concat(u32(at),part),rpcOptions);check();if(reply.length!==4||read32(reply)!==at+part.length)throw err('OFFSET','主机已接收偏移与当前程序不符，未继续发送。');progress('uploading','正在发送科乐奇程序…',{received:at+part.length,total:source.length});}
        try{const ended=await this.request(OP.END,new Uint8Array(),rpcOptions);if(ended.length)throw err('END','主机完成应答无效。');}
        catch(e){if(e.code==='DOWNLOAD_UNCONFIRMED'){try{e.observedInfo=await this.info(rpcOptions);}catch{} }throw e;}check();
        progress('preparing','程序已发送，等待主机进入待机…');let ready,deadline=Date.now()+this.timing.readyMs;
        do{check();ready=requireApp(await this.info(rpcOptions));if(ready.userState===2&&ready.userValid===1&&ready.ui===1)break;if(Date.now()>=deadline)throw err('READY_TIMEOUT','主机尚未确认待机就绪，未启动程序。');await delay(this.timing.pollMs);}while(true);
        check();progress('starting','正在启动科乐奇程序…');
        try{const started=await this.request(OP.RUN,new Uint8Array(),rpcOptions);if(started.length)throw err('RUN_UNCONFIRMED','启动反馈格式无效，请读取主机状态。');}
        catch(e){if(e.code==='RUN_UNCONFIRMED'){try{e.observedInfo=await this.info(rpcOptions);}catch{}if(e.observedInfo?.mode==='app'&&e.observedInfo.userState===3&&e.observedInfo.userValid===1){observe(e.observedInfo);}else throw e;}else throw e;}
        check();progress('running','科乐奇程序运行中');
        while(true){check();const info=requireApp(await this.info(rpcOptions));check();observe(info);
          if(info.userState===2&&info.userValid===1){progress('completed','程序已结束');return{completed:true,info};}
          if(info.userState!==3||info.userValid!==1)throw err('PROGRAM_STATE','主机程序状态已变化，本次运行已结束。',{info});await delay(this.timing.pollMs);
        }
      }catch(e){if(['DISCONNECTED','RECONNECT_REQUIRED','TIMEOUT','PROGRAM_STATE'].includes(e.code)){e.ambiguous=true;if(!e.message.includes('可能'))e.message+=' 主机可能仍在运行，请重新连接确认。';}this.set(e.code==='CANCELLED'?'cancelled':'error',e.message);throw e;}
      finally{options.signal?.removeEventListener('abort',abort);if(this.operation===operation)this.operation=null;this.onStatus({phase:this.phase,busy:this.busy,info:this.lastInfo,hostStatus:this.lastHostStatus});}
    }
    close(message='蓝牙连接已断开，无法确认主机是否已停止。'){
      if(this.closed)return;this.closed=true;this.closeMessage=message;this.generation++;clearTimeout(this.partialTimer);this.receiver.clear();this.pending?.reject(err('DISCONNECTED',message));this.unsubscribe?.();this.offDisconnect?.();this.set('disconnected',message);
    }
  }
  return{OP,UUID,MAX_SOURCE,crc32,encodeFrame,decodeFrame,Receiver,parseInfo,requireApp,parseHostStatus,utf8,u32,read32,Client};
});
