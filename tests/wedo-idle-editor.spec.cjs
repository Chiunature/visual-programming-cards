'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');
const {staticServer} = require('./editor-start-palette.spec.cjs');

// The radio and physical outputs are simulated. The editor, run controls,
// execution coordinator, frame codec, and streaming client all run in the page.
function installTestLink() {
  const protocol = window.XiaobaiMultiProtocol;
  let listener, runSerial = 0;
  const device = {motorOn:false, numbers:[], starts:0, stops:0, finishes:0};
  const link = {
    programLinkToken:19,
    nextProgramRunSerial:()=>++runSerial,
    subscribeMulti(receive) { listener=receive; return ()=>{ listener=null; }; },
    async write(bytes, guard, before) {
      if (!guard()) return false;
      before();
      const message = protocol.decode(bytes);
      function reply(state) {
        const packet = protocol.encode({...message, args:[state,0]}, true);
        queueMicrotask(()=>listener?.(packet));
      }
      switch (message.kind) {
        case protocol.KIND.START:
          device.starts++;
          device.motorOn=false;
          reply(protocol.STATE.READY);
          break;
        case protocol.KIND.ACTION:
          if (message.opcode===0x11 && message.args[0]===0) device.motorOn=true;
          if (message.opcode===0x12 && message.args[0]===0) device.motorOn=false;
          if (message.opcode===0x41) device.numbers.push(message.args[0]);
          break;
        case protocol.KIND.GROUP_FINISH: device.finishes++; break;
        case protocol.KIND.STOP:
          device.stops++;
          device.motorOn=false;
          reply(protocol.STATE.CANCELLED);
          break;
      }
      return true;
    }
  };
  const version = window.XiaobaiFirmwareBundle.METADATA.firmware.version;
  const connection = {
    id:'test-xiaobai',
    enterProgram:async()=>{}, ensureFirmware:async()=>true,
    firmware:{snapshot:()=>({ready:true, currentVersion:version, targetVersion:version, epoch:'1',
      actual:{epoch:'1', info:{version, mode:0, imageValid:true}}})},
    multiProgram:{createClient:options=>new protocol.SessionClient(link,options)}
  };
  window.testDevice=device;
  window.CardBluetooth={connected:true, busy:false, firmware:connection.firmware, remoteConnection:()=>connection};
  window.CardProgram.refresh();
}

async function run(browser, url, width, height) {
  const context = await browser.newContext({viewport:{width,height}, hasTouch:true, reducedMotion:'reduce'});
  const errors = [];
  try {
    await context.addInitScript(()=>localStorage.setItem('cardDefaultModelV1','xiaobai'));
    const page = await context.newPage();
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(url+'#home');
    await page.locator('#newProject').click();
    await page.waitForFunction(()=>location.hash==='#editor' && !window.CardPageTransition?.busy);
    await page.evaluate(installTestLink);
    const loaded = await page.evaluate(()=>CardEditor.setWorkspace({
      schemaVersion:2,kind:'free-canvas',selectedGroupId:'motor',viewport:{x:0,y:0,scale:1},groups:[
        {id:'motor',startId:'motor-head',x:190,y:60,items:[
          {uid:'motor-on',id:'motor-forward-continuous',params:{port:'L'}},
          {uid:'wait',id:'wait-time',params:{duration:1}}
        ]},
        {id:'message',startId:'message-head',x:190,y:170,trigger:{type:'message',message:1},items:[
          {uid:'number',id:'display-number',params:{value:2}}
        ]}
      ]
    }));
    assert.equal(loaded,true);
    const runButton=page.locator('#runProgramBtn'), stopButton=page.locator('#pauseProgramBtn');
    await runButton.click();
    await page.waitForFunction(()=>testDevice.motorOn && CardEditor.executionLocked && CardProgram.running);
    await page.waitForFunction(()=>testDevice.finishes===1);
    assert.equal(await page.evaluate(()=>CardEditor.executionLocked || CardProgram.running),false);
    assert.equal(await runButton.locator('span').textContent(),'运行');
    assert.equal(await runButton.isEnabled(),true);
    assert.equal(await stopButton.evaluate(button=>button.classList.contains('is-program-active')),true);
    assert.deepEqual(await page.evaluate(()=>testDevice),{motorOn:true,numbers:[],starts:1,stops:0,finishes:1});

    // Change a real block using its number editor, then tap the message head.
    await page.locator('#chain [data-node-uid="number"] > .param-bubble').click();
    await page.locator('#paramEditor .param-current').click();
    await page.locator('.number-key[data-key="4"]').click();
    await page.locator('.number-key[data-key="8"]').click();
    assert.equal(await page.locator('#chain .number-dot-matrix').getAttribute('data-value'),'48');
    await page.locator('.program-canvas').click({position:{x:400,y:20}});
    await page.locator('#chain .free-canvas-start[data-group-id="message"]').tap({position:{x:28,y:24}});
    await page.waitForFunction(()=>testDevice.finishes===2 && !CardProgram.running);
    assert.deepEqual(await page.evaluate(()=>testDevice),{motorOn:true,numbers:[48],starts:1,stops:0,finishes:2});
    assert.equal(await page.evaluate(()=>CardEditor.executionLocked),false);
    if (process.env.CARD_SCREENSHOT_DIR) {
      fs.mkdirSync(process.env.CARD_SCREENSHOT_DIR,{recursive:true});
      await page.screenshot({path:path.join(process.env.CARD_SCREENSHOT_DIR,`idle-editor-${width}x${height}.png`)});
    }
    await stopButton.click();
    await page.waitForFunction(()=>testDevice.stops===1 && !CardProgram.running);
    assert.equal(await page.evaluate(()=>testDevice.motorOn),false);
    assert.equal(await stopButton.evaluate(button=>button.classList.contains('is-program-active')),false);
    assert.deepEqual(errors,[]);
    console.log(`PASS ${width}x${height}: natural completion, edit parameter, tap head, retain motor, global stop`);
  } finally {
    await context.close();
  }
}

(async()=>{
  const server=await staticServer();
  try {
    const browser=await chromium.launch({headless:true,channel:process.env.CARD_BROWSER_CHANNEL});
    try {
      await run(browser,server.url,1280,800);
      await run(browser,server.url,844,390);
    } finally { await browser.close(); }
  } finally { await server.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
