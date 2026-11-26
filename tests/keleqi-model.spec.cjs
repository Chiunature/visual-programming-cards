'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const M=require('../keleqi-model.js');
test('26 supported document operations include a common start head and25 device-owned cards; no unsupported voice or other-device blocks',()=>{
  assert.equal(M.supported.length,25);assert.equal(new Set(M.supported).size,25);
  for(const id of ['speech-play','speech-wait','self-learned-wait','motion-wait','loop-infrared','eye-matrix','send-message','ultrasonic-sensor'])assert(!M.supported.includes(id));
  const model=M.createModel({createKeleqiBluetooth(){}});assert.equal(model.id,'keleqi');assert.equal(model.name,'科乐奇');assert.equal(model.execution.kind,'stream');assert.equal(model.execution.reportsLifecycle,true);assert.equal(model.remote,undefined);
  assert(model.bluetooth.accepts({deviceId:'test',name:'KLQ2'}));assert(!model.bluetooth.accepts({deviceId:'test',name:'Spark_AI'}));assert(!model.bluetooth.accepts({name:'KLQ2'}));
  const cards=Object.values(model.catalog).flatMap(c=>c.cards);assert.equal(cards.find(c=>c.id==='motor-forward').paramsSchema.port.options.length,3);
  assert.equal(cards.find(c=>c.id==='motor-power').paramsSchema.power.default,2);assert.equal(cards.find(c=>c.id==='combo-power').paramsSchema.power.default,2);
  const matrix=cards.find(c=>c.id==='display-pattern').paramsSchema.pattern;assert.equal(matrix.rows,7);assert.equal(matrix.columns,13);assert.deepEqual(matrix.default,Array(91).fill(0));
});
test('all25 catalogue blocks generate only documented restricted Python and correct literal API encodings',()=>{
  const cases=[
    ['motor-forward',{port:3,duration:1.234},'klq.motor_for(3, 1, 1.234)'],
    ['motor-reverse',{port:2,duration:0},'klq.motor_for(2, -1, 0)'],
    ['motor-forward-continuous',{port:1},'klq.motor_run(1, 1)'],
    ['motor-reverse-continuous',{port:3},'klq.motor_run(3, -1)'],
    ['motor-stop',{port:2},'klq.motor_stop(2)'],['motor-power',{power:1},'klq.motor_power(1)'],
    ['combo-forward',{duration:0.001},'klq.move_for(0, 0.001)'],['combo-backward',{duration:2},'klq.move_for(1, 2)'],
    ['combo-turn-left',{duration:3},'klq.move_for(2, 3)'],['combo-turn-right',{duration:4},'klq.move_for(3, 4)'],
    ['combo-continuous',{direction:'retreat'},'klq.move(1)'],['combo-stop',{},'klq.move_stop()'],['combo-power',{power:3},'klq.move_power(3)'],
    ['wait-time',{duration:3600},'klq.wait(3600)'],['distance-wait',{port:2,comparison:'less',distance:6553},'klq.wait_distance(2, -1, 6553)'],
    ['infrared-wait',{port:3,comparison:'greater',threshold:100},'klq.wait_ir(3, 1, 100)'],['tilt-wait',{direction:'right'},'klq.wait_tilt(3)'],
    ['button-wait',{state:0},'klq.wait_button(0)'],['loop-count',{count:0},'for _ in range(0):\n    pass'],['loop',{},'while True:\n    pass'],
    ['program-stop',{},'klq.stop()'],['display-face',{face:9},'klq.display_face(9)'],['display-pattern',{pattern:Array(91).fill(0)},'klq.display_pattern("00000000000000000000000000")'],
    ['display-number',{value:100},'klq.display_number(100)'],['display-off',{},'klq.display_off()']
  ];
  for(const[id,params,line]of cases){assert.equal(M.compile([{id,params}]).source,'import klq\n'+line+'\n',id);}
  assert.deepEqual(cases.map(x=>x[0]).sort(),M.supported.slice().sort());
});
test('nested loops use four spaces and map each emitted line to original stable block uid/path',()=>{
  const source=[{id:'loop-count',uid:'outer',params:{count:2},children:[{id:'wait-time',uid:'wait',params:{duration:0.5}},{id:'loop',uid:'inner',children:[{id:'display-off',uid:'off'}]}]}];
  const result=M.compile(source);assert.equal(result.source,'import klq\nfor _ in range(2):\n    klq.wait(0.5)\n    while True:\n        klq.display_off()\n');
  assert.equal(result.lineMap[1],undefined);assert.equal(result.lineMap[2].blockUid,'outer');assert.deepEqual(result.lineMap[3].path,[0,0]);assert.equal(result.lineMap[5].blockUid,'off');assert.deepEqual(result.lineMap[5].path,[0,1,0]);
  assert.notEqual(result.lineMap[3].item,source[0].children[0]);assert.deepEqual(source[0].children[0].params,{duration:0.5});
  assert.deepEqual(M.validate(M.validate(source)),M.validate(source));
});
test('matrix row-major editor coordinates encode13 left-to-right columns with bit0 at the top and bit7 clear',()=>{
  const cells=Array(91).fill(0);cells[0]=1;cells[6*13]=1;cells[12]=1;cells[2*13+5]=1;
  const hex=M.patternToHex(cells);assert.equal(hex.length,26);assert.equal(hex.slice(0,2),'41');assert.equal(hex.slice(10,12),'04');assert.equal(hex.slice(-2),'01');
  assert.equal(M.patternToHex(Array(91).fill(1)),'7f'.repeat(13));
  for(const invalid of [Array(90).fill(0),Array(92).fill(0),'00'.repeat(13),Array(91).fill(2),Array(91).fill('1')])assert.throws(()=>M.patternToHex(invalid));
});
test('strict literal/range checks reject malformed programs before any run or source injection',()=>{
  const cases=[['wait-time',{duration:NaN}],['wait-time',{duration:Infinity}],['wait-time',{duration:-1}],['wait-time',{duration:3600.001}],['wait-time',{duration:0.0001}],['wait-time',{duration:'1);klq.move(0)'}],
    ['motor-forward',{port:0}],['motor-forward',{port:4}],['motor-forward',{port:'P1'}],['combo-power',{power:4}],['motor-power',{power:0}],['combo-continuous',{direction:'forward'}],
    ['loop-count',{count:-1}],['loop-count',{count:2147484}],['loop-count',{count:1.5}],['distance-wait',{distance:6554}],['distance-wait',{distance:1.5}],['distance-wait',{comparison:'equal'}],
    ['infrared-wait',{threshold:101}],['infrared-wait',{comparison:'=='}],['tilt-wait',{direction:'up'}],['button-wait',{state:2}],['display-face',{face:10}],['display-face',{face:'1'}],['display-number',{value:-1}],['display-number',{value:1.5}],['display-pattern',{pattern:Array(91).fill(7)}]];
  for(const[id,params]of cases)assert.throws(()=>M.compile([{id,uid:'bad',params}]),e=>e.blockUid==='bad'&&e.path[0]===0,id+JSON.stringify(params));
  assert.throws(()=>M.validate([]));assert.throws(()=>M.compile([{id:'speech-play'}]));assert.throws(()=>M.compile([{id:'wait-time',children:[]}]))
});
test('empty loops generate pass, depth8 and upper repeat bound work, deeper cycles and reused identities reject',()=>{
  let nested={id:'display-number',params:{value:0}};for(let i=0;i<8;i++)nested={id:'loop-count',params:{count:2147483},children:[nested]};assert(M.compile([nested]).source.includes('                                klq.display_number(0)'));
  assert.throws(()=>M.compile([{id:'loop',children:[nested]}]),/8/);
  const cycle={id:'loop',children:[]};cycle.children.push(cycle);assert.throws(()=>M.compile([cycle]));
  assert.throws(()=>M.compile([{id:'display-off',uid:'same'},{id:'display-number',uid:'same'}]),/重复/);
  const item={id:'display-off'};assert.throws(()=>M.compile([item,item]),/结构/);
});
test('source byte limit is checked at validation before BLE; no BOM or unsupported Python template',()=>{
  assert.throws(()=>M.validate(Array.from({length:1000},()=>({id:'display-number',params:{value:100}}))),{code:'PROGRAM_SIZE'});
  const compiled=M.compile([{id:'loop',children:[]}]);assert.equal(compiled.source.charCodeAt(0),105);assert(!compiled.source.includes('\t'));assert.equal(Buffer.byteLength(compiled.source),compiled.source.length);
  for(const forbidden of ['try:','except','time.sleep','print(','def ','import time','if '])assert(!compiled.source.includes(forbidden));
});
test('Runner passes compiled program and real line callbacks through, and attaches firmware source errors to block locations',async()=>{
  const steps=[],progress=[];let observed;
  const client={async runProgram(compiled,options){observed=compiled;options.onProgress('正在运行');options.onStep(compiled.lineMap[3].item,compiled.lineMap[3].path);throw Object.assign(new Error('设备失败'),{pyError:7,errorLine:3});}};
  const runner=new M.Runner({client},{onStep:(item,p)=>steps.push([item.uid,p]),onProgress:t=>progress.push(t)});
  await assert.rejects(runner.run([{id:'loop-count',uid:'loop',children:[{id:'motor-forward',uid:'motor',params:{port:2,duration:1}}]}]),e=>e.pyError===7&&e.blockUid==='motor'&&JSON.stringify(e.path)==='[0,0]');
  assert.equal(observed.source,'import klq\nfor _ in range(2):\n    klq.motor_for(2, 1, 1)\n');assert.deepEqual(steps,[['motor',[0,0]]]);assert.deepEqual(progress,['正在运行']);
});
test('Runner cancellation aborts upload callbacks and explicit stop is idempotent, while invalid programs never reach device',async()=>{
  let calls=0,cancelled=0,stopped=0,options,release;
  const client={runProgram(compiled,o){calls++;options=o;return new Promise(r=>release=r);},cancel(){cancelled++;},async stop(){stopped++;}};
  const runner=new M.Runner({client});const work=runner.run([{id:'wait-time'}]);runner.cancel();assert(options.signal.aborted);assert.equal(cancelled,1);options.onStep({id:'wait-time'},[0]);release({state:'completed'});await assert.rejects(work,{code:'CANCELLED'});await Promise.all([runner.stop(),runner.stop()]);assert.equal(stopped,1);assert.equal(cancelled,1);
  const invalid=new M.Runner({client});await assert.rejects(invalid.run([{id:'speech-play'}]));assert.equal(calls,1);
  const disconnected=new M.Runner(null);await assert.rejects(disconnected.run([{id:'display-off'}]),/连接科乐奇/);
});
test('browser registration is isolated, model instances do not mutate another model catalogue, and every referenced asset exists',()=>{
  const registered=[];const context={CardModels:{register:m=>registered.push(m)},createKeleqiBluetooth:()=>({})};context.globalThis=context;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../keleqi-model.js'),'utf8'),context);assert.equal(registered.length,1);assert.equal(registered[0].id,'keleqi');
  const a=M.createModel({}),b=M.createModel({});a.catalog.motor.cards[0].paramsSchema.port.options[0].label='changed';assert.equal(b.catalog.motor.cards[0].paramsSchema.port.options[0].label,'P1');
  const root=path.resolve(__dirname,'..'),production=path.resolve(process.env.CARD_APP_ROOT||root);
  const paths=new Set([b.image,b.startIcon]);for(const card of Object.values(b.catalog).flatMap(g=>g.cards)){if(card.icon&&card.icon.includes('/'))paths.add(card.icon);for(const icon of Object.values(card.artIcons||{}))paths.add('assets/blocks/'+icon+'.svg');for(const param of Object.values(card.paramsSchema||{}))for(const option of param.options||[])if(option.icon)paths.add(option.icon);}
  for(const asset of paths)assert(fs.existsSync(path.join(root,asset))||fs.existsSync(path.join(production,asset)),asset);
});
