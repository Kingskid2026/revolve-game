# Assets

Every file in this repo that isn't code, where it came from and its terms. The code is MIT (see [LICENSE](LICENSE)).

**The music, the voices and five of the recorded sounds are AI-generated.** They were made for this game with models run locally. Nobody's voice was cloned and no one else's music was given to the model.

## Music: `public/assets/music/`

`street.mp3`, `climb.mp3`, `clouds.mp3`, `fight.mp3`, `coil.mp3`, `ending.mp3`

Generated with [MiniMax-Music3](https://huggingface.co/MiniMaxAI/MiniMax-Music3), Copyright (c) 2026 MiniMax, under the [MiniMax-Music3 Community License](https://huggingface.co/MiniMaxAI/MiniMax-Music3/blob/main/LICENSE). It puts no regional limit on use and claims no rights in what the model makes. It asks that generated content is clearly labelled as such, which this is, and that a commercial product using the model shows the name "MiniMax-Music3". If you reuse the tracks, keep the label.

## Voices: `public/assets/voice/`

97 short lines, one MP3 each, with their lengths in `index.json`. The words are in `public/js/voice-lines.js`.

- Generated with [Qwen3-TTS 12Hz 1.7B CustomVoice](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice), Apache License 2.0, using its built-in voices Ryan (Rook) and Sohee (Kite).
- These 22 came from [a finetune of that model with emotion tags](https://huggingface.co/SpragAI/qwen3-tts-emotion-tags) by SpragAI, also Apache License 2.0: `bonK2`, `cd1`, `cp1`, `cr2`, `cr4`, `cr6`, `dwnK3`, `en5`, `en7`, `enA`, `f2a`, `f2d`, `f3a`, `f3b`, `f3c`, `hitR2`, `op4`, `s1l1`, `s2m1`, `s2m2`, `s2y1`, `thrR2`.

## Recorded sounds: `public/assets/sfx/`

Most of the game's sound is made in code (`public/js/audio.js`). These ten play quietly under it.

From [Freesound](https://freesound.org), all [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/), trimmed. CC0 needs no credit, but thank you:

| File | Source | By |
|---|---|---|
| `cloak-snap.mp3` | [Canvas Dropcloth Snap 1](https://freesound.org/people/zembacraftworks/sounds/428337/) | zembacraftworks |
| `deflect-clash.mp3` | [Sword_Clash (7).wav](https://freesound.org/people/JohnBuhr/sounds/326868/) | JohnBuhr |
| `door-creak.mp3` | [creaky wooden door.ogg](https://freesound.org/people/adharca/sounds/275471/) | adharca |
| `temple-bell.mp3` | [Bell at Daitokuji temple, kyoto.wav](https://freesound.org/people/nahmandub/sounds/131348/) | nahmandub |
| `paper-tear.mp3` | [Paper and letter tearing](https://freesound.org/people/MaestroALF/sounds/361438/) | MaestroALF |

Generated with [Stable Audio 3 Small SFX](https://huggingface.co/stabilityai/stable-audio-3-small-sfx) under the [Stability AI Community License](https://stability.ai/community-license-agreement), which leaves the outputs to whoever made them. The licence asks that outputs aren't used to train a foundational generative model. Powered by Stability AI.

`sling-hit.mp3`, `sling-snap.mp3`, `sling-stretch.mp3`, `whoosh-kite.mp3`, `whoosh-rook.mp3`

## Fonts: `public/fonts/`

Both are under the [SIL Open Font License 1.1](https://openfontlicense.org), from Google Fonts, cut down to the characters the game uses.

- `yuji-syuku-*.woff2`: [Yuji Syuku](https://fonts.google.com/specimen/Yuji+Syuku). Copyright 2021 The Yuji Project Authors. Licence: `OFL-YujiSyuku.txt`.
- `zen-kaku-*.woff2`: [Zen Kaku Gothic New](https://fonts.google.com/specimen/Zen+Kaku+Gothic+New). Copyright 2022 The Zen Kaku Gothic Project Authors. Licence: `OFL-ZenKakuGothicNew.txt`.

## Images

- `public/ui/`: paper, ink and brush textures drawn by a script written for this game. The lettering in `wordmark.webp` is set in Yuji Syuku. MIT, like the code.
- `docs/`: screenshots of the game.

## Libraries

Installed by `npm ci`, not copied here.

- [three.js](https://threejs.org), MIT. A build puts a copy in `dist/`.
- [ws](https://github.com/websockets/ws), MIT.
- For testing and hosting: [Playwright](https://playwright.dev), Apache 2.0, and [Wrangler](https://github.com/cloudflare/workers-sdk), MIT or Apache 2.0.
