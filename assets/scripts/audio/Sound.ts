import { AudioClip, AudioSource, Node, resources } from 'cc';

export type SoundName =
  | 'shoot' | 'boom' | 'zap' | 'kill' | 'pickup' | 'heal' | 'levelup'
  | 'hurt' | 'block' | 'click' | 'win' | 'lose' | 'revive' | 'down';

const SFX_NAMES: SoundName[] = [
  'shoot', 'boom', 'zap', 'kill', 'pickup', 'heal', 'levelup',
  'hurt', 'block', 'click', 'win', 'lose', 'revive', 'down',
];

// 高频音效的最小播放间隔（秒），防止满屏弹幕时糊成一片
const MIN_GAP: Partial<Record<SoundName, number>> = {
  shoot: 0.085,
  kill: 0.055,
  pickup: 0.05,
  zap: 0.08,
  boom: 0.07,
};

const BASE_VOLUME: Partial<Record<SoundName, number>> = {
  shoot: 0.28,
  pickup: 0.5,
  kill: 0.45,
  zap: 0.45,
  boom: 0.65,
  bgm: 0.32,
} as Partial<Record<SoundName, number>>;

export class SoundManager {
  private clips: Partial<Record<string, AudioClip>> = {};
  private sfx: AudioSource | null = null;
  private bgm: AudioSource | null = null;
  private lastAt: Record<string, number> = {};
  private clock = 0;
  private muted = false;
  private bgmWanted = false;
  private unlocked = false;
  private loadedCount = 0;
  private failedCount = 0;

  init(parent: Node, muted: boolean): void {
    this.muted = muted;
    const node = new Node('audio');
    node.layer = parent.layer;
    parent.addChild(node);

    this.sfx = node.addComponent(AudioSource);
    this.sfx.playOnAwake = false;
    this.bgm = node.addComponent(AudioSource);
    this.bgm.playOnAwake = false;
    this.bgm.loop = true;
    this.bgm.volume = 0.32;

    const all: string[] = [...SFX_NAMES, 'bgm'];
    for (const name of all) {
      resources.load('audio/' + name, AudioClip, (err, clip) => {
        if (!err && clip) {
          this.clips[name] = clip;
          this.loadedCount++;
          if (name === 'bgm') this.startBgm();
        } else {
          this.failedCount++;
        }
      });
    }
  }

  update(dt: number): void {
    this.clock += dt;
    // 浏览器/小游戏在首次触摸前会拦截音频，解锁后自动把 BGM 补播起来
    if (this.bgmWanted && !this.muted && this.unlocked && this.bgm && !this.bgm.playing && this.clips.bgm) {
      this.startBgm();
    }
  }

  unlock(): void {
    this.unlocked = true;
    if (this.bgmWanted && !this.muted) this.startBgm();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      try {
        this.bgm?.stop();
      } catch {
        // ignore
      }
    } else if (this.bgmWanted) {
      this.startBgm();
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  play(name: SoundName, volumeScale?: number): void {
    if (this.muted || !this.sfx) return;
    const clip = this.clips[name];
    if (!clip) return;
    const now = this.clock;
    const gap = MIN_GAP[name] ?? 0.02;
    if (this.lastAt[name] !== undefined && now - this.lastAt[name] < gap) return;
    this.lastAt[name] = now;
    const vol = volumeScale !== undefined ? volumeScale : (BASE_VOLUME[name] ?? 0.8);
    try {
      this.sfx.playOneShot(clip, Math.max(0, Math.min(1, vol)));
    } catch {
      // 音频设备异常不影响游戏逻辑
    }
  }

  setBgmWanted(wanted: boolean): void {
    this.bgmWanted = wanted;
    if (!wanted) {
      try {
        this.bgm?.stop();
      } catch {
        // ignore
      }
    } else if (!this.muted) {
      this.startBgm();
    }
  }

  onHide(): void {
    try {
      this.bgm?.pause();
    } catch {
      // ignore
    }
  }

  onShow(): void {
    if (!this.muted && this.bgmWanted) this.startBgm();
  }

  stats(): { loaded: number; failed: number; muted: boolean; bgmPlaying: boolean } {
    let playing = false;
    try {
      playing = !!this.bgm?.playing;
    } catch {
      playing = false;
    }
    return { loaded: this.loadedCount, failed: this.failedCount, muted: this.muted, bgmPlaying: playing };
  }

  private startBgm(): void {
    if (this.muted || !this.bgmWanted || !this.bgm || !this.clips.bgm) return;
    try {
      if (!this.bgm.playing) {
        this.bgm.clip = this.clips.bgm;
        this.bgm.volume = 0.32;
        this.bgm.loop = true;
        this.bgm.play();
      }
    } catch {
      // 自动播放策略拦截时等下次 unlock/update 重试
    }
  }
}

export const sound = new SoundManager();
