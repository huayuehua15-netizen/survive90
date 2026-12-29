"""程序化合成《90秒生存》原创音效与无缝循环 BGM（零外部版权素材）。

输出：assets/resources/audio/*.mp3（单声道 MP3，体积小，适配 Cocos AudioClip 与抖音内嵌音频）
运行：python tools/gen-audio.py
"""
from __future__ import annotations

import math
import pathlib
import random
import struct

import lameenc

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "assets" / "resources" / "audio"
SR = 22050


def encode_mp3(samples: list[float], path: pathlib.Path, bitrate: int = 64) -> None:
    pcm = bytearray()
    for s in samples:
        v = int(max(-1.0, min(1.0, s)) * 32767)
        pcm += struct.pack("<h", v)
    enc = lameenc.Encoder()
    enc.set_bit_rate(bitrate)
    enc.set_in_sample_rate(SR)
    enc.set_channels(1)
    enc.set_quality(2)
    mp3 = enc.encode(bytes(pcm)) + enc.flush()
    path.write_bytes(mp3)


def env_exp(t: float, dur: float, k: float = 6.0) -> float:
    if t < 0 or t > dur:
        return 0.0
    return math.exp(-k * (t / dur))


def make_tone(dur: float, fn) -> list[float]:
    n = int(dur * SR)
    out = []
    phase = 0.0
    for i in range(n):
        t = i / SR
        freq, amp = fn(t, dur)
        phase += 2.0 * math.pi * freq / SR
        # 首尾淡入淡出防爆音
        edge = min(1.0, t / 0.004, (dur - t) / 0.012)
        out.append(math.sin(phase) * amp * max(0.0, edge))
    return out


def mix(a: list[float], b: list[float], gain_b: float = 1.0) -> list[float]:
    n = max(len(a), len(b))
    out = [0.0] * n
    for i in range(n):
        va = a[i] if i < len(a) else 0.0
        vb = b[i] * gain_b if i < len(b) else 0.0
        out[i] = va + vb
    return out


