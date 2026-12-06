import './style.css';

type PuterUser = { username?: string; name?: string; email?: string };
type PuterFSItem = { path?: string; size?: number; modified?: string; created?: string };
type PuterApp = { uid?: string; name?: string; index_url?: string };

interface Puter {
  appID?: string;
  appDataPath?: string;
  auth: {
    isSignedIn(): boolean;
    signIn(): Promise<unknown>;
    signOut(): void;
    getUser(): Promise<PuterUser>;
    getDetailedAppUsage(appId: string): Promise<unknown>;
  };
  apps: { get(url: string): Promise<PuterApp> };
  fs: {
    write(path: string, data: string): Promise<PuterFSItem>;
    read(path: string): Promise<Blob | string>;
    stat(path: string): Promise<PuterFSItem>;
  };
}

declare global {
  interface Window {
    puter?: Puter;
  }
}

const APPID_KEY = 'superlight-note.s0.appID';

const byId = <T extends HTMLElement>(id: string): T => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`missing #${id}`);
  return element as T;
};

const gate = byId('gate');
const panel = byId('panel');
const boot = byId('boot');
const gateStatus = byId('gate-status');
const signInButton = byId<HTMLButtonElement>('sign-in');
const signOutButton = byId<HTMLButtonElement>('sign-out');
const probeButton = byId<HTMLButtonElement>('probe');
const probeResult = byId<HTMLPreElement>('probe-result');
const usageButton = byId<HTMLButtonElement>('usage');
const usageResult = byId<HTMLPreElement>('usage-result');
const appidNote = byId('appid-note');

function setStatus(element: HTMLElement, text: string, kind: '' | 'error' | 'ok' = ''): void {
  element.textContent = text;
  element.dataset.kind = kind;
}

type FailedItem = {
  stage?: string;
  path?: string;
  code?: string;
  status?: number;
  message?: string;
};

function describeFsError(error: unknown): string {
  const base = errorText(error);
  if (error && typeof error === 'object') {
    const failed = (error as { failedItems?: FailedItem[] }).failedItems;
    if (Array.isArray(failed) && failed.length > 0) {
      const lines = failed.slice(0, 3).map((item) => {
        const details = [
          item.stage,
          item.code,
          item.status != null ? String(item.status) : '',
          item.message,
        ].filter((part): part is string => typeof part === 'string' && part.length > 0);
        return `- ${item.path ?? '?'}: ${details.join(' / ')}`;
      });
      return `${base}\n${lines.join('\n')}`;
    }
  }
  return base;
}

function watchCspViolations(): () => string[] {
  const blocked: string[] = [];
  const handler = (event: SecurityPolicyViolationEvent): void => {
    blocked.push(`${event.violatedDirective} → ${event.blockedURI || '(inline)'}`);
  };
  document.addEventListener('securitypolicyviolation', handler);
  return () => {
    document.removeEventListener('securitypolicyviolation', handler);
    return blocked;
  };
}

function errorText(error: unknown): string {
  if (error && typeof error === 'object') {
    const value = error as { message?: string; msg?: string; error?: string; code?: string };
    return value.message || value.msg || value.error || value.code || JSON.stringify(error);
  }
  return String(error);
}

function loadPuter(): Promise<Puter> {
  if (window.puter?.auth) return Promise.resolve(window.puter);
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://js.puter.com/v2/';
    script.async = true;
    script.onload = () => {
      if (window.puter?.auth) resolve(window.puter);
      else reject(new Error('Puter SDK 已加载，但没有找到 puter.auth'));
    };
    script.onerror = () => reject(new Error('Puter SDK 加载失败，请检查网络'));
    document.head.appendChild(script);
  });
}

async function getUserLabel(puter: Puter): Promise<string> {
  try {
    const user = await puter.auth.getUser();
    return user.username || user.name || user.email || '已登录';
  } catch {
    return '已登录';
  }
}

function renderAppIDNote(appID: string): void {
  const previous = localStorage.getItem(APPID_KEY);
  if (!appID) {
    appidNote.hidden = true;
    return;
  }
  appidNote.hidden = false;
  if (!previous) {
    localStorage.setItem(APPID_KEY, appID);
    setStatus(appidNote, '首次记录这个 app id。刷新页面后应保持不变。');
  } else if (previous === appID) {
    setStatus(appidNote, '与上次记录一致。', 'ok');
  } else {
    setStatus(appidNote, `与上次记录不一致：上次是 ${previous}`, 'error');
  }
}

