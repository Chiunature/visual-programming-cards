window.CardModelSession = DeviceModels.createFixedSession(CardModels.get('xiaobai'));
document.body.dataset.deviceModel = CardModelSession.current.id;
try {
  DeviceModels.migrate(localStorage);
} catch (error) {
  window.cardMigrationError = error.message;
}
