'use strict';
// Real adapter and KLQ1 Client, with deterministic DOM/native BLE boundary doubles.
// No radio, device, Android package or firmware is accessed.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),{webcrypto}=require('node:crypto');
const root=path.resolve(process.env.CARD_APP_ROOT||path.join(__dirname,'..'));
const P=require(path.join(root,'keleqi-protocol.js')),source=fs.readFileSync(path.join(root,'keleqi-bluetooth.js'),'utf8');
const KeleqiFirmware=require(path.join(root,'keleqi-firmware.js'));
function deferred(){let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};}
async function until(fn){for(let n=0;n<100&&!fn();n++)await new Promise(r=>setTimeout(r,1));assert(fn(),'expected lifecycle boundary');}
class Element{
  constructor(){this.nodes=new Map();this.children=[];this.dataset={};this.classList={toggle(){},remove(){}};this.value='';}
  querySelector(s){if(!this.nodes.has(s))this.nodes.set(s,new Element());return this.nodes.get(s);}
  append(...nodes){this.children.push(...nodes);}replaceChildren(...nodes){this.children=nodes;}
  setAttribute(){}remove(){}before(){}addEventListener(){}showModal(){this.open=true;}close(){this.open=false;}querySelectorAll(){return[];}
}
function fixture(){
 const page=new Element(),trigger=new Element(),status=new Element(),events=new Map(),documentEvents=new Map(),calls=[],listeners=new Map(),received=new Map();let scanId,stopGate=null;
 const doc={body:new Element(),hidden:false,getElementById:id=>id==='bluetoothBtn'?trigger:status,createElement:()=>new Element(),addEventListener(name,fn){documentEvents.set(name,fn);}};
 const emit=(name,data)=>{for(const fn of listeners.get(name)||[])fn(data);};
 const state={available:true,permissionsGranted:true,bluetoothEnabled:true,requiresLocation:false,locationEnabled:true};
 const native={
  async addListener(name,fn){if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name).add(fn);return{remove:async()=>listeners.get(name).delete(fn)};},
  async getState(){calls.push({method:'state'});return state;},async requestAccess(){calls.push({method:'access'});return state;},async startScan(args){scanId=args.scanId;calls.push({method:'scan',...args});},
  async stopScan(){calls.push({method:'stopScan'});const gate=stopGate;if(gate&&--gate.remaining===0){stopGate=null;await gate.promise;}},
  async connect(args){calls.push({method:'connect',...args});received.set(args.connectionId,[]);},async subscribe(args){calls.push({method:'subscribe',...args});},
  async disconnect(args){calls.push({method:'disconnect',...args});},async openSettings(){},
  async write(args){const bytes=Buffer.from(args.data,'base64');calls.push({method:'write',...args,bytes:[...bytes]});const data=received.get(args.connectionId);assert(data,'owned native channel');data.push(...bytes);if(data.length<16||data.length<16+(data[10]|data[11]<<8))return;
   const f=P.decodeFrame(Uint8Array.from(data));received.set(args.connectionId,[]);calls.push({method:'frame',id:args.connectionId,op:f.command});let body;
   if(f.command===1)body=P.utf8('KLQ ROBOT FW 0.17;DL_ABI=2;HOST_STATUS=0;USER_STATE=2;USER_VALID=1;UI=1;USER_MAX=16384;PY_ERROR=0;PY_LINE=0;');
   else if(f.command===6)body=f.payload;else if(f.command===9)body=new Uint8Array();else throw Error('unexpected command '+f.command);
   const frame=P.encodeFrame(f.sequence,f.command|0x8000,Uint8Array.from([...P.u32(0),...body]));queueMicrotask(()=>emit('notification',{connectionId:args.connectionId,data:Buffer.from(frame).toString('base64')}));
  }
 };
 let saved=null;const prefs={getDefault:()=>saved,setDefault:id=>{saved=id;},displayName:d=>d.name||d.deviceId||'',customName:()=>'',rename(){}};
 const context={window:null,localStorage:{},document:doc,location:{hash:'#home'},Capacitor:{registerPlugin:()=>native},CardPlatform:{isAndroid:true},XiaobaiDevicePreferences:{create:()=>prefs},CardBluetoothPage:{create:()=>page,status(){},device(){},closePanels(){}},CardModelSession:{selected:false,switching:false},CardOpenBluetooth(){},CardBluetoothBack(){},KeleqiProtocol:P,AbortController,CustomEvent:class{constructor(type,values){this.type=type;this.detail=values?.detail;}},crypto:webcrypto,Uint8Array,Promise,Set,Map,console,setTimeout,clearTimeout,atob:s=>Buffer.from(s,'base64').toString('binary'),btoa:s=>Buffer.from(s,'binary').toString('base64'),addEventListener:(name,fn)=>events.set(name,fn),dispatchEvent(){}};context.window=context;
 Object.assign(context,{KeleqiFirmware,KeleqiFirmwareUI:{create:()=>({open(){},dispose(){}})}});
 vm.runInNewContext(source,context,{filename:'keleqi-bluetooth.js'});const model={id:'keleqi',bluetooth:{accepts:d=>d.name==='KLQ2'}};const api=context.createKeleqiBluetooth({model});
 async function scan(id){await until(()=>calls.some(c=>c.method==='state'));await page.querySelector('.bt-search').onclick();emit('scanResult',{scanId,deviceId:id,name:'KLQ2',rssi:-40});const row=page.querySelector('.bt-list').children.find(row=>row.dataset.deviceId===id);assert(row);return row.children[1].children[1];}
 return{api,page,doc,calls,context,events,documentEvents,emit,scan,gateStop(remaining=1){const gate={...deferred(),remaining};stopGate=gate;return gate;}};
}
test('connection subscribes FFF1 before INFO/ECHO initialization and chooses only KLQ native profile',async t=>{
 const f=fixture();t.after(()=>f.api.dispose());const button=await f.scan('A');await button.onclick();assert(f.api.connected);const connect=f.calls.find(c=>c.method==='connect');assert.equal(connect.profile,'keleqi');assert.equal(f.calls.filter(c=>c.method==='connect').length,1);
 const subscribe=f.calls.findIndex(c=>c.method==='subscribe'),info=f.calls.findIndex(c=>c.method==='frame'&&c.op===1),echo=f.calls.findIndex(c=>c.method==='frame'&&c.op===6);assert(subscribe>=0&&info>subscribe&&echo>info);assert.deepEqual(f.calls.filter(c=>c.method==='frame').map(c=>c.op),[1,6]);
});
test('cancel during stopScan await cannot create a late native connection',async t=>{
 const f=fixture();t.after(()=>f.api.dispose());const button=await f.scan('A'),gate=f.gateStop(),work=button.onclick();await until(()=>f.calls.some(c=>c.method==='stopScan'));await f.api.cancelAuto();gate.resolve();await work;assert.equal(f.calls.filter(c=>c.method==='connect').length,0);assert.equal(f.api.connected,false);
});
test('cancel during the second stopScan await cannot publish a new wire owner',async t=>{
 const f=fixture();t.after(()=>f.api.dispose());const button=await f.scan('A'),gate=f.gateStop(2),work=button.onclick();await until(()=>f.calls.filter(c=>c.method==='stopScan').length>=2);await f.api.cancelAuto();gate.resolve();await work;assert.equal(f.calls.filter(c=>c.method==='connect').length,0);assert.equal(f.api.connected,false);
});
test('background best-effort STOP uses the active wire before native disconnect, without mode or heartbeat',async t=>{
 const f=fixture();t.after(()=>f.api.dispose());const button=await f.scan('A');await button.onclick();const id=f.api.remoteConnection().id;f.doc.hidden=true;f.documentEvents.get('visibilitychange')();await until(()=>!f.api.connected);await until(()=>f.calls.some(c=>c.method==='disconnect'&&c.connectionId===id));const stop=f.calls.findIndex(c=>c.method==='frame'&&c.id===id&&c.op===9),drop=f.calls.findIndex(c=>c.method==='disconnect'&&c.connectionId===id);assert(stop>=0&&drop>stop);assert.equal(f.calls.filter(c=>c.method==='frame'&&c.op===9).length,1);
});
test('retired connection handle cannot STOP a newly connected host or publish old execution status',async t=>{
 const f=fixture();t.after(()=>f.api.dispose());let button=await f.scan('A');await button.onclick();const old=f.api.remoteConnection();await f.api.disconnect({stop:true});button=await f.scan('B');await button.onclick();const fresh=f.api.remoteConnection();assert.notEqual(old.id,fresh.id);assert.equal(f.api.executionPhase,'ready');
 const before=f.calls.length;await old.stopProgram().catch(()=>{});assert.equal(f.calls.slice(before).filter(c=>c.method==='frame'&&c.id===fresh.id&&c.op===9).length,0);old.client.set('error','late retired owner');assert.equal(f.api.executionPhase,'ready');
});
test('unexpected native link loss preserves unknown-stop message and late notifications cannot reconnect',async t=>{
 const f=fixture();t.after(()=>f.api.dispose());const button=await f.scan('A');await button.onclick();const owner=f.api.remoteConnection(),before=f.calls.filter(c=>c.method==='connect').length;f.emit('disconnected',{connectionId:owner.id});assert.equal(f.api.connected,false);assert.equal(f.api.executionPhase,'unknown');assert.match(f.page.querySelector('.bt-message').textContent,/可能继续/);f.emit('notification',{connectionId:owner.id,data:Buffer.from([1,2,3]).toString('base64')});await new Promise(r=>setTimeout(r,5));assert.equal(f.calls.filter(c=>c.method==='connect').length,before);assert.equal(f.calls.filter(c=>c.method==='frame'&&c.op===9).length,0);
});
