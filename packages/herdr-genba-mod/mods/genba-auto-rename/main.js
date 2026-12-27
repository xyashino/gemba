import { View, div } from 'gpui-kit';
import { checking, panes, run, spaces, terminals } from 'herdr';

const POLL_MS = 2000;
const SPACE_LABEL_KEYS = ['herdr.space', 'genba_workspace'];
const TAB_LABEL_KEYS = ['herdr.tab', 'genba_tab'];

const labelOf = (term, keys) => {
  const labels = term?.labels;
  if (!labels || typeof labels !== 'object') return null;
  for (const key of keys) {
    const value = labels[key];
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
};

export default class GenbaAutoRename extends View {
  constructor() {
    super();
    this.attempted = new Set();
  }

  init(_props, cx) {
    if (checking()) return;
    this.sync();
    cx.timer.every(POLL_MS, () => this.sync());
  }

  sync() {
    if (checking()) return;
    const byAddress = new Map();
    for (const term of terminals()) {
      if (typeof term?.address === 'string') {
        byAddress.set(term.address, term);
      }
    }

    const tabToTerms = new Map();
    for (const pane of panes()) {
      if (!pane?.terminal) continue;
      const term = byAddress.get(pane.terminal);
      if (!term || term.labels?.genba !== 'true') continue;
      let list = tabToTerms.get(pane.tab);
      if (!list) {
        list = [];
        tabToTerms.set(pane.tab, list);
      }
      list.push(term);
    }

    for (const space of spaces()) {
      let spaceName = null;
      for (const tab of space.tabs ?? []) {
        const terms = tabToTerms.get(tab.id);
        if (!terms || terms.length === 0) continue;

        if (!spaceName) {
          for (const term of terms) {
            spaceName = labelOf(term, SPACE_LABEL_KEYS);
            if (spaceName) break;
          }
        }

        if (!tab.named) {
          let tabName = null;
          for (const term of terms) {
            tabName = labelOf(term, TAB_LABEL_KEYS);
            if (tabName) break;
          }
          this.renameOnce('tab', tab.id, tabName, 'tab.rename');
        }
      }

      if (!space.named && spaceName) {
        this.renameOnce('space', space.id, spaceName, 'space.rename');
      }
    }
  }

  renameOnce(kind, id, name, command) {
    if (!name) return;
    const key = `${kind}:${id}:${name}`;
    if (this.attempted.has(key)) return;
    this.attempted.add(key);
    try {
      run(command, { id, name });
    } catch {
      this.attempted.delete(key);
    }
  }

  render() {
    return div().size(0);
  }
}
