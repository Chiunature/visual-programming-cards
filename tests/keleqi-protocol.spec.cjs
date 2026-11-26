'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const P=require('../keleqi-protocol.js'),vectors=require('./fixtures/keleqi-protocol-vectors.json');
const hex=b=>Buffer.from(b).toString('hex'),unhex=s=>Buffer.from(s.replaceAll(' ',''),'hex'),pause=ms=>new Promise(r=>setTimeout(r,ms));
const source=vectors.user_program.source_utf8;
async function until(fn){for(let i=0;i<500&&!fn();i++)await pause(1);assert(fn(),'expected protocol boundary');}
function app(values={}){return 'KLQ ROBOT FW 0.17; '+Object.entries({DL_ABI:2,HOST_STATUS:0,USER_MAX:16384,USER_STATE:2,USER_VALID:1,USER_LENGTH:46,USER_RECEIVED:46,UI:1,PY_ERROR:0,PY_LINE:0,...values}).map(([k,v])=>k+'='+v).join('; ');}
function fixture(options={}){
 const writes=[],requests=[],listeners=new Set();let disconnected,client,running=false,runPolls=0,readyPolls=0,ended=false,closed=0;
 const reply=(q,data=[],status=0)=>{const frame=P.encodeFrame(q.sequence,q.command|0x8000,Uint8Array.from([...P.u32(status),...data]));for(const fn of [...listeners])fn(frame);};
 const receiver=new P.Receiver(q=>{requests.push(q);if(options.handler?.(q,{reply,client,requests})===false)return;
  let data=[];
  if(q.command===P.OP.INFO){const state=running?(++runPolls>2?(running=false,2):3):2;data=P.utf8(options.info||app({USER_STATE:state,UI:ended&&readyPolls++<2?3:state===3?4:1,...(running?options.runtimeInfo:{})}));}
  if(q.command===P.OP.ECHO)data=q.payload;
  if(q.command===P.OP.DATA)data=P.u32(P.read32(q.payload)+q.payload.length-4);
  if(q.command===P.OP.END)ended=true;
  if(q.command===P.OP.RUN){running=!options.instantRun;runPolls=0;}
  if(q.command===P.OP.STOP)running=false;
  if(options.drop?.(q,requests))return;reply(q,data);
 });
 const transport={subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn);},onDisconnect(fn){disconnected=fn;return()=>{};},async write(b){writes.push(Uint8Array.from(b));if(options.write)await options.write(b,{writes,requests,client});receiver.feed(b);},close(){closed++;}};
 client=new P.Client(transport,{rpcMs:80,retries:0,pollMs:0,chunkGapMs:0,readyMs:500,firstSequence:1,...options.timing,onStatus:options.onStatus});
 return{client,transport,writes,requests,reply,disconnect:()=>disconnected(),get closed(){return closed;},get listeners(){return listeners;}};
}
test('all15 authoritative KLQ1 vectors round-trip with correct status offsets and every split',()=>{
 assert.equal(vectors.klq1.length,15);assert.equal(P.crc32(P.utf8('123456789')),0xcbf43926);
 assert.equal(P.utf8(source).length,46);assert.equal(P.crc32(P.utf8(source)),0xae018fc6);
 for(const v of vectors.klq1){const raw=unhex(v.hex),opts={inner:v.layer==='inner'},frame=P.decodeFrame(raw,opts);
  assert.equal(frame.sequence,v.sequence);assert.equal(frame.command,v.command);assert.equal(hex(frame.payload),v.payload_hex.toLowerCase());assert.deepEqual(P.encodeFrame(frame.sequence,frame.command,frame.payload,opts),new Uint8Array(raw));if(v.response)assert.equal(frame.status,v.status);
  for(let at=0;at<=raw.length;at++){const frames=[],r=new P.Receiver(f=>frames.push(f),opts);r.feed(raw.slice(0,at));r.feed(raw.slice(at));assert.equal(frames.length,1);assert.equal(frames[0].sequence,v.sequence);}
 }
});
test('receiver bounds noise, handles coalescing, and never accepts nested valid bytes in a bad outer frame',()=>{
 const frames=[],r=new P.Receiver(f=>frames.push(f)),a=P.encodeFrame(7,P.OP.ECHO|0x8000,P.u32(0)),b=P.encodeFrame(8,P.OP.INFO|0x8000,P.u32(0));
 r.feed(new Uint8Array(100000).fill(42));r.feed(Buffer.concat([Buffer.from(a),Buffer.from(b)]));assert.deepEqual(frames.map(f=>f.sequence),[7,8]);assert(r.peakBuffer<=1048);
 const bad=P.encodeFrame(9,P.OP.ECHO|0x8000,Buffer.concat([Buffer.from(P.u32(0)),Buffer.from(a)]));bad[12]^=1;r.feed(bad);assert.equal(frames.length,2);
 assert.throws(()=>P.decodeFrame(bad),{code:'CRC'});assert.throws(()=>P.encodeFrame(1,1,new Uint8Array(1029)),{code:'FRAME'});assert.throws(()=>P.decodeFrame(a.slice(0,-1)),{code:'FRAME'});
});
test('INFO is capability based with unknown extensions; Boot and missing ABI cannot download',()=>{
 const i=P.parseInfo('KLQ ROBOT FW 0.19; NEW=42; DL_ABI=2; UI=1; USER_STATE=2; USER_VALID=1');assert.equal(i.version,'0.19');assert.equal(P.requireApp(i),i);
 assert.throws(()=>P.requireApp(P.parseInfo('KLQ USB BOOT 0.6; DL_ABI=2')),{code:'BOOT'});
 assert.throws(()=>P.requireApp(P.parseInfo('KLQ ROBOT FW 0.17; DL_ABI=0')),{code:'UNSUPPORTED_ABI'});
 assert.throws(()=>P.requireApp(P.parseInfo('KLQ ROBOT FW 0.17')),{code:'UNSUPPORTED_ABI'});
 assert.throws(()=>P.parseInfo('KLQ ROBOT FW 0.17; DL_ABI=2; DL_ABI=0'),{code:'INFO'});
 assert.throws(()=>P.parseInfo('Spark_AI'),{code:'INFO'});
});
test('280B host status preserves online, validity, status and unknown ages separately',()=>{
 const b=new Uint8Array(280);b[0]=1;b[1]=3;b[2]=1;b[3]=2;b[15]=1|64;b.set(P.u32(0xffffffff),16);
 for(let n=0;n<3;n++){const p=40+n*80;b[p]=n+1;b.set(P.u32(0xffffffff),p+40);}b[41]=3;b[50]=4;b[84]=0;
 const parsed=P.parseHostStatus(b);assert.equal(parsed.imu.ageMs,null);assert.equal(parsed.imu.valid,true);assert.equal(parsed.imu.fresh,false);assert.equal(parsed.ports[0].online,true);assert.equal(parsed.ports[0].sampleValid,true);assert.equal(parsed.ports[0].sampleStatus,4);assert.equal(parsed.ports[0].sampleAgeMs,null);assert.equal(parsed.ports[1].online,false);assert.equal(parsed.ports[1].ackPwm,0);
 assert.throws(()=>P.parseHostStatus(b.slice(0,-1)),{code:'HOST_STATUS'});b[39]=1;assert.throws(()=>P.parseHostStatus(b),{code:'HOST_STATUS'});
});
test('initialize uses real INFO/ECHO and rejects firmware mismatch without BEGIN',async t=>{
 const f=fixture();t.after(()=>f.client.close());assert.equal((await f.client.initialize()).mode,'app');assert.deepEqual(f.requests.map(q=>q.command),[1,6]);
 for(const info of ['KLQ USB BOOT 0.6; DL_ABI=2',app({DL_ABI:0})]){const g=fixture({info});await assert.rejects(g.client.initialize());assert.deepEqual(g.requests.map(q=>q.command),[1]);g.client.close();}
});
test('program writes exact46B UTF8/CRC, waits READY/UI1, RUNs once and monitors until complete',async t=>{
 const states=[],f=fixture({onStatus:s=>states.push(s)});t.after(()=>f.client.close());const result=await f.client.runProgram({source,lineMap:{}});assert(result.completed);assert.equal(f.client.busy,false);
 const commands=f.requests.map(q=>q.command);assert.equal(commands.filter(n=>n===5).length,1);assert.deepEqual(commands.slice(0,4),[1,2,3,4]);
 assert.equal(P.read32(f.requests[1].payload),46);assert.equal(P.read32(f.requests[1].payload,4),0xae018fc6);assert.equal(hex(f.requests[2].payload.slice(4)),hex(P.utf8(source)));assert(f.writes.every(b=>b.length<=20));assert(states.some(s=>s.phase==='uploading'&&s.busy));assert(states.some(s=>s.phase==='running'&&s.busy));assert(commands.filter(n=>n===1).length>=5);
});
test('DATA committed offset mismatch never reaches END or RUN',async t=>{
 const f=fixture({handler(q,{reply}){if(q.command===3){reply(q,P.u32(999));return false;}}});t.after(()=>f.client.close());await assert.rejects(f.client.runProgram({source}),{code:'OFFSET'});assert(!f.requests.some(q=>[4,5].includes(q.command)));
});
test('Boot/ABI mismatch is rejected before program BEGIN',async t=>{
 for(const info of ['KLQ USB BOOT 0.6; DL_ABI=2',app({DL_ABI:0})]){const f=fixture({info});t.after(()=>f.client.close());await assert.rejects(f.client.runProgram({source}));assert.deepEqual(f.requests.map(q=>q.command),[1]);}
});
test('ordinary complete RPC retry preserves exact original frame sequence/cmd/payload',async t=>{
 let echoes=0;const f=fixture({timing:{rpcMs:12,retries:1},drop:q=>q.command===6&&++echoes===1});t.after(()=>f.client.close());assert.equal(hex(await f.client.request(6,P.utf8('abc'))),'616263');assert.equal(echoes,2);assert.equal(hex(P.encodeFrame(f.requests[0].sequence,6,f.requests[0].payload)),hex(P.encodeFrame(f.requests[1].sequence,6,f.requests[1].payload)));
});
test('RUN ACK loss queries INFO and accepts only observed RUNNING without duplicate RUN',async t=>{
 const f=fixture({timing:{rpcMs:12},drop:q=>q.command===5});t.after(()=>f.client.close());assert((await f.client.runProgram({source})).completed);assert.equal(f.requests.filter(q=>q.command===5).length,1);
 const g=fixture({instantRun:true,timing:{rpcMs:12},drop:q=>q.command===5});t.after(()=>g.client.close());await assert.rejects(g.client.runProgram({source}),e=>e.code==='RUN_UNCONFIRMED'&&e.observedInfo.userState===2);assert.equal(g.requests.filter(q=>q.command===5).length,1);
});
test('END ACK loss cannot claim current source by equal length or automatically RUN',async t=>{
 const f=fixture({timing:{rpcMs:12},drop:q=>q.command===4});t.after(()=>f.client.close());await assert.rejects(f.client.runProgram({source}),e=>e.code==='DOWNLOAD_UNCONFIRMED'&&e.observedInfo.userLength===46);assert(!f.requests.some(q=>q.command===5));assert.equal(f.requests.filter(q=>q.command===4).length,1);
});
test('runtime PY_LINE is mapped to the stable block without claiming write ACK means success',async t=>{
 const item={uid:'stable-id'},steps=[],f=fixture({runtimeInfo:{PY_ERROR:7,PY_LINE:3}});t.after(()=>f.client.close());
 await assert.rejects(f.client.runProgram({source,lineMap:{3:{uid:'stable-id',path:['group-a',1],item}}},{onStep:(...x)=>steps.push(x)}),e=>e.code==='PROGRAM'&&e.line===3&&e.pyError===7&&e.blockUid==='stable-id'&&e.path[0]==='group-a');assert.equal(f.requests.filter(q=>q.command===5).length,1);
});
test('STOP cancels ACK wait/queued jobs and does not wait for normal retry timeout',async t=>{
 const f=fixture({timing:{rpcMs:1000},drop:q=>q.command===1});t.after(()=>f.client.close());
 const waiting=f.client.info().then(()=>assert.fail('cancelled INFO cannot complete'),e=>e);await until(()=>f.requests.length===1);const queued=f.client.request(6,P.utf8('old')).catch(e=>e);
 const at=Date.now();assert(await f.client.stop());assert(Date.now()-at<300);assert.equal((await waiting).code,'CANCELLED');assert.equal((await queued).code,'CANCELLED');assert.deepEqual(f.requests.map(q=>q.command),[1,9]);
 f.reply(f.requests[0],P.utf8(app()));assert.equal(f.client.lastInfo,null,'late cancelled request cannot publish status');
});
test('STOP requested mid-fragment completes that whole frame before emitting STOP',async t=>{
 let stopped,once=false;const f=fixture({write(b,h){if(!once&&h.writes.length===2){once=true;stopped=h.client.stop();}}});t.after(()=>f.client.close());
 const original=f.client.request(3,new Uint8Array(64)).catch(e=>e);await until(()=>stopped);assert(await stopped);assert.equal((await original).code,'CANCELLED');assert.deepEqual(f.requests.map(q=>q.command),[3,9]);assert.equal(f.requests[0].payload.length,64);
});
test('partial-frame local write failure poisons transport; STOP cannot append to residual bytes',async t=>{
 const f=fixture({write(b,h){if(h.writes.length===2)throw new Error('local GATT timeout');}});t.after(()=>f.client.close());
 await assert.rejects(f.client.request(3,new Uint8Array(64)),{code:'RECONNECT_REQUIRED'});const count=f.writes.length;await assert.rejects(f.client.stop(),{code:'RECONNECT_REQUIRED'});assert.equal(f.writes.length,count);assert.equal(f.closed,1);
});
test('disconnect retires receiver/listeners and never emits an unsolicited STOP',async()=>{
 const f=fixture({drop:()=>true});const pending=f.client.info().catch(e=>e);await until(()=>f.requests.length);f.disconnect();assert.equal((await pending).code,'DISCONNECTED');assert.equal(f.listeners.size,0);assert.deepEqual(f.requests.map(q=>q.command),[1]);await assert.rejects(f.client.request(6),{code:'DISCONNECTED'});
});
test('only one run owns the whole download/RUN transaction, while STOP cancels all later steps',async t=>{
 const f=fixture({drop:q=>q.command===2});t.after(()=>f.client.close());const running=f.client.runProgram({source}).catch(e=>e);await until(()=>f.requests.some(q=>q.command===2));assert(f.client.busy);await assert.rejects(f.client.runProgram({source}),{code:'BUSY'});await f.client.stop();assert.equal((await running).code,'CANCELLED');assert(!f.requests.some(q=>[3,4,5].includes(q.command)));
});
test('whole-business owner rejects unrelated public requests between download frames',async t=>{
 const denied=[],f=fixture({onStatus:s=>{if(s.phase==='uploading'&&s.received>0){denied.push(f.client.info().catch(e=>e));denied.push(f.client.hostStatus().catch(e=>e));denied.push(f.client.request(P.OP.BEGIN,new Uint8Array(8)).catch(e=>e));}}});t.after(()=>f.client.close());
 assert((await f.client.runProgram({source})).completed);assert.equal(denied.length,3);for(const p of denied)assert.equal((await p).code,'BUSY');assert.equal(f.requests.filter(q=>q.command===P.OP.BEGIN).length,1);assert(!f.requests.some(q=>q.command===P.OP.HOST_STATUS));
});
test('cancelled model generation never proceeds past full current RPC or publishes a new RUN',async t=>{
 let current=true;const f=fixture({onStatus:s=>{if(s.phase==='uploading'&&s.received>0)current=false;}});t.after(()=>f.client.close());
 await assert.rejects(f.client.runProgram({source},{isCurrent:()=>current}),{code:'CANCELLED'});assert(!f.requests.some(q=>[4,5].includes(q.command)));
});
test('default BLE splitting retains20B writes and approximately20ms between fragments',async t=>{
 const times=[],f=fixture({timing:{chunkGapMs:20,rpcMs:500},write:()=>times.push(Date.now())});t.after(()=>f.client.close());await f.client.request(P.OP.ECHO,new Uint8Array(47));assert.equal(f.writes.length,4);assert(f.writes.every(b=>b.length<=20));for(let i=1;i<times.length;i++)assert(times[i]-times[i-1]>=15,'bounded platforms may round a20ms timer');
});
test('GATT send timeout poisons the channel and cannot trigger an ACK retry or STOP',async t=>{
 const f=fixture({timing:{rpcMs:12,retries:1},write:()=>new Promise(()=>{})});t.after(()=>f.client.close());await assert.rejects(f.client.request(P.OP.ECHO,P.utf8('abc')),{code:'RECONNECT_REQUIRED'});assert.equal(f.writes.length,1);await assert.rejects(f.client.stop(),{code:'RECONNECT_REQUIRED'});assert.equal(f.writes.length,1);
});
test('malformed STOP ACK cannot publish ready/confirmed-stop or leave a stuck stopping phase',async t=>{
 const states=[],f=fixture({onStatus:s=>states.push(s),handler(q,{reply}){if(q.command===9){reply(q,[1]);return false;}}});t.after(()=>f.client.close());await assert.rejects(f.client.stop(),{code:'STOP'});assert.equal(f.client.phase,'error');assert.equal(f.client.busy,false);assert(!states.some(s=>s.message==='主机已确认停止。'));
});
test('public STOP command also cancels the business owner and cannot allow subsequent DATA or RUN',async t=>{
 const f=fixture({drop:q=>q.command===2});t.after(()=>f.client.close());const work=f.client.runProgram({source}).catch(e=>e);await until(()=>f.requests.some(q=>q.command===2));await f.client.request(P.OP.STOP);assert.equal((await work).code,'CANCELLED');assert(!f.requests.some(q=>[3,4,5].includes(q.command)));
});
test('oversized/BOM/NUL source and firmware/diagnostic commands cannot reach transport',async t=>{
 const f=fixture();t.after(()=>f.client.close());for(const s of ['', 'x'.repeat(16385),'\ufeffimport klq\n','x\0'])await assert.rejects(f.client.runProgram({source:s}),{code:'SOURCE'});for(const op of [7,8,10,0x10,0x11,0x12,0x40])await assert.rejects(f.client.request(op),{code:'COMMAND'});assert.equal(f.writes.length,0);
});
