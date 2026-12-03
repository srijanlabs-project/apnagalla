import { Capacitor, registerPlugin } from '@capacitor/core';
import { API_URL } from '../config';
import { api } from './api';
import { appLanguage } from './i18n';
import { kv } from './storage';

/**
 * R16 phone notices without Firebase. After sign-in the phone app gets a read-only device key and
 * hands it to Android's JobScheduler job (NoticeJob), which asks the server about every 15 minutes
 * for online orders, accepted quotes, stock on the way and plan ending. Signing out stops it.
 */
interface NoticesPlugin {
  status(): Promise<{ on: boolean }>;
  start(o: { key: string; base: string }): Promise<void>;
  stop(): Promise<void>;
  checkNow(): Promise<void>;
}
const Notices = registerPlugin<NoticesPlugin>('Notices');
const KEY = 'notices.key';

export async function startNotices(): Promise<void> {
  if (!Capacitor.isNativePlatform() || !/^https?:/.test(API_URL)) return;
  try {
    if ((await Notices.status()).on && (await kv.get<string>(KEY))) return;
    const { token } = await api.registerDevice(appLanguage());
    await kv.set(KEY, token);
    await Notices.start({ key: token, base: API_URL.replace(/\/$/, '') });
  } catch {
    // Offline or an older app shell without the plugin: try again at the next start.
  }
}

export async function stopNotices(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  const key = await kv.get<string>(KEY);
  await kv.remove(KEY);
  await Notices.stop().catch(() => undefined);
  if (key) await fetch(`${API_URL}/v1/devices/self`, { method: 'DELETE', headers: { 'x-device-key': key } }).catch(() => undefined);
}
