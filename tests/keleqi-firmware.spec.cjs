'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {webcrypto,createHash}=require('node:crypto');
const F=require('../keleqi-firmware.js');
const P=require('../keleqi-protocol.js');

const address='AA:BB:CC:00:00:01';
const other='AA:BB:CC:00:00:02';
const fixtureBytes=Uint8Array.of(1,2,3,4,5,6,7,8,9);
const published={id:'fixture-host',kind:'host',version:'0.18',size:fixtureBytes.length,
  sha256:createHash('sha256').update(fixtureBytes).digest('hex')};
const host=(version='0.17',mode='app')=>({version,mode,downloadAbi:2,hostStatus:mode==='app',
  fields:{VALID:'1'}});
const motorPort={port:1,online:true,mode:1,board:2,hw:2,deviceClass:2,deviceType:2,uid:[1,2,3],
  firmware:0x020000,motorState:0,goalPwm:0,ackPwm:0};

function fixture({releases=[published],run,load=true}={}){
  const saved=new Map();
  const storage={getItem:key=>saved.get(key),setItem:(key,value)=>saved.set(key,value),removeItem:key=>saved.delete(key)};
  const events=[];
  let info=host(),ports=[motorPort];
  let statusReads=0;
  const client={info:async()=>info,hostStatus:async()=>{statusReads++;return {userState:2,ports};},stop:async()=>events.push('stop')};
  let connected={deviceId:address,verified:true,client};
  const adapter={getConnection:()=>connected,isCurrent:link=>connected===link,reconnect:async()=>{throw Error('Unexpected reconnect');}};
  class HostUpdater {
    constructor(callbacks){this.callbacks=callbacks;}
    run(pkg,options){events.push({pkg,options});return run?.(pkg,options,this.callbacks);}
  }
  const create=()=>new F.Service(adapter,{releases,storage,ota:{HostUpdater},
    ...(load?{readRelease:async release=>({...release,bytes:fixtureBytes})}:{})});
  return{create,events,saved,setInfo(value){info=value;},setConnected(id){connected={deviceId:id,verified:true,client};},
    get client(){return client;},get statusReads(){return statusReads;}};
}

test('version checks only read host INFO and require a released host image for writing',async()=>{
  const f=fixture({releases:F.RELEASES});
  const s=f.create();
  await s.check();
  const result=s.snapshot();
  assert.equal(result.currentVersion,'0.17');
  assert.equal(result.targetVersion,null);
  assert.equal(result.canUpgrade,false);
  assert(!Object.hasOwn(result,'targets'));
  assert.equal(await s.upgrade(),false);
  assert.equal(f.statusReads,0);
  assert.equal(f.events.length,0);
});

test('only one pinned host BIN is accepted, with SHA-256 validation',async()=>{
  const [entry]=F.releaseEntries([published]);
  assert.match(entry.asset,new RegExp(`${published.sha256}\\.bin$`));
  const response=bytes=>async()=>({ok:true,arrayBuffer:async()=>bytes.buffer});
  assert.deepEqual((await F.loadRelease(entry,response(fixtureBytes),webcrypto)).bytes,fixtureBytes);
  await assert.rejects(F.loadRelease(entry,response(new Uint8Array(fixtureBytes.length)),webcrypto),{code:'PACKAGE'});
  assert.throws(()=>F.releaseEntries([published,{...published,id:'alternate'}]),{code:'RELEASE'});
  assert.throws(()=>F.releaseEntries([{...published,kind:'peripheral',board:2,hw:2}]),{code:'RELEASE'});
});

test('firmware service persists recovery before entering boot and binds it to original address',async()=>{
  const f=fixture({run:async(pkg,options)=>{
    options.onBeforeModeSwitch();
    assert.equal(JSON.parse([...f.saved.values()][0]).stage,'writing');
    throw new Error('Bluetooth disconnected');
  }});
  const s=f.create();
  assert.equal(await s.upgrade(),false);
  assert.equal(s.snapshot().phase,'recovery');
  assert(s.hasRecovery(address));
  f.setConnected(other);
  const recovered=f.create();
  assert(recovered.hasRecovery(address));
  assert.equal(await recovered.retry(),false);
  assert.equal(f.events.filter(x=>x==='stop').length,1);
  assert.equal(f.statusReads,1);
  assert.match(recovered.snapshot().message,/不是同一台/);
});

test('legacy port records cannot open an update or block host programming',async()=>{
  const f=fixture();
  f.saved.set('keleqi.firmware.pending.v1',JSON.stringify({deviceId:address,key:'p1',stage:'writing',
    releaseId:published.id,sha256:published.sha256,uid:[1,2,3]}));
  const service=f.create();
  assert.equal(service.hasRecovery(address),false);
  await service.retry();
  assert.equal(service.snapshot().phase,'ready');
  assert.equal(f.events.length,0);
});

test('known commit with a started APP performs confirmation only and clears recovery',async()=>{
  let attempts=0;
  const f=fixture({run:async(_pkg,options)=>{
    if(++attempts===1){
      options.onBeforeModeSwitch();
      options.onProgress({phase:'writing',writeStarted:true,received:1,total:9});
      options.onProgress({phase:'committing',writeStarted:true,commitKnown:true,received:9,total:9});
      f.setInfo(host('0.18'));
      throw new Error('Link lost after restart');
    }
    assert.equal(options.confirmationOnly,true);
    assert.equal(options.commitKnown,true);
    return {status:'completed'};
  }});
  assert.equal(await f.create().upgrade(),false);
  const s=f.create();
  assert.equal(await s.retry(),true);
  assert.equal(s.snapshot().phase,'success');
  assert.equal(f.saved.size,0);
  assert.equal(f.events.filter(x=>x==='stop').length,1);
});

test('known commit still in boot takes explicit full recovery, with no version-only startup',async()=>{
  let attempts=0;
  const f=fixture({run:async(_pkg,options)=>{
    if(++attempts===1){
      options.onBeforeModeSwitch();
      options.onProgress({phase:'committing',writeStarted:true,commitKnown:true,received:9,total:9});
      f.setInfo(host('0.6','boot'));
      throw new Error('Boot startup unknown');
    }
    assert.equal(options.recovery,true);
    assert.equal(options.commitKnown,false);
    options.onProgress({phase:'writing',writeStarted:true,received:0,total:9});
    assert.equal(JSON.parse([...f.saved.values()][0]).stage,'writing');
    return {status:'written-pending-start'};
  }});
  assert.equal(await f.create().upgrade(),false);
  const s=f.create();
  assert.equal(await s.retry(),false);
  assert.equal(s.snapshot().phase,'recovery');
  assert.match(s.snapshot().message,/待确认/);
});

test('upgrade lease blocks program RUN, STOP and cross-kind commands',async()=>{
  const client=new P.Client({write(){throw new Error('unexpected I/O');},subscribe(){return ()=>{};}});
  const lease=client.acquireUpgrade('host');
  assert.equal(client.busy,true);
  assert.throws(()=>lease.request(0x40,new Uint8Array()),{code:'COMMAND'});
  await assert.rejects(client.request(0x10),{code:'COMMAND'});
  await assert.rejects(client.request(P.OP.STOP,new Uint8Array(),{epoch:null}),{code:'BUSY'});
  await assert.rejects(client.stop(),{code:'BUSY'});
  await assert.rejects(client.runProgram({source:'import klq\n'}),{code:'BUSY'});
  lease.release();
  assert.throws(()=>lease.request(0x10,new Uint8Array()),{code:'CANCELLED'});
  assert.equal(client.busy,false);
  client.close();
});
