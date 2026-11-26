'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {findDevice}=require('../keleqi-reconnect.js');
const ID='AA:BB:CC:DD:EE:01';
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function until(check){for(let i=0;i<100;i++){if(check())return;await tick();}throw Error('condition not reached');}
function fixture(options={}){
  const calls=[],listeners=new Map();let scanId;
  const emit=(name,row)=>{for(const fn of listeners.get(name)||[])fn(row);};
  const native={
    async addListener(name,fn){
      calls.push(['add',name]);
      if(options.registration?.name===name)await options.registration.gate.promise;
      if(options.registrationFailure===name)throw Error('registration failed');
      let set=listeners.get(name);if(!set)listeners.set(name,set=new Set());set.add(fn);
      return{async remove(){calls.push(['remove',name]);if(options.removeGate)await options.removeGate.promise;set.delete(fn);if(options.removeFailure===name)throw Error('remove failed');}};
    },
    async startScan(args){
      calls.push(['start',args]);scanId=args.scanId;
      assert.equal(listeners.get('scanResult')?.size,1);assert.equal(listeners.get('scanStopped')?.size,1);
      if(options.startGate)await options.startGate.promise;
      if(options.startFailure)throw Error('start failed');
      calls.push(['started']);
    },
    async stopScan(){calls.push(['stop']);emit('scanStopped',{scanId,reason:'cancelled'});if(options.stopGate)await options.stopGate.promise;if(options.stopFailure)throw Error('stop failed');calls.push(['stopped']);}
  };
  return{native,calls,listeners,emit,get scanId(){return scanId;},row(extra={}){return{scanId,deviceId:ID,name:'KLQ2',...extra};},clean(){assert.equal([...listeners.values()].reduce((n,v)=>n+v.size,0),0);}};
}
test('fresh-scan listeners precede start; only exact original address and scan ticket match',async()=>{
  const f=fixture(),work=findDevice(f.native,{deviceId:ID.toLowerCase()});await until(()=>f.scanId);
  f.emit('scanResult',f.row({scanId:'stale'}));f.emit('scanResult',f.row({deviceId:'AA:BB:CC:DD:EE:02'}));f.emit('scanResult',{scanId:f.scanId,name:'KLQ2'});
  await tick();assert.equal(f.calls.filter(c=>c[0]==='stop').length,0);
  const observed=f.row({deviceId:ID.toLowerCase(),name:null});f.emit('scanResult',observed);f.emit('scanResult',observed);
  assert.equal(await work,observed);assert.equal(f.calls.filter(c=>c[0]==='stop').length,1);f.clean();
});
test('each recovery has a fresh scan identifier; stops and removals finish before return',async()=>{
  const ids=[];
  for(let i=0;i<2;i++){
    const stopGate=deferred(),removeGate=deferred(),f=fixture({stopGate,removeGate});let settled=false;
    const work=findDevice(f.native,{deviceId:ID}).finally(()=>{settled=true;});await until(()=>f.scanId);ids.push(f.scanId);f.emit('scanResult',f.row());
    await until(()=>f.calls.some(c=>c[0]==='stop'));assert.equal(settled,false);stopGate.resolve();await until(()=>f.calls.filter(c=>c[0]==='remove').length===2);assert.equal(settled,false);removeGate.resolve();await work;f.clean();
  }
  assert.notEqual(ids[0],ids[1]);
});
test('pre-aborted input does not touch native scan or listeners',async()=>{
  const f=fixture(),signal=AbortSignal.abort();await assert.rejects(findDevice(f.native,{deviceId:ID,signal}),{name:'AbortError'});assert.deepEqual(f.calls,[]);
});
for(const name of ['scanResult','scanStopped'])test('abort during pending '+name+' registration removes eventual handle and never starts',async()=>{
  const gate=deferred(),f=fixture({registration:{name,gate}}),controller=new AbortController();
  const result=findDevice(f.native,{deviceId:ID,signal:controller.signal});const rejected=assert.rejects(result,{name:'AbortError'});
  await until(()=>f.calls.some(c=>c[0]==='add'&&c[1]===name));controller.abort();gate.resolve();await rejected;assert.equal(f.calls.some(c=>c[0]==='start'),false);assert.equal(f.calls.filter(c=>c[0]==='stop').length,1);f.clean();
});
test('abort during start drains native start then stops; a late resolve cannot leave a scan running',async()=>{
  const startGate=deferred(),f=fixture({startGate}),controller=new AbortController();let settled=false;
  const result=findDevice(f.native,{deviceId:ID,signal:controller.signal}).finally(()=>{settled=true;}),rejected=assert.rejects(result,{name:'AbortError'});
  await until(()=>f.scanId);controller.abort();f.emit('scanResult',f.row());await tick();assert.equal(settled,false);startGate.resolve();await rejected;
  assert(f.calls.findIndex(c=>c[0]==='stop')>f.calls.findIndex(c=>c[0]==='started'));f.clean();
});
test('abort during success cleanup rejects the observed result before a caller can connect',async()=>{
  const stopGate=deferred(),f=fixture({stopGate}),controller=new AbortController();const work=findDevice(f.native,{deviceId:ID,signal:controller.signal}),rejected=assert.rejects(work,{name:'AbortError'});
  await until(()=>f.scanId);f.emit('scanResult',f.row());await until(()=>f.calls.some(c=>c[0]==='stop'));controller.abort();stopGate.resolve();await rejected;f.clean();
});
test('unexpected own scan stop rejects; stale scan stop is ignored',async()=>{
  const f=fixture(),work=findDevice(f.native,{deviceId:ID}),rejected=assert.rejects(work,{code:'SCAN_STOPPED'});await until(()=>f.scanId);f.emit('scanStopped',{scanId:'old',reason:'finished'});await tick();assert.equal(f.calls.some(c=>c[0]==='stop'),false);f.emit('scanStopped',{scanId:f.scanId,reason:'failed'});await rejected;f.clean();
});
test('timeout stops scan and removes both listeners',async()=>{
  const f=fixture();await assert.rejects(findDevice(f.native,{deviceId:ID,timeoutMs:15}),{code:'SCAN_TIMEOUT'});assert.equal(f.calls.filter(c=>c[0]==='stop').length,1);f.clean();
});
for(const failure of ['registration','start'])test(failure+' failure still awaits stop and removes all registered handles',async()=>{
  const stopGate=deferred(),f=fixture({stopGate,...(failure==='registration'?{registrationFailure:'scanStopped'}:{startFailure:true})});let settled=false;
  const result=findDevice(f.native,{deviceId:ID}).finally(()=>{settled=true;}),rejected=assert.rejects(result,new RegExp(failure+' failed'));await until(()=>f.calls.some(c=>c[0]==='stop'));assert.equal(settled,false);stopGate.resolve();await rejected;f.clean();
});
test('cleanup failure never returns a connectable candidate and still removes the other listener',async()=>{
  const f=fixture({stopFailure:true,removeFailure:'scanResult'}),work=findDevice(f.native,{deviceId:ID}),rejected=assert.rejects(work,e=>e.code==='SCAN_CLEANUP_FAILED'&&e.cleanupErrors.length===2);await until(()=>f.scanId);f.emit('scanResult',f.row());await rejected;assert.equal(f.calls.filter(c=>c[0]==='remove').length,2);f.clean();
});
test('missing full identity and invalid timeout reject before any native action',async()=>{
  const f=fixture();await assert.rejects(findDevice(f.native,{deviceId:''}),{code:'IDENTITY_REQUIRED'});await assert.rejects(findDevice(f.native,{deviceId:ID,timeoutMs:0}),{code:'INVALID_TIMEOUT'});assert.deepEqual(f.calls,[]);
});