async function refresh(puter: Puter): Promise<void> {
  const origin = location.origin;
  const appID = puter.appID ?? '';

  byId('f-origin').textContent = origin;
  byId('f-appid').textContent = appID || '（未提供）';
  byId('f-datapath').textContent = puter.appDataPath || '（未提供）';
  byId('account').textContent = await getUserLabel(puter);

  try {
    const app = await puter.apps.get(origin);
    byId('f-uid').textContent = app.uid ?? '（未提供）';
    byId('f-name').textContent = app.name ?? '（未提供）';
    byId('f-index').textContent = app.index_url ?? '（未提供）';
  } catch (error) {
    byId('f-uid').textContent = '查询失败';
    byId('f-name').textContent = errorText(error);
    byId('f-index').textContent = '';
  }

  renderAppIDNote(appID);
}

async function showPanel(puter: Puter): Promise<void> {
  gate.hidden = true;
  panel.hidden = false;
  probeResult.hidden = true;
  await refresh(puter);
}

async function signIn(puter: Puter): Promise<void> {
  signInButton.disabled = true;
  setStatus(gateStatus, '正在打开登录窗口…');
  try {
    await puter.auth.signIn();
    if (!puter.auth.isSignedIn()) {
      setStatus(gateStatus, '登录未完成，请再试一次。', 'error');
      return;
    }
    setStatus(gateStatus, '');
    await showPanel(puter);
  } catch (error) {
    setStatus(gateStatus, errorText(error), 'error');
  } finally {
    signInButton.disabled = false;
  }
}

async function runProbe(puter: Puter): Promise<void> {
  probeButton.disabled = true;
  probeResult.hidden = false;
  probeResult.textContent = '写入中…';

  const path = 's0-probe.txt';
  const body = `Superlight Note S0\n${new Date().toISOString()}\n`;
  const stopWatching = watchCspViolations();
  let message = '';
  let failed = false;

  try {
    const written = await puter.fs.write(path, body);
    const data = await puter.fs.read(path);
    const readBack = typeof data === 'string' ? data : await data.text();
    const stat = await puter.fs.stat(path);
    message = [
      `写入路径：${written.path ?? path}`,
      `读回一致：${readBack === body ? '是' : '否'}`,
      `文件大小：${stat.size ?? '未知'} 字节`,
      `修改时间：${stat.modified ?? stat.created ?? '未知'}`,
    ].join('\n');
  } catch (error) {
    failed = true;
    message = `失败：${describeFsError(error)}`;
  } finally {
    const blocked = stopWatching();
    if (failed && blocked.length > 0) {
      message += `\n被 CSP 拦截：\n${blocked.join('\n')}`;
    }
    probeResult.textContent = message;
    probeButton.disabled = false;
  }
}

async function runUsage(puter: Puter): Promise<void> {
  usageButton.disabled = true;
  usageResult.hidden = false;
  usageResult.textContent = '查询中…';

  try {
    const appID = puter.appID ?? '';
    if (!appID) throw new Error('页面没有拿到 puter.appID');
    const usage = await puter.auth.getDetailedAppUsage(appID);
    usageResult.textContent = JSON.stringify(usage, null, 2);
  } catch (error) {
    usageResult.textContent = `失败：${errorText(error)}`;
  } finally {
    usageButton.disabled = false;
  }
}

async function start(): Promise<void> {
  try {
    const puter = await loadPuter();
    boot.hidden = true;

    signInButton.addEventListener('click', () => void signIn(puter));
    signOutButton.addEventListener('click', () => {
      puter.auth.signOut();
      location.reload();
    });
    probeButton.addEventListener('click', () => void runProbe(puter));
    usageButton.addEventListener('click', () => void runUsage(puter));

    if (puter.auth.isSignedIn()) await showPanel(puter);
    else gate.hidden = false;
  } catch (error) {
    setStatus(boot, errorText(error), 'error');
  }
}

void start();
