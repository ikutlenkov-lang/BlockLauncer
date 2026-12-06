import { Capacitor, registerPlugin } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';

const native = Capacitor.isNativePlatform();
const UnifiedPush = registerPlugin('UnifiedPush');
const VAPID_PUBLIC_KEY = 'BFibE0K2sswG_jmXuijMjNmu91taRMKybs3d_CyqmmUZtr907uvfr786dnTqed3gygtkxyz22m1XQeSE5tOz0QE';
const CHANNEL_ID = 'block_messages';
let channelReady = false;
let nextId = 1000;

async function ensureChannel() {
  if (!native || channelReady) return;
  await LocalNotifications.createChannel({
    id: CHANNEL_ID,
    name: 'Сообщения BLOCK',
    description: 'Новые сообщения и звонки в BLOCK',
    importance: 5,
    visibility: 1,
    vibration: true,
    lights: true,
    lightColor: '#6DA7FF'
  });
  channelReady = true;
}

async function requestPermission() {
  if (!native) return 'unsupported';
  let status = await LocalNotifications.checkPermissions();
  if (status.display !== 'granted') {
    status = await LocalNotifications.requestPermissions();
  }
  if (status.display === 'granted') await ensureChannel();
  return status.display;
}

async function schedule(title, body, extra = {}) {
  if (!native) return false;
  const status = await LocalNotifications.checkPermissions();
  if (status.display !== 'granted') return false;
  await ensureChannel();
  nextId = (nextId % 2000000000) + 1;
  await LocalNotifications.schedule({
    notifications: [{
      id: nextId,
      title: String(title || 'BLOCK').slice(0, 90),
      body: String(body || '').slice(0, 220),
      channelId: CHANNEL_ID,
      schedule: { at: new Date(Date.now() + 500) },
      autoCancel: true,
      extra
    }]
  });
  return true;
}

async function registerPush() {
  if (!native) throw new Error('UnifiedPush доступен только в Android-приложении.');
  let registration = await UnifiedPush.getRegistration();
  if (!registration?.endpoint || !registration?.p256dh || !registration?.auth) {
    await UnifiedPush.register({ vapid: VAPID_PUBLIC_KEY });
    for (let attempt = 0; attempt < 30; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      registration = await UnifiedPush.getRegistration();
      if (registration?.endpoint && registration?.p256dh && registration?.auth) break;
    }
  }
  if (!registration?.endpoint || !registration?.p256dh || !registration?.auth) {
    throw new Error('Дистрибьютор не выдал push-подписку за 30 секунд. Проверь его подключение и повтори.');
  }
  return registration;
}

window.BlockNativeNotifications = {
  isNative: () => native,
  requestPermission,
  registerPush,
  showTestNotification: () => schedule('BLOCK', 'Системные уведомления Android работают.'),
  showMessageNotification: (title, body, extra) => schedule(title, body, extra)
};
