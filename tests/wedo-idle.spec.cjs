'use strict';

// Real coordinator + real C4/D4 client; this file never opens hardware.
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const root=process.env.CARD_APP_ROOT||path.resolve(__dirname,'..');
const P=require(path.join(root,'xiaobai-multi-protocol.js'));
const R=require(path.join(root,'xiaobai-multi-runner.js'));
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const failure=(message,code)=>Object.assign(new Error(message),{code});
const block=(uid,id,params={})=>({uid,id,params});
const show=(uid,value)=>block(uid,'display-number',{value});
const wait=(uid,duration)=>block(uid,'wait-time',{duration});
const continuous=(uid,port='L')=>block(uid,'motor-forward-continuous',{port});
const group=(id,items,trigger)=>({groupId:id,startId:'head-'+id,items,...(trigger?{trigger}:{})});
const snapshot=(groups,manualGroupId)=>({modelId:'xiaobai',groups,...(manualGroupId?{manualGroupId}:{})});
const flatten=items=>items.flatMap(item=>[item,...flatten(item.children||[])]);

async function until(predicate,label='expected condition',timeout=1000){
  const end=Date.now()+timeout;
  while(!predicate()&&Date.now()<end)await delay(2);
  assert.ok(predicate(),label);
}
function fixture(){
  let listener,client,serial=0,sample=0,highestTask=4;
  const deviceGroups=new Map();
  const frames=[],steps=[],activity=[],prepareCalls=[],stopCalls=[],releaseCalls=[];
  const physical={left:false,right:false,power:3,audio:false},hooks={};
  const states=new Map([[1,true],[2,false],[3,true]]);
  const learned={busy:false,preparingRun:false,prepareHook:null,
    async prepareRun(items){
      if(this.busy)throw failure('learning mutex already reserved','BUSY');
      this.preparingRun=this.busy=true;prepareCalls.push(flatten(items).map(item=>item.id));
      try{
        const references=flatten(items).filter(item=>item.id==='self-learned-wait');
        if(this.prepareHook)await this.prepareHook(items);
        const missing=references.find(item=>!states.get(item.params.slot));
        if(missing)throw Object.assign(failure('unlearned position','UNLEARNED'),{slot:missing.params.slot});
      }catch(error){this.preparingRun=this.busy=false;throw error;}
    },
    releasePreparedRun(){this.preparingRun=this.busy=false;releaseCalls.push(true);},
    stop(reason){this.preparingRun=this.busy=false;stopCalls.push(reason);}
  };
  const link={closed:false,programLinkToken:123,nextProgramRunSerial:()=>++serial,
    subscribeMulti(fn){listener=fn;return()=>{listener=null;};},
    async write(bytes,guard,before){
      if(!guard())return false;
      const message=P.decode(bytes);before();frames.push(message);
      if(message.kind===P.KIND.START){
        physical.left=physical.right=physical.audio=false;physical.power=3;
        highestTask=4;deviceGroups.clear();
        for(let id=1;id<=4;id++)deviceGroups.set(id,{id,active:Boolean(message.args[0]&(1<<(id-1)))});
        queueMicrotask(()=>reply(message,P.STATE.READY));
      }
      if(message.kind===P.KIND.STOP){
        physical.left=physical.right=physical.audio=false;
        if(hooks.stopReply)hooks.stopReply(message,()=>reply(message,P.STATE.CANCELLED));
        else queueMicrotask(()=>reply(message,P.STATE.CANCELLED));
      }
      if([P.KIND.GROUP_BEGIN,P.KIND.GROUP_END].includes(message.kind)){
        assert.ok(message.task>highestTask,'activation identities must exceed the device high-water mark');
        highestTask=message.task;deviceGroups.set(message.group,{id:message.task,active:message.kind===P.KIND.GROUP_BEGIN});
      }
      if(message.kind===P.KIND.GROUP_FINISH){
        assert.equal(deviceGroups.get(message.group)?.id,message.task,'finish must identify the live activation');
        deviceGroups.get(message.group).active=false;
      }
      if(message.kind===P.KIND.ACTION){
        assert.equal(deviceGroups.get(message.group)?.active,true,'actions must follow a fresh START or BEGIN');
        assert.ok(message.task>highestTask&&message.task>deviceGroups.get(message.group).id,'actions must be new in this namespace');
        highestTask=message.task;
        const a=message.args;
        if(message.opcode===0x11)physical[a[0]?'right':'left']=true;
        if(message.opcode===0x12)physical[a[0]?'right':'left']=false;
        if(message.opcode===0x21)physical.left=physical.right=true;
        if(message.opcode===0x22)physical.left=physical.right=false;
        if([0x13,0x23].includes(message.opcode))physical.power=a[0];
        if(message.opcode===0x50)physical.audio=true;
      }
      if(hooks.write)await hooks.write(message);
      return true;
    }};
  function reply(message,state,reason=0){
    listener?.(P.encode({...message,kind:message.kind|128,args:[state,reason]},true));
  }
  function sensor(){
    if(!client?.sessionLo)return;
    const flags=9|(physical.left?16:0)|(physical.right?32:0)|(physical.audio?64:0);
    const extra=[20,flags,1,0,0,0,0,0,4,0,...P.u32(0),...P.u32(0),...P.u32(++sample*200)];
    listener?.(P.encode(client.message(P.KIND.SENSOR,0,0,sample,[P.STATE.APPLIED,0,...extra]),true));
  }
  const version=0x020300,connection={learned,
    enterProgram:async()=>{},ensureFirmware:async()=>true,
    firmware:{snapshot:()=>({ready:true,currentVersion:version,targetVersion:version,epoch:'e',
      actual:{epoch:'e',info:{version,mode:0,imageValid:true}}})},
    multiProgram:{createClient(options){client=new P.SessionClient(link,{...options,timing:{controlMs:40,retries:0,queryMs:50,taskMs:1000}});return client;}}};
  const session=new R.SessionCoordinator(connection,{onStep:(item,position,id)=>steps.push({uid:item.uid,id:item.id,group:id}),
    onActivity:value=>{activity.push(value);hooks.onActivity?.(value,session);}});
  const timer=setInterval(sensor,12);
  return{session,connection,link,learned,states,prepareCalls,stopCalls,releaseCalls,frames,steps,activity,physical,hooks,reply,sensor,
    get client(){return client;},cleanup(){clearInterval(timer);client?.dispose();}};
}
async function use(body){const f=fixture();try{await body(f,f.session);}finally{await f.session.stop().catch(()=>{});f.cleanup();}}
async function settled(session){await until(()=>!session.running&&!session.jobs.size,'all scripts are idle');}
const actions=f=>f.frames.filter(message=>message.kind===P.KIND.ACTION);
const numbers=f=>actions(f).filter(message=>message.opcode===0x41).map(message=>message.args[0]);
function assertOneSession(f){
  assert.equal(f.frames.filter(message=>message.kind===P.KIND.START).length,1,'refresh must reuse one device session');
  assert.equal(f.frames.some(message=>[P.KIND.STOP,P.KIND.CLOSE].includes(message.kind)),false,'idle refresh must not stop outputs');
  const ids=f.frames.filter(message=>[P.KIND.ACTION,P.KIND.GROUP_BEGIN,P.KIND.GROUP_END].includes(message.kind)).map(message=>message.task);
  assert.ok(ids.every((id,index)=>!index||id>ids[index-1]),'reused session task IDs must strictly increase');
}

