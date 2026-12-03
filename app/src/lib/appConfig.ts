import type { AppConfigDto } from '@invoice/shared';
import { useEffect, useState } from 'react';
import { api } from './api';
import { KEYS, kv } from './storage';

const EMPTY: AppConfigDto = { supportPhone: null, supportEmail: null, helpVideos: {} };

/** Support contacts and help videos: the last copy at once (offline), then a fresh one from the server. */
export function useAppConfig(): AppConfigDto {
  const [config, setConfig] = useState<AppConfigDto>(EMPTY);
  useEffect(() => {
    let live = true;
    void kv.get<AppConfigDto>(KEYS.appConfig).then((c) => live && c && setConfig(c));
    api
      .appConfig()
      .then((c) => {
        if (!live) return;
        setConfig(c);
        void kv.set(KEYS.appConfig, c);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  return config;
}

/** wa.me link to ApnaGalla support with a ready message. */
export function supportWhatsApp(phone: string, text: string): string {
  const digits = phone.replace(/\D/g, '');
  const n = digits.length === 10 ? `91${digits}` : digits;
  return `https://wa.me/${n}?text=${encodeURIComponent(text)}`;
}
