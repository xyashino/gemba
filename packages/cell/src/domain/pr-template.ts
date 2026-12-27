import type { Part } from './description.ts';
import {
  VERIFICATION,
  VERIFICATION_TITLE,
  isBlank,
  normalizedOf,
  parsePrTemplate,
  sectionEndOf,
  sizeOf,
  verificationProblemsOf,
} from './pr-template-parser.ts';
import type { Item } from './pr-template-parser.ts';

export const PLACEHOLDERS = [
  'summary',
  'changes',
  'decision',
  'verification',
  'audit_output',
  'work_order',
  'builder_report',
  'stations',
  'agent_runs',
] as const;

export const TEMPLATE_LIMIT = 16_384;

export const DEFAULT_PR_TEMPLATE = `## Summary

{{summary}}

## Changes

{{changes}}

## Decision

{{decision}}

## Verification

{{verification}}

<details>
<summary>Audit output</summary>

{{audit_output}}

</details>

<details>
<summary>Work order</summary>

{{work_order}}

</details>

<details>
<summary>Builder report</summary>

{{builder_report}}

</details>

<details>
<summary>Stations</summary>

{{stations}}

</details>

<details>
<summary>Agent runs</summary>

{{agent_runs}}

</details>
`;

const EXTRA_BLANK_LINES = /\n{3,}/g;

export type Placeholder = (typeof PLACEHOLDERS)[number];

export type Field = Part & { name: Placeholder };

const isPlaceholder = (name: string): name is Placeholder =>
  (PLACEHOLDERS as readonly string[]).includes(name);

const renderedOf = (
  item: Item,
  values: Partial<Record<Placeholder, string>>,
): string => {
  if (item.kind === 'placeholder') return values[item.name] ?? '';
  if (item.kind === 'collapsed') {
    return item.raw
      .replace(EXTRA_BLANK_LINES, '\n\n')
      .replace(`{{${item.name}}}`, () => values[item.name] ?? '');
  }
  return item.raw;
};

export const renderPrTemplate = (
  template: string,
  values: Partial<Record<Placeholder, string>>,
): string => {
  const { items, names } = parsePrTemplate(
    normalizedOf(template),
    isPlaceholder,
  );
  const removed = items.map(
    (item) =>
      (item.kind === 'placeholder' || item.kind === 'collapsed') &&
      isBlank(values[item.name] ?? ''),
  );
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item?.kind !== 'heading') continue;
    const end = sectionEndOf(items, index + 1, item.level);
    let held = false;
    let empty = true;
    for (let at = index + 1; at < end; at += 1) {
      const member = items[at];
      if (member?.kind === 'placeholder' || member?.kind === 'collapsed') {
        held = true;
      }
      if (!(
        removed[at] ||
        member?.kind === 'blank' ||
        member?.kind === 'rule'
      )) {
        empty = false;
      }
    }
    if (held && empty) removed[index] = true;
  }
  const kept = items.filter((_, index) => !removed[index]);
  const body = kept
    .filter(
      (item, index) =>
        !(item.kind === 'blank' && kept[index - 1]?.kind === 'blank'),
    )
    .map((item) => renderedOf(item, values))
    .join('\n')
    .trim();
  const verification = (values.verification ?? '').trim();
  const appended =
    names.includes(VERIFICATION) || verification === ''
      ? []
      : [`## ${VERIFICATION_TITLE}\n\n${verification}`];
  return [body, ...appended].filter((part) => part !== '').join('\n\n');
};

export const templateLayout =
  (template: string) =>
  (fields: readonly Field[]): string =>
    renderPrTemplate(
      template,
      Object.fromEntries(fields.map(({ name, text }) => [name, text])),
    );

export const templateProblemsOf = (raw: string): string[] => {
  const template = normalizedOf(raw);
  if (sizeOf(template) > TEMPLATE_LIMIT) {
    return [`template is larger than ${TEMPLATE_LIMIT} bytes`];
  }
  if (isBlank(template)) return ['template is empty'];
  const { items, problems, names } = parsePrTemplate(template, isPlaceholder);
  const counts = new Map<Placeholder, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  const lineProblems = [...problems, ...verificationProblemsOf(items)].sort(
    (a, b) => a.line - b.line,
  );
  return [
    ...lineProblems.map(({ line, message }) => `line ${line}: ${message}`),
    ...[...counts]
      .filter(([, count]) => count > 1)
      .map(
        ([name, count]) =>
          `placeholder {{${name}}} appears ${count} times, at most once allowed`,
      ),
  ];
};
