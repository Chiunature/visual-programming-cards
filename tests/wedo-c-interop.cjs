'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const readline=require('node:readline'),{spawn}=require('node:child_process');
const root=process.env.CARD_APP_ROOT||path.resolve(__dirname,'..');
const executable=process.env.XIAOBAI_C_BRIDGE;
if(!executable)throw Error('Set XIAOBAI_C_BRIDGE to a freshly built tools/build_motion_condition_host.py bridge.');
const P=require(root+'/xiaobai-protocol.js'),M=require(root+'/xiaobai-multi-protocol.js'),R=require(root+'/xiaobai-multi-runner.js');
const release=require(root+'/assets/firmware/release.json'),version=0x020300;
assert.equal(release.firmware.version,version);
const block=(uid,id,params={})=>({uid,id,params}),wait=(uid,duration)=>block(uid,'wait-time',{duration});
const show=(uid,value)=>block(uid,'display-number',{value});
const group=(id,items,trigger)=>({groupId:id,startId:'head-'+id,items,...(trigger?{trigger}:{})});
const shot=(groups,manualGroupId)=>({modelId:'xiaobai',groups,...(manualGroupId?{manualGroupId}:{})});
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let child,waiter,tail=Promise.resolve(),receive,link,coordinator,ticker,now=10000,firmwareEvent;
let namespace='',asr,scenario='setup';
const rows=[],steps=[];
function command(line){
  const pending=tail.then(()=>new Promise((resolve,reject)=>{waiter={resolve,reject,line};child.stdin.write(line+'\n');}));
  tail=pending.catch(()=>{});return pending;
}
function record(response){
  now=response.now;asr=response.asr;
  if(response.motor.length)rows.push({scenario,now,motor:response.motor});
  for(const raw of response.tx){
    const frame=Uint8Array.from(Buffer.from(raw,'hex'));
    if(frame[4]===0xd4)rows.push({scenario,now,rx:M.decode(frame)});
    receive?.(frame);
  }
  const fresh=asr.lo+'/'+asr.hi;
  if(asr.namespaceCount&&(asr.lo||asr.hi)&&fresh!==namespace){
    namespace=fresh;command('asr 14 '+asr.lo+' '+asr.hi+' 0 0 0 0 0').catch(()=>{});
  }
}
async function until(fn,limit=2500){const end=Date.now()+limit;while(!fn()&&Date.now()<end)await pause(8);assert.ok(fn(),'actual-C condition not reached: '+scenario);}
function makeCoordinator(){
  return new R.SessionCoordinator(connection,{onStep:item=>steps.push({scenario,uid:item.uid,now,at:Date.now()})});
}
const connection={id:'actual-c',enterProgram:()=>link.enterProgram(),ensureFirmware:async()=>true,
  firmware:{snapshot:()=>({ready:!!firmwareEvent,currentVersion:firmwareEvent?.version,targetVersion:version,epoch:'actual-c',
    actual:{epoch:'actual-c',info:{version:firmwareEvent?.version,mode:0,imageValid:firmwareEvent?.valid}}})},
  multiProgram:{createClient:options=>new M.SessionClient(link,options)}};
