import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const entry = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  build: {
    rolldownOptions: {
      input: [entry('index.html'), entry('en/index.html'), entry('app/index.html'), entry('preview/index.html')],
    },
  },
});
