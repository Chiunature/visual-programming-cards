// Browser preview intentionally never uses the legacy Spark upload protocol.
window.createModelBluetoothPreview = model => {
  const page=CardBluetoothPage.create(model,{className:'bt-browser-preview'}),$=s=>page.querySelector(s);
  $('#btReadySummary').textContent='网页预览';
  $('.bt-message').textContent='蓝牙连接、遥控和程序执行请在 Android APP 中验证。';
  $('.bt-empty strong').textContent='在手机上连接设备';
  $('.bt-empty > span:last-child').textContent='手机 APP 会在这里显示附近的主机';
  for(const selector of ['.bt-search','#btSystemSettings','#btAccess','#btLocationSettings'])$(selector).disabled=true;
  $('#btRadioState').textContent='请在手机 APP 中查看';$('#btPermissionState').textContent='请在手机 APP 中查看';
  const iosListeners=[]
  if (window.CardPlatform?.isIOS) {
    const ble = window.Capacitor.Plugins.SparkBle
      ?? window.Capacitor.registerPlugin('SparkBle');
  
    const button = $('.bt-search');
    const message = $('.bt-message');
    const list = $('.bt-list');
    const empty = $('.bt-empty');
    const rows = new Map();
    let activeScanId = null;
  
    $('#btReadySummary').textContent = 'iPad 蓝牙';
    $('.bt-scan-description').textContent = '显示附近有名称的设备';
    $('.bt-empty strong').textContent = '尚未扫描';
    $('.bt-empty > span:last-child').textContent = '打开小白电源后开始扫描';
    message.textContent = '点击「扫描设备」开始搜索';
    button.disabled = false;
  
    iosListeners.push(ble.addListener('scanResult', device => {
      if (device.scanId !== activeScanId || !device.name) return;
  
      let row = rows.get(device.deviceId);
      if (!row) {
        row = document.createElement('li');
        row.className = 'bt-device';
        row.innerHTML = '<div class="bt-device-info"><strong></strong><small></small></div>';
        rows.set(device.deviceId, row);
        list.append(row);
      }
  
      CardBluetoothPage.device(row, device, { name: device.name });
      empty.hidden = true;
      $('.bt-device-count').textContent = String(rows.size);
    }));
  
    iosListeners.push(ble.addListener('scanStopped', event => {
      if (event.scanId !== activeScanId) return;
  
      activeScanId = null;
      button.disabled = false;
      button.textContent = '重新扫描';
      message.textContent = event.reason === 'finished'
        ? `扫描结束，发现 ${rows.size} 台有名称的设备`
        : '扫描已中断，请检查蓝牙后重试';
      $('.bt-empty strong').textContent = '未发现有名称的设备';
    }));
  
    button.onclick = async () => {
      button.disabled = true;
      try {
        await Promise.all(iosListeners);
        const { permission } = await ble.requestAccess();
        $('#btPermissionState').textContent = permission;
        if (permission !== 'granted') {
          message.textContent = `蓝牙权限：${permission}`;
          button.disabled = false;
          return;
        }
  
        rows.clear();
        list.replaceChildren();
        empty.hidden = false;
        $('.bt-empty strong').textContent = '正在搜索…';
        $('.bt-device-count').textContent = '0';
        activeScanId = crypto.randomUUID();
        button.textContent = '扫描中…';
        message.textContent = '正在搜索附近设备';
        await ble.startScan({ scanId: activeScanId });
      } catch (error) {
        activeScanId = null;
        button.disabled = false;
        button.textContent = '重新扫描';
        $('.bt-empty strong').textContent = '扫描未开始';
        message.textContent = error.message;
      }
    };
  }
  document.body.append(page);
  const route=()=>{page.hidden=location.hash!=='#bluetooth';document.body.classList.toggle('bluetooth-open',!page.hidden);if(page.hidden)CardBluetoothPage.closePanels(page);};
  page.querySelector('button').onclick=()=>window.CardBluetoothBack();
  document.getElementById('bluetoothBtn').onclick=()=>window.CardOpenBluetooth('#editor');
  window.addEventListener('hashchange',route);window.addEventListener('card-bluetooth-route',route);route();
  return {ensureConnected:async()=>false,enterProgram:async()=>{},enterRemote:async()=>{},remoteConnection:()=>null,connected:false,
    async dispose(){await Promise.all(iosListeners.map(async listener => (await listener).remove()));page.remove();window.removeEventListener('hashchange',route);window.removeEventListener('card-bluetooth-route',route);document.body.classList.remove('bluetooth-open');}};
};
