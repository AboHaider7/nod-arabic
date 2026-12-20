# nod-overlay

Everything this fork adds to Nod lives here. Upstream files are touched as little as
possible, and every touch is listed in `patches/upstream.patch` so it can be re-applied
to a new release with one command.

## Modules

| Module | What it does | Switch |
| --- | --- | --- |
| `rtl` | sets `dir="rtl"` and `lang="ar"` on the document, and loads `web/rtl.css` (every rule in it is scoped to `html[dir='rtl']`, so with the module off the stylesheet is inert) | `config.json` → `modules.rtl` |
| `translation` | swaps interface strings in the rendered DOM from `public/nod-overlay/ar.json`; never touches user or model text | `modules.translation` |
| `voice` | points speech at an OpenAI-compatible server on this machine and adds the Arabic voice to the catalog | `modules.voice` |

Any subset can be on. `NOD_OVERLAY=rtl` at build time overrides the config file, so a build
can be made with one module off without editing anything:
`NOD_OVERLAY=rtl,translation npx vite build`.

The point of the split: if an upstream release breaks one module, switch that module off
and keep the rest of the build working.

## Layout

```
nod-overlay/
  config.json              module switches + voice settings
  web/entry.ts             the single import upstream sees
  web/rtl.css              the right-to-left stylesheet
  web/translation/         the DOM translator and its helpers
  voice/README.md          how the voice module is wired and what it expects
  patches/upstream.patch   every upstream file we touch, as a diff
public/nod-overlay/ar.json the string catalog, served as a file, never bundled
```

## Applying onto a new upstream release

```bash
# 1. take the new upstream release into the private repo
git fetch upstream --tags
git checkout -b overlay-<version> <new-release-tag>

# 2. re-apply our upstream touches (one import line + two resize fixes + one budget line
#    + the three voice wiring lines). Resolve any conflict here, in the smallest diff.
git apply --3way nod-overlay/patches/upstream.patch

# 3. build and look at it
npx vite build
```

What to check when it lands:

1. The chat screen still reads right-to-left, and the composer placeholder is Arabic.
2. Settings → Notifications: the English description keeps its full stop at the end of the
   line, the switch knob sits on the left when it is on, and the quiet-hours field reads
   `7 : 00 am`.
3. Settings → Models: the sentence with the model name is one line, not three reversed ones.
4. Vault → New login: the fields are Arabic and the action row sits at the left edge.
5. If the voice module is on: Settings → Voice & audio lists نورة, and a spoken reply
   reaches the local server (`http://localhost:3900/v1/audio/speech`).

If a check fails, switch that module off in `config.json` and ship the rest; then fix the
module against the new release.

## Rules this layer keeps

- `LICENSE`, `NOTICE`, copyright headers, the product name and every bundled third-party
  asset stay exactly as upstream ships them.
- Nothing of VoiceStudio (AGPL app, per-model weights) is bundled or redistributed. The
  voice module calls its local HTTP API and nothing else.
- No user or model content is translated: the translator skips message bodies, the
  composer, editors, code and form values.