test('natural completion releases script/learning mutex while retaining continuous output and client',()=>use(async(f,s)=>{
  const result=await s.run(snapshot([group('a',[continuous('left-on')])]));
  assert.equal(result.state,'idle');assert.equal(result.sessionOpen,true);
  assert.equal(s.running,false);assert.equal(f.client.active,true);assert.equal(f.physical.left,true);
  assert.equal(f.learned.busy,false,'idle must not retain the learning/run preparation mutex');
  assert.ok(f.releaseCalls.length,'natural idle must release only the local preparation reservation');
  assert.equal(f.stopCalls.length,0,'natural idle must not use the broad learned stop/invalidation');
  assertOneSession(f);
}));

test('idle head rerun reads changed parameter values rather than the old immutable snapshot',()=>use(async(f,s)=>{
  await s.run(snapshot([group('a',[show('number',1)])]));
  const client=f.client,counter=client.counter;
  await s.toggleGroup('a',snapshot([group('a',[show('number',7)])],'a'));await settled(s);
  assert.deepEqual(numbers(f),[1,7]);assert.equal(f.client,client);assert.ok(client.counter>counter);
  assertOneSession(f);
}));

test('edited groups may be added, removed and reindexed without START or global STOP',()=>use(async(f,s)=>{
  await s.run(snapshot([group('m',[continuous('left-on')])],'m'));
  await s.toggleGroup('z',snapshot([group('z',[show('z1',8)]),group('a',[show('a1',4)]),group('k',[show('k1',6)]),group('y',[show('y1',3)])],'z'));await settled(s);
  assert.deepEqual(numbers(f),[8]);assert.deepEqual([...s.records.keys()],['a','k','y','z']);
  assert.equal(actions(f).at(-1).group,4,'new fourth physical group must be addressable');
  await s.toggleGroup('z',snapshot([group('z',[show('z2',9)]),group('k',[show('k2',5)])],'z'));await settled(s);
  assert.deepEqual([...s.records.keys()],['k','z']);assert.equal(actions(f).at(-1).group,2);
  assert.deepEqual(numbers(f),[8,9]);assert.equal(f.physical.left,true);assertOneSession(f);
}));

