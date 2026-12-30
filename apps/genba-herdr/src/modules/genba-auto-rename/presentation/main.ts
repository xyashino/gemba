import { View, div } from 'gpui-kit';
import type { ElementBuilder, ViewContext } from 'gpui-kit';
import { checking, panes, run, spaces, terminals } from 'herdr';
import { POLL_MS } from '../configuration/constraints.ts';
import { createAutoRenameController } from '../core/controller.ts';
import type { AutoRenameController } from '../core/controller.ts';

export default class GenbaAutoRename extends View {
  private readonly controller: AutoRenameController;

  constructor() {
    super();
    this.controller = createAutoRenameController((command, args) =>
      run(command, args),
    );
  }

  init(_props: unknown, cx: ViewContext): void {
    if (checking()) return;
    this.sync();
    cx.timer.every(POLL_MS, () => this.sync());
  }

  private sync(): void {
    if (checking()) return;
    this.controller.sync(terminals(), panes(), spaces());
  }

  render(): ElementBuilder {
    return div().size(0);
  }
}
