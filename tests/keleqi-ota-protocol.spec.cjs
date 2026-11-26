'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const P=require('../keleqi-protocol.js'),O=require('../keleqi-ota-protocol.js');
const empty=new Uint8Array(),u16=n=>Uint8Array.of(n&255,n>>>8&255),u32=P.u32;
const cat=(...parts)=>Uint8Array.from(parts.flatMap(p=>Array.from(p)));
const write16=(b,p,n)=>b.set(u16(n),p),write32=(b,p,n)=>b.set(u32(n),p);
function hostPackage(length=530){const b=new Uint8Array(length).fill(0x55);write32(b,0,0x20020000);write32(b,4,0x08008009);return{id:'host-approved',kind:'host',version:'0.18',bytes:b};}
const bootInfo=(valid=1,version='0.6')=>P.parseInfo(`KLQ USB BOOT ${version};APP=0x08008000;MAX=0x77800;PAGE=2048;VALID=${valid};DL_ABI=2`);
const appInfo=(version='0.18')=>P.parseInfo(`KLQ ROBOT FW ${version};APP=0x08008000;MAX=0x77800;PAGE=2048;VALID=1;DL_ABI=2;HOST_STATUS=1;BLE_EXT_UPGRADE=1;EXT_UPGRADE=1;EXT_PORTS=3`);
function clock(){let at=0;return{now:()=>at,sleep:async ms=>{at+=ms;}};}
function mockClient(handler){let owned=false;const log=[];return{log,handle:handler,get busy(){return owned;},acquireUpgrade(kind,guard){if(owned)throw Object.assign(new Error('busy'),{code:'BUSY'});owned=true;const check=()=>{if(!owned||guard.signal?.aborted||guard.isCurrent?.()===false)throw Object.assign(new Error('cancelled'),{code:'CANCELLED'});};return{check,request:async(op,payload=empty,options)=>{check();log.push({op,payload:payload.slice(),options});const value=await handler(op,payload,options);check();return value;},info:async()=>{check();log.push({op:1,payload:empty});return handler(1,empty);},hostStatus:async()=>{check();log.push({op:0x57,payload:empty});return handler(0x57,empty);},release:()=>{owned=false;}};},stop:async()=>{owned=false;log.push({op:9,payload:empty});return true;}};}
function hostDevice(config={}){let mode=config.mode||'app',valid=1,received=0;const pkg=hostPackage(),client=mockClient(async(op,payload)=>{
  if(op===1)return mode==='app'?appInfo(config.appVersion||'0.18'):bootInfo(valid,config.bootVersion||'0.6');
  if(op===7){mode='boot';if(config.resetLost)throw Object.assign(new Error('lost reset'),{code:'TIMEOUT'});return empty;}
  if(op===0x10){valid=0;received=0;assert.equal(P.read32(payload),pkg.bytes.length);assert.equal(P.read32(payload,4),P.crc32(pkg.bytes));return empty;}
  if(op===0x11){assert.equal(P.read32(payload),received);assert.deepEqual(payload.slice(4),pkg.bytes.slice(received,received+payload.length-4));received+=payload.length-4;return u32(config.badOffset?received+2:received);}
  if(op===0x12){valid=1;if(config.endLost)throw Object.assign(new Error('lost end'),{code:'TIMEOUT'});return empty;}
  if(op===5){mode=config.stayBoot?'boot':'app';if(config.runLost)throw Object.assign(new Error('lost run'),{code:'RUN_UNCONFIRMED',ambiguous:true});return empty;}
  throw new Error('unexpected op '+op);
});return{pkg,client,updater:new O.HostUpdater({client,verifyHost:()=>true,...clock()})};}
test('host raw image validates copied bytes, crc and odd last chunk',()=>{const p=hostPackage(531),v=O.validateHostImage(p.bytes);assert.equal(v.crc32,P.crc32(p.bytes));p.bytes[20]^=1;assert.notEqual(v.bytes[20],p.bytes[20]);});
test('host image rejects limits, RAM alignment and wrong entry vectors',()=>{for(const edit of [b=>write32(b,0,0x20020008),b=>write32(b,0,0x20000008+1),b=>write32(b,4,0x08008008),b=>write32(b,4,0x08007fff)]){const p=hostPackage();edit(p.bytes);assert.throws(()=>O.validateHostImage(p.bytes),{code:'VECTOR'});}assert.throws(()=>O.validateHostImage(new Uint8Array(489473)),{code:'PACKAGE'});});
test('OTA surface only exports host functionality and rejects another package kind',async()=>{assert.deepEqual(Object.keys(O).sort(),['HOST','HostUpdater','validateHostImage']);const d=hostDevice();await assert.rejects(d.updater.run({...d.pkg,kind:'peripheral'}),{code:'PACKAGE'});assert.equal(d.client.log.length,0);});
test('host full OTA uses RESET, exact DATA, END then one RUN and target version',async()=>{const d=hostDevice(),events=[];const r=await d.updater.run(d.pkg,{onBeforeModeSwitch:()=>events.push('persist'),onProgress:s=>{if(s.writeStarted)assert.ok(events.includes('persist'));}});assert.equal(r.status,'completed');assert.equal(r.commitKnown,true);assert.equal(d.client.log.filter(x=>x.op===5).length,1);assert.equal(d.client.log.filter(x=>x.op===7).length,1);assert.equal(d.client.busy,false);assert.equal(d.client.log.find(x=>x.op===7).options.retries,0);});
test('host RESET and RUN ACK loss query actual mode rather than replay',async()=>{const d=hostDevice({resetLost:true,runLost:true});assert.equal((await d.updater.run(d.pkg)).status,'completed');for(const op of [7,5])assert.equal(d.client.log.filter(x=>x.op===op).length,1);});
test('unknown host END remains unconfirmed even if INFO VALID1 and no RUN',async()=>{const d=hostDevice({endLost:true});await assert.rejects(d.updater.run(d.pkg),e=>e.code==='COMMIT_UNCONFIRMED'&&e.commitKnown===false&&e.observedInfo.fields.VALID==='1');assert.equal(d.client.log.some(x=>x.op===5),false);});
test('host bad DATA stops before END and old BOOT cannot fallback',async()=>{let d=hostDevice({badOffset:true});await assert.rejects(d.updater.run(d.pkg),{code:'OFFSET'});assert.equal(d.client.log.some(x=>x.op===0x12),false);d=hostDevice({mode:'boot',bootVersion:'0.5'});await assert.rejects(d.updater.run(d.pkg,{recovery:true}),{code:'BOOT_VERSION'});assert.equal(d.client.log.some(x=>[2,3,4,0x10].includes(x.op)),false);});
test('host confirmationOnly is read-only, requires known commit and Boot is pending',async()=>{let d=hostDevice({mode:'boot'});const r=await d.updater.run(d.pkg,{confirmationOnly:true,commitKnown:true});assert.equal(r.status,'written-pending-start');assert.ok(d.client.log.every(x=>x.op===1));d=hostDevice();await assert.rejects(d.updater.run(d.pkg,{confirmationOnly:true}),{code:'COMMIT_UNCONFIRMED'});});
test('host separate known-commit recovery starts once and never erases',async()=>{const d=hostDevice({mode:'boot'});assert.equal((await d.updater.run(d.pkg,{recovery:true,commitKnown:true})).status,'completed');assert.equal(d.client.log.filter(x=>x.op===5).length,1);assert.equal(d.client.log.some(x=>[7,0x10,0x11,0x12].includes(x.op)),false);});
test('host mode switch persists synchronously and binding is mandatory',async()=>{const d=hostDevice();await assert.rejects(d.updater.run(d.pkg,{onBeforeModeSwitch:()=>{throw new Error('cannot persist');}}),/cannot persist/);assert.equal(d.client.log.some(x=>x.op===7),false);const u=new O.HostUpdater({client:d.client,...clock()});await assert.rejects(u.run(d.pkg),{code:'IDENTITY'});});
test('host disconnect reconnects and verifies original opaque record',async()=>{const previous={deviceId:'original'},d=hostDevice({mode:'boot'}),old=mockClient(async()=>{throw Object.assign(new Error('gone'),{code:'DISCONNECTED'});});let calls=0;const u=new O.HostUpdater({client:old,previous,verifyHost:()=>true,reconnect:async a=>{calls++;assert.equal(a.previous,previous);return d.client;},...clock()});await u.execute(d.pkg,{recovery:true},'host',async()=>{const info=await u.observe('boot');return{status:info.mode};});assert.equal(calls,1);assert.equal(old.busy,false);});
test('host reads the freshly reconnected device even when the first read budget has elapsed',async()=>{
  const boot=hostDevice({mode:'boot'});
  let now=0,disconnected=false,reconnects=0;
  const app=mockClient(async()=>{
    if(disconnected)throw Object.assign(new Error('reset disconnected the wire'),{code:'DISCONNECTED'});
    return appInfo();
  });
  const updater=new O.HostUpdater({client:app,verifyHost:()=>true,now:()=>now,
    sleep:async ms=>{now+=ms;disconnected=true;},
    reconnect:async()=>{reconnects++;now+=20000;return boot.client;}});
  const result=await updater.execute(boot.pkg,{recovery:true},'host',async()=>({status:(await updater.observe('boot')).mode}));
  assert.equal(result.status,'boot');
  assert.equal(reconnects,1);
  assert.equal(app.busy,false);
  assert.equal(boot.client.busy,false);
});
test('complete host run reconnects after RESET, checks binding, then writes and starts once',async()=>{
  const target=hostDevice({mode:'boot'}),previous={deviceId:'original'};
  let lost=false,now=0,reconnects=0;const stages=[];
  const app=mockClient(async op=>{if(lost)throw Object.assign(new Error('disconnected'),{code:'DISCONNECTED'});if(op===1)return appInfo('0.17');if(op===7){lost=true;throw Object.assign(new Error('reset ACK unknown'),{code:'DISCONNECTED'});}throw new Error('unexpected old link write');});
  const updater=new O.HostUpdater({client:app,previous,now:()=>now,sleep:async ms=>{now+=ms;},
    verifyHost:({client,previous:record,stage})=>{assert.equal(record,previous);assert.ok(client===app||client===target.client);stages.push(stage);return true;},
    reconnect:async({mode,previous:record})=>{assert.equal(mode,'boot');assert.equal(record,previous);reconnects++;now+=20000;return target.client;}});
  const result=await updater.run(target.pkg);
  assert.equal(result.status,'completed');assert.equal(reconnects,1);assert.deepEqual(stages,['before-reset','boot-before-write','boot-before-start','app-confirmation']);
  assert.equal(app.log.filter(q=>q.op===7).length,1);assert.equal(target.client.log.filter(q=>q.op===5).length,1);assert.equal(target.client.log.filter(q=>q.op===0x10).length,1);assert.equal(app.busy,false);assert.equal(target.client.busy,false);
});
test('host aborted after a confirmed page never sends END or RUN and releases ownership',async()=>{const d=hostDevice(),abort=new AbortController();await assert.rejects(d.updater.run(d.pkg,{signal:abort.signal,onProgress:s=>{if(s.received>0)abort.abort();}}),{code:'CANCELLED'});assert.equal(d.client.log.filter(q=>q.op===0x11).length,1);assert.equal(d.client.log.some(q=>[0x12,5].includes(q.op)),false);assert.equal(d.client.busy,false);});
test('real Client lease keeps OTA op restricted and firmware ownership excludes programs',async()=>{let notify;const log=[],receiver=new P.Receiver(f=>{log.push(f);notify(P.encodeFrame(f.sequence,f.command|0x8000,cat(u32(0),f.command===1?P.utf8(bootInfo().text):empty)));});const c=new P.Client({subscribe:f=>{notify=f;},write:async chunk=>receiver.feed(chunk)},{chunkGapMs:0,rpcMs:100});await assert.rejects(c.request(0x10,u32(1)),{code:'COMMAND'});const lease=c.acquireUpgrade('host');await lease.info();await assert.rejects(c.info(),{code:'BUSY'});await assert.rejects(c.runProgram({source:'wait(1)'}),{code:'BUSY'});for(const op of [0x40,0x41,0x42,0x43]){assert.throws(()=>lease.request(op,empty),{code:'COMMAND'});await assert.rejects(c.request(op,empty),{code:'COMMAND'});}assert.throws(()=>c.acquireUpgrade('peripheral'),{code:'COMMAND'});await lease.request(0x10,cat(u32(20),u32(1)));lease.release();assert.equal(c.busy,false);assert.ok(log.every(f=>f.command===1||f.command===0x10));c.close();});

