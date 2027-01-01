export async function verify(phase) {
  let delivery;
  if (phase==='digest' || phase==='rust-digest') {
    document.getElementById('preview').setAttribute('data-first-sync','');
    history.replaceState(null,'','?host=browser#11111111-1111-1111-1111-111111111111');
    window[phase==='digest'?'NoteDigest':'__slBridge']={postMessage:value=>{delivery=value}};
  }
  const first = phase === 'first-sync';
  if (first) document.getElementById('preview').setAttribute('data-first-sync','');
  const el = (id) => document.getElementById(id);
  const wait = async (fn) => {
    for (let i = 0; i < 100; i++) {
      if (fn()) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw Error(document.body.innerText);
  };
  let cancelled = false,
    signed = false,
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
      getUser: async () => ({ username: 'test',uuid:'fake-id' }),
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
  if (first) {
    const target = document.querySelector('label select');
    if (!document.querySelector('section').hidden) throw Error('expected off');
    target.value = 'puter';
    target.onchange();
  }
  await wait(() => !el('connect').disabled);
  if (phase==='digest' || phase==='rust-digest') {
    if (el('connect').hidden || !/请连接|Connect/.test(el('status').textContent) ||
        /比较|Comparing/.test(el('status').textContent)) throw Error('authorization state');
  }
  el('connect').click();
  await wait(() => /已取消连接|Connection cancelled/.test(el('status').textContent));
  el('connect').click();
  await wait(() => !el('scan').hidden && !el('connect').disabled);
  el('scan').click();
  if(phase==='digest'||phase==='rust-digest'){
    await wait(()=>delivery);
    const [kind,id,key,body]=delivery.split(':');
    const [name,rows]=JSON.parse(decodeURIComponent(body));
    if(kind!=='note-digest'||id!==location.hash.slice(1)||key.length!==64||name!=='test'||rows[0][1].length!==64||
       rows[0][0]!=='test.md'||decodeURIComponent(delivery).includes('正文')||delivery.includes('fake-id')) throw Error('bad manifest');
    return ['one-way digest','no raw account or body'];
  }
  await wait(() => document.querySelector('summary'));
  if (first) {
    if (el('migration') || !/云端|Cloud/.test(el('results').textContent)) throw Error('unexpected migration');
    slow = true;
    el('scan').click();
    targetOff();
    function targetOff() {
      const select = document.querySelector('label select');
      select.value = 'off';
      select.onchange();
    }
    await new Promise(r=>setTimeout(r,350));
    if (el('results').childElementCount || !el('scan').hidden) throw Error('stale result');
    return ['preview only','switch off','no late results'];
  }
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
