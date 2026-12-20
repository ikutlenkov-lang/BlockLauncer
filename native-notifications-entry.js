import { Capacitor, registerPlugin } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Geolocation } from '@capacitor/geolocation';

const native = Capacitor.isNativePlatform();
const Background = registerPlugin('BlockBackground');
const CHANNEL_ID = 'block_messages';
let channelReady = false;
let nextId = 1000;


async function getNativeCurrentPosition(options = {}) {
  if (!native) throw new Error('Нативная геолокация доступна только в Android-приложении.');
  let permission = await Geolocation.checkPermissions();
  const granted = value => value?.location === 'granted' || value?.coarseLocation === 'granted';
  if (!granted(permission)) permission = await Geolocation.requestPermissions();
  if (!granted(permission)) {
    const error = new Error('BLOCK не получил разрешение Android на местоположение. Разреши доступ в настройках приложения.');
    error.code = 'PERMISSION_DENIED';
    throw error;
  }
  return Geolocation.getCurrentPosition({
    enableHighAccuracy: options.enableHighAccuracy ?? false,
    timeout: options.timeout ?? 15000,
    maximumAge: options.maximumAge ?? 60000
  });
}

async function ensureChannel() {
  if (!native || channelReady) return;
  await LocalNotifications.createChannel({
    id: CHANNEL_ID, name: 'Сообщения BLOCK',
    description: 'Новые сообщения и звонки в BLOCK',
    importance: 5, visibility: 1, vibration: true, lights: true,
    lightColor: '#6DA7FF'
  });
  channelReady = true;
}
async function requestCameraPermission() {
  if (!native) return 'unsupported';
  try {
    const result = await Background.requestCameraPermission();
    return result?.granted === true ? 'granted' : 'denied';
  } catch (error) {
    console.warn('[BLOCK Android camera permission]', error);
    return 'denied';
  }
}

async function requestPermission() {
  if (!native) return 'unsupported';
  let status = await LocalNotifications.checkPermissions();
  if (status.display !== 'granted') status = await LocalNotifications.requestPermissions();
  if (status.display === 'granted') await ensureChannel();
  return status.display;
}
async function schedule(title, body, extra = {}) {
  if (!native) return false;
  const status = await LocalNotifications.checkPermissions();
  if (status.display !== 'granted') return false;
  await ensureChannel();
  nextId = (nextId % 2000000000) + 1;
  await LocalNotifications.schedule({ notifications: [{
    id: nextId, title: String(title || 'BLOCK').slice(0, 90),
    body: String(body || '').slice(0, 220), channelId: CHANNEL_ID,
    schedule: { at: new Date(Date.now() + 500) }, autoCancel: true, extra
  }] });
  return true;
}
window.BlockNativeNotifications = {
  isNative: () => native,
  requestPermission,
  requestCameraPermission,
  getCurrentPosition: getNativeCurrentPosition,
  startBackgroundMonitoring: session => Background.startMonitoring(session),
  stopBackgroundMonitoring: () => Background.stopMonitoring(),
  showTestNotification: () => schedule('BLOCK', 'Системные уведомления Android работают.'),
  showMessageNotification: (title, body, extra) => schedule(title, body, extra)
};
