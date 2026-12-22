# @loongbones-engine/audio

WebAudio 音频模块：解码缓存 + 音效/音乐双总线 + 曲末切歌。

Part of [loongbones-engine](https://github.com/DragonBones/loongbones-engine) — a 2D game engine on PixiJS v8 where modules register
capabilities explicitly instead of relying on import side effects.

```bash
npm i @loongbones-engine/audio
```

```ts
import { createAudioModule } from '@loongbones-engine/audio';

createGame({
    modules: [createAudioModule({ masterVolume: 1, sfxVolume: 0.9, musicVolume: 0.75 })],
    plugins: [...],
});

// 音效
audio.play('/sfx/hit.mp3', { volume: 0.8 });      // 句柄带 ended，可连播
audio.play('/sfx/jump.wav', { rate: 1.2 });       // 同一个音按力度变调
const voice = audio.play('/sfx/step.mp3');
voice.setRate(0.9);                               // 播放中也能改
audio.preload(['/sfx/hit.mp3']);                  // 提前解码，第一次播不卡

// 音乐
const bgm = audio.music('/bgm/star1.mp3', { loop: true, fade: 1 });
audio.queueMusic('/bgm/star2.mp3');               // 这一圈播完再切（原作 Sequencer 语义）
bgm.onEnded(() => console.log('一圈结束'));
bgm.fadeTo(0, 1);

audio.setSfxVolume(0.5);                          // 音效与音乐音量互不影响
audio.setMuted(true);                             // 静音不改各总线设定值
```

要点：

- **通道结构** `master → (sfx / music)`，两条总线各自夹在 0~1；静音只压 master。
- **缓存** 同一 URL 只 `fetch + decodeAudioData` 一次，`preload` 可提前解码。
- **手势解锁** 每次 `pointerdown` / `keydown` / `touchstart` 尝试 `resume()`（不只是第一次），
  切标签页回来也能恢复。
- **音乐排队** `queueMusic` 用「这一圈还剩多久」定时切换，不会在小节中间硬切；
  暂停时定时作废，恢复后重排。
- **播放句柄** `AudioHandle.ended` 在播完或被 `stop()` 之后都 resolve。

MIT © LoongBones Engine contributors. Issues and docs live in the
[main repository](https://github.com/DragonBones/loongbones-engine#readme).