async function main(){
  const sidecar=JSON.parse(fs.readFileSync(executable.replace(/\.exe$/,'.json'),'utf8'));
  const firmware=process.env.XIAOBAI_FIRMWARE_ROOT;
  if(!firmware)throw Error('Set XIAOBAI_FIRMWARE_ROOT to the production embedded repository.');
  for(const [file,sha] of Object.entries(sidecar.production_source_sha256))
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(firmware,file))).digest('hex'),sha,'stale actual-C bridge: '+file);
  child=spawn(executable,[],{stdio:['pipe','pipe','inherit'],windowsHide:true});
  readline.createInterface({input:child.stdout}).on('line',line=>{
    const job=waiter;waiter=null;
    try{const result=JSON.parse(line);if(result.error)throw Error(result.error);record(result);job.resolve(result);}
    catch(error){job?.reject(error);}
  });
  child.on('error',error=>waiter?.reject(error));
  await command('reset');
  const transport={async start(fn){receive=fn;},close(){},async write(bytes){
    if(bytes[4]===0xc4)rows.push({scenario,at:Date.now(),tx:M.decode(bytes)});
    // Exercise the real production parser across physical GATT fragment boundaries.
    for(let i=0;i<bytes.length;i+=20)await command('frame '+Buffer.from(bytes.slice(i,i+20)).toString('hex'));
  }};
  link=new P.Link(transport,{onEvent:e=>{if(e.code===10)firmwareEvent={version:M.read32(e.data),valid:Boolean(e.data[7]&1)};}});
  await link.start();await link.enterProgram();
  assert.equal(firmwareEvent.version,version);assert.equal(firmwareEvent.valid,true);
  await command('asr 11 0 0 0 1 0 0 0');
  let stepping=false,last=Date.now();
  ticker=setInterval(()=>{if(stepping)return;stepping=true;const clock=Date.now(),ms=clock-last;last=clock;
    command('step '+ms).finally(()=>{stepping=false;}).catch(()=>{});
  },20);
  scenario='motor-takeover';coordinator=makeCoordinator();
  const result=await coordinator.run(shot([
    group('a',[block('forward','motor-forward',{port:'L',duration:.3}),show('a-done',1)]),
    group('b',[wait('before-b',.12),block('reverse','motor-reverse',{port:'L',duration:.35}),show('b-done',2)])
  ]));
  assert.equal(result.sessionOpen,true);
  const motorRows=rows.filter(row=>row.scenario===scenario&&row.motor);
  const starts=motorRows.flatMap(row=>row.motor.map(event=>({...event,now:row.now}))).filter(event=>event.op===0&&event.id===0);
  assert.equal(starts.length,2);assert.deepEqual(starts.map(event=>event.dir),[1,2]);
  const reversed=starts[1];
  assert.ok(!motorRows.some(row=>row.now>reversed.now&&row.now<reversed.now+330&&row.motor.some(event=>event.id===0&&event.op!==0)),'old A deadline must not brake B');
  assert.equal(rows.some(row=>row.scenario===scenario&&row.rx&&(row.rx.kind&127)===4),false,'ordinary motor/display commands do not need action replies');
  await coordinator.stop();

  scenario='shared-sensor';coordinator=makeCoordinator();
  await command('sensor 0 1 1 1 0 0 0 0');
  const loop={uid:'ir-loop',id:'loop-infrared',params:{comparison:'greater',threshold:50},children:[wait('round',.6)]};
  const loopDone=coordinator.run(shot([group('a',[loop,show('loop-done',4)]),
    group('b',[block('ir-wait','infrared-wait',{comparison:'greater',threshold:20}),show('wait-done',3)])]));
  loopDone.catch(()=>{});
  await until(()=>steps.some(step=>step.scenario===scenario&&step.uid==='round'));
  await command('sensor 70 1 1 1 0 0 0 0');await pause(260);
  await command('sensor 0 1 1 1 0 0 0 0');
  await until(()=>steps.filter(step=>step.scenario===scenario&&step.uid==='round').length>=2);
  assert.equal(steps.some(step=>step.scenario===scenario&&step.uid==='loop-done'),false);
  await command('sensor 80 1 1 1 0 0 0 0');await loopDone;
  assert.ok(steps.some(step=>step.scenario===scenario&&step.uid==='wait-done'));
  assert.equal(rows.some(row=>row.scenario===scenario&&row.tx&&(row.tx.opcode===0x30||row.tx.kind>=12&&row.tx.kind<=15)),false);
  await coordinator.stop();

  scenario='voice-hit';coordinator=makeCoordinator();
  const voiceDone=coordinator.run(shot([group('a',[block('voice','speech-wait',{phrase:'ASR_01'}),show('after-hit',5)])]));
  voiceDone.catch(()=>{});
  await until(()=>asr.op===119&&asr.kind===102&&asr.task>0);
  const voice={...asr};
  await command('asr 12 '+voice.lo+' '+voice.hi+' '+voice.task+' '+voice.item+' 11 0 0');
  await pause(80);assert.equal(steps.some(step=>step.scenario===scenario&&step.uid==='after-hit'),false);
  await command('asr 13 '+voice.lo+' '+voice.hi+' '+(voice.task+1)+' '+voice.item+' 0 0 0');
  await pause(60);assert.equal(steps.some(step=>step.scenario===scenario&&step.uid==='after-hit'),false);
  await command('asr 13 '+voice.lo+' '+voice.hi+' '+voice.task+' '+voice.item+' 0 0 0');
  await voiceDone;assert.ok(steps.some(step=>step.scenario===scenario&&step.uid==='after-hit'));
  await coordinator.stop();

  scenario='idle-snapshot-refresh';coordinator=makeCoordinator();
  await coordinator.run(shot([group('m',[
    block('idle-gear','motor-power',{power:1}),block('idle-continuous','motor-forward-continuous',{port:'L'})
  ])]));
  assert.equal(coordinator.running,false);
  const client=coordinator.client,session=[client.sessionLo,client.sessionHi];
  const firstTask=client.counter;
  await coordinator.toggleGroup('z',shot([
    group('z',[block('fourth-gear','speed-up'),show('fourth-done',7)]),
    group('a',[show('unused-a',1)]),group('k',[show('unused-k',2)]),group('y',[show('unused-y',3)])
  ],'z'));
  await until(()=>!coordinator.running&&!coordinator.jobs.size);
  assert.ok(steps.some(step=>step.scenario===scenario&&step.uid==='fourth-done'));
  assert.equal(coordinator.records.get('z').token,4);
  await coordinator.toggleGroup('z',shot([
    group('z',[block('reindexed-gear','speed-up'),show('reindexed-done',8)]),group('k',[show('unused-k',2)])
  ],'z'));
  await until(()=>!coordinator.running&&!coordinator.jobs.size);
  assert.equal(coordinator.records.get('z').token,2);
  assert.deepEqual([...coordinator.records.keys()],['k','z']);
  await coordinator.toggleGroup('a',shot([
    group('a',[block('new-send','send-message-wait',{message:2}),show('after-new-listener',9)]),
    group('b',[wait('new-receiver-wait',.05),show('new-receiver',6)],{type:'message',message:2}),
    group('c',[show('old-message-unmatched',5)],{type:'message',message:1})
  ],'a'));
  await until(()=>!coordinator.running&&!coordinator.jobs.size);
  assert.equal(coordinator.client,client);assert.deepEqual([client.sessionLo,client.sessionHi],session);
  assert.ok(client.counter>firstTask);
  assert.equal(steps.some(step=>step.scenario===scenario&&step.uid==='old-message-unmatched'),false);
  const completed=steps.filter(step=>step.scenario===scenario).map(step=>step.uid);
  assert.ok(completed.indexOf('new-receiver')<completed.indexOf('after-new-listener'));
  const refreshed=rows.filter(row=>row.scenario===scenario);
  const physical=refreshed.flatMap(row=>(row.motor||[]).map(event=>({...event,now:row.now})));
  const on=physical.findIndex(event=>event.op===0&&event.id===0&&event.dir===1&&event.speed===1);
  assert.ok(on>=0,'actual C started the continuous left port');
  const retained=physical.slice(on);
  assert.deepEqual(retained.map(event=>[event.op,event.id,event.dir,event.speed]),[[0,0,1,1],[0,0,1,2],[0,0,1,3]],
    'actual C preserves left output across fourth-slot addition, reindex and message refresh');
  const tx=refreshed.filter(row=>row.tx).map(row=>row.tx);
  assert.equal(tx.filter(message=>message.kind===M.KIND.START).length,1);
  assert.equal(tx.some(message=>[M.KIND.STOP,M.KIND.CLOSE].includes(message.kind)),false);
  assert.deepEqual(tx.filter(message=>message.kind===M.KIND.GROUP_BEGIN).map(message=>message.group),[4,2,1,2]);
  const taskIds=tx.filter(message=>[M.KIND.GROUP_BEGIN,M.KIND.ACTION].includes(message.kind)).map(message=>message.task);
  assert.ok(taskIds.every((task,index)=>!index||task>taskIds[index-1]));
  assert.equal(refreshed.some(row=>row.rx&&(row.rx.kind&127)===M.KIND.ACTION),false,
    'actual C reports neither invalid new-group actions nor ordinary-action replies');
  assert.equal(Boolean(client.sensor?.flags&0x10),true,'actual C telemetry still reports the continuous left output');
  await coordinator.stop();
  assert.ok(rows.filter(row=>row.scenario===scenario).some(row=>row.motor?.some(event=>event.op===2)),
    'global Stop still brakes the real C output after idle editing');
  const report={hardware:false,app:release.app,firmwareVersion:version,sourceSha256:sidecar.production_source_sha256,
    checks:{productionCParser:true,realGattFragments:true,oneStartPerRun:rows.filter(row=>row.tx?.kind===18).length===4,
      noOrdinaryActionReplies:true,motorTakeover:true,oldTimerCannotStopNewMotor:true,
      sharedSensorValues:true,loopUsesCurrentSample:true,trueVoiceHit:true,
      idleRefreshSameSession:true,fourthGroupThenReindex:true,continuousOutputRetained:true,
      sharedPowerRetained:true,editedMessageListeners:true,stopAfterIdleEditing:true},
    scenarios:[...new Set(rows.map(row=>row.scenario))],steps,rows};
  const out=process.env.XIAOBAI_C_REPORT;
  if(out)fs.writeFileSync(out,JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({checks:report.checks,steps:steps.length,wireRows:rows.length}));
}
main().catch(error=>{console.error(error.stack);process.exitCode=1;}).finally(async()=>{
  clearInterval(ticker);await coordinator?.stop().catch(()=>{});link?.close();
  await tail.catch(()=>{});child?.stdin.end();
});
