// 生成平台模板的默认音效（16-bit 单声道 WAV，纯代码合成，无外部依赖）
// 用法：node tools/make-sfx.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RATE = 22050;
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'sfx');

const clamp = (v) => (v > 1 ? 1 : v < -1 ? -1 : v);
const env = (t, dur, attack = 0.004, curve = 3) => {
    if (t < attack) return t / attack;
    const k = (t - attack) / (dur - attack);
    return Math.max(0, Math.pow(1 - k, curve));
};

/** 频率随时间指数变化的正弦 */
function chirp(t, dur, f0, f1, { curve = 3, gain = 0.9, attack = 0.004 } = {}) {
    let phase = 0;
    // 相位需要积分，逐样本累积
    return (i) => {
        const time = i / RATE;
        if (time > dur) return 0;
        const f = f0 * Math.pow(f1 / f0, time / dur);
        phase += (2 * Math.PI * f) / RATE;
        return Math.sin(phase) * env(time, dur, attack, curve) * gain;
    };
}

/** 噪声 + 低频体感，用于踩踏/爆炸 */
function thud(t, dur, { lowpass = 0.18, gain = 0.8, tone = 120 } = {}) {
    let prev = 0;
    let phase = 0;
    return (i) => {
        const time = i / RATE;
        if (time > dur) return 0;
        const noise = Math.random() * 2 - 1;
        prev = prev + lowpass * (noise - prev);
        phase += (2 * Math.PI * tone) / RATE;
        const e = env(time, dur, 0.002, 4);
        return (prev * 0.8 + Math.sin(phase) * 0.35) * e * gain;
    };
}

function notes(t, dur, freqs, { noteMs = 110, gain = 0.65 } = {}) {
    return (i) => {
        const time = i / RATE;
        if (time > dur) return 0;
        const index = Math.min(freqs.length - 1, Math.floor(time / (noteMs / 1000)));
        const local = time - index * (noteMs / 1000);
        const f = freqs[index];
        const tone = Math.sin(2 * Math.PI * f * time) + 0.35 * Math.sin(4 * Math.PI * f * time);
        return tone * env(local, noteMs / 1000, 0.003, 2) * gain;
    };
}

/**
 * 背景音乐：4 秒可循环（Am–F–C–G，每小节 1s）。
 * 低音 + 五度 pad + 高音琶音；末尾 50ms 收尾，循环接点不会爆音。
 */
function bgm(dur = 4) {
    const BAR = 1;
    const PROG = [
        [110, 55], // Am
        [87.31, 43.65], // F
        [130.81, 65.41], // C
        [98, 49], // G
    ];
    const ARP = [0, 4, 7, 12];
    return (i) => {
        const t = i / RATE;
        if (t > dur) return 0;
        const bar = Math.floor(t / BAR);
        const local = t - bar * BAR;
        const [root, bass] = PROG[bar % PROG.length];

        const low = Math.sin(2 * Math.PI * bass * t) * 0.16;
        const pad = (Math.sin(2 * Math.PI * root * t) + 0.6 * Math.sin(2 * Math.PI * root * 1.5 * t)) * 0.06;

        const step = Math.min(ARP.length - 1, Math.floor(local / 0.125));
        const note = ARP[step];
        const f = root * Math.pow(2, note / 12);
        const noteLocal = local - step * 0.125;
        const arpEnv = Math.pow(Math.max(0, 1 - noteLocal / 0.125), 2);
        const arp = Math.sin(2 * Math.PI * f * noteLocal) * 0.2 * arpEnv;

        const tail = Math.min(1, (dur - t) / 0.05);
        return (low + pad + arp) * tail;
    };
}

const SOUNDS = {
    // 起跳：短促上扬
    jump: { dur: 0.13, gen: (i) => chirp(i / RATE, 0.13, 340, 720, { curve: 2 })(i) },
    // 落地：闷响
    land: { dur: 0.1, gen: (i) => thud(i / RATE, 0.1, { gain: 0.55, tone: 90 })(i) },
    // 金币：两声清脆
    coin: { dur: 0.2, gen: (i) => notes(i / RATE, 0.2, [988, 1319], { noteMs: 80, gain: 0.55 })(i) },
    // 受伤/死亡：下滑噪声
    hurt: { dur: 0.22, gen: (i) => chirp(i / RATE, 0.22, 320, 90, { curve: 2.2, gain: 0.7, attack: 0.01 })(i) },
    // 通关：四音上行
    win: { dur: 0.62, gen: (i) => notes(i / RATE, 0.62, [523, 659, 784, 1047], { noteMs: 150, gain: 0.6 })(i) },
    // 暂停：轻点
    pause: { dur: 0.06, gen: (i) => chirp(i / RATE, 0.06, 900, 700, { curve: 2, gain: 0.35 })(i) },
    // 背景音乐：循环，音量在配置里压
    bgm: { dur: 4, gen: (i) => bgm(4)(i) },
};

function writeWav(path, gen, dur) {
    const total = Math.floor(RATE * dur);
    const pcm = Buffer.alloc(total * 2);
    for (let i = 0; i < total; i += 1) {
        const v = clamp(gen(i));
        pcm.writeInt16LE(Math.round(v * 32767), i * 2);
    }
    const header = Buffer.alloc(44);
    header.write('RIFF', 0, 'ascii');
    header.writeUInt32LE(36 + pcm.length, 4);
    header.write('WAVE', 8, 'ascii');
    header.write('fmt ', 12, 'ascii');
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20); // PCM
    header.writeUInt16LE(1, 22); // mono
    header.writeUInt32LE(RATE, 24);
    header.writeUInt32LE(RATE * 2, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write('data', 36, 'ascii');
    header.writeUInt32LE(pcm.length, 40);
    writeFileSync(path, Buffer.concat([header, pcm]));
}

mkdirSync(OUT, { recursive: true });
for (const [name, { dur, gen }] of Object.entries(SOUNDS)) {
    const path = join(OUT, `${name}.wav`);
    writeWav(path, gen, dur);
    console.log(`wrote ${path}`);
}
