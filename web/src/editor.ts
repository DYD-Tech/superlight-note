export interface EditorOptions {
  doc?: string;
  kind?: 'markdown' | 'plain';
  onChange?(text: string): void;
}

export interface EditorHandle {
  getDoc(): string;
  setDoc(text: string): void;
  focus(): void;
  destroy(): void;
  view?: { requestMeasure(): void };
}

export interface EditorBundle {
  createEditor(parent: HTMLElement, options: EditorOptions): EditorHandle;
  renderMarkdown(src: string): string;
}

declare global {
  interface Window {
    SuperlightNote?: EditorBundle;
  }
}

let bundlePromise: Promise<EditorBundle> | null = null;

export function loadEditorBundle(): Promise<EditorBundle> {
  if (window.SuperlightNote) return Promise.resolve(window.SuperlightNote);
  if (!bundlePromise) {
    bundlePromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/note-editor/note-editor.min.js';
      script.async = true;
      script.onload = () => {
        if (window.SuperlightNote) resolve(window.SuperlightNote);
        else reject(new Error('编辑器脚本已加载，但没有找到 SuperlightNote 全局对象'));
      };
      script.onerror = () => reject(new Error('编辑器脚本加载失败'));
      document.head.appendChild(script);
    });
  }
  return bundlePromise;
}
