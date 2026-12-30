declare module 'gpui-kit' {
  export interface FocusHandle {
    focus?(): void;
  }

  export interface KeyEvent {
    key: string;
    key_char?: string;
    modifiers?: {
      shift?: boolean;
      control?: boolean;
      alt?: boolean;
      platform?: boolean;
    };
  }

  export interface ClickEvent {
    stop_propagation?(): void;
  }

  export interface ViewContext {
    notify(): void;
    stop_propagation(): void;
    spawn(task: (cx: ViewContext) => Promise<void> | void): void;
    focus_handle?(): FocusHandle;
    read_from_clipboard?(): string | Promise<string> | null | undefined;
    timer: {
      every(ms: number, cb: (cx: ViewContext) => void): void;
      after(ms: number, cb: (cx: ViewContext) => void): void;
    };
  }

  export interface ElementBuilder {
    id(value: string): this;
    relative(): this;
    absolute(): this;
    top(value: number): this;
    left(value: number): this;
    right(value: number): this;
    bottom(value: number): this;
    flex(): this;
    flex_1(): this;
    flex_none(): this;
    flex_wrap(): this;
    items_center(): this;
    items_baseline(): this;
    justify_center(): this;
    size(value: number): this;
    size_full(): this;
    w(value: number): this;
    w_full(): this;
    min_w(value: number): this;
    max_w(value: number): this;
    h(value: number): this;
    h_full(): this;
    min_h(value: number): this;
    max_h(value: number): this;
    p(value: number): this;
    px(value: number): this;
    py(value: number): this;
    pt(value: number): this;
    pb(value: number): this;
    mx(value: number): this;
    mt(value: number): this;
    gap(value: number): this;
    rounded(value: number): this;
    border_1(): this;
    border_t(value: number): this;
    border_b(value: number): this;
    border_r(value: number): this;
    border_color(color: string): this;
    bg(color: string): this;
    text_size(value: number): this;
    text_color(color: string): this;
    font_medium(): this;
    font_semibold(): this;
    truncate(): this;
    overflow_hidden(): this;
    overflow_y_scroll(): this;
    cursor_pointer(): this;
    tooltip(text: string): this;
    track_focus(handle: FocusHandle): this;
    hover(fn: (style: ElementBuilder) => ElementBuilder | void): this;
    when(
      condition: boolean,
      fn: (el: ElementBuilder) => ElementBuilder | void,
    ): this;
    on_click(handler: (e: ClickEvent, cx: ViewContext) => void): this;
    on_key_down(handler: (e: KeyEvent, cx: ViewContext) => void): this;
    child(node: ElementBuilder | string | null | undefined): this;
    children(nodes: ReadonlyArray<ElementBuilder | string>): this;
  }

  export function div(): ElementBuilder;
  export function image(src: string): ElementBuilder;
  export function svg(src: string): ElementBuilder;

  export abstract class View {
    abstract render(): ElementBuilder;
  }
}

declare module 'gpui-base' {
  import type { ElementBuilder } from 'gpui-kit';
  export function h_flex(): ElementBuilder;
  export function v_flex(): ElementBuilder;
}

declare module 'herdr' {
  export interface ExecOptions {
    on?: string;
    cwd?: string;
    timeout?: number;
  }

  export interface ExecResult {
    code: number;
    stdout: string;
    stderr: string;
  }

  export interface HerdrTab {
    id: string;
    name?: string;
    named?: boolean;
  }

  export interface HerdrSpace {
    id: string;
    name?: string;
    named?: boolean;
    active?: boolean;
    machine?: string | null;
    folder?: string | null;
    tabs?: HerdrTab[];
  }

  export interface HerdrPane {
    tab: string;
    terminal?: string;
  }

  export interface HerdrTerminal {
    address?: string;
    labels?: Record<string, string | undefined>;
  }

  export interface HerdrTheme {
    background?: string;
  }

  export interface HerdrWindow {
    platform?: 'macos' | 'linux' | 'windows' | string;
    visible?: boolean;
  }

  export function checking(): boolean;
  export function exec(
    cmd: string,
    args: readonly string[],
    opts?: ExecOptions,
  ): Promise<ExecResult>;
  export function panes(): HerdrPane[];
  export function props(): Record<string, unknown> | null | undefined;
  export function run(command: string, args?: Record<string, unknown>): void;
  export function setShared(key: string, value: unknown): void;
  export function shared(key: string): unknown;
  export function spaces(): HerdrSpace[];
  export function terminals(): HerdrTerminal[];
  export function theme(): HerdrTheme | null | undefined;
  export function window(): HerdrWindow | null | undefined;
}
