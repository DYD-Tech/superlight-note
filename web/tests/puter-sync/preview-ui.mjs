export async function verify() {
  const el = (id) => document.getElementById(id);
  const wait = async (fn) => {
    for (let i = 0; i < 100; i++) {
      if (fn()) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw Error(document.body.innerText);
  };
  let cancelled = false, signed = false,
    slow = false;
  window.puter = {
    appID: 'app-8c6d7fc1-3451-45c0-ad35-09ca972a6dba',
    auth: {
      isSignedIn: () => signed,
      signIn: async () => {
        if (!cancelled) {
          cancelled = true;
          throw { error: 'auth_window_closed' };
        }
        signed = true;
      },
      getUser: async () => ({ username: 'test' }),
    },
    fs: {
      readdir: async ({ path }) => (path === 'notes' ? [{ name: 'test.md' }] : []),
      read: async () => {
        if (slow) await new Promise((r) => setTimeout(r, 200));
        return '<img src=x>正文';
      },
    },
  };
  await import('../../src/preview-page.ts');
  await wait(() => !el('connect').disabled);
  el('connect').click();
  await wait(() => /已取消登录|Sign-in cancelled/.test(el('status').textContent));
  el('connect').click();
  await wait(() => !el('scan').hidden && !el('connect').disabled);
  el('scan').click();
  await wait(() => document.querySelector('summary'));
  document.querySelector('summary').click();
  await wait(() => document.querySelector('pre')?.textContent === '<img src=x>正文');
  slow = true;
  el('scan').click();
  await new Promise((r) => setTimeout(r, 50));
  el('scan').click();
  await new Promise((r) => setTimeout(r, 300));
  if (el('results').childElementCount || el('connect').disabled) throw Error('late result');
  return ['cancel login', 'login', 'scan', 'plain text', 'cancel'];
}
