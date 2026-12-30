import type { Puter } from './puter';
import { classify, type Row } from './puter-sync/preview';

type Text = (cn: string, en: string) => string;
type NativeExport = {
  postMessage: (data: ArrayBuffer) => void;
  onmessage: ((event: MessageEvent) => void) | null;
};
async function save(bytes: Uint8Array, name: string) {
  const host = (window as Window & { NoteBackupExport?: NativeExport }).NoteBackupExport;
  if (host) {
    await new Promise<void>((resolve, reject) => {
      host.onmessage = (e) => {
        host.onmessage = null;
        e.data === 'saved' ? resolve() : reject(Error(e.data === 'cancelled' ? 'cancelled' : 'export'));
      };
      host.postMessage(bytes.slice().buffer);
    });
    return;
  }
  const link = document.createElement('a');
  link.download = name;
  link.href = URL.createObjectURL(new Blob([bytes.slice()], { type: 'application/zip' }));
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

export function offerImport(
  container: HTMLElement,
  rows: Row[],
  sdk: Puter,
  owner: string,
  vault: string,
  files: File[],
  t: Text,
  lock: (value: boolean) => void,
) {
  const states = classify(rows);
  if (!rows.some((r) => r.source !== 'version') || window.top !== window.self) return () => {};
  const panel = document.createElement('section');
  panel.id = 'migration';
  container.querySelector('p:nth-child(2)')!.after(panel);
  function element<K extends keyof HTMLElementTagNameMap>(kind: K, text = '', parent: HTMLElement = panel) {
    const el = document.createElement(kind);
    el.textContent = text;
    parent.append(el);
    return el;
  }
  if (states.some((s) => !['add', 'reuse', 'existing', 'folder'].includes(s))) {
    element('p', t('请先处理需要核对的项目，再重新预览。', 'Resolve the flagged items and preview again.'));
    return () => {};
  }
  if (!states.includes('add')) {
    element('p', t('没有需要新增的笔记。', 'No new notes to import.'));
    return () => {};
  }
  const heading = element('strong', t('迁移到 Puter', 'Import to Puter'));
  element(
    'p',
    t(
      '原文件和同步设置保持不变。若曾中断，请选择相同的文件和目标库，重新预览后继续。',
      'Original files and sync settings stay unchanged. To resume, preview the same files and destination.',
    ),
  );
  const prepare = element('button', t('准备迁移', 'Prepare import'));
  prepare.id = 'prepare';
  const info = element('p');
  info.setAttribute('role', 'status');
  const tools = element('div');
  tools.className = 'steps';
  let current: AbortController | undefined;
  const cleanup = () => {
    current?.abort();
    lock(false);
  };
  prepare.onclick = async () => {
    prepare.disabled = true;
    try {
      const { migration } = await import('./puter-sync/transfer');
      const task = await migration(sdk, owner, vault, files, rows);
      const previous = await task.status();
      if (!panel.isConnected) return;
      prepare.remove();
      const summary = element('p', '', tools);
      const target = vault || t('新版本库', 'New library');
      summary.textContent =
        t('Puter 账户：', 'Puter account: ') +
        document.getElementById('account')!.textContent +
        (files.length ? t(' · 已选本地文件 ', ' · Local selection ') + files.length : '') +
        ' · ' +
        t('目标：', 'Destination: ') +
        target +
        ' · ' +
        t('新增 ', 'New ') +
        (task.count - task.reused) +
        ' · ' +
        t('复用 ', 'Reuse ') +
        task.reused +
        ' · ' +
        t('批次 ', 'Batch ') +
        task.id.slice(0, 12);
      const actions = element('div', '', tools);
      actions.className = 'actions';
      const download = element('button', t('导出 ZIP 备份', 'Save ZIP backup'), actions);
      download.id = 'export';
      const verify = element('button', t('选择备份并核验', 'Verify saved ZIP'), actions);
      const file = element('input', '', actions);
      file.type = 'file';
      file.hidden = true;
      file.accept = '.zip,application/zip';
      file.id = 'backup';
      const policy = element(
        'p',
        t(
          '备份包含明文 Markdown 和清单，请妥善保管。选择保存好的 ZIP 核验后才能写入。',
          'Keep this unencrypted archive safe. Select the saved ZIP to verify it before writing.',
        ),
        tools,
      );
      const consent = element('label', '', tools);
      const agree = element('input', '', consent);
      agree.type = 'checkbox';
      agree.id = 'agree';
      consent.append(
        t(
          '我已保存并暂停其他设备上的编辑，同意将以上笔记写入当前 Puter 账户。',
          'I saved my work and paused editing on other devices. Import these notes to the current Puter account.',
        ),
      );
      consent.hidden = true;
      const progress = element('progress', '', tools);
      progress.hidden = true;
      progress.max = task.count * 2 + 1;
      const report = element('p', '', tools);
      report.setAttribute('role', 'status');
      const enter = element('button', '', tools);
      enter.id = 'commit';
      const stop = element('button', t('取消迁移', 'Cancel import'), tools);
      stop.hidden = true;
      stop.id = 'stop';
      let audit = previous?.phase === 'committed',
        ready = false,
        resuming = !!previous;
      function refresh() {
        enter.hidden = !audit && !ready;
        enter.disabled = !audit && (!ready || !agree.checked);
        enter.textContent = audit
          ? t('重新核验', 'Verify again')
          : resuming
            ? t('继续迁移', 'Resume import')
            : t('确认迁移', 'Confirm import');
        consent.hidden = audit || !ready;
        verify.hidden = audit;
        policy.hidden = audit;
      }
      refresh();
      if (previous)
        info.textContent =
          previous.phase === 'committed'
            ? previous.pause
              ? t('上次复核未通过，请重新核验。', 'Last verification failed. Please check again.')
              : t('此批次已完成，可重新核验。', 'This batch was completed. You can verify it again.')
            : t('上次已核验 ', 'Previously verified ') + previous.verified + ' / ' + task.count;
      download.onclick = async () => {
        if (current) return;
        download.disabled = true;
        try {
          const bytes = await task.zip();
          if (!panel.isConnected || current) return;
          await save(bytes, task.filename);
          info.textContent = t(
            '请确认备份已保存在设备上。',
            'Check that the backup was saved on your device.',
          );
        } catch (e) {
          info.textContent =
            (e as Error).message === 'cancelled'
              ? t('已取消保存。', 'Save cancelled.')
              : t('备份导出失败，请检查设备空间。', 'Could not save the backup. Check device storage.');
        } finally {
          download.disabled = false;
        }
      };
      verify.onclick = () => file.click();
      file.onchange = async () => {
        const picked = file.files?.[0];
        file.value = '';
        if (!picked) return;
        ready = false;
        agree.checked = false;
        refresh();
        verify.disabled = true;
        try {
          await task.checkBackup(picked);
          ready = true;
          info.textContent = t('备份与本次清单一致。', 'Backup verified.');
        } catch {
          info.textContent = t('备份与本次清单不符，请重新导出。', 'Backup mismatch. Export a new copy.');
        } finally {
          verify.disabled = false;
          refresh();
        }
      };
      stop.onclick = () => {
        stop.disabled = true;
        current?.abort();
        report.textContent = t('正在停止，等待当前请求结束…', 'Stopping after the current request…');
      };
      enter.onclick = async () => {
        if (current || enter.disabled) return;
        const control = new AbortController();
        current = control;
        lock(true);
        actions.hidden = true;
        consent.hidden = true;
        enter.hidden = true;
        stop.hidden = false;
        stop.disabled = false;
        stop.textContent = audit ? t('取消核验', 'Cancel verification') : t('取消迁移', 'Cancel import');
        heading.textContent = audit ? t('重新核验', 'Verifying import') : t('正在迁移', 'Importing');
        progress.hidden = false;
        progress.removeAttribute('value');
        info.textContent = '';
        report.textContent = t(
          '正在复查账户、来源与目标…',
          'Checking the account, source and destination…',
        );
        try {
          const result = await task.run(
            control.signal,
            (phase, n, total) => {
              if (control.signal.aborted) return;
              progress.value = phase === 'checking' ? total + n : phase === 'finalizing' ? total * 2 : n;
              report.textContent =
                phase === 'finalizing'
                  ? t('正在核对清单和完成记录…', 'Checking the manifest and completion record…')
                  : (phase === 'checking' ? t('核验正文 ', 'Verifying ') : t('迁移笔记 ', 'Importing ')) +
                    n +
                    ' / ' +
                    total;
            },
            audit,
          );
          if (result.pause) throw Error('paused');
          audit = true;
          progress.value = progress.max;
          heading.textContent = t('迁移批次核验通过', 'Import verified');
          report.textContent =
            t('已核验 ', 'Verified ') +
            result.verified +
            ' / ' +
            task.count +
            t('。原笔记仍保留，未切换同步方式。', ' notes. Originals retained. Sync settings unchanged.');
        } catch (e) {
          heading.textContent = control.signal.aborted
            ? t('已停止', 'Stopped')
            : t('尚未通过核验', 'Verification incomplete');
          progress.hidden = true;
          const state = await task.status().catch(() => undefined);
          const pause = state?.pause;
          const reason = pause?.reason;
          const message = control.signal.aborted
            ? t('已停止。再次继续时会核对云端进度。', 'Stopped. Resume to check saved progress.')
            : reason === 'replan' || (e as Error).message === 'review'
              ? t('来源或目标已变化，请重新预览。', 'Source or destination changed. Preview again.')
              : reason === 'auth' || (e as Error).message === 'identity'
                ? t('账户已变化或授权失效，请重新连接原账户。', 'Reconnect the original account.')
                : reason === 'storage' || reason === 'credit'
                  ? t('云端空间或额度不足。', 'Insufficient cloud storage or credits.')
                  : reason === 'integrity'
                    ? t('数据核验失败，已停止。请保留备份。', 'Verification failed. Keep your backup.')
                    : pause?.until
                      ? t('请在以下时间后重试 ', 'Retry after ') +
                        new Date(pause.until).toLocaleTimeString()
                      : t(
                          '操作未完成，请检查网络和本地存储后重试。',
                          'Not completed. Check your connection and device storage.',
                        );
          report.textContent = message;
          agree.checked = false;
          resuming = true;
        } finally {
          current = undefined;
          if (panel.isConnected) {
            lock(false);
            actions.hidden = false;
            stop.hidden = true;
            refresh();
          }
        }
      };
      agree.onchange = refresh;
    } catch {
      prepare.disabled = false;
      info.textContent = t(
        '无法准备迁移，请检查文件路径和设备存储。',
        'Cannot prepare import. Check file paths and local storage.',
      );
    }
  };
  return cleanup;
}
