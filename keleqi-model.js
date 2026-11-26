(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else {root.KeleqiModel=api;if(root.CardModels)root.CardModels.register(api.createModel(root));}
})(globalThis,function(){
  'use strict';
  const MAX_BYTES=16384,MAX_BLOCKS=1000,MAX_DEPTH=8;
  const moveDirections={advance:0,retreat:1,left:2,right:3},tiltDirections={forward:0,backward:1,left:2,right:3};
  const motorIds=['motor-forward','motor-reverse','motor-forward-continuous','motor-reverse-continuous','motor-stop'];
  const timedIds=['motor-forward','motor-reverse','combo-forward','combo-backward','combo-turn-left','combo-turn-right','wait-time'];
  const copy=x=>JSON.parse(JSON.stringify(x));
  const seconds=label=>({label,type:'number',default:1,min:0,max:3600,step:0.001,precision:3,unit:'秒'});
  const port=()=>({label:'端口',type:'select',default:1,options:[1,2,3].map(value=>({value,label:'P'+value}))});
  const power=()=>({label:'功率',type:'select',default:2,options:[{value:1,label:'低档',bubble:'1档'},{value:2,label:'中档',bubble:'2档'},{value:3,label:'高档',bubble:'3档'}]});
  const comparison=()=>({label:'比较',type:'select',default:'less',options:[{value:'less',label:'小于'},{value:'greater',label:'大于'}]});
  const tilt=()=>({label:'倾斜方向',type:'select',default:'forward',options:[['forward','向前'],['backward','向后'],['left','向左'],['right','向右']].map(([value,label])=>({value,label,icon:`assets/blocks/xiaobai-20261112/tilt-wait-${value}.svg`}))});
  const continuousHelp='持续动作会在停止积木或程序结束时停止；要保持动作，需要让程序继续运行。';
  const catalog={
    motor:{label:'电机',color:'var(--motor)',cards:[
      {id:'motor-forward',label:'电机正转',type:'motor',paramsSchema:{port:port(),duration:seconds('运行时间')}},
      {id:'motor-reverse',label:'电机反转',type:'motor',paramsSchema:{port:port(),duration:seconds('运行时间')}},
      {id:'motor-forward-continuous',label:'持续正转',type:'motor',paramsSchema:{port:port()},paramHelp:continuousHelp},
      {id:'motor-reverse-continuous',label:'持续反转',type:'motor',paramsSchema:{port:port()},paramHelp:continuousHelp},
      {id:'motor-stop',label:'停止电机',type:'motor',paramsSchema:{port:port()}},
      {id:'motor-power',label:'单电机功率',type:'motor',paramsSchema:{power:power()}}
    ]},
    combo:{label:'组合电机',color:'var(--combo)',cards:[
      {id:'combo-forward',label:'前进',type:'combo',paramsSchema:{duration:seconds('运行时间')}},
      {id:'combo-backward',label:'后退',type:'combo',paramsSchema:{duration:seconds('运行时间')}},
      {id:'combo-turn-left',label:'左转',type:'combo',paramsSchema:{duration:seconds('运行时间')}},
      {id:'combo-turn-right',label:'右转',type:'combo',paramsSchema:{duration:seconds('运行时间')}},
      {id:'combo-continuous',label:'持续移动',type:'combo',paramsSchema:{direction:{label:'方向',type:'select',default:'advance',options:[{value:'advance',label:'前进'},{value:'retreat',label:'后退'},{value:'left',label:'左转'},{value:'right',label:'右转'}]}},paramHelp:'组合移动固定使用 P1 和 P2 两个电机。'+continuousHelp},
      {id:'combo-stop',label:'停止移动',type:'combo'},
      {id:'combo-power',label:'移动功率',type:'combo',paramsSchema:{power:power()},paramHelp:'移动功率与单电机功率独立，每次运行都从中档开始。'}
    ]},
    logic:{label:'逻辑',color:'var(--logic)',cards:[
      {id:'wait-time',label:'等待时间',type:'logic',paramsSchema:{duration:seconds('等待时间')}},
      {id:'distance-wait',label:'等待距离',type:'logic',icon:'ultrasonic',paramsSchema:{port:port(),comparison:comparison(),distance:{label:'距离',type:'number',default:10,min:0,max:700,protocolMax:6553,step:1,integer:true,unit:'厘米'}},paramHelp:'仅等待所选端口的新鲜有效距离，按严格大于或小于比较。当前模块将超过700厘米标为超量程；超量程或无回波会继续等待，不把无回波显示为有效的零距离。'},
      {id:'infrared-wait',label:'等待红外',type:'logic',paramsSchema:{port:port(),comparison:comparison(),threshold:{label:'反射值',type:'number',default:50,min:0,max:100,step:1,integer:true}},paramHelp:'比较所选端口左右反射值中的较大值。大于表示任一路超过阈值，小于表示两路都低于阈值；相等时继续等待。'},
      {id:'tilt-wait',label:'等待倾斜',type:'logic',artParam:'direction',artIcon:'xiaobai-20261112/tilt-wait-forward',artIcons:Object.fromEntries(['forward','backward','left','right'].map(direction=>[direction,'xiaobai-20261112/tilt-wait-'+direction])),paramsSchema:{direction:tilt()}},
      {id:'button-wait',label:'等待主机按钮',type:'logic',icon:'assets/blocks/keleqi/button-wait.svg',paramsSchema:{state:{label:'按钮状态',type:'select',default:1,options:[{value:1,label:'按下'},{value:0,label:'释放'}]}},paramHelp:'等待主机用户按钮当前处于按下或释放状态，不是按键边沿。'},
      {id:'loop-count',label:'循环次数',type:'logic',kind:'loop',paramsSchema:{count:{label:'次数',type:'number',default:2,min:0,max:2147483,step:1,integer:true}}},
      {id:'loop',label:'一直循环',type:'logic',kind:'loop'},
      {id:'program-stop',label:'停止程序',type:'logic',icon:'assets/blocks/keleqi/program-stop.svg'}
    ]},
    dynamic:{label:'动态',color:'#9867E8',cards:[
      {id:'display-face',label:'显示表情',type:'dynamic',artStyle:'fitted',artParam:'face',artIcon:'keleqi/display-face-1',artIcons:Object.fromEntries(Array.from({length:10},(_,value)=>[value,`keleqi/display-face-${value}`])),paramsSchema:{face:{label:'表情',type:'select',default:1,options:['待机','开心','生气','难过','惊讶','眨眼','爱心','困倦','疑惑','得意'].map((label,value)=>({label,value,icon:`assets/blocks/keleqi/display-face-${value}.svg`}))}}},
      {id:'display-pattern',label:'自定义图案',type:'dynamic',icon:'matrix',paramsSchema:{pattern:{label:'7 × 13 点阵',type:'matrix',rows:7,columns:13,default:Array(91).fill(0)}}},
      {id:'display-number',label:'显示数字',type:'dynamic',paramsSchema:{value:{label:'数字',type:'number',default:0,min:0,max:100,step:1,integer:true}}},
      {id:'display-off',label:'关闭显示',type:'dynamic'}
    ]}
  };
  const byId=Object.fromEntries(Object.values(catalog).flatMap(category=>category.cards).map(card=>[card.id,card]));
  const supported=Object.keys(byId);
  function fail(message,path=[],item,code='PROGRAM'){return Object.assign(new Error(message),{code,path:path.slice(),blockUid:item?.uid});}
  function number(value,min,max,integer,message,path,item){
    if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max||(integer&&!Number.isInteger(value)))throw fail(message,path,item);
    return value;
  }
  function validSeconds(value,path,item){number(value,0,3600,false,'时间须为 0 至 3600 秒，最多三位小数。',path,item);if(Math.abs(value*1000-Math.round(value*1000))>1e-7)throw fail('时间最多支持三位小数。',path,item);return value;}
  function patternToHex(pattern){
    if(!Array.isArray(pattern)||pattern.length!==91||pattern.some(value=>value!==0&&value!==1))throw fail('图案须为 7 行 13 列的点阵。');
    return Array.from({length:13},(_,column)=>{let value=0;for(let row=0;row<7;row++)value|=pattern[row*13+column]<<row;return value.toString(16).padStart(2,'0');}).join('');
  }
  function validate(program){
    if(!Array.isArray(program)||!program.length)throw fail('请先放入积木。');
    let count=0;const seen=new WeakSet(),uids=new Set();
    function sequence(items,depth=0,path=[]){
      if(!Array.isArray(items)||seen.has(items))throw fail('程序结构无效或存在重复连接。',path);seen.add(items);
      return items.map((item,index)=>{
        const at=path.concat(index);
        if(!item||typeof item!=='object'||seen.has(item)||++count>MAX_BLOCKS)throw fail('程序结构无效或超过 1000 块积木。',at,item);seen.add(item);
        const card=byId[item.id];if(!card)throw fail('科乐奇不支持此积木：'+String(item.id),at,item);
        if(item.uid!==undefined&&(typeof item.uid!=='string'||!item.uid||uids.has(item.uid)))throw fail('积木标识无效或重复。',at,item);
        if(item.uid)uids.add(item.uid);
        if(item.params!==undefined&&(!item.params||typeof item.params!=='object'||Array.isArray(item.params)))throw fail('积木参数格式无效。',at,item);
        const params={};
        for(const [key,definition]of Object.entries(card.paramsSchema||{})){
          const value=item.params?.[key]===undefined?copy(definition.default):item.params[key];
          if(definition.type==='number')params[key]=number(value,definition.min,definition.protocolMax??definition.max,definition.integer,`${definition.label}超出允许范围。`,at,item);
          else if(definition.type==='select'){
            if(!definition.options.some(option=>(typeof option==='object'?option.value:option)===value))throw fail(`${definition.label}选项无效。`,at,item);
            params[key]=value;
          }else if(definition.type==='matrix'){
            try{patternToHex(value);}catch{throw fail('图案须为 7 行 13 列，点值只能为 0 或 1。',at,item);}params[key]=value.slice();
          }
        }
        if(timedIds.includes(item.id))validSeconds(params.duration,at,item);
        const result={id:item.id};if(item.uid)result.uid=item.uid;if(card.paramsSchema)result.params=params;
        if(card.kind==='loop'){
          if(depth>=MAX_DEPTH)throw fail('循环最多嵌套 8 层。',at,item);
          result.children=sequence(item.children===undefined?[]:item.children,depth+1,at);
        }else if(item.children!==undefined)throw fail('普通积木不能包含子积木。',at,item);
        return result;
      });
    }
    const normalized=sequence(program);
    // Size is checked here as well so every validation path rejects before BLE writes.
    sourceOf(normalized);return normalized;
  }
  function decimal(value){return value.toFixed(3).replace(/\.?0+$/,'')||'0';}
  function sourceOf(program){
    const lines=['import klq'],lineMap={};
    function emit(text,item,path,depth){lines.push('    '.repeat(depth)+text);lineMap[lines.length]={item,path:path.slice(),uid:item.uid,blockUid:item.uid};}
    function sequence(items,path=[],depth=0){
      items.forEach((item,index)=>{
        const at=path.concat(index),p=item.params||{},id=item.id;
        if(id==='loop-count'||id==='loop'){
          emit(id==='loop-count'?`for _ in range(${p.count}):`:'while True:',item,at,depth);
          if(item.children.length)sequence(item.children,at,depth+1);else emit('pass',item,at,depth+1);return;
        }
        let call;
        if(id==='wait-time')call=`wait(${decimal(p.duration)})`;
        else if(id==='program-stop')call='stop()';
        else if(id==='motor-power')call=`motor_power(${p.power})`;
        else if(id==='combo-power')call=`move_power(${p.power})`;
        else if(id==='motor-stop')call=`motor_stop(${p.port})`;
        else if(motorIds.includes(id))call=id.endsWith('continuous')?`motor_run(${p.port}, ${id==='motor-forward-continuous'?1:-1})`:`motor_for(${p.port}, ${id==='motor-forward'?1:-1}, ${decimal(p.duration)})`;
        else if(id==='combo-stop')call='move_stop()';
        else if(id==='combo-continuous')call=`move(${moveDirections[p.direction]})`;
        else if(id.startsWith('combo-'))call=`move_for(${{'combo-forward':0,'combo-backward':1,'combo-turn-left':2,'combo-turn-right':3}[id]}, ${decimal(p.duration)})`;
        else if(id==='distance-wait')call=`wait_distance(${p.port}, ${p.comparison==='less'?-1:1}, ${p.distance})`;
        else if(id==='infrared-wait')call=`wait_ir(${p.port}, ${p.comparison==='less'?-1:1}, ${p.threshold})`;
        else if(id==='tilt-wait')call=`wait_tilt(${tiltDirections[p.direction]})`;
        else if(id==='button-wait')call=`wait_button(${p.state})`;
        else if(id==='display-face')call=`display_face(${p.face})`;
        else if(id==='display-pattern')call=`display_pattern("${patternToHex(p.pattern)}")`;
        else if(id==='display-number')call=`display_number(${p.value})`;
        else if(id==='display-off')call='display_off()';
        else throw fail('科乐奇不支持此积木。',at,item);
        emit('klq.'+call,item,at,depth);
      });
    }
    sequence(program);const source=lines.join('\n')+'\n';
    // The generated syntax is ASCII only: every source character is one UTF-8 byte.
    if(source.length>MAX_BYTES){const last=lineMap[lines.length];throw fail('程序源码超过主机 16 KiB 容量，请减少积木。',last?.path,last?.item,'PROGRAM_SIZE');}
    return{source,lineMap};
  }
  function compile(program){return sourceOf(validate(program));}
  class Runner{
    constructor(connection,options={}){this.connection=connection;this.options=options;this.controller=new AbortController();this.cancelled=false;this.started=false;this.running=false;this.stopPromise=null;}
    check(){if(this.cancelled||this.options.signal?.aborted||this.options.isCurrent?.()===false)throw Object.assign(new Error('科乐奇程序已取消。'),{code:'CANCELLED'});}
    cancel(){if(this.cancelled)return;this.cancelled=true;this.controller.abort();if(this.running)this.connection?.client?.cancel?.();}
    async stop(){this.cancel();if(!this.stopPromise)this.stopPromise=Promise.resolve().then(()=>this.connection?.client?.stop?.());return this.stopPromise;}
    async run(program){
      this.check();if(this.running)throw Object.assign(new Error('程序正在运行。'),{code:'BUSY'});
      const client=this.connection?.client;if(!client?.runProgram)throw new Error('请先连接科乐奇。');
      const compiled=compile(program),onAbort=()=>this.cancel();
      this.options.signal?.addEventListener('abort',onAbort,{once:true});this.running=true;this.started=true;
      try{
        this.check();
        const current=()=>!this.cancelled&&!this.options.signal?.aborted&&this.options.isCurrent?.()!==false;
        const result=await client.runProgram(compiled,{signal:this.controller.signal,onProgress:text=>{if(current())this.options.onProgress?.(text);else this.cancel();},onStep:(item,path)=>{if(current())this.options.onStep?.(item,path);else this.cancel();}});
        this.check();return result;
      }catch(error){
        const mapped=compiled.lineMap[error.errorLine??error.line];if(mapped){if(!error.path)error.path=mapped.path.slice();if(!error.blockUid)error.blockUid=mapped.blockUid;}
        throw error;
      }finally{this.running=false;this.options.signal?.removeEventListener('abort',onAbort);}
    }
  }
  function createModel(root){
    return{id:'keleqi',name:'科乐奇',singlePalette:true,image:'assets/devices/keleqi-picker-v2.png',description:'三端口电机与传感器、主机按钮和点阵编程。程序下载到主机自主执行，组合移动使用 P1 和 P2。',
      features:[{id:'files',label:'我的作品',icon:'assets/home-icon-file.png'}],catalog:copy(catalog),startIcon:'assets/blocks/xiaobai-20261016/start.svg',artStyle:'fitted',
      examples:[{name:'数字与表情',color:'#edf5ff',items:[{id:'display-face',params:{face:1}},{id:'wait-time',params:{duration:1}},{id:'display-number',params:{value:12}},{id:'wait-time',params:{duration:2}}]},
        {name:'按钮切换图案',color:'#f3edff',items:[{id:'button-wait',params:{state:1}},{id:'display-face',params:{face:6}},{id:'button-wait',params:{state:0}},{id:'display-off'}]}],
      bluetooth:{create:options=>root.createKeleqiBluetooth(options),nativeProfile:'keleqi',timing:{firstScanMs:3000,defaultScanMs:10000},accepts:device=>Boolean(device.deviceId&&String(device.name||'').trim()==='KLQ2'),connectionHint:'打开科乐奇主机电源，连接蓝牙名称 KLQ2。'},
      execution:{kind:'stream',reportsLifecycle:true,completionMessage:'主控程序已结束。',validate,createRunner:(connection,options)=>new Runner(connection,options)}
    };
  }
  return{MAX_BYTES,MAX_BLOCKS,MAX_DEPTH,catalog,supported,validate,compile,patternToHex,Runner,createModel};
});
