import { readFileSync } from 'node:fs';
import autoRenameMainJs from '../dist/genba-auto-rename/main.js' with { type: 'text' };
import autoRenameModJson from '../mods/genba-auto-rename/mod.json' with { type: 'json' };
import dashboardKumikoSvg from '../mods/genba-dashboard/art/kumiko.svg' with { type: 'text' };
import dashboardLogoSvg from '../mods/genba-dashboard/art/genba-logo.svg' with { type: 'text' };
import dashboardToriiMonSvg from '../mods/genba-dashboard/art/torii-mon.svg' with { type: 'text' };
import dashboardMainJs from '../dist/genba-dashboard/main.js' with { type: 'text' };
import dashboardModJson from '../mods/genba-dashboard/mod.json' with { type: 'json' };
import sidebarMainJs from '../dist/sheet-side-genba/main.js' with { type: 'text' };
import sidebarModJson from '../mods/sheet-side-genba/mod.json' with { type: 'json' };
import tabsMainJs from '../dist/sheet-tabs-genba/main.js' with { type: 'text' };
import tabsModJson from '../mods/sheet-tabs-genba/mod.json' with { type: 'json' };

const dashboardBackdropDarkJpg = readFileSync(
  new URL('../mods/genba-dashboard/art/backdrop-dark.jpg', import.meta.url),
);
const dashboardBackdropLightJpg = readFileSync(
  new URL('../mods/genba-dashboard/art/backdrop-light.jpg', import.meta.url),
);

export type ModFileContent = string | Uint8Array;

export const AUTO_RENAME_MOD_NAME = 'genba-auto-rename';
export const DASHBOARD_MOD_NAME = 'genba-dashboard';
export const SIDEBAR_MOD_NAME = 'sheet-side-genba';
export const SHIPPED_SIDEBAR_MOD_NAME = 'sheet-side';
export const TABS_MOD_NAME = 'sheet-tabs-genba';
export const SHIPPED_TABS_MOD_NAME = 'sheet-tabs';

export const AUTO_RENAME_MOD_FILES: Record<string, ModFileContent> = {
  'mod.json': `${JSON.stringify(autoRenameModJson, null, 2)}\n`,
  'main.js': autoRenameMainJs,
};

export const DASHBOARD_MOD_FILES: Record<string, ModFileContent> = {
  'mod.json': `${JSON.stringify(dashboardModJson, null, 2)}\n`,
  'main.js': dashboardMainJs,
  'art/backdrop-dark.jpg': dashboardBackdropDarkJpg,
  'art/backdrop-light.jpg': dashboardBackdropLightJpg,
  'art/genba-logo.svg': dashboardLogoSvg,
  'art/kumiko.svg': dashboardKumikoSvg,
  'art/torii-mon.svg': dashboardToriiMonSvg,
};

export const SIDEBAR_MOD_FILES: Record<string, ModFileContent> = {
  'mod.json': `${JSON.stringify(sidebarModJson, null, 2)}\n`,
  'main.js': sidebarMainJs,
};

export const TABS_MOD_FILES: Record<string, ModFileContent> = {
  'mod.json': `${JSON.stringify(tabsModJson, null, 2)}\n`,
  'main.js': tabsMainJs,
};
