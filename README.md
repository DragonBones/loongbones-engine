# loongbones-engine

[![npm](https://img.shields.io/npm/v/@loongbones-engine/engine.svg?label=npm)](https://www.npmjs.com/package/@loongbones-engine/engine)
[![CI](https://github.com/DragonBones/loongbones-engine/actions/workflows/ci.yml/badge.svg)](https://github.com/DragonBones/loongbones-engine/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

**English** | [简体中文](README.zh-CN.md)

A 2D game engine built around two ideas: **a lean core plus genre templates as plugins**, and **capabilities registered explicitly instead of pulled in by import side effects**. Gameplay lives in config wherever it can; rendering is PixiJS v8, UI is a first-party FairyGUI adapter (`ui-fairygui`). Every dependency comes from npm — no forked upstreams.

## Architecture

```
contracts (zero runtime, only capability interfaces)
   ↑            ↑
 core        capability modules: renderer-pixi / physics-aabb / ui-fairygui / input / config / assets
   ↑            ↑
 plugin-sdk (assembles renderer + modules + gameplay plugin into one Game)
   ↑
templates/shoot-em-up (genre template: gameplay gets everything through PluginContext)
```

Key rules:

- **Capability keys** (`render` / `physics` / `ui` / `anim` / `audio` / `storage`) are the only contract between modules and plugins. Modules declare them with `provides`; nothing registers itself via import side effects.
- The assembler orders modules by **capability dependencies**, so swapping `physics-aabb` for `physics-box2d` needs zero changes in gameplay code.
- A missing capability, a duplicated provider or a dependency cycle fails at boot and names the package you need to install.
- `core` never imports pixi. Templates only touch capabilities through `ctx`.

## Packages

| Package | What it does |
| --- | --- |
| `@loongbones-engine/contracts` | Capability interfaces, entity/system types, plugin and game-shell types |
| `@loongbones-engine/core` | Fixed-step loop, scene stack, tag+system world, events, object pool, RNG, error boundary; 2D follow camera (deadzone / lerp / bounds / shake) |
| `@loongbones-engine/renderer-pixi` | PixiJS v8 renderer with fixed design resolution and scaling; ships `createDebugDraw` (hitboxes / vectors / numeric panel) |
| `@loongbones-engine/input` | Action-based keyboard/mouse input plus a virtual pad that shows up on touch devices; `justPressed` is aligned to logic steps |
| `@loongbones-engine/config` | zod validation, deep-merged defaults, version migration |
| `@loongbones-engine/assets` | `@pixi/assets`-based manifests, refcounting, load retries (3 attempts, exponential backoff) |
| `@loongbones-engine/physics-aabb` | Uniform-grid broadphase with circle/box queries, no external physics dependency |
| `@loongbones-engine/physics-box2d` | Box2D behind the same `physics` contract (kinematic + sensor broadphase, raycast); switch in when you need rigid bodies |
| `@loongbones-engine/ui-fairygui` | FairyGUI runtime adapter plus `createFairyGuiModule` (nine-slice included) |
| `@loongbones-engine/anim-dragonbones` | DragonBones skeletal animation driven by logic steps; skeleton data is refcounted by URL and each Game owns its own clock |
| `@loongbones-engine/audio` | WebAudio: cached SFX buffers, master volume, fire-and-forget handles; a separate BGM channel with its own volume that can pause and resume |
| `@loongbones-engine/splash` | Boot screen: logo, progress bar, fade-out. Pure DOM, zero dependencies — visible before WebGL is up |
| `@loongbones-engine/storage` | Namespaced JSON saves that fall back to memory when localStorage is unavailable; optional version field with step-by-step migrations |
| `@loongbones-engine/utility-ai` | Needs metering (decay + low/critical levels, offline catch-up) and utility scoring (interest growth, proximity bonus, threshold, cooldown) — plain logic, no module |
| `@loongbones-engine/plugin-sdk` | `planModules` / `assembleModules` / `createGame` / leak snapshots |
| `@loongbones-engine/engine` | Meta package: one re-export of the base set a shoot-'em-up needs; optional capabilities still register explicitly |
| `@loongbones-engine/template-shoot-em-up` | Vertical shoot-'em-up template (waves, pooling, collision, pressure mode) |
| `@loongbones-engine/template-platformer` | Side-scrolling platformer template (hand-rolled character controller, three terrain kinds, pose/particle/SFX presentation) |
| `@loongbones-engine/cli` | `loongbones create/validate/preview/build/describe` (templates: shooter / platformer) |

## Built for agents

The primary consumer of this engine is a coding agent, not a human. Mature 2D engines already exist; what is missing is one an agent can learn in a single call and iterate on without looking at pixels. That shapes the API:

```bash
npx @loongbones-engine/cli describe                    # one JSON: commands, capabilities, templates, schemas, defaults, rules, error formats
npx @loongbones-engine/cli describe --write schemas/   # same schemas as files, for editors
```

- Schemas are generated from the zod definitions that validate at runtime, so the agent and the engine agree by construction: `platformer.config.schema.json` / `platformer.level.schema.json` are the very objects `validate` uses. No hand-written parallel schema.
- `describe` enumerates the state space — every capability key with its package and factory, every template with its defaults, and the hard rules an agent must not violate.
- `validate` exits non-zero with `path: message` lines, so a failed generation is repairable without reading source code.
- `AGENTS.md` is the terse entry point; `describe` is the truth.

Gameplay content lives in two JSON files (`game.config.json` and `public/level.json`); `src/` is scaffolding. A visual editor for the level JSON is planned and will read the same schema.

## Quick start

```bash
corepack pnpm install
corepack pnpm -r run build   # dist first: the CLI and templates run from dist entry points

# Generate a runnable project (--workspace points at workspace:* so it fits under examples/)
node tools/cli/dist/bin.js create examples/my-shooter --workspace
# Platformer: --template platformer also generates the level and SFX
node tools/cli/dist/bin.js create examples/my-platformer --template platformer --workspace
corepack pnpm install
node tools/cli/dist/bin.js validate examples/my-shooter
node tools/cli/dist/bin.js preview examples/my-shooter --port 5179
```

Gameplay is tuned in `game.config.json`: player parameters, enemies per wave, spawn interval, speed, HP, pressure mode.

The boot screen is a separate DOM layer, not part of the canvas. Generated projects already wire it up: `createSplash()` on the first line of `main()`, then pass the instance to `createGame({ splash })`. It advances during assembly and fades out after the first frame; on failure the error stays on screen instead of leaving a white page.

```ts
const splash = createSplash({ logoSrc: '/brand/loongbones-mark.png', version: 'v0.1.0' });
const game = await createGame({ /* ... */ splash });
```

Rebranding is `logoSrc` / `title` / `accent`; with `logoSrc: null` you get the wordmark alone. Pass no `splash` at all and there is no boot screen.

To make progress reflect real asset loading, hand a loader to `preload`. It runs after the renderer and modules are ready, before plugins set up; `report(ratio, label)` maps into the middle-to-late part of the bar, and plugin assembly covers the rest.

```ts
const game = await createGame({
    splash,
    preload: async (report) => {
        const files = ['/level.json', '/dragon/texture.png'];
        let settled = 0;
        await Promise.all(files.map(async (url) => {
            const res = await fetch(url);
            if (!res.ok) throw new Error(`${url} → ${res.status}`);
            await res.arrayBuffer();
            report(++settled / files.length, 'ASSETS');
        }));
    },
});
```

If `preload` throws, the boot counts as failed: the message stays on the splash and the renderer plus assembled modules are rolled back, so you never end up half-started.

## Publishing

Versions are managed with changesets: `corepack pnpm changeset` records the change → `corepack pnpm run version` writes versions → `corepack pnpm run release` builds and publishes to npm in dependency order (`workspace:*` is replaced with real versions).

Checklist before publishing:

- Every publishable package has `files: ["dist"]` (the CLI also ships `templates`) — no `src` or `test` in the tarball.
- `publishConfig.access = public`: scoped packages default to private and the registry rejects them otherwise.
- `corepack pnpm -r publish --dry-run --no-git-checks` lists all 18 packages.
- Dependency versions written into scaffolded projects come from the CLI's own `package.json`, so bumping versions needs no code change.
- A clean directory with `npm i @loongbones-engine/engine @loongbones-engine/cli` can run `loongbones create` and boot the result.

## Development

```bash
corepack pnpm -r run build      # build first: package types resolve through dist
corepack pnpm -r run typecheck
corepack pnpm run test          # serial: parallel vitest runs out of memory
```

`corepack pnpm` is deliberate: this repo does not depend on a globally installed pnpm.

Rebuild after touching `packages/*/src` — samples consume `dist`.

Local gate before pushing: enable the in-repo hook and a push runs build / typecheck / test, refusing to push on failure.

```bash
git config core.hooksPath tools/hooks   # once per clone
git push --no-verify                    # skip it for a single push
```

Remote CI (`.github/workflows/ci.yml`) runs the same checks on pushes to master and on pull requests.

## Conventions

- Relative ESM imports must carry the `.js` extension.
- Re-run typecheck / build for touched packages. `examples/` and `docs/` are local-only and stay out of git.
- Render frames and logic steps are two separate lines: the renderer feeds `deltaMS` into `Engine.advance` every frame, the engine advances in fixed steps and caps catch-up steps when frames are dropped.

## License

MIT — see [LICENSE](LICENSE).