test('idle refresh updates all message listeners and send-and-wait joins only the new receiver',()=>use(async(f,s)=>{
  await s.run(snapshot([group('a',[show('first',1)]),group('b',[show('old-b',2)],{type:'message',message:1})],'a'));
  const edited=snapshot([
    group('a',[block('send-new','send-message-wait',{message:2}),show('after-new',7)]),
    group('b',[wait('new-wait',.025),show('new-b',8)],{type:'message',message:2}),
    group('c',[show('unmatched-c',9)],{type:'message',message:1})
  ],'a');
  await s.toggleGroup('a',edited);await settled(s);
  assert.deepEqual(numbers(f),[1,8,7]);assert.equal(f.steps.some(step=>step.uid==='old-b'||step.uid==='unmatched-c'),false);
  assertOneSession(f);
}));

test('running another script cannot replace the frozen snapshot while active',()=>use(async(f,s)=>{
  const first=s.run(snapshot([group('a',[wait('a-wait',.08),show('a-old',1)]),group('b',[show('b-old',2)])],'a'));
  await until(()=>f.steps.some(step=>step.uid==='a-wait'));
  await s.toggleGroup('b',snapshot([group('a',[show('a-new',5)]),group('b',[show('b-new',9)])],'b'));
  await first;await settled(s);
  assert.deepEqual(numbers(f),[2,1]);assert.equal(f.steps.some(step=>step.uid==='a-new'||step.uid==='b-new'),false);
  assertOneSession(f);
}));

test('idle edits preserve shared power and already-running physical ports',()=>use(async(f,s)=>{
  await s.run(snapshot([group('a',[block('gear1','motor-power',{power:1}),continuous('left-on')])]));
  assert.equal(f.physical.power,1);assert.equal(f.physical.left,true);
  await s.toggleGroup('b',snapshot([group('b',[block('gear-up','speed-up')])],'b'));await settled(s);
  assert.equal(actions(f).at(-1).opcode,0x23);assert.deepEqual(actions(f).at(-1).args,[2]);
  assert.equal(f.physical.power,2);assert.equal(f.physical.left,true);assertOneSession(f);
}));

test('invalid edited snapshot rejects only the activation and retains usable output/session',()=>use(async(f,s)=>{
  await s.run(snapshot([group('a',[continuous('left-on')])]));
  const invalid=snapshot([group('b',[show('same',1),show('same',2)])],'b');
  await assert.rejects(s.toggleGroup('b',invalid),error=>error.code==='IDENTITY');
  assert.equal(s.cancelled,false);assert.equal(f.client.active,true);assert.equal(f.physical.left,true);
  await s.toggleGroup('b',snapshot([group('b',[show('valid-after',6)])],'b'));await settled(s);
  assert.deepEqual(numbers(f),[6]);assertOneSession(f);
}));

