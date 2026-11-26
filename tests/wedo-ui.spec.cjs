'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),test=require('node:test'),assert=require('node:assert/strict');
const root=process.env.CARD_APP_ROOT||path.resolve(__dirname,'..');
const Multi=require(root+'/xiaobai-multi-runner.js'),source=fs.readFileSync(root+'/xiaobai-ui.js','utf8');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(){
  const elements=new Map(),runs=[],notices=[],headControls=[],locks=[];
  const classes=()=>{const values=new Set();return {add:key=>values.add(key),remove:key=>values.delete(key),
    toggle:(key,on)=>on?values.add(key):values.delete(key),contains:key=>values.has(key)};};
  const element=id=>{if(!elements.has(id))elements.set(id,{classList:classes(),setAttribute(){},querySelector(){return this;}});return elements.get(id);};
  const document={hidden:false,body:{classList:classes()},getElementById:element,querySelectorAll:()=>[],addEventListener(){}};
  const groups=['a','b'].map(id=>({groupId:id,startId:'start-'+id,items:[{id:'wait-time',uid:'wait-'+id,params:{duration:1}}]}));
  const version=0x020300,pin={bound:true,firmware:{boardId:258,protocol:1,version}};
  const state={ready:true,targetVersion:version,currentVersion:version,epoch:'e',actual:{epoch:'e',info:{version,mode:0,imageValid:true}}};
  const connection={id:'c',firmware:{snapshot:()=>state},multiProgram:{},ensureFirmware:async()=>true};
  class Coordinator{
    constructor(link,options){this.connection=link;this.options=options;this.toggles=[];runs.push(this);}
    run(snapshot){
      this.snapshot=snapshot;this.initialized=true;this.preparedLearned=true;this.running=true;this.options.onActivity();
      return new Promise(resolve=>{this.finish=()=>{
        this.running=false;this.preparedLearned=false;this.options.onActivity();resolve({sessionOpen:true,state:'idle'});
      };});
    }
    async toggleGroup(id,snapshot){this.toggles.push(id);this.input=snapshot;this.running=true;this.options.onActivity();}
    async stop(){this.stopped=true;this.cancelled=true;this.initialized=false;this.finish?.();}
  }
  const api={...Multi,SessionCoordinator:Coordinator},window={
    CardEditor:{setExecutionLocked:flag=>locks.push(flag),getRunSnapshot:({groupId})=>({modelId:'xiaobai',groups,...(groupId?{manualGroupId:groupId}:{})})},
    CardCanvas:{setRunControlsEnabled:flag=>headControls.push(flag)},
    CardHome:{activeModelId:'xiaobai'},CardBluetooth:{connected:true,remoteConnection:()=>connection,
      get busy(){return runs.some(run=>run.preparedLearned&&!run.stopped);}},
    CardModelSession:{current:{id:'xiaobai',name:'小白',execution:{kind:'stream'},remote:{close:async()=>{}}},
      selected:true,capture(){return{model:this.current,isCurrent:()=>true};}},
    XiaobaiMultiProgram:api,XiaobaiFirmwareBundle:{METADATA:pin},showExecutionNotice:notice=>notices.push(notice),
    addEventListener(){},dispatchEvent(){}};
  const context={window,document,location:{hash:'#editor'},Event:class{},cardById:{},program:[],XiaobaiMultiProgram:api,XiaobaiRunner:{},DeviceModels:{}};
  vm.runInNewContext(source,context);
  return {window,runs,notices,headControls,locks,element,state,groups};
}
test('prepared learned-run ownership does not disable v2 global rerun, and idle sessions keep head controls',async()=>{
  const f=fixture(),first=f.element('runProgramBtn').onclick();await flush();
  assert.equal(f.runs.length,1);assert.equal(f.element('runProgramBtn').disabled,false);
  assert.equal(f.headControls.at(-1),true);
  f.runs[0].finish();await first;
  assert.equal(f.window.CardProgram.running,false);assert.equal(f.element('runProgramBtn').disabled,false);
  assert.equal(f.locks.at(-1),false);assert.equal(f.element('runProgramBtn').textContent,'运行');
  assert.equal(f.element('pauseProgramBtn').classList.contains('is-program-active'),true);
  f.groups[1].items[0].params.duration=7;
  await f.window.CardProgram.runGroup('b');assert.deepEqual(f.runs[0].toggles,['b']);
  assert.equal(f.runs[0].input.groups[1].items[0].params.duration,7);
  assert.equal(f.window.CardProgram.running,true);
  await f.window.CardProgram.runGroup('a');assert.equal(f.runs[0].input,undefined);
  await f.window.CardProgram.stop();
  assert.equal(f.headControls.at(-1),false);assert.equal(f.window.CardProgram.running,false);
});
test('learning refuses active scripts and waits for confirmed stop after their natural end',async()=>{
  const f=fixture(),run=f.element('runProgramBtn').onclick();await flush();
  await assert.rejects(f.window.CardProgram.prepareLearning(),/停止程序/);
  f.runs[0].finish();await run;
  let confirmStop;
  f.runs[0].stop=()=>new Promise(resolve=>{confirmStop=resolve;});
  const prepare=f.window.CardProgram.prepareLearning();
  assert.equal(f.locks.at(-1),true);assert.ok(confirmStop);
  await f.window.CardProgram.runGroup('b');assert.deepEqual(f.runs[0].toggles,[]);
  confirmStop();await prepare;
  assert.equal(f.window.CardProgram.running,false);assert.equal(f.locks.at(-1),false);
});
test('external UI refresh keeps editing and learning locked while the failed session is stopping',async()=>{
  const f=fixture(),run=f.element('runProgramBtn').onclick();await flush();
  const execution=f.runs[0];
  execution.cancelled=true;execution.running=false;
  f.window.CardProgram.refresh();
  assert.equal(f.locks.at(-1),true);assert.equal(f.element('runProgramBtn').disabled,true);
  await assert.rejects(f.window.CardProgram.prepareLearning(),/停止程序/);
  await f.window.CardProgram.runGroup('a');assert.deepEqual(execution.toggles,[]);
  await f.window.CardProgram.stop();await run;
  assert.equal(f.locks.at(-1),false);
});
test('global rerun stops the prior session before creating a new one',async()=>{
  const f=fixture(),first=f.element('runProgramBtn').onclick();await flush();
  const second=f.element('runProgramBtn').onclick();await flush();await flush();
  assert.equal(f.runs.length,2);assert.equal(f.runs[0].stopped,true);
  assert.equal(f.runs[1].snapshot.groups.length,2);
  await f.window.CardProgram.stop();await Promise.all([first,second]);
});
test('manual head keeps all receivers in the snapshot but launches only the chosen group',async()=>{
  const f=fixture(),result=f.window.CardProgram.runGroup('b');await flush();
  assert.equal(f.runs[0].snapshot.groups.length,2);
  assert.deepEqual(Array.from(f.runs[0].snapshot.launchOrder),['b']);
  await f.window.CardProgram.stop();await result;
});
test('a mismatched device cannot start a v2 multi session',async()=>{
  const f=fixture();f.state.currentVersion=0x020203;
  await f.element('runProgramBtn').onclick();assert.equal(f.runs.length,0);
  assert.ok(f.notices.some(message=>/主控版本/.test(message)));
});