function wireDevice(device,{failChunk=0}={}){let notify,chunkCount=0,closed=false;const requests=[],chunks=[];const receiver=new P.Receiver(frame=>{
  requests.push(frame);Promise.resolve().then(()=>device.client.handle(frame.command,frame.data)).then(value=>{if(frame.command===1)value=P.utf8(value.text);notify(P.encodeFrame(frame.sequence,frame.command|0x8000,cat(u32(0),value)));},error=>{if(error.code==='TIMEOUT'||error.code==='RUN_UNCONFIRMED')return;notify(P.encodeFrame(frame.sequence,frame.command|0x8000,u32(error.status||4)));});
});const client=new P.Client({subscribe:f=>{notify=f;},write:async chunk=>{chunks.push(chunk.slice());if(++chunkCount===failChunk)throw new Error('native local write timeout');receiver.feed(chunk);},close:async()=>{closed=true;}},{chunkGapMs:0,rpcMs:15,retries:1});return{client,requests,chunks,get closed(){return closed;}};}
test('actual 20-byte Client wire executes complete host download with real KLQ1 crc codec',async()=>{const d=hostDevice(),wire=wireDevice(d),u=new O.HostUpdater({client:wire.client,verifyHost:()=>true,...clock()});try{const r=await u.run(d.pkg);assert.equal(r.status,'completed');assert.ok(wire.chunks.every(c=>c.length<=20));assert.equal(wire.requests.filter(f=>f.command===0x11).length,3);assert.equal(wire.requests.filter(f=>f.command===5).length,1);}finally{wire.client.close();}});
test('actual Client missing FW_END ACK never RUN and retry preserves entire same frame',async()=>{const d=hostDevice({endLost:true}),wire=wireDevice(d),u=new O.HostUpdater({client:wire.client,verifyHost:()=>true,...clock()});try{await assert.rejects(u.run(d.pkg),{code:'COMMIT_UNCONFIRMED'});const ends=wire.requests.filter(f=>f.command===0x12);assert.ok(ends.length>=1&&ends.length<=2);assert.equal(wire.requests.some(f=>f.command===5),false);for(const f of ends)assert.equal(f.sequence,ends[0].sequence);}finally{wire.client.close();}});
test('actual Client partial frame poison forbids cleanup STOP or appended retry',async()=>{const d=hostDevice(),wire=wireDevice(d,{failChunk:5}),u=new O.HostUpdater({client:wire.client,verifyHost:()=>true,...clock()});try{await assert.rejects(u.run(d.pkg));assert.equal(wire.client.poisoned,true);assert.equal(wire.closed,true);const n=wire.chunks.length;await assert.rejects(wire.client.stop());assert.equal(wire.chunks.length,n);assert.equal(wire.requests.some(f=>f.command===9),false);}finally{wire.client.close();}});
test('touching changed UI current guard cancels before any write or mode switch',async()=>{const d=hostDevice();await assert.rejects(d.updater.run(d.pkg,{isCurrent:()=>false}),{code:'CANCELLED'});assert.equal(d.client.log.length,0);});
