import type { Locale } from './i18n';
import zh from './welcome.zh.md?raw';
import en from './welcome.en.md?raw';

export interface WelcomePreview {
  welcome(locale: Locale): { rel: string; text: string };
  edit(rel: string, text: string): void;
}

/** 欢迎页可以试写；两种语言的改动只留在当前页面。 */
export function createWelcomePreview(): WelcomePreview {
  const drafts = new Map<string, string>();
  return {
    welcome(locale) {
      const rel = locale === 'zh' ? '欢迎.md' : 'Welcome.md';
      return { rel, text: drafts.get(rel) ?? (locale === 'zh' ? zh : en) };
    },
    edit(rel, text) {
      drafts.set(rel, text);
    },
  };
}
