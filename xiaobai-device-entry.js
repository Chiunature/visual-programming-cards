(() => {
  const model = CardModelSession.current;
  try {
    window.CardBluetooth = model.bluetooth.create({model});
  } catch (error) {
    console.error('小白蓝牙初始化失败', error);
    window.showExecutionNotice?.('小白蓝牙初始化失败，请重新打开 App。');
  }
})();
