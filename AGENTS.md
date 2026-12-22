# AGENTS.md

This repository is an **AI-first 2D game engine**. The primary consumer is an coding
agent, not a human: the engine is judged by how fast an agent can learn its rules and
ship a playable game, not by how pretty the docs look. Humans edit details afterwards
(level JSON), and a visual editor for that JSON is planned.

Keep that in mind when changing anything here: **enumerable state space, machine-readable
truth, explainable errors.** If a capability cannot be discovered by `describe` or checked
by `validate`, an agent cannot use it reliably.

## Entry point: `describe`

```bash
npx @loongbones-engine/cli describe            # full machine-readable doc (JSON)
npx @loongbones-engine/cli describe --write schemas/   # JSON Schema files for editors
```

`describe` returns one JSON document with:

- `commands` — every CLI command and its usage string
- `capabilities` — capability key → package → module factory (render / physics / ui / anim / audio / storage)
- `sharedApis` — packages passed through `createGame` options instead of `modules` (input, assets, camera)
- `templates` — per-template JSON Schema (from zod, the single source of truth), defaults, level file path
- `rules` — hard constraints an agent must not violate
- `errorFormats` — exact error shapes of `validate` and level parsing

The schemas are generated from the zod definitions in `templates/*/src`, so they cannot
drift from runtime validation. Do not hand-write a parallel schema.

## Golden path

```bash
loongbones create my-game --template platformer
cd my-game && pnpm install
loongbones describe > engine.json     # learn capabilities + schemas
# edit game.config.json and public/level.json
loongbones validate                    # exit code 1 = fix the reported paths
loongbones build                       # dist/
```

## Hard rules

1. Game content lives in `game.config.json` and `public/level.json`. Do not touch `src/`
   unless the user explicitly asks for code changes.
2. Always run `loongbones validate` after editing. Read the reported `path: message` back
   and fix it; never guess.
3. Coordinates are design-resolution pixels, y-axis down. `solids` / `hazards` / `goal` are
   top-left + width/height; `spawn` / `coins` are points.
4. Platformer feasibility is numeric: jump height ≈ `jumpSpeed² / (2·gravity)` (~88px),
   single-jump distance ≈ `runSpeed · 2 · jumpSpeed / gravity` (~218px). Leave margin.
5. Do not add dependencies. Use only packages listed in `capabilities`, and register them
   in `modules` explicitly.
6. Change one entity class at a time (terrain / hazards / coins / config), then validate.
7. Content JSON is owned by whoever authored it last, not by the extractor that first produced
   it. `public/level.json` / `public/balance.json` are hand- and (soon) editor-authored: the
   `game/*/scripts/extract-*.mjs` scripts **refuse to overwrite** them unless `--force`, which
   backs up `<file>.bak` and prints an added/changed/removed diff first. Art (`public/art/**`,
   `art/manifest.json`) stays script-owned. See `docs/编辑器方案-v2.md` §6.4.

## Repo layout

```
packages/            engine packages (contracts, core, renderer-pixi, physics-*, ui-fairygui, ...)
templates/platformer gameplay template + config.ts / level.ts (schema source of truth)
templates/shoot-em-up
tools/cli            create / validate / preview / build / describe
examples/            local dev pages (not committed)
```

## Before committing

CI order matters — packages resolve types from `dist/`, so build first:

```bash
corepack pnpm -r --filter=!./examples/** run build
corepack pnpm -r --filter=!./examples/** run typecheck
corepack pnpm run test
```

The `pre-push` hook (`.git/hooks` via `git config core.hooksPath tools/hooks`) runs the
same sequence.
