'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {staticServer}=require('./editor-start-palette.spec.cjs');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
(async()=>{
  const server=await staticServer(),browser=await chromium.launch({headless:true,channel:process.env.CARD_BROWSER_CHANNEL});
  try{
    for(const [width,height] of [[1280,800],[844,390]]){
      const context=await browser.newContext({viewport:{width,height},hasTouch:true,reducedMotion:'reduce'});
      const page=await context.newPage(),errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      await page.goto(server.url+'#home');
      await page.waitForFunction(()=>window.CardEditor&&window.CardCanvas&&!window.CardPageTransition?.busy);
      assert.equal(await page.evaluate(()=>CardModelSession.current.id),'xiaobai');
      await page.locator('#newProject').click();
      await page.waitForFunction(()=>location.hash==='#editor'&&!window.CardPageTransition?.busy);
      await page.locator('#tab-logic').click();
      const waitSend=page.locator('#palette [data-card-id="send-message-wait"]');
      await waitSend.dispatchEvent('keydown',{key:'Enter',bubbles:true});
      const programCard=page.locator('#chain [data-card-id="send-message-wait"]');
      assert.equal(await programCard.count(),1);
      assert.match(await programCard.locator('.param-bubble').textContent(),/等待/);
      await page.evaluate(()=>CardHome.save());
      await page.locator('.home-dialog input').fill('WeDo消息等待测试');
      await page.locator('.home-dialog [type=submit]').click();
      const snapshot=await page.evaluate(()=>CardEditor.getWorkspace());
      await page.reload();await page.waitForFunction(()=>window.CardEditor&&window.CardCanvas&&!window.CardPageTransition?.busy);
      if(await page.locator('#resumeProject').isVisible())await page.locator('#resumeProject').click();
      await page.waitForFunction(()=>location.hash==='#editor'&&!window.CardPageTransition?.busy);
      assert.equal(await page.locator('#chain [data-card-id="send-message-wait"]').count(),1);
      const restored=await page.evaluate(()=>CardEditor.getWorkspace());
      assert.deepEqual(restored.groups,snapshot.groups);
      const lockedState=await page.evaluate(()=>{
        window.groupHeadCalls=[];
        CardProgram.runGroup=id=>window.groupHeadCalls.push(id);
        CardEditor.setExecutionLocked(true);
        return CardCanvas.setRunControlsEnabled(true);
      });
      assert.equal(lockedState,true);
      const head=page.locator('#chain .free-canvas-start').first();
      await head.tap();await pause(80);
      const calls=await page.evaluate(()=>window.groupHeadCalls.length);
      assert.equal(calls,1,'an enabled head can start its group during execution');
      assert.equal(await head.getAttribute('aria-disabled'),'false');
      const ordinaryDrop=await page.evaluate(()=>CardEditor.executionLocked);
      assert.equal(ordinaryDrop,true);
      await page.evaluate(()=>CardCanvas.setRunControlsEnabled(false));
      await head.tap({force:true});await pause(80);
      assert.equal(await page.evaluate(()=>window.groupHeadCalls.length),calls,'disabled head must remain locked');
      assert.deepEqual(errors,[]);
      console.log('PASS WeDo Xiaobai editor '+width+'x'+height);
      await context.close();
    }
  }finally{await browser.close();await server.close();}
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
