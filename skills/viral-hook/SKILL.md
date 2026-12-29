---
name: viral-hook
description: >-
  Build viral hook and product launch motion videos with Remotion v4 using site extraction,
  brand audit, and optional Google ecosystem tools (designmd, Stitch MCP,
  Nano Banana images, Google Flow/Omni video, Gemini TTS, and Lyria music).
  Invoke with /viral-hook.
disable-model-invocation: true
---

# Viral hook

Build viral hook and motion videos with Remotion v4. Use `templates/hook/` for the 7-second pinned-logo teaser preset of 422 frames at 60 fps, or use `templates/dynamic/` for configurable motion scenes with optional pinned-logo shots. Run commands through [viral-hook.ts](./scripts/viral-hook.ts).

## Core rules

- Run extraction before you edit `src/brand.json` or render. Extraction collects logo candidates, ranked colors, fonts, screenshots, `site-report.json`, `strings.json`, `media/manifest.json`, `DESIGN.md`, and `BRAND-AUDIT.md`.
- Use Antigravity built-in tools before paid API calls. Use `image-generator` before `gemini-api image`, the `browser` subagent on the Google Flow web UI before `gemini-api video`, and `read_file` for media classification and video review. Call `ask_question` before calling any MCP server, generation model, or paid API so the user chooses which tools to enable.
- Inspect `public/brand/candidates/` before rendering. The extractor filters social links such as `youtube`, `x`, `github`, and `discord`. Pick a square 1:1 icon mark for `public/brand/logo.png`. Keep CSS text wordmarks as alternate candidates instead of upscaling small text.
- Never bypass CAPTCHAs, paywalls, or anti-bot checks.
- Run `bun` on Windows for `bun install`, `bun run extract`, and `bun run verify` so PowerShell execution policy does not block `npm.ps1`.
- Disclose any flashing opening before posting, for example `templates/hook/` or `pinned-logo-flash`. Use owned or licensed assets, and follow Remotion commercial licensing terms.

## Ecosystem choice gate

Present these options with `ask_question` at the start of the run. Order them with Antigravity built-in tools first, installed MCP servers or local CLIs second, the billed `gemini-api` CLI third, and local fallbacks last.

| Capability              | Primary built-in or local default                                                    | Secondary opt-in via MCP or paid `gemini-api` CLI                                                                                            | Fallback                                               |
| ----------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Public capture          | `viral-hook.ts extract run [url]` for Playwright DOM, fonts, colors, and media       | None                                                                                                                                         | None                                                   |
| Auth or JS capture      | `browser` subagent writing snapshot JSON via `--from-snapshot` or `--stdin`          | `chrome_devtools` MCP, which launches a persistent Chrome profile. See the `chrome-devtools` skill.                                          | Skip authenticated pages                               |
| Design tokens           | `designmd` CLI via `viral-hook.ts design build\|lint\|export`                        | None                                                                                                                                         | Emit `DESIGN.md` without CLI lint or export            |
| Media labeling          | `research` or `self` subagent using `read_file` on `media/files/`                    | None                                                                                                                                         | Leave `unclassified` and pick manually                 |
| Custom stills           | `image-generator` subagent using Nano Banana with no API key needed                  | `viral-hook.ts media generate --kind nano-banana --allow-paid` for `--mask`, `--background transparent`, `upscale`/`svg_layering`, `4K`/`8K` | Keep extracted `media/files/` asset                    |
| Screen upgrades         | None                                                                                 | `stitch` MCP. See `stitch::manage-design-system` and `stitch::generate-design`.                                                              | Keep extracted `public/brand/page-*.png`               |
| Motion clips            | `browser` subagent on Google Flow web UI using the user web session                  | `chrome_devtools` MCP on Flow web UI, or `viral-hook.ts media generate --kind flow-clip --allow-paid` with `gemini-omni-1.2-flash`           | Omit `flow-clip` and use Remotion-native motion scenes |
| Voiceover (`tts`)       | None                                                                                 | `viral-hook.ts audio prepare --mode tts --text "..." --voice Kore --style "..." --out .`. See `gemini-api-cli`. It speaks `--text` verbatim. | `--mode sfx`, `--mode user-track`, or `--mode silent`  |
| Music (`lyria`)         | None                                                                                 | `viral-hook.ts audio prepare --mode lyria-music --prompt "..." --allow-lyria --out .`. Paid tier only. Free tier returns `429` quota `0`.    | `--mode sfx`, `--mode user-track`, or `--mode silent`  |
| Visual and audio review | `read_file` on `out/sheet.png` and `out/video.mp4` for frames, audio, and transcript | `ffprobe` for codec, resolution, and duration                                                                                                | Manual user review                                     |

## Workflow

Set `CLI` to `bun <skill-dir>/scripts/viral-hook.ts`. The template wrapper `scripts/cli.mjs` locates `viral-hook.ts` from `VIRAL_HOOK_SKILL_DIR`, the relative repository path `../../../scripts/viral-hook.ts`, or `~/.gemini/config/skills/viral-hook/scripts/viral-hook.ts`.

### 1. Copy template and install

Copy `skills/viral-hook/templates/hook/` or `skills/viral-hook/templates/dynamic/` into a fresh working folder and run `bun install`. Shared files across both templates are parity-tested in [cli.test.ts](./scripts/cli.test.ts).

### 2. Extract full site

Run a public Playwright crawl. The `--dry-run` flag previews limits and reports detected `designmd`, `geminiApi`, and `raea` binaries. The command accepts one positional `[url]` or `--url <url>` and rejects duplicates.