test('new unlearned position is checked before BEGIN; a learned retry needs a fresh real hit',()=>use(async(f,s)=>{
  await s.run(snapshot([group('a',[continuous('left-on')])]));
  const edited=snapshot([group('b',[block('slot2','self-learned-wait',{slot:2}),show('after-slot',8)])],'b');
  const before=f.frames.length;
  await assert.rejects(s.toggleGroup('b',edited),error=>error.code==='UNLEARNED'&&error.slot===2);
  assert.equal(f.frames.slice(before).length,0,'preflight failure must not emit BEGIN or hardware action');
  assert.equal(f.physical.left,true);assert.equal(s.cancelled,false);assert.equal(f.learned.busy,false);
  f.states.set(2,true);await s.toggleGroup('b',edited);
  await until(()=>actions(f).some(message=>message.opcode===0x55));
  const voice=actions(f).find(message=>message.opcode===0x55);
  assert.equal(s.running,true);assert.deepEqual(numbers(f),[]);
  f.reply({...voice,task:voice.task-1},P.STATE.DONE);await delay(5);assert.deepEqual(numbers(f),[]);
  f.reply(voice,P.STATE.DONE);await settled(s);assert.deepEqual(numbers(f),[8]);
  assert.equal(f.physical.left,true);assertOneSession(f);
}));

test('global stop during idle snapshot preparation cannot launch late work',()=>use(async(f,s)=>{
  await s.run(snapshot([group('a',[continuous('left-on')])]));
  let release;f.learned.prepareHook=()=>new Promise(resolve=>{release=resolve;});
  const pending=s.toggleGroup('b',snapshot([group('b',[show('late',8)])],'b'));pending.catch(()=>{});
  await until(()=>Boolean(release),'new snapshot entered asynchronous preflight');
  await s.stop();const at=f.frames.length;release();
  await assert.rejects(pending,error=>error.code==='CANCELLED');await delay(5);
  assert.equal(f.physical.left,false);assert.equal(f.frames.slice(at).length,0);assert.deepEqual(numbers(f),[]);
}));

test('duplicate head activation during asynchronous revalidation is BUSY and cannot duplicate BEGIN',()=>use(async(f,s)=>{
  await s.run(snapshot([group('a',[show('first',1)])]));
  let release;f.learned.prepareHook=()=>new Promise(resolve=>{release=resolve;});
  const input=snapshot([group('a',[show('new',7)])],'a');
  const first=s.toggleGroup('a',input);first.catch(()=>{});
  try{
    await until(()=>Boolean(release),'asynchronous preflight is pending');
    await assert.rejects(s.toggleGroup('a',input),error=>error.code==='BUSY');
    assert.equal(f.prepareCalls.length,2,'only initial preparation and one new activation preflight');
    release();await first;await settled(s);
    assert.deepEqual(numbers(f),[1,7]);
    assert.equal(f.frames.filter(message=>message.kind===P.KIND.GROUP_BEGIN).length,1);
    assertOneSession(f);
  }finally{release?.();}
}));

test('idle refresh retains pending playback identity so its real terminal is acknowledged',()=>use(async(f,s)=>{
  await s.run(snapshot([group('a',[block('old-audio','speech-play',{phrase:'P01'})])]));
  const audio=actions(f).find(message=>message.opcode===0x50),client=f.client;
  assert.equal(client.audioTask,audio.task);assert.equal(f.physical.audio,true);
  await s.toggleGroup('a',snapshot([group('a',[show('new-number',7)])],'a'));await settled(s);
  assert.equal(f.client,client);assert.equal(client.audioTask,audio.task);assert.equal(client.actions.has(audio.task),true);
  const at=f.frames.length;f.reply(audio,P.STATE.DONE);
  await until(()=>f.frames.slice(at).some(message=>message.kind===P.KIND.ACK&&message.task===audio.task));
  assert.deepEqual(numbers(f),[7]);assertOneSession(f);
}));

test('the same real voice wait after an edit requires a new hit instead of an old terminal',()=>use(async(f,s)=>{
  const first=s.run(snapshot([group('a',[block('voice-old','speech-wait',{phrase:'ASR_01'}),show('first',1)])]));
  first.catch(()=>{});await until(()=>actions(f).some(message=>message.opcode===0x51));
  const old=actions(f).find(message=>message.opcode===0x51);f.reply(old,P.STATE.DONE);await first;
  await s.toggleGroup('a',snapshot([group('a',[block('voice-new','speech-wait',{phrase:'ASR_01'}),show('second',7)])],'a'));
  await until(()=>actions(f).filter(message=>message.opcode===0x51).length===2);
  const current=actions(f).filter(message=>message.opcode===0x51)[1];assert.ok(current.task>old.task);
  f.reply(old,P.STATE.DONE);await delay(10);assert.deepEqual(numbers(f),[1]);assert.equal(s.running,true);
  f.reply(current,P.STATE.DONE);await settled(s);assert.deepEqual(numbers(f),[1,7]);assertOneSession(f);
}));

