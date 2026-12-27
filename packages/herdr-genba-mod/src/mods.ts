import autoRenameMainJs from '../mods/genba-auto-rename/main.js' with { type: 'text' };
import autoRenameModJson from '../mods/genba-auto-rename/mod.json' with { type: 'json' };
import dashboardBackdropDarkSvg from '../mods/genba-dashboard/art/backdrop-dark.svg' with { type: 'text' };
import dashboardBackdropLightSvg from '../mods/genba-dashboard/art/backdrop-light.svg' with { type: 'text' };
import dashboardKumikoSvg from '../mods/genba-dashboard/art/kumiko.svg' with { type: 'text' };
import dashboardToriiMonSvg from '../mods/genba-dashboard/art/torii-mon.svg' with { type: 'text' };
import dashboardMainJs from '../mods/genba-dashboard/main.js' with { type: 'text' };
import dashboardModJson from '../mods/genba-dashboard/mod.json' with { type: 'json' };
import dashboardPrPreviewJs from '../mods/genba-dashboard/pr-preview.js' with { type: 'text' };
import sidebarAgentsJs from '../mods/sheet-side-genba/agents.js' with { type: 'text' };
import sidebarMainJs from '../mods/sheet-side-genba/main.js' with { type: 'text' };
import sidebarMenusJs from '../mods/sheet-side-genba/menus.js' with { type: 'text' };
import sidebarModJson from '../mods/sheet-side-genba/mod.json' with { type: 'json' };
import sidebarSidebarJs from '../mods/sheet-side-genba/sidebar.js' with { type: 'text' };
import sidebarSpacesJs from '../mods/sheet-side-genba/spaces.js' with { type: 'text' };
import tabsMainJs from '../mods/sheet-tabs-genba/main.js' with { type: 'text' };
import tabsModJson from '../mods/sheet-tabs-genba/mod.json' with { type: 'json' };

export const AUTO_RENAME_MOD_NAME = 'genba-auto-rename';
export const DASHBOARD_MOD_NAME = 'genba-dashboard';
export const SIDEBAR_MOD_NAME = 'sheet-side-genba';
export const SHIPPED_SIDEBAR_MOD_NAME = 'sheet-side';
export const TABS_MOD_NAME = 'sheet-tabs-genba';
export const SHIPPED_TABS_MOD_NAME = 'sheet-tabs';

export const AUTO_RENAME_MOD_FILES: Record<string, string> = {
  'mod.json': `${JSON.stringify(autoRenameModJson, null, 2)}\n`,
  'main.js': autoRenameMainJs,
};

export const DASHBOARD_MOD_FILES: Record<string, string> = {
  'mod.json': `${JSON.stringify(dashboardModJson, null, 2)}\n`,
  'main.js': dashboardMainJs,
  'pr-preview.js': dashboardPrPreviewJs,
  'art/backdrop-dark.svg': dashboardBackdropDarkSvg,
  'art/backdrop-light.svg': dashboardBackdropLightSvg,
  'art/kumiko.svg': dashboardKumikoSvg,
  'art/torii-mon.svg': dashboardToriiMonSvg,
};

export const SIDEBAR_MOD_FILES: Record<string, string> = {
  'mod.json': `${JSON.stringify(sidebarModJson, null, 2)}\n`,
  'main.js': sidebarMainJs,
  'menus.js': sidebarMenusJs,
  'sidebar.js': sidebarSidebarJs,
  'spaces.js': sidebarSpacesJs,
  'agents.js': sidebarAgentsJs,
};

export const TABS_MOD_FILES: Record<string, string> = {
  'mod.json': `${JSON.stringify(tabsModJson, null, 2)}\n`,
  'main.js': tabsMainJs,
  'sidebar.js': sidebarSidebarJs,
};
