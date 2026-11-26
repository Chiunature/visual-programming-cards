'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const repo=process.env.CARD_APP_ROOT||path.resolve(__dirname,'..'),{chromium}=require(path.join(repo,'node_modules/playwright'));
const mockAndroid=require(path.join(repo,'tests/mock-android.cjs'));
const out=process.env.KELEQI_UI_OUTPUT||path.join(repo,'artifacts/keleqi-ui');fs.mkdirSync(out,{recursive:true});
function klqBoundary(){
  localStorage.setItem('cardDefaultModelV1','keleqi');
  const m=window.mockBle,base=Capacitor.nativePromise;m.devices=[{deviceId:'KLQ-ONE',name:'KLQ2',rssi:-35}];m.klq={chunks:[],frames:[],source:[],state:0,valid:0,readyPolls:0,runningPolls:0,error:0,line:0};let pending=[];
  const u32=n=>[n&255,n>>>8&255,n>>>16&255,n>>>24&255],get32=(b,p)=>(b[p]|b[p+1]<<8|b[p+2]<<16|b[p+3]<<24)>>>0;
  const crc=b=>{let c=0xffffffff;for(const v of b){c^=v;for(let i=0;i<8;i++)c=c&1?c>>>1^0xedb88320:c>>>1;}return(c^0xffffffff)>>>0;};
  function reply(seq,cmd,data=[]){const payload=[0,0,0,0,...data],head=[75,76,81,49,...u32(seq),cmd&255,(cmd>>>8)|128,payload.length&255,payload.length>>>8],frame=[...head,...u32(crc([...head,...payload])),...payload],id=m.connectionId;
    setTimeout(()=>{for(let at=0;at<frame.length;at+=17)m.emit('notification',{connectionId:id,data:btoa(String.fromCharCode(...frame.slice(at,at+17)))});},2);
  }
  Capacitor.nativePromise=async(plugin,method,args={})=>{
    if(plugin==='SparkBle'&&method==='connect')m.profile=args.profile;
    if(plugin!=='SparkBle'||method!=='write'||m.profile!=='keleqi')return base(plugin,method,args);
    if(!m.subscribed)throw Error('write before subscribe');const chunk=Array.from(atob(args.data),c=>c.charCodeAt(0));if(chunk.length>20)throw Error('KLQ chunk too large');m.klq.chunks.push({length:chunk.length,at:performance.now()});m.calls.push({method,...args});pending.push(...chunk);
    if(pending.length<16)return;const length=pending[10]|pending[11]<<8;if(pending.length<16+length)return;
    const b=pending.splice(0,16+length),seq=get32(b,4),cmd=b[8]|b[9]<<8,data=b.slice(16);assertFrame: {if(crc([...b.slice(0,12),...data])!==get32(b,12))throw Error('Bad outgoing CRC');}
    m.klq.frames.push({seq,cmd,data});let answer=[];
    if(cmd===1){if(m.klq.state===3&&++m.klq.runningPolls>2)m.klq.state=2;
      const ui=m.klq.state===2&&m.klq.readyPolls++===0?2:1;
      answer=Array.from(new TextEncoder().encode(`KLQ ROBOT FW 0.17;DL_ABI=2;HOST_STATUS=1;USER_MAX=16384;USER_LENGTH=${m.klq.source.length};USER_RECEIVED=${m.klq.source.length};USER_STATE=${m.klq.state};USER_VALID=${m.klq.valid};UI=${ui};PY_ERROR=${m.klq.error};PY_LINE=${m.klq.line}`));
    }else if(cmd===6)answer=data;
    else if(cmd===0x57){answer=Array(280).fill(0);answer[0]=1;answer[1]=3;answer[2]=1;for(let i=0;i<3;i++)answer[40+i*80]=i+1;}
    else if(cmd===2){m.klq.source=[];m.klq.state=1;m.klq.valid=0;m.klq.readyPolls=0;}
    else if(cmd===3){if(get32(data,0)!==m.klq.source.length)throw Error('Bad DATA offset');m.klq.source.push(...data.slice(4));answer=u32(m.klq.source.length);}
    else if(cmd===4){m.klq.state=2;m.klq.valid=1;}
    else if(cmd===5){m.klq.state=3;m.klq.runningPolls=0;}
    else if(cmd===9){m.klq.state=2;}
    else throw Error('Unexpected KLQ command '+cmd);
    reply(seq,cmd,answer);return{written:true};
  };
}
(async()=>{const browser=await chromium.launch({channel:'msedge',headless:true});let checks=0;const eq=(a,b)=>{assert.deepEqual(a,b);checks++;};
try{
  const context=await browser.newContext({viewport:{width:844,height:390},hasTouch:true});await context.addInitScript(mockAndroid);await context.addInitScript(klqBoundary);
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto((process.env.KELEQI_UI_BASE||'http://127.0.0.1:4173/dist/')+'#home');
  await page.locator('.home-model-entry').click();eq(await page.locator('.model-card').count(),6);eq(await page.locator('.model-card[data-model-id=keleqi] strong').textContent(),'科乐奇');await page.waitForTimeout(400);await page.screenshot({path:path.join(out,'device-picker.png')});await page.locator('.model-cancel').click();
  await page.locator('#newProject').click();await page.waitForFunction(()=>CardBluetooth.connected&&!CardPageTransition.busy);eq(await page.locator('#palette [data-card-id]').count(),26);eq(await page.locator('.free-canvas-group .start').count(),1);
  eq(await page.evaluate(()=>Object.keys(CardModelSession.current.catalog)),['motor','combo','logic','dynamic']);
  eq(await page.evaluate(()=>mockBle.calls.find(x=>x.method==='connect').profile),'keleqi');eq(await page.evaluate(()=>mockBle.klq.frames.slice(0,3).map(x=>x.cmd)),[1,6,0x57]);
  await page.locator('#bluetoothBtn').click();
  await page.locator('.bt-keleqi-firmware').click();
  const firmware=page.locator('.keleqi-firmware-dialog[open]');
  await page.waitForFunction(()=>document.querySelector('.keleqi-firmware-dialog[open]')?.dataset.phase==='ready');
  eq(await firmware.locator('.kfw-current').textContent(),'0.17');
  eq(await firmware.locator('.kfw-target-version').count(),1);
  assert.doesNotMatch(await firmware.innerText(),/P[123]|电机|传感器/);checks++;
  eq(await firmware.locator('.kfw-unavailable').isVisible(),true);
  eq(await firmware.locator('.kfw-update:enabled').count(),0);
  eq(await page.evaluate(()=>mockBle.klq.frames.map(x=>x.cmd)),[1,6,0x57,1]);
  await page.screenshot({path:path.join(out,'firmware-versions.png')});
  await firmware.getByRole('button',{name:'关闭',exact:true}).click();
  await page.locator('.bt-back').click();
  await page.waitForFunction(()=>location.hash==='#editor'&&!CardPageTransition.busy);
  await page.evaluate(()=>{const d=CardEditor.getWorkspace();d.groups[0].items=[{id:'loop-count',uid:'test-loop',params:{count:2},children:[{id:'wait-time',uid:'test-wait',params:{duration:0.001}}]},{id:'display-number',uid:'test-number',params:{value:12}},{id:'display-pattern',uid:'test-matrix',params:{pattern:Array(91).fill(0)}},{id:'display-face',uid:'test-face',params:{face:1}},{id:'motor-forward',uid:'test-motor',params:{port:1,duration:0.001}},{id:'tilt-wait',uid:'test-tilt',params:{direction:'forward'}}];CardEditor.setWorkspace(d);});
  eq(await page.locator('[data-node-uid=test-wait] .param-bubble').textContent(),'0.001秒');
  await page.locator('[data-node-uid=test-matrix] .param-bubble').click();eq(await page.locator('#paramEditor .matrix-cell').count(),91);await page.locator('#paramEditor .matrix-cell').nth(0).click();await page.locator('#paramEditor .matrix-cell').nth(78).click();await page.locator('#paramEditor .matrix-cell').nth(12).click();eq(await page.locator('#paramEditor .matrix-cell.is-on').count(),3);await page.screenshot({path:path.join(out,'matrix-editor.png')});await page.evaluate(()=>closeParamEditor());
  await page.locator('[data-node-uid=test-face] .param-bubble').click();eq(await page.locator('#paramEditor .param-option-btn').count(),10);await page.getByRole('button',{name:'得意',exact:true}).click();await page.evaluate(()=>closeParamEditor());eq(await page.locator('[data-node-uid=test-face] .card-icon img').getAttribute('src'),'assets/blocks/keleqi/display-face-9.svg');
  await page.locator('[data-node-uid=test-motor] .param-bubble').click();await page.getByRole('button',{name:'P3',exact:true}).click();await page.evaluate(()=>closeParamEditor());
  await page.locator('[data-node-uid=test-tilt] .param-bubble').click();await page.getByRole('button',{name:'向右',exact:true}).click();await page.evaluate(()=>closeParamEditor());eq(await page.locator('[data-node-uid=test-tilt] .card-icon img').getAttribute('src'),'assets/blocks/xiaobai-20261112/tilt-wait-right.svg');
  await page.locator('#runProgramBtn').click();await page.waitForFunction(()=>mockBle.klq.frames.some(f=>f.cmd===5));await page.waitForFunction(()=>!CardProgram.running);
  const sent=await page.evaluate(()=>({source:new TextDecoder().decode(Uint8Array.from(mockBle.klq.source)),commands:mockBle.klq.frames.map(x=>x.cmd),chunks:mockBle.klq.chunks}));
  assert(sent.source.includes('for _ in range(2):\n    klq.wait(0.001)'));checks++;assert(sent.source.includes('klq.display_pattern("41000000000000000000000001")'));checks++;assert(sent.source.includes('klq.display_face(9)'));checks++;assert(sent.source.includes('klq.motor_for(3, 1, 0.001)'));checks++;assert(sent.source.includes('klq.wait_tilt(3)'));checks++;eq(sent.commands.filter(c=>c===5).length,1);assert(sent.chunks.every(c=>c.length<=20));checks++;
  await page.screenshot({path:path.join(out,'editor.png')});
  const saved=await page.evaluate(()=>CardEditor.getWorkspace());await page.locator('#homeBtn').click();
  await page.locator('.home-model-entry').click();await page.locator('.model-card[data-model-id=xiaobai]').click();await page.waitForFunction(()=>CardModelSession.current.id==='xiaobai'&&!document.querySelector('.model-picker').open);
  eq(await page.locator('.home-card').count(),0);await page.locator('.home-model-entry').click();await page.locator('.model-card[data-model-id=keleqi]').click();await page.waitForFunction(()=>CardModelSession.current.id==='keleqi'&&!document.querySelector('.model-picker').open);await page.locator('#resumeProject').click();
  eq(await page.evaluate(()=>CardEditor.getWorkspace().groups[0].items),saved.groups[0].items);
  await page.reload();await page.waitForFunction(()=>CardModelSession.current.id==='keleqi'&&!CardPageTransition.busy);eq(await page.locator('[data-node-uid=test-matrix]').count(),1);
  eq(errors,[]);await context.close();
  const web=await browser.newPage({viewport:{width:844,height:390}});await web.addInitScript(()=>localStorage.setItem('cardDefaultModelV1','keleqi'));await web.goto((process.env.KELEQI_UI_BASE||'http://127.0.0.1:4173/dist/')+'#home');await web.locator('#newProject').click();await web.locator('#palette [data-card-id=wait-time]').click();await web.locator('#runProgramBtn').click();await web.waitForFunction(()=>location.hash==='#bluetooth');eq(await web.locator('.bt-search').isDisabled(),true);await web.close();
  fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({pass:true,checks,boundary:'Actual UI/model/compiler/Client; only Android BLE boundary mocked. No hardware.',errors},null,2));console.log('PASS Keleqi UI '+checks+' checks');
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