test('one coordinator cannot be started twice or create a duplicate START',()=>use(async(f,s)=>{
  const input=snapshot([group('a',[show('one',1)])]);await s.run(input);
  assert.throws(()=>s.run(input),error=>error.code==='USED');assertOneSession(f);
}));

test('last-group cancellation remains busy until its END write is complete, preserving output',()=>use(async(f,s)=>{
  const initial=s.run(snapshot([group('a',[continuous('left-on'),wait('long',.2),show('never',1)])]));
  initial.catch(()=>{});await until(()=>f.steps.some(step=>step.uid==='long'));
  let releaseEnd;f.hooks.write=message=>message.kind===P.KIND.GROUP_END?new Promise(resolve=>{releaseEnd=resolve;}):undefined;
  const cancelling=s.toggleGroup('a');cancelling.catch(()=>{});
  try{
    await until(()=>Boolean(releaseEnd),'END is awaiting transport completion');
    assert.equal(s.running,false);assert.equal(s.preparing,true);assert.equal(f.learned.busy,true);
    await assert.rejects(s.toggleGroup('a',snapshot([group('a',[show('edited',7)])],'a')),error=>error.code==='BUSY');
    releaseEnd();await cancelling;await initial;await settled(s);
    assert.equal(s.preparing,false);assert.equal(f.learned.busy,false);assert.equal(f.physical.left,true);
    await s.toggleGroup('a',snapshot([group('a',[show('edited',7)])],'a'));await settled(s);
    assert.deepEqual(numbers(f),[7]);assertOneSession(f);
  }finally{releaseEnd?.();}
}));

test('global STOP does not wait for pending single-group END preparation',()=>use(async(f,s)=>{
  const initial=s.run(snapshot([group('a',[continuous('left-on'),wait('long',.2)])]));
  initial.catch(()=>{});await until(()=>f.steps.some(step=>step.uid==='long'));
  let releaseEnd;f.hooks.write=message=>message.kind===P.KIND.GROUP_END?new Promise(resolve=>{releaseEnd=resolve;}):undefined;
  const cancelling=s.toggleGroup('a');cancelling.catch(()=>{});
  try{
    await until(()=>Boolean(releaseEnd));await s.stop();
    assert.equal(f.frames.at(-1).kind,P.KIND.STOP);assert.equal(f.physical.left,false);
    releaseEnd();await assert.rejects(cancelling,error=>error.code==='CANCELLED');
    await assert.rejects(initial,error=>error.code==='CANCELLED');
  }finally{releaseEnd?.();}
}));

test('a sibling cancellation cannot announce idle or unlock the UI before failure STOP is confirmed',()=>use(async(f,s)=>{
  let uiActive=s,confirmStop;
  // Match the production UI callback that retires its active owner on cancellation.
  f.hooks.onActivity=()=>{if(uiActive?.cancelled)uiActive=null;};
  f.hooks.stopReply=(_message,confirm)=>{confirmStop=confirm;};
  f.hooks.write=message=>{
    if(message.kind===P.KIND.ACTION&&message.opcode===0x41&&message.args[0]===7)
      throw failure('forced transport failure','TEST_FAILURE');
  };
  const work=s.run(snapshot([group('a',[wait('before-failure',.05),show('fail',7)]),group('b',[wait('sibling-wait',1)])]));
  work.catch(()=>{});
  try{
    await until(()=>f.steps.some(step=>step.uid==='sibling-wait'));f.client.timing.controlMs=1000;
    await until(()=>Boolean(confirmStop),'failure sent STOP, still awaiting its real acknowledgement');
    await until(()=>s.jobs.size<=1,'the other script has completed cancellation');
    assert.equal(s.cancelled,true);assert.equal(s.initialized,true);
    assert.equal(uiActive,s,'the UI must retain its cancelled owner while STOP is unconfirmed');
    assert.equal(f.learned.busy,true,'learning remains reserved until confirmed cleanup');
    confirmStop();await assert.rejects(work,error=>error.code==='TEST_FAILURE');
    await until(()=>uiActive===null,'UI is notified after hardware cancellation completes');
    assert.equal(s.initialized,false);assert.equal(f.learned.busy,false);
  }finally{confirmStop?.();}
}));
