(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;else root.KeleqiFirmwareUI=api;
})(globalThis,function(){
  'use strict';
  let nextId=0;
  const phaseLabels={idle:'科乐奇主机固件',checking:'正在检查主机固件',ready:'科乐奇主机固件',
    reconnecting:'正在重新连接',recovery:'更新尚未确认',disconnected:'尚未连接科乐奇',success:'主机固件更新完成',error:'固件操作未完成',
    preparing:'正在准备更新',preflight:'正在核对更新条件',entering:'正在切换升级模式',boot:'正在读取引导状态',
    begin:'正在准备写入',transfer:'正在写入主机固件',writing:'正在写入主机固件',data:'正在写入主机固件',
    finish:'正在校验固件',verify:'正在校验固件',verifying:'正在校验固件',confirming:'正在确认主机启动',confirm:'正在确认主机启动',
    'host-begin':'正在准备写入','host-transfer':'正在写入主机固件','host-finish':'正在校验固件',
    'switching-boot':'正在切换升级模式','checking-boot':'正在核对引导状态',committing:'正在提交固件',
    starting:'正在启动新固件',completed:'固件写入完成','written-pending-start':'固件已写入，等待启动确认'};
  function version(value){
    if(typeof value==='string'&&value.trim())return value;
    if(Number.isInteger(value)&&value>=0&&value<=0xffffff)return `${value>>>16}.${value>>>8&255}.${value&255}`;
    return '未确认';
  }
  function create({service,onClose=()=>{}}={}){
    if(!service||typeof service.snapshot!=='function'||typeof service.subscribe!=='function')throw new Error('科乐奇固件服务不可用。');
    const id=++nextId,dialog=document.createElement('dialog');
    dialog.id=id===1?'keleqiFirmwareDialog':`keleqiFirmwareDialog-${id}`;
    dialog.className='keleqi-firmware-dialog';
    dialog.setAttribute('aria-labelledby',`${dialog.id}-title`);dialog.setAttribute('aria-describedby',`${dialog.id}-message`);
    dialog.innerHTML=`<header class="kfw-header"><div><h2 id="${dialog.id}-title" tabindex="-1">科乐奇主机固件</h2><p id="${dialog.id}-message" class="kfw-message" role="status" aria-live="polite"></p></div><button type="button" class="kfw-dismiss" aria-label="关闭科乐奇主机固件更新"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></header>
      <div class="kfw-body"><section class="kfw-version-panel" aria-label="主机固件版本"><dl class="kfw-versions"><div><dt>当前版本</dt><dd class="kfw-current"></dd></div><div><dt>目标版本</dt><dd class="kfw-target-version"></dd></div></dl><p class="kfw-target-reason"></p></section>
      <section class="kfw-unavailable" role="status" hidden><h3>暂无兼容发布包</h3><p>当前主机没有匹配的正式升级包，可稍后重新检查。</p></section>
      <section class="kfw-confirmation" aria-label="确认更新主机" hidden><p>确认更新科乐奇主机固件？请保持主机供电，并让手机停留前台。更新后不会自动运行作品。</p></section>
      <div class="kfw-progress-wrap" hidden><div class="kfw-progress-heading"><strong>主机 · 设备已确认</strong><output class="kfw-progress-text"></output></div><progress class="kfw-progress" value="0" max="1" aria-label="设备已确认固件进度"></progress><p class="kfw-progress-note"></p></div>
      <p class="kfw-attention" role="alert" hidden></p></div>
      <footer class="kfw-footer"><p class="kfw-operation-note" hidden></p><div class="kfw-actions"><button type="button" class="kfw-close">关闭</button><button type="button" class="kfw-check">重新检查</button><button type="button" class="kfw-retry kfw-primary" hidden>连接并恢复</button><button type="button" class="kfw-back" hidden>返回</button><button type="button" class="kfw-update kfw-primary">更新主机</button><button type="button" class="kfw-confirm kfw-primary" hidden>确认更新</button></div></footer>`;
    document.body.append(dialog);
    const $=selector=>dialog.querySelector(selector),events=new AbortController();
    let state=service.snapshot()||{},selected=false,selectedVersion=null,localError='',action=null,cancelling=false,closeAfterCancel=false,disposed=false,managedCloses=0;
    function snapshot(){return service.snapshot()||state;}
    function canUpgrade(s){return !s.busy&&s.canRetry!==true&&!['recovery','error','disconnected'].includes(s.phase)&&s.canUpgrade===true;}
    function safeToCancel(s){return Boolean(s.busy&&s.canCancel===true);}
    function close(reason='close'){
      if(!dialog.open)return;
      selected=false;managedCloses++;dialog.close();onClose({reason});
    }
    function render(next){
      if(disposed)return;
      if(next&&typeof next==='object')state=next;
      const busy=Boolean(state.busy),locked=busy&&!safeToCancel(state),pending=Boolean(action||cancelling),phase=String(state.phase||'idle');
      if(closeAfterCancel&&!busy){closeAfterCancel=false;cancelling=false;close('cancel');}
      if(selected&&(!canUpgrade(state)||selectedVersion!==state.targetVersion))selected=false;
      dialog.dataset.phase=phase;dialog.setAttribute('aria-busy',String(busy));
      $(`#${dialog.id}-title`).textContent=selected?'更新主机固件？':phaseLabels[phase]||(busy?'正在更新主机固件':'科乐奇主机固件');
      $(`#${dialog.id}-message`).textContent=cancelling?'正在取消，请等待当前操作结束。':state.message||'连接科乐奇，检查主机固件版本。';
      const noRelease=state.targetVersion===null||state.targetVersion===undefined||state.targetVersion==='';
      $('.kfw-current').textContent=version(state.currentVersion);
      $('.kfw-target-version').textContent=noRelease?'暂无发布包':version(state.targetVersion);
      $('.kfw-target-reason').textContent=state.reason||(busy?'读取中…':'待读取');
      $('.kfw-version-panel').dataset.state=canUpgrade(state)?'available':String(state.reason||'').includes('已是')?'current':'unavailable';
      $('.kfw-unavailable').hidden=!noRelease||busy||selected||['idle','disconnected'].includes(phase);
      $('.kfw-confirmation').hidden=!selected;
      const p=state.progress,hasProgress=busy&&p&&Number.isFinite(p.received)&&Number.isFinite(p.total)&&p.total>0&&p.received>=0&&p.received<=p.total;
      $('.kfw-progress-wrap').hidden=!hasProgress;
      if(hasProgress){
        const percent=Math.floor(p.received/p.total*100);
        $('.kfw-progress').max=p.total;$('.kfw-progress').value=p.received;
        $('.kfw-progress-text').textContent=`${percent}% · ${p.received} / ${p.total} 字节`;
        $('.kfw-progress-note').textContent=percent===100?'数据已确认，仍需等待启动与版本检查。':'进度按设备确认的数据量显示。';
      }
      $('.kfw-attention').hidden=!localError;$('.kfw-attention').textContent=localError;
      $('.kfw-operation-note').hidden=!busy;
      $('.kfw-operation-note').textContent=locked?(phase==='checking'?'正在读取主机，请等待检查完成。':'当前步骤不可中断，请保持主机供电并等待结果。'):'可以取消当前操作；取消后不会自动继续更新。';
      $('.kfw-dismiss').disabled=locked||cancelling;
      $('.kfw-dismiss').title=locked?'当前操作结束后可关闭':'关闭';
      const closeButton=$('.kfw-close');closeButton.hidden=selected||locked;closeButton.disabled=locked||cancelling;
      closeButton.textContent=cancelling?'正在取消…':busy?'取消操作':'关闭';
      $('.kfw-check').hidden=busy||selected||state.canRetry===true;
      $('.kfw-check').disabled=busy||pending;
      $('.kfw-check').classList.toggle('kfw-primary',noRelease||phase==='idle'||phase==='disconnected');
      $('.kfw-retry').hidden=selected||state.canRetry!==true;
      $('.kfw-retry').disabled=busy||pending;
      $('.kfw-retry').textContent=phase==='recovery'?'连接并恢复':'重试检查';
      $('.kfw-back').hidden=!selected;$('.kfw-back').disabled=pending;
      $('.kfw-update').hidden=selected||busy||state.canRetry===true;
      $('.kfw-update').disabled=pending||!canUpgrade(state);
      $('.kfw-confirm').hidden=!selected;$('.kfw-confirm').disabled=busy||pending;
    }
    async function invoke(method){
      if(disposed||action)return;
      localError='';const marker={method};action=marker;render(snapshot());
      try{if(typeof service[method]!=='function')throw new Error('当前操作不可用。');return await service[method]();}
      catch(error){localError=error?.message||'操作未完成，请重新检查。';}
      finally{if(action===marker)action=null;render(snapshot());}
    }
    function select(){
      const current=snapshot();if(disposed||action||cancelling||!canUpgrade(current))return;
      selected=true;selectedVersion=current.targetVersion;localError='';render(current);$('.kfw-body').scrollTop=0;$('.kfw-confirm').focus({preventScroll:true});
    }
    async function confirm(){
      const current=snapshot();
      if(!selected||disposed||current.busy||action||cancelling)return;
      if(!canUpgrade(current)||selectedVersion!==current.targetVersion){selected=false;localError='主机状态已变化，请重新检查。';render(current);return;}
      selected=false;await invoke('upgrade');
    }
    async function requestClose(){
      if(disposed||!dialog.open||cancelling)return;
      const current=snapshot();
      if(!current.busy){close();return;}
      if(!safeToCancel(current)){render(current);return;}
      cancelling=true;closeAfterCancel=true;localError='';render(current);
      try{await service.cancel();render(snapshot());}
      catch(error){cancelling=false;closeAfterCancel=false;localError=error?.message||'未能取消，请等待当前操作结束。';render(snapshot());}
    }
    $('.kfw-dismiss').addEventListener('click',()=>requestClose(),{signal:events.signal});
    $('.kfw-close').addEventListener('click',()=>requestClose(),{signal:events.signal});
    $('.kfw-check').addEventListener('click',()=>invoke('check'),{signal:events.signal});
    $('.kfw-retry').addEventListener('click',()=>invoke('retry'),{signal:events.signal});
    $('.kfw-update').addEventListener('click',select,{signal:events.signal});
    $('.kfw-confirm').addEventListener('click',()=>confirm(),{signal:events.signal});
    $('.kfw-back').addEventListener('click',()=>{selected=false;render(snapshot());},{signal:events.signal});
    dialog.addEventListener('cancel',event=>{event.preventDefault();requestClose();},{signal:events.signal});
    dialog.addEventListener('close',()=>{
      if(managedCloses){managedCloses--;return;}
      if(disposed)return;
      if(snapshot().busy){dialog.showModal();requestClose();}else{selected=false;onClose({reason:'close'});}
    },{signal:events.signal});
    const unsubscribe=service.subscribe(render);
    render(snapshot());
    return {
      open(){
        if(disposed)return false;
        selected=false;localError='';render(snapshot());
        if(!dialog.open){globalThis.closeParamEditor?.();dialog.showModal();}
        $(`#${dialog.id}-title`).focus({preventScroll:true});
        if(!state.busy&&!action&&!['error','recovery','success'].includes(state.phase))invoke('check');
        return true;
      },
      back(){if(!dialog.open)return false;requestClose();return true;},
      dispose(){if(disposed)return;close('dispose');disposed=true;events.abort();if(typeof unsubscribe==='function')unsubscribe();dialog.remove();}
    };
  }
  return {create};
});
