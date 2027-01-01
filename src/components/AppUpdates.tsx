import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { isTauri } from '@tauri-apps/api/core';
import { relaunch } from '@tauri-apps/plugin-process';
import { check } from '@tauri-apps/plugin-updater';
import { Download, LoaderCircle, RefreshCw, X } from 'lucide-react';
import appPackage from '../../package.json';
import { UpdateController, type UpdateState } from '../lib/appUpdates';
import './AppUpdates.css';

const disabledReason = !isTauri() ? '浏览器预览不支持应用更新。'
  : import.meta.env.DEV ? '开发模式不检查更新；安装版会自动检查。' : undefined;
const updates = new UpdateController(appPackage.version, {
  getVersion,
  check: () => check({ timeout: 20_000 }),
  relaunch,
}, disabledReason);

type UpdateContextValue = {
  state: UpdateState;
  automatic: boolean;
  setAutomatic: (enabled: boolean) => void;
  requestInstall: () => void;
  confirming: boolean;
  cancelInstall: () => void;
};

const UpdateContext = createContext<UpdateContextValue | null>(null);

function useUpdates() {
  const context = useContext(UpdateContext);
  if (!context) throw new Error('软件更新组件必须放在 AppUpdateProvider 中。');
  return context;
}

export function AppUpdateProvider({ children }: { children: ReactNode }) {
  const state = useSyncExternalStore(updates.subscribe, updates.getSnapshot);
  const [automatic, setAutomaticState] = useState(() => window.localStorage.getItem('yifan-auto-update') !== 'false');
  const [confirming, setConfirming] = useState(false);

  useEffect(() => { void updates.initialize(); }, []);

  useEffect(() => {
    if (!automatic || disabledReason) return;
    let cancelled = false;
    const checkNow = async () => {
      await updates.initialize();
      if (!cancelled) await updates.check();
    };
    void checkNow();
    const interval = window.setInterval(() => void checkNow(), 4 * 60 * 60 * 1000);
    return () => { cancelled = true; window.clearInterval(interval); };
  }, [automatic]);

  const setAutomatic = (enabled: boolean) => {
    setAutomaticState(enabled);
    window.localStorage.setItem('yifan-auto-update', String(enabled));
  };

  return (
    <UpdateContext.Provider value={{
      state, automatic, setAutomatic, confirming,
      requestInstall: () => setConfirming(true),
      cancelInstall: () => setConfirming(false),
    }}>
      {children}
    </UpdateContext.Provider>
  );
}

function statusText(state: UpdateState) {
  if (state.message) return state.message;
  switch (state.phase) {
    case 'checking': return '正在检查更新…';
    case 'current': return '已是最新版本';
    case 'available': return `发现新版本 v${state.version}`;
    case 'downloading': return `正在下载 v${state.version}…`;
    case 'ready': return `v${state.version} 已下载，保存作文后即可更新。`;
    case 'installing': return '正在安装更新，请勿关闭应用…';
    case 'installed': return '更新已安装，重启后生效。';
    default: return '启动时自动检查，发现新版后后台下载。';
  }
}

function UpdateProgress({ state }: { state: UpdateState }) {
  if (state.phase !== 'downloading') return null;
  const percentage = state.total ? Math.min(100, Math.round(state.downloaded / state.total * 100)) : undefined;
  return (
    <div className="app-update-progress">
      <progress aria-label="更新下载进度" max={100} value={percentage} />
      <span>{percentage === undefined ? `${(state.downloaded / 1024 / 1024).toFixed(1)} MB` : `${percentage}%`}</span>
    </div>
  );
}

function UpdateAction() {
  const { state, requestInstall } = useUpdates();
  if (state.phase === 'ready') return <button type="button" className="button primary" onClick={requestInstall}><RefreshCw /> 更新并重启</button>;
  if (state.phase === 'installed') return <button type="button" className="button primary" onClick={() => void updates.restart()}><RefreshCw /> 重启应用</button>;
  if (state.phase === 'available') return <button type="button" className="button primary" onClick={() => void updates.download()}><Download />{state.message ? '重新下载' : '下载更新'}</button>;
  return null;
}

export function AppUpdateSettings() {
  const { state, automatic, setAutomatic } = useUpdates();
  const busy = ['checking', 'downloading', 'installing'].includes(state.phase);
  return (
    <section className="settings-panel panel app-update-settings" aria-label="软件更新">
      <div className="section-title"><strong>软件更新</strong><span>当前版本 v{state.currentVersion}</span></div>
      <label className="app-update-automatic">
        <input type="checkbox" checked={automatic} disabled={state.phase === 'disabled'} onChange={(event) => setAutomatic(event.target.checked)} />
        <span>自动检查并下载更新</span>
      </label>
      <p className="app-update-status" role="status">{statusText(state)}</p>
      <UpdateProgress state={state} />
      {state.notes ? <details className="app-update-notes"><summary>查看更新内容</summary><pre>{state.notes}</pre></details> : null}
      <div className="app-update-actions">
        <button type="button" className="button secondary" disabled={busy || ['disabled', 'ready', 'installed'].includes(state.phase)} onClick={() => void updates.check()}>
          {state.phase === 'checking' ? <LoaderCircle className="spin" /> : <RefreshCw />} 检查更新
        </button>
        <UpdateAction />
      </div>
    </section>
  );
}

export function AppUpdateNotice() {
  const { state, requestInstall, confirming, cancelInstall } = useUpdates();
  const [dismissed, setDismissed] = useState<string>();
  const noticeKey = `${state.version}:${state.phase}`;
  const showNotice = state.version && ['available', 'downloading', 'ready', 'installed'].includes(state.phase) && dismissed !== noticeKey;
  return (
    <>
      {showNotice ? (
        <aside className="app-update-notice panel" aria-label="应用更新通知">
          <div className="app-update-notice-heading"><strong>一凡文库有更新</strong><button type="button" aria-label="稍后处理更新" onClick={() => setDismissed(noticeKey)}><X /></button></div>
          <p role="status">{statusText(state)}</p>
          <UpdateProgress state={state} />
          {state.phase === 'ready' ? <button type="button" className="button primary" onClick={requestInstall}><RefreshCw /> 更新并重启</button> : <UpdateAction />}
        </aside>
      ) : null}
      {confirming ? (
        <div className="confirm-backdrop">
          <section className="confirm-dialog panel" role="dialog" aria-modal="true" aria-labelledby="update-confirm-title">
            <strong id="update-confirm-title">更新到 v{state.version}</strong>
            <p>更新将关闭当前窗口并重启应用。请先保存正在编辑的作文。</p>
            <div className="confirm-actions">
              <button type="button" className="button secondary" onClick={cancelInstall}>稍后更新</button>
              <button type="button" className="button primary" onClick={() => { cancelInstall(); void updates.install(); }}>已保存，更新并重启</button>
            </div>
          </section>
        </div>
      ) : null}
    </>
  );
}
