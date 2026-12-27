import type { Placeholder } from './pr-template.ts';

const COLLAPSED_LABELS: readonly string[] = [
  'Audit output',
  'Work order',
  'Builder report',
  'Stations',
  'Agent runs',
];
export const VERIFICATION = 'verification';
export const VERIFICATION_TITLE = 'Verification';
const VERIFICATION_LABEL = /verification/i;
const ANY_LEVEL = 6;
const DETAILS_OPEN = '<details>';
const DETAILS_CLOSE = '</details>';
const SUMMARY_LINE = /^<summary>(.*)<\/summary>$/;
const PLACEHOLDER_LINE = /^\{\{([^{}\n]*)\}\}$/;
const PLACEHOLDER_TOKEN = /\{\{([^{}\n]*)\}\}/g;
const STRAY_BRACES = /\{\{|\}\}/;
const MALFORMED_PLACEHOLDER =
  'malformed placeholder, write {{name}} with a name from .genba/memory/knowledge/forge-delivery-and-safety.md';
const COMMENT = /<!--[\s\S]*?-->/g;
const COMMENT_OPEN = '<!--';
const NON_NEWLINE = /[^\n]/g;
const LINE_ENDING = /\r\n?/g;
const FENCE = /^ {0,3}(?:`{3,}|~{3,})/;
const ATX_HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/;
const ATX_CLOSING = /(?:^|\s+)#+$/;
const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const SETEXT_UNDERLINE = /^ {0,3}(?:=+|-{1,2})[ \t]*$/;
const MARKERS_ONLY = /^(?:(?:[-*+]|\d+[.)]|>|\[[ xX]\])\s*)+$/;

export type Item =
  | { kind: 'blank'; line: number; raw: string }
  | { kind: 'rule'; line: number; raw: string }
  | { kind: 'text'; line: number; raw: string }
  | { kind: 'heading'; line: number; raw: string; level: number; text: string }
  | { kind: 'placeholder'; line: number; raw: string; name: Placeholder }
  | { kind: 'collapsed'; line: number; raw: string; name: Placeholder };

export type Problem = { line: number; message: string };

export type Parsed = {
  items: Item[];
  problems: Problem[];
  names: Placeholder[];
};

const lineNumberAt = (text: string, index: number): number =>
  text.slice(0, index).split('\n').length;

const trimmedAt = (lines: readonly string[], index: number): string =>
  (lines[index] ?? '').trim();

// Comments go before the line grammar applies; newlines stay so line numbers match the file.
const withoutComments = (
  text: string,
): { text: string; problems: Problem[] } => {
  const stripped = text.replace(COMMENT, (comment) =>
    comment.replace(NON_NEWLINE, ''),
  );
  const open = stripped.indexOf(COMMENT_OPEN);
  if (open === -1) return { text: stripped, problems: [] };
  return {
    text:
      stripped.slice(0, open) + stripped.slice(open).replace(NON_NEWLINE, ''),
    problems: [
      {
        line: lineNumberAt(stripped, open),
        message: 'unclosed HTML comment',
      },
    ],
  };
};

const namesIn = (
  lines: readonly string[],
  isPlaceholder: (name: string) => name is Placeholder,
): Placeholder[] =>
  lines.flatMap((line) =>
    [...line.matchAll(PLACEHOLDER_TOKEN)]
      .map((match) => match[1] ?? '')
      .filter(isPlaceholder),
  );

const invalidPlaceholderMessagesOf = (
  text: string,
  isPlaceholder: (name: string) => name is Placeholder,
): string[] => {
  const unknown = [...text.matchAll(PLACEHOLDER_TOKEN)]
    .filter(([, name = '']) => !isPlaceholder(name))
    .map(([token]) => `unknown placeholder ${token}`);
  return STRAY_BRACES.test(text.replace(PLACEHOLDER_TOKEN, ''))
    ? [...unknown, MALFORMED_PLACEHOLDER]
    : unknown;
};

const placeholderMessagesOf = (
  text: string,
  isPlaceholder: (name: string) => name is Placeholder,
): string[] => {
  const misplaced = [...text.matchAll(PLACEHOLDER_TOKEN)]
    .filter(([, name = '']) => isPlaceholder(name))
    .map(([token]) => `placeholder ${token} must stand alone on its line`);
  return [...invalidPlaceholderMessagesOf(text, isPlaceholder), ...misplaced];
};

const nextContentAt = (lines: readonly string[], from: number): number => {
  for (let index = from; index < lines.length; index += 1) {
    if (!isBlank(lines[index] ?? '')) return index;
  }
  return -1;
};

// A collapsed block is exactly: <details>, <summary> with a built-in label, one placeholder other than verification, </details>. Blank lines may sit between.
const collapsedAt = (
  lines: readonly string[],
  open: number,
  isPlaceholder: (name: string) => name is Placeholder,
): { item: Item; next: number } | null => {
  const summary = nextContentAt(lines, open + 1);
  const body = summary === -1 ? -1 : nextContentAt(lines, summary + 1);
  const close = body === -1 ? -1 : nextContentAt(lines, body + 1);
  if (close === -1) return null;
  const label = SUMMARY_LINE.exec(trimmedAt(lines, summary))?.[1] ?? '';
  const name = PLACEHOLDER_LINE.exec(trimmedAt(lines, body))?.[1] ?? '';
  if (
    !COLLAPSED_LABELS.includes(label) ||
    name === VERIFICATION ||
    !isPlaceholder(name) ||
    trimmedAt(lines, close) !== DETAILS_CLOSE
  ) {
    return null;
  }
  return {
    item: {
      kind: 'collapsed',
      line: open + 1,
      raw: lines.slice(open, close + 1).join('\n'),
      name,
    },
    next: close + 1,
  };
};

// The refused block's own problem is reported once; each bad placeholder inside it is named on its line, then the lines up to the close are skipped.
const skipBlockAt = (
  lines: readonly string[],
  open: number,
  problems: Problem[],
  isPlaceholder: (name: string) => name is Placeholder,
): number => {
  const close = lines.findIndex(
    (line, index) => index > open && line.trim() === DETAILS_CLOSE,
  );
  const end = close === -1 ? open + 1 : close + 1;
  lines.slice(open, end).forEach((line, offset) => {
    for (const message of invalidPlaceholderMessagesOf(line, isPlaceholder)) {
      problems.push({ line: open + offset + 1, message });
    }
  });
  return end;
};

const classify = (
  lines: readonly string[],
  index: number,
  problems: Problem[],
  isPlaceholder: (name: string) => name is Placeholder,
): Item | null => {
  const raw = lines[index] ?? '';
  const trimmed = raw.trim();
  const line = index + 1;
  const base = { line, raw };
  const reject = (message: string): null => {
    problems.push({ line, message });
    return null;
  };
  if (trimmed === '') return { kind: 'blank', ...base };
  const alone = PLACEHOLDER_LINE.exec(trimmed)?.[1];
  if (alone !== undefined) {
    return isPlaceholder(alone)
      ? { kind: 'placeholder', name: alone, ...base }
      : reject(`unknown placeholder {{${alone}}}`);
  }
  if (STRAY_BRACES.test(trimmed)) {
    for (const message of placeholderMessagesOf(trimmed, isPlaceholder)) {
      problems.push({ line, message });
    }
    return null;
  }
  if (trimmed.includes('<')) {
    return reject(`raw HTML is not allowed: ${trimmed}`);
  }
  if (FENCE.test(raw)) return reject('code fences are not allowed');
  const atx = ATX_HEADING.exec(raw);
  if (atx !== null) {
    const text = (atx[2] ?? '').replace(ATX_CLOSING, '').trim();
    return text === ''
      ? reject('a heading needs text')
      : { kind: 'heading', level: (atx[1] ?? '').length, text, ...base };
  }
  if (THEMATIC_BREAK.test(raw)) {
    return index === 0 || isBlank(lines[index - 1] ?? '')
      ? { kind: 'rule', ...base }
      : reject(`a thematic break needs a blank line before it: ${trimmed}`);
  }
  if (SETEXT_UNDERLINE.test(raw)) {
    return reject(`a setext underline is not allowed: ${trimmed}`);
  }
  if (MARKERS_ONLY.test(trimmed)) {
    return reject(
      `a line of list, quote or task markers only is not allowed: ${trimmed}`,
    );
  }
  return { kind: 'text', ...base };
};

const holdsVerification = (
  items: readonly Item[],
  from: number,
  to: number,
): boolean =>
  items
    .slice(from, to)
    .some((item) => item.kind === 'placeholder' && item.name === VERIFICATION);

export const isBlank = (text: string): boolean => text.trim() === '';

export const sizeOf = (text: string): number =>
  new TextEncoder().encode(text).length;

export const normalizedOf = (text: string): string =>
  text.replace(LINE_ENDING, '\n');

// A section runs to the next heading of the same or a higher level, subsections included.
export const sectionEndOf = (
  items: readonly Item[],
  from: number,
  level: number,
): number => {
  for (let index = from; index < items.length; index += 1) {
    const item = items[index];
    if (item?.kind === 'heading' && item.level <= level) return index;
  }
  return items.length;
};

export const parsePrTemplate = (
  template: string,
  isPlaceholder: (name: string) => name is Placeholder,
): Parsed => {
  const stripped = withoutComments(template);
  const lines = stripped.text.split('\n');
  const problems = [...stripped.problems];
  const items: Item[] = [];
  let index = 0;
  while (index < lines.length) {
    if (trimmedAt(lines, index) !== DETAILS_OPEN) {
      const item = classify(lines, index, problems, isPlaceholder);
      if (item !== null) items.push(item);
      index += 1;
      continue;
    }
    const block = collapsedAt(lines, index, isPlaceholder);
    if (block === null) {
      problems.push({
        line: index + 1,
        message: `collapsed block must be ${DETAILS_OPEN}, <summary>LABEL</summary> with LABEL one of ${COLLAPSED_LABELS.join(', ')}, one placeholder other than {{verification}}, ${DETAILS_CLOSE}`,
      });
      index = skipBlockAt(lines, index, problems, isPlaceholder);
    } else {
      items.push(block.item);
      index = block.next;
    }
  }
  return { items, problems, names: namesIn(lines, isPlaceholder) };
};

export const verificationProblemsOf = (items: readonly Item[]): Problem[] => {
  const covered = new Set<number>();
  const cover = (from: number, to: number): void => {
    for (let index = from; index < to; index += 1) covered.add(index);
  };
  let holder = -1;
  let holderLevel = ANY_LEVEL;
  items.forEach((item, index) => {
    if (item.kind === 'heading') {
      holder = index;
      holderLevel = item.level;
      if (VERIFICATION_LABEL.test(item.text)) {
        cover(index + 1, sectionEndOf(items, index + 1, item.level));
      }
    }
    if (item.kind === 'placeholder' && item.name === VERIFICATION) {
      cover(holder + 1, sectionEndOf(items, holder + 1, holderLevel));
    }
  });
  const problems: Problem[] = [];
  items.forEach((item, index) => {
    if (item.kind === 'heading' && VERIFICATION_LABEL.test(item.text)) {
      if (item.text !== VERIFICATION_TITLE) {
        problems.push({
          line: item.line,
          message: `verification heading must be exactly "${VERIFICATION_TITLE}", found "${item.text}"`,
        });
      }
      if (
        !holdsVerification(
          items,
          index + 1,
          sectionEndOf(items, index + 1, item.level),
        )
      ) {
        problems.push({
          line: item.line,
          message: `verification heading must hold {{${VERIFICATION}}}`,
        });
      }
    }
    if (!covered.has(index)) return;
    if (item.kind === 'placeholder' && item.name !== VERIFICATION) {
      problems.push({
        line: item.line,
        message: `verification section holds placeholder {{${item.name}}}, only {{${VERIFICATION}}} may stand bare there; put others in a built-in collapsed block`,
      });
    }
    if (item.kind === 'text') {
      problems.push({
        line: item.line,
        message: `verification section holds template text "${item.raw.trim()}", only placeholders, rules, blank lines and built-in collapsed blocks are allowed`,
      });
    }
    if (item.kind === 'heading') {
      problems.push({
        line: item.line,
        message: `verification section holds a heading "${item.text}"`,
      });
    }
  });
  return problems;
};
