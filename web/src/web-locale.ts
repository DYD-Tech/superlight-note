import { setLocale, type Locale } from './i18n';

const STORAGE_KEY = 'superlight-note.lang';

export function initWebLocale(): void {
  const requested = new URLSearchParams(location.search).get('lang');
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(STORAGE_KEY);
  } catch {
    /* 存储不可用时用浏览器语言。 */
  }
  const browserLocale = (navigator.language || 'zh').toLowerCase().startsWith('zh') ? 'zh' : 'en';
  if (requested === 'zh' || requested === 'en') selectWebLocale(requested);
  else setLocale(stored === 'zh' || stored === 'en' ? stored : browserLocale);
}

export function selectWebLocale(next: Locale): void {
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    /* 存储不可用时仍切换当前页面。 */
  }
  setLocale(next);
}
