// The single entry point of the overlay. It is the only thing the upstream web app
// imports (one line in src/web/main.tsx), and it decides which modules run.
//
// Each module can be switched off on its own in src/nod-overlay/config.ts, or with the
// NOD_OVERLAY environment variable at build time (a comma list, e.g. "rtl,translation").
// With a module off, the app is plain upstream Nod for that concern, so an upstream
// update that breaks one module costs that module, not the build.
import './rtl.css';
import config from '../../src/nod-overlay/config.ts';

type ModuleId = 'rtl' | 'translation' | 'voice';

const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
const override = env.NOD_OVERLAY?.split(',').map((id) => id.trim());
const configured = config.modules as Record<ModuleId, boolean>;
const enabled = new Set<ModuleId>(
  (override?.length ? override : (Object.keys(configured) as ModuleId[]).filter((id) => configured[id])) as ModuleId[],
);

// Right-to-left: every rule in rtl.css is scoped to html[dir='rtl'], so with this module
// off the stylesheet is inert and the app keeps its own direction.
if (enabled.has('rtl')) {
  document.documentElement.dir = 'rtl';
  document.documentElement.lang = 'ar';
}

// Translation: the catalog is fetched as its own file, never bundled into the startup
// chunk, and the runtime swaps strings in the rendered DOM.
if (enabled.has('translation')) void import('./translation/apply');

// Voice: server-side, see ../voice and the README. The web side has nothing to load.