```bash
bun run extract -- https://your-site.com
bun <skill-dir>/scripts/viral-hook.ts extract run https://your-site.com --max-pages 8 --depth 2 --export css-vars,dtcg
```

For authenticated or closed pages, capture the page with the built-in `browser` subagent or `chrome_devtools` MCP, then pass `--from-snapshot <path>` or `--stdin`. Pass `--use-stitch` only when the user enables Stitch MCP.

### 3. Validate and export `DESIGN.md`

```bash
bun <skill-dir>/scripts/viral-hook.ts design build --report site-report.json --export css-vars,dtcg
bun <skill-dir>/scripts/viral-hook.ts design lint --file DESIGN.md
bun <skill-dir>/scripts/viral-hook.ts design export --file DESIGN.md --format css-vars
```

Read `BRAND-AUDIT.md`, `public/brand/candidates/`, and the screenshots before you edit `src/brand.json`. Confirm the brand mark, accent contrast ratios, and downloaded fonts.

### 4. Classify extracted media

Generate the prompt, inspect images, video, and audio in `media/files/` with a `research` or `self` subagent using `read_file`, and apply the resulting JSON patches:

```bash
bun <skill-dir>/scripts/viral-hook.ts media prompt --dir <out-dir>
bun <skill-dir>/scripts/viral-hook.ts media apply --dir <out-dir> --stdin
bun <skill-dir>/scripts/viral-hook.ts extract status --dir <out-dir>
bun <skill-dir>/scripts/viral-hook.ts media list --dir <out-dir> --unclassified
```

### 5. Optionally generate or upgrade assets

Use only the options the user approved in the choice gate:

- **Custom stills (`nano-banana`).** Invoke the built-in `image-generator` subagent first. Save the file to `public/brand/art.png`, and set `"assetPath": "public/brand/art.png"` on the shot in `spec.json`.
- **Motion clips (`flow-clip`).** Open the Google Flow web UI with the built-in `browser` subagent, or `chrome_devtools` MCP if enabled. Save the downloaded clip to `public/brand/clip.mp4`, and set `"assetPath": "public/brand/clip.mp4"` in `spec.json`.
- **Screen upgrades (`stitch-screen`).** Follow `stitch::manage-design-system` and `stitch::generate-design`. Confirm the design-system summary with the user before you upload `DESIGN.md`. Use `upload_design_md` when the base64 payload is under ~5 KB, or use `upload_to_stitch.py` from `upload-to-stitch` for larger files. Read `id` and `sourceScreen` from `selectedScreenInstance`, then call `create_design_system_from_design_md`. Call `generate_screen_from_text` without repeating hex codes, fonts, or tokens. Decode the base64 `image` field from `download_file` into `public/brand/stitch-1.png`. Do not fetch `downloadUrl` directly. Set `"assetPath": "public/brand/stitch-1.png"` in `spec.json`. Without `assetPath`, `DynamicVideo` renders a `StageCard` placeholder.
- **Paid `gemini-api` CLI path.** Run `gemini-api whoami` first because an exported `GEMINI_API_KEY` overrides keychain credentials. See `gemini-api-cli`. Use this path for `--mask`, `--background transparent`, `upscale`/`svg_layering`, `4K`/`8K`, or scripted MP4 generation. When a long video render times out, run `gemini-api video ... --async` and then `--resume <id>`. For `--mode tts`, keep `--text` verbatim and put delivery cues in `--style`.

```bash
bun <skill-dir>/scripts/viral-hook.ts media generate --kind nano-banana --prompt "..." --aspect-ratio 16:9 --size 2K --out public/brand/art.png --spec spec.json --shot art-1 --allow-paid --dry-run --json
bun <skill-dir>/scripts/viral-hook.ts media generate --kind flow-clip --prompt "..." --aspect-ratio 16:9 --resolution 1080p --out public/brand/clip.mp4 --spec spec.json --shot clip-1 --allow-paid --dry-run --json
```

### 6. Plan timeline, prepare audio, and fill `src/brand.json`

Compile the timeline from `spec.json` (template defaults to `"dynamic"`, or `"hook"`). `ShotInput` schema parity is enforced by [plan.test.ts](./scripts/plan.test.ts), and `plan.ts` emits pacing, reading-speed, dwell, and duplicate-logo warnings.

```bash
bun <skill-dir>/scripts/viral-hook.ts plan compile --spec spec.json --out src/timeline.json
bun <skill-dir>/scripts/viral-hook.ts audio prepare --mode sfx --timeline src/timeline.json --out .
```

Fill `src/brand.json` from `strings.json` and classified `media/manifest.json` (`tsc --noEmit` enforces the schema). In `hook`, accent turns in `SCENES` are no-ops when `palette` is `null`.

### 7. Verify and render

```bash
bun run verify
```

Probe the rendered MP4 with `ffprobe`. Inspect `out/sheet.png` with `read_file`. Inspect `out/video.mp4` or `out/hook.mp4` with `read_file` for frames, audio, and transcript. Check logo legibility on light, dark, and accent backgrounds, clipped text, clean screenshots, and audio sync. Report the video metadata, chosen logo and accent, used or skipped ecosystem tools, flashing disclosure when applicable, and licensing notes.

## CLI reference

Run `bun <skill-dir>/scripts/viral-hook.ts --help` or `<resource> <verb> --help` for commands, flags, defaults, and examples. Mutating commands accept `--dry-run`, all commands accept `--json`, and errors exit with code `2`.
