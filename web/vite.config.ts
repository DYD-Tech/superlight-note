import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const entry = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  plugins: [{
    name: 'local-note-offline',
    apply: 'build',
    writeBundle({dir}, bundle) {
      if (!dir) throw new Error('Missing output directory');
      const files = ['app/index.html', 'note-editor/md-editor.min.js', 'note-logo.svg',
        ...Object.keys(bundle).filter(name => /^assets\/.*\.(js|css|woff2)$/.test(name))];
      const worker = readFileSync(entry('local-sw.js'), 'utf8');
      const hash = createHash('sha256').update(worker);
      for (const name of files) hash.update(name).update(readFileSync(join(dir, name)));
      const urls = files.map(name => name === 'app/index.html' ? '/app/' : '/' + name);
      writeFileSync(join(dir, 'app/local-sw.js'),
        'const version = "' + hash.digest('hex') + '", urls = ' + JSON.stringify(urls) + ';\n' + worker);
    },
  }],
  build: {
    rolldownOptions: {
      input: [entry('index.html'), entry('en/index.html'), entry('app/index.html'), entry('preview/index.html'), entry('sync/index.html'), entry('account/index.html')],
    },
  },
});
