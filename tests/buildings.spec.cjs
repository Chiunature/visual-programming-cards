const {openBuilding,closeBuildingBook}=require('./building-helpers.cjs');
const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{const browser=await chromium.launch({channel:'msedge',headless:true,args:['--enable-webgl','--use-angle=swiftshader']});try{
const page=await browser.newPage({viewport:{width:844,height:390}});await page.addInitScript(()=>localStorage.setItem('cardDefaultModelV1','xiaobai'));const errors=[];page.on('pageerror',e=>errors.push(e.message));const bad=[];page.on('response',r=>{if(r.status()>=400)bad.push(r.url());});
await page.route('**/building-catalog.json',r=>r.fulfill({json:{xiaobai:[]}}));
await page.goto('http://127.0.0.1:4173/dist/#home');await page.getByRole('tab',{name:'搭建图',exact:true}).click();await page.getByText('暂无搭建图',{exact:true}).waitFor();
assert.equal(await page.locator('.building-books-shelf .book-button').count(),0);assert.equal(await page.locator('input[type=file]').count(),0);
await page.route('**/building-catalog.json',r=>r.fulfill({json:{xiaobai:[{id:'test-only',name:'测试搭建图',file:'assets/building-models/test.ldr'}]}}));
await page.route('**/assets/building-models/test.ldr',r=>r.fulfill({body:'0 Test\n1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n0 STEP\n1 1 0 -24 0 1 0 0 0 1 0 0 0 1 3001.dat\n',contentType:'text/plain'}));
await page.reload();await page.getByRole('tab',{name:'搭建图',exact:true}).click();await openBuilding(page,'测试搭建图');
const frame=page.frameLocator('.building-viewer iframe');await frame.locator('body[data-ready=true]').waitFor({timeout:30000});assert.equal(await frame.locator('input[type=file]').count(),0);await frame.getByRole('link',{name:'查看设置',exact:true}).click();await frame.frameLocator('#viewer-settings-panel').locator('#settings-back').waitFor();await page.evaluate(()=>CardBuildings.back());await frame.locator('#pageNumber').waitFor();await frame.locator('body[data-ready=true]').waitFor();
await page.frames().find(f=>f.url().includes('instructions.html')).evaluate(()=>{manager.goToStep(manager.stepHandler.totalNumberOfSteps);manager.clickDone();manager.clickDone();});assert.equal(await page.locator('.building-viewer').isVisible(),true);await frame.getByRole('link',{name:'返回首页',exact:true}).click();await page.locator('.building-viewer').waitFor({state:'hidden'});assert.equal(await page.locator('.building-viewer iframe').getAttribute('src'),null);assert.equal(await page.locator('#buildingBooksReader').isVisible(),true);
await page.route('**/assets/building-models/test.ldr',r=>r.fulfill({body:'0 Complete model\n1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n',contentType:'text/plain'}));
await openBuilding(page,'测试搭建图');await frame.locator('body[data-ready=true]').waitFor({timeout:30000});assert.ok(page.frames().some(f=>f.url().includes('/view.html')));await page.evaluate(()=>CardBuildings.back());await page.locator('.building-viewer').waitFor({state:'hidden'});
await closeBuildingBook(page);assert.equal(await page.locator('.building-viewer iframe').getAttribute('src'),null);
assert.deepEqual(errors,[]);assert.deepEqual(bad,[]);console.log('PASS buildings: empty lists, no import, offline subpath rendering, settings/back, last-step retention and home exit; fixtures only.');
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
