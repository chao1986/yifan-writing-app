export type UpdatePhase = 'disabled' | 'idle' | 'checking' | 'current' | 'available'
  | 'downloading' | 'ready' | 'installing' | 'installed' | 'error';

export type UpdateState = {
  phase: UpdatePhase;
  currentVersion: string;
  version?: string;
  notes?: string;
  downloaded: number;
  total?: number;
  lastChecked?: string;
  message?: string;
};

export type DownloadEvent =
  | { event: 'Started'; data: { contentLength?: number } }
  | { event: 'Progress'; data: { chunkLength: number } }
  | { event: 'Finished' };

export interface UpdateArtifact {
  version: string;
  body?: string;
  download: (onEvent: (event: DownloadEvent) => void, options: { timeout: number }) => Promise<void>;
  install: () => Promise<void>;
  close: () => Promise<void>;
}

export interface UpdateDriver {
  getVersion: () => Promise<string>;
  check: () => Promise<UpdateArtifact | null>;
  relaunch: () => Promise<void>;
}

function updateError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  if (/404|not found/i.test(text)) return '尚未发布可用的更新包，请稍后再试。';
  if (/signature|pubkey|public key|verify|verification/i.test(text)) {
    return '更新包签名校验失败，请联系发布者；本次更新未安装。';
  }
  return `更新失败：${text}`;
}

// A single controller survives page changes and deduplicates concurrent checks.
// Downloading never installs or restarts the app; installation is a separate action.
export class UpdateController {
  private state: UpdateState;
  private driver: UpdateDriver;
  private artifact: UpdateArtifact | null = null;
  private busy = false;
  private versionRequest: Promise<void> | null = null;
  private listeners = new Set<() => void>();

  constructor(version: string, driver: UpdateDriver, disabledReason?: string) {
    this.driver = driver;
    this.state = {
      phase: disabledReason ? 'disabled' : 'idle',
      currentVersion: version,
      downloaded: 0,
      message: disabledReason,
    };
  }

  getSnapshot = () => this.state;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private publish(patch: Partial<UpdateState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  initialize(): Promise<void> {
    if (this.state.phase === 'disabled') return Promise.resolve();
    if (!this.versionRequest) {
      this.versionRequest = this.driver.getVersion()
        .then((currentVersion) => { this.publish({ currentVersion }); })
        .catch(() => { /* Keep the packaged version if the native query fails. */ });
    }
    return this.versionRequest;
  }

  async check(autoDownload = true): Promise<void> {
    if (this.busy || ['disabled', 'ready', 'installed'].includes(this.state.phase)) return;
    this.busy = true;
    let download = false;
    this.publish({ phase: 'checking', message: undefined, downloaded: 0, total: undefined });
    try {
      if (this.artifact) await this.artifact.close();
      this.artifact = null;
      this.artifact = await this.driver.check();
      if (this.artifact) {
        this.publish({
          phase: 'available',
          version: this.artifact.version,
          notes: this.artifact.body,
          lastChecked: new Date().toISOString(),
        });
        download = autoDownload;
      } else {
        this.publish({ phase: 'current', version: undefined, notes: undefined, lastChecked: new Date().toISOString() });
      }
    } catch (error) {
      this.publish({ phase: 'error', version: undefined, notes: undefined, message: updateError(error) });
    } finally {
      this.busy = false;
    }
    if (download) await this.download();
  }

  async download(): Promise<void> {
    if (this.busy || !this.artifact || this.state.phase !== 'available') return;
    this.busy = true;
    this.publish({ phase: 'downloading', message: undefined, downloaded: 0, total: undefined });
    try {
      await this.artifact.download((event) => {
        if (event.event === 'Started') {
          this.publish({ total: event.data.contentLength || undefined });
        } else if (event.event === 'Progress') {
          this.publish({ downloaded: this.state.downloaded + event.data.chunkLength });
        }
      }, { timeout: 180_000 });
      this.publish({ phase: 'ready' });
    } catch (error) {
      this.publish({ phase: 'available', message: updateError(error) });
    } finally {
      this.busy = false;
    }
  }

  async install(): Promise<void> {
    if (this.busy || !this.artifact || this.state.phase !== 'ready') return;
    this.busy = true;
    this.publish({ phase: 'installing', message: undefined });
    try {
      await this.artifact.install();
      this.publish({ phase: 'installed' });
    } catch (error) {
      this.publish({ phase: 'ready', message: updateError(error) });
      return;
    } finally {
      this.busy = false;
    }
    await this.restart();
  }

  async restart(): Promise<void> {
    if (this.state.phase !== 'installed' || this.busy) return;
    this.busy = true;
    try {
      await this.driver.relaunch();
    } catch {
      this.publish({ message: '更新已安装，请退出应用后重新打开。' });
    } finally {
      this.busy = false;
    }
  }
}
