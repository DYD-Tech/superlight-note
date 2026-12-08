import type { Locale } from './i18n';
import type { VaultItem } from './vault';
import zh from './welcome.zh.md?raw';
import en from './welcome.en.md?raw';
import exampleZh from './backlink-example.zh.md?raw';
import exampleEn from './backlink-example.en.md?raw';

export interface WelcomePreview {
  welcome(locale: Locale): string;
  items(locale: Locale): VaultItem[];
  read(rel: string): string | undefined;
  edit(rel: string, text: string): void;
}

const fixtures = {
  zh: { home: '欢迎.md', folder: '示例', example: '笔记链接.md' },
  en: { home: 'Welcome.md', folder: 'Examples', example: 'Note links.md' },
} satisfies Record<Locale, { home: string; folder: string; example: string }>;
const texts = new Map([
  [fixtures.zh.home, zh],
  [fixtures.en.home, en],
  [`${fixtures.zh.folder}/${fixtures.zh.example}`, exampleZh],
  [`${fixtures.en.folder}/${fixtures.en.example}`, exampleEn],
]);

/** 两种语言的示例都能试写，草稿只留在当前页面。 */
export function createWelcomePreview(): WelcomePreview {
  const drafts = new Map<string, string>();
  return {
    welcome(locale) {
      return fixtures[locale].home;
    },
    items(locale) {
      const { home, folder, example } = fixtures[locale];
      return [
        { rel: home, name: home, isDir: false },
        { rel: folder, name: folder, isDir: true },
        { rel: `${folder}/${example}`, name: example, isDir: false },
      ];
    },
    read(rel) {
      return drafts.get(rel) ?? texts.get(rel);
    },
    edit(rel, text) {
      drafts.set(rel, text);
    },
  };
}