def simple_bgm() -> list[float]:
    # 120 BPM：1 拍 = 0.5s，8 小节 = 16s，采样数整除 -> 无缝循环
    dur = 16.0
    n = int(dur * SR)
    out = [0.0] * n
    beat = 0.5
    # 和弦走向：Am - F - C - G（各 2 小节）
    roots = [55.0, 55.0, 43.65, 43.65, 65.41, 65.41, 49.0, 49.0]  # A1 A1 F1 F1 C2 C2 G1 G1
    chord_tones = [
        [220.0, 261.63, 329.63],
        [174.61, 220.0, 261.63],
        [261.63, 329.63, 392.0],
        [196.0, 246.94, 293.66],
    ]
    arp_pattern = [0, 1, 2, 1, 0, 2, 1, 2]

    rng = random.Random(2026)
    for i in range(n):
        t = i / SR
        bar = int(t / 2.0) % 8
        bt = (t % beat)
        half_beat_t = t % 0.25
        # Kick on each beat
        if bt < 0.14:
            kphase = 2 * math.pi * (55 + 90 * math.exp(-bt * 45)) * bt
            out[i] += math.sin(kphase) * math.exp(-bt * 26) * 0.34
        # Hi-hat offbeat (filtered noise burst)
        if 0.25 <= bt < 0.31:
            ht = bt - 0.25
            out[i] += (rng.random() * 2 - 1) * math.exp(-ht * 70) * 0.06
        # Bass eighth notes
        step8 = int((t % 2.0) / 0.25)
        bass_f = roots[bar] * (2.0 if step8 in (3, 7) else 1.0)
        saw_phase = (t * bass_f) % 1.0
        bass_wave = (2.0 * saw_phase - 1.0) * 0.6 + math.sin(2 * math.pi * bass_f * t) * 0.4
        out[i] += bass_wave * math.exp(-half_beat_t * 9) * 0.16

        # Pad chord (soft triangle-like sum of harmonics)
        chord = chord_tones[bar // 2]
        pad = sum(math.sin(2 * math.pi * f * t) + 0.25 * math.sin(4 * math.pi * f * t) for f in chord) / len(chord)
        pad_env = min(1.0, (t % 2.0) / 0.15) * 0.85 + 0.15
        out[i] += pad * 0.07 * pad_env

        # Arp pluck every eighth
        arp_idx = arp_pattern[int((t % 2.0) / 0.25) % 8]
        af = chord[arp_idx] * 2.0
        at = t % 0.25
        out[i] += math.sin(2 * math.pi * af * t) * math.exp(-at * 16) * 0.10

    # 首尾 10ms 交叉淡化保证循环无咔哒声
    fade_n = int(0.01 * SR)
    for i in range(fade_n):
        k = i / fade_n
        out[i] *= k
        out[n - 1 - i] *= k
    return out


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    rng = random.Random(90)
    files: dict[str, list[float]] = {}

    files["shoot"] = make_tone(0.075, lambda t, d: (980 - 620 * (t / d), 0.30 * env_exp(t, d, 5)))

    # boom：低频下坠 + 噪声
    boom = make_tone(0.34, lambda t, d: (120 - 80 * (t / d), 0.55 * env_exp(t, d, 4)))
    for i in range(len(boom)):
        t = i / SR
        boom[i] += (rng.random() * 2 - 1) * env_exp(t, 0.34, 6) * 0.35
    files["boom"] = boom

    zap = []
    ph = 0.0
    for i in range(int(0.2 * SR)):
        t = i / SR
        f = 1500 - 1150 * (t / 0.2)
        ph += f / SR
        saw = 2 * (ph % 1.0) - 1
        buzz = 1.0 if math.sin(2 * math.pi * 70 * t) > 0 else -1.0
        zap.append((saw * 0.6 + buzz * 0.4) * env_exp(t, 0.2, 4) * 0.26)
    files["zap"] = zap

    files["kill"] = make_tone(0.085, lambda t, d: (360 - 230 * (t / d), 0.28 * env_exp(t, d, 7)))
    files["pickup"] = make_tone(0.11, lambda t, d: (880 + 520 * min(1, t / 0.04), 0.22 * env_exp(t, d, 5)))
    files["heal"] = mix(
        make_tone(0.22, lambda t, d: (523.25, 0.22 * env_exp(t, d, 3))),
        make_tone(0.22, lambda t, d: (659.25, 0.20 * env_exp(t, max(0.0, d - 0.05), 3) if t >= 0.06 else 0.0)),
        1.0,
    )

    # levelup 琶音 C5 E5 G5 C6
    lvl: list[float] = []
    for freq, start, ln in [(523.25, 0.0, 0.14), (659.25, 0.08, 0.14), (783.99, 0.16, 0.14), (1046.5, 0.24, 0.24)]:
        seg = make_tone(start + ln, lambda t, d, f=freq, s=start, l=ln: (f, 0.24 * math.exp(-6 * max(0, t - s) / l) if t >= s else 0.0))
        lvl = mix(lvl, seg)
    files["levelup"] = lvl

    hurt = make_tone(0.2, lambda t, d: (190 - 110 * (t / d), 0.42 * env_exp(t, d, 5)))
    for i in range(len(hurt)):
        hurt[i] += (rng.random() * 2 - 1) * env_exp(i / SR, 0.2, 8) * 0.22
    files["hurt"] = hurt
    files["block"] = make_tone(0.22, lambda t, d: (1320 + 200 * math.sin(2 * math.pi * 40 * t), 0.24 * env_exp(t, d, 4)))
    files["click"] = make_tone(0.045, lambda t, d: (1250, 0.25 * env_exp(t, d, 8)))

    # win 小号角
    win: list[float] = []
    for freq, start, ln in [(523.25, 0.0, 0.16), (659.25, 0.12, 0.16), (783.99, 0.24, 0.16), (1046.5, 0.36, 0.48), (783.99, 0.62, 0.26)]:
        seg = make_tone(start + ln, lambda t, d, f=freq, s=start, l=ln: (f, 0.24 * math.exp(-3.2 * max(0, t - s) / l) if t >= s else 0.0))
        win = mix(win, seg)
    files["win"] = win

    # lose 下行
    lose: list[float] = []
    for freq, start in [(392.0, 0.0), (311.13, 0.18), (261.63, 0.36), (220.0, 0.54)]:
        seg = make_tone(start + 0.28, lambda t, d, f=freq, s=start: (f * 0.985, 0.24 * math.exp(-3 * max(0, t - s) / 0.28) if t >= s else 0.0))
        lose = mix(lose, seg)
    files["lose"] = lose

    files["revive"] = make_tone(0.5, lambda t, d: (300 + 900 * (t / d) ** 1.4, 0.28 * math.sin(math.pi * t / d)))
    down_b = mix(
        make_tone(0.42, lambda t, d: (660, 0.28 if t % 0.16 < 0.08 else 0.0)),
        make_tone(0.42, lambda t, d: (440, 0.2)),
        0.6,
    )
    files["down"] = down_b
    files["bgm"] = simple_bgm()

    for name, samples in files.items():
        bitrate = 64 if name == "bgm" else 48
        path = OUT_DIR / f"{name}.mp3"
        encode_mp3(samples, path, bitrate)
        print(f"{name}.mp3  {path.stat().st_size} bytes")


if __name__ == "__main__":
    main()
