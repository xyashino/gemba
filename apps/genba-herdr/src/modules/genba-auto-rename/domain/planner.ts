import type { HerdrPane, HerdrSpace, HerdrTerminal } from 'herdr';
import {
  SPACE_LABEL_KEYS,
  TAB_LABEL_KEYS,
} from '../configuration/constraints.ts';
import type { RenameAction } from './models.ts';

const labelOf = (
  term: HerdrTerminal,
  keys: readonly string[],
): string | null => {
  const labels = term.labels;
  if (!labels || typeof labels !== 'object') return null;
  for (const key of keys) {
    const value = labels[key];
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
};

export const planRenames = (
  terms: readonly HerdrTerminal[],
  allPanes: readonly HerdrPane[],
  allSpaces: readonly HerdrSpace[],
): RenameAction[] => {
  const byAddress = new Map<string, HerdrTerminal>();
  for (const term of terms) {
    if (typeof term.address === 'string') {
      byAddress.set(term.address, term);
    }
  }

  const tabToTerms = new Map<string, HerdrTerminal[]>();
  for (const pane of allPanes) {
    if (!pane.terminal) continue;
    const term = byAddress.get(pane.terminal);
    if (!term || term.labels?.genba !== 'true') continue;
    const list = tabToTerms.get(pane.tab) ?? [];
    list.push(term);
    tabToTerms.set(pane.tab, list);
  }

  const actions: RenameAction[] = [];
  for (const space of allSpaces) {
    let spaceName: string | null = null;
    for (const tab of space.tabs ?? []) {
      const tabTerms = tabToTerms.get(tab.id);
      if (!tabTerms || tabTerms.length === 0) continue;

      if (!spaceName) {
        for (const term of tabTerms) {
          spaceName = labelOf(term, SPACE_LABEL_KEYS);
          if (spaceName) break;
        }
      }

      if (!tab.named) {
        let tabName: string | null = null;
        for (const term of tabTerms) {
          tabName = labelOf(term, TAB_LABEL_KEYS);
          if (tabName) break;
        }
        if (tabName) {
          actions.push({
            kind: 'tab',
            id: tab.id,
            name: tabName,
            command: 'tab.rename',
          });
        }
      }
    }

    if (!space.named && spaceName) {
      actions.push({
        kind: 'space',
        id: space.id,
        name: spaceName,
        command: 'space.rename',
      });
    }
  }
  return actions;
};
