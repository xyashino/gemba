import autoRenameMainJs from '../mods/genba-auto-rename/main.js' with { type: 'text' };
import autoRenameModJson from '../mods/genba-auto-rename/mod.json' with { type: 'json' };
import sidebarAgentsJs from '../mods/sheet-side-genba/agents.js' with { type: 'text' };
import sidebarMainJs from '../mods/sheet-side-genba/main.js' with { type: 'text' };
import sidebarMenusJs from '../mods/sheet-side-genba/menus.js' with { type: 'text' };
import sidebarModJson from '../mods/sheet-side-genba/mod.json' with { type: 'json' };
import sidebarSidebarJs from '../mods/sheet-side-genba/sidebar.js' with { type: 'text' };
import sidebarSpacesJs from '../mods/sheet-side-genba/spaces.js' with { type: 'text' };

export const AUTO_RENAME_MOD_NAME = 'genba-auto-rename';
export const SIDEBAR_MOD_NAME = 'sheet-side-genba';
export const SHIPPED_SIDEBAR_MOD_NAME = 'sheet-side';

export const AUTO_RENAME_MOD_FILES: Record<string, string> = {
  'mod.json': `${JSON.stringify(autoRenameModJson, null, 2)}\n`,
  'main.js': autoRenameMainJs,
};

export const SIDEBAR_MOD_FILES: Record<string, string> = {
  'mod.json': `${JSON.stringify(sidebarModJson, null, 2)}\n`,
  'main.js': sidebarMainJs,
  'menus.js': sidebarMenusJs,
  'sidebar.js': sidebarSidebarJs,
  'spaces.js': sidebarSpacesJs,
  'agents.js': sidebarAgentsJs,
};
