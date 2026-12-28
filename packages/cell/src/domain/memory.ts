import { basename, join, relative } from 'node:path';
import type { FsPort } from '@repo/os-kit/ports/fs.port';
import type { ProcessPort } from '@repo/os-kit/ports/process.port';
import { brokenMemoryLinks, parseMemoryPage } from '@repo/line/memory';
import type { MemoryPage } from '@repo/line/memory';
import {
  DATA_DIR,
  KNOWLEDGE_DIR,
  NOTES_DIR,
  decisionsDirOf,
  isEscapingPath,
  knowledgeDirOf,
  notesDirOf,
  toPosixPath,
} from '@repo/line/runtime-paths';

const SOURCED_DIRS = [KNOWLEDGE_DIR, NOTES_DIR];
// A verifiedAt starting with "--" would be read by git as an option.
const COMMIT_ID = /^[0-9a-f]{4,40}$/i;

export type ConsolidationPlan = {
  baseRef: string;
  baseShortSha: string;
  staleKnowledge: string[];
  unconsolidatedNotes: string[];
  unconsolidatedDecisions: string[];
  problems: string[];
  needsConsolidation: boolean;
};

export type ConsolidationPlanInput = {
  fs: MemoryFs;
  process: Pick<ProcessPort, 'run'>;
  root: string;
  memoryDir: string;
  baseRef: string;
};

type MemoryFs = Pick<FsPort, 'filesAt' | 'readText'>;

const isRepoFile = async (
  fs: MemoryFs,
  root: string,
  source: string,
): Promise<boolean> => {
  if (isEscapingPath(source) || source.startsWith(`${DATA_DIR}/`)) {
    return false;
  }
  const path = join(root, source);
  const found = await fs.filesAt(path);
  return found.length === 1 && found[0] === path;
};

const pageProblemsOf = async (
  fs: MemoryFs,
  root: string,
  memoryDir: string,
  path: string,
  markdown: string,
): Promise<string[]> => {
  const { title, summary, why, sources } = parseMemoryPage(path, markdown);
  const needsSources = SOURCED_DIRS.some((dir) =>
    path.startsWith(`${memoryDir}/${dir}/`),
  );
  const required = path.startsWith(`${decisionsDirOf(memoryDir)}/`)
    ? { summary, why }
    : {
        title,
        summary,
        ...(needsSources ? { sources: sources.length > 0 } : {}),
      };
  const missing = Object.entries(required)
    .filter(([, value]) => !value)
    .map(([key]) => key);
  const problems = missing.map((key) => `missing "${key}" in ${path}`);
  if (needsSources) {
    for (const source of sources) {
      if (!(await isRepoFile(fs, root, source))) {
        problems.push(
          `source "${source}" in ${path} is not a file in the repo`,
        );
      }
    }
  }
  return problems;
};

// A decision is replaced when a newer one names it in `supersedes`.
const replacementProblemsOf = (
  memoryDir: string,
  pages: readonly MemoryPage[],
): string[] => {
  const decisionsDir = `${decisionsDirOf(memoryDir)}/`;
  const decisions = pages.filter(({ path }) => path.startsWith(decisionsDir));
  const known = new Set(decisions.map(({ path }) => path));
  const replacedBy = new Map<string, string>();
  const problems: string[] = [];
  for (const { path, supersedes } of decisions) {
    if (supersedes === undefined) continue;
    const replaced = `${decisionsDir}${basename(supersedes, '.md')}.md`;
    if (known.has(replaced)) replacedBy.set(replaced, path);
    else problems.push(`unknown "supersedes" ${supersedes} in ${path}`);
  }
  for (const { path, sources } of pages) {
    // Sessions and decisions are history, so they may point at replaced ones.
    if (!SOURCED_DIRS.some((dir) => path.startsWith(`${memoryDir}/${dir}/`))) {
      continue;
    }
    for (const source of sources) {
      const next = replacedBy.get(source);
      if (next !== undefined) {
        problems.push(`source "${source}" is superseded by ${next} in ${path}`);
      }
    }
  }
  return problems;
};

const linesOf = (stdout: string): string[] =>
  stdout
    .split('\n')
    .map((line) => toPosixPath(line.trim()))
    .filter((line) => line.length > 0);

const findOldestAncestor = async (
  process: Pick<ProcessPort, 'run'>,
  root: string,
  candidates: readonly string[],
): Promise<string | undefined> => {
  const unique = [...new Set(candidates)];
  if (unique.length === 0) return undefined;
  if (unique.length === 1) return unique[0];
  let oldest = unique[0]!;
  for (const candidate of unique.slice(1)) {
    const ancestor = await process.run(
      'git',
      ['merge-base', '--is-ancestor', candidate, oldest],
      root,
    );
    if (ancestor.exitCode === 0) {
      oldest = candidate;
      continue;
    }
    const reverse = await process.run(
      'git',
      ['merge-base', '--is-ancestor', oldest, candidate],
      root,
    );
    if (reverse.exitCode !== 0) {
      const common = await process.run(
        'git',
        ['merge-base', oldest, candidate],
        root,
      );
      if (common.exitCode === 0 && common.stdout.trim().length > 0) {
        oldest = common.stdout.trim();
      }
    }
  }
  return oldest;
};

/** Broken links, missing frontmatter, sources that are no repo file or were replaced. */
export const memoryProblemsOf = async (
  fs: MemoryFs,
  root: string,
  memoryDir: string,
): Promise<string[]> => {
  const files = await fs.filesAt(join(root, memoryDir));
  const paths = files.map((file) => toPosixPath(relative(root, file)));
  const known = new Set(paths);
  const problems: string[] = [];
  const pages: MemoryPage[] = [];
  for (const [index, path] of paths.entries()) {
    if (!path.endsWith('.md')) continue;
    const markdown = await fs.readText(files[index]!);
    pages.push(parseMemoryPage(path, markdown));
    problems.push(
      ...brokenMemoryLinks(path, markdown, memoryDir, known).map(
        (target) => `broken memory link "${target}" in ${path}`,
      ),
      ...(await pageProblemsOf(fs, root, memoryDir, path, markdown)),
    );
  }
  return [...problems, ...replacementProblemsOf(memoryDir, pages)];
};

/** Compute stale knowledge pages, unconsolidated notes/decisions, and memory problems against baseRef. */
export const consolidationPlanOf = async ({
  fs,
  process,
  root,
  memoryDir,
  baseRef,
}: ConsolidationPlanInput): Promise<ConsolidationPlan> => {
  const shortOut = await process.run(
    'git',
    ['rev-parse', '--short=7', baseRef],
    root,
  );
  const baseShortSha =
    shortOut.exitCode === 0 ? shortOut.stdout.trim() : baseRef;
  const files = await fs.filesAt(join(root, memoryDir));
  const knowledgePrefix = `${knowledgeDirOf(memoryDir)}/`;
  const notesPrefix = `${notesDirOf(memoryDir)}/`;
  const decisionsPrefix = `${decisionsDirOf(memoryDir)}/`;

  const knowledgePages: MemoryPage[] = [];
  const allNotes: string[] = [];
  const allDecisions: string[] = [];

  for (const file of files) {
    const path = toPosixPath(relative(root, file));
    if (!path.endsWith('.md')) continue;
    if (path.startsWith(knowledgePrefix)) {
      const markdown = await fs.readText(file);
      knowledgePages.push(parseMemoryPage(path, markdown));
    } else if (path.startsWith(notesPrefix)) {
      allNotes.push(path);
    } else if (path.startsWith(decisionsPrefix)) {
      allDecisions.push(path);
    }
  }

  const staleKnowledge: string[] = [];
  const validAncestors: string[] = [];

  for (const page of [...knowledgePages].sort((a, b) =>
    a.path.localeCompare(b.path),
  )) {
    if (!page.verifiedAt || !COMMIT_ID.test(page.verifiedAt)) {
      staleKnowledge.push(page.path);
      continue;
    }
    const ancestor = await process.run(
      'git',
      ['merge-base', '--is-ancestor', page.verifiedAt, baseRef],
      root,
    );
    if (ancestor.exitCode !== 0) {
      staleKnowledge.push(page.path);
      continue;
    }
    validAncestors.push(page.verifiedAt);
    if (page.paths.length > 0) {
      const diff = await process.run(
        'git',
        [
          'diff',
          '--stat',
          `${page.verifiedAt}..${baseRef}`,
          '--',
          ...page.paths,
        ],
        root,
      );
      if (diff.exitCode === 0 && diff.stdout.trim().length > 0) {
        staleKnowledge.push(page.path);
      }
    }
  }

  const oldestVerifiedAt = await findOldestAncestor(
    process,
    root,
    validAncestors,
  );
  let unconsolidatedNotes: string[];
  let unconsolidatedDecisions: string[];

  if (oldestVerifiedAt === undefined) {
    unconsolidatedNotes = [...allNotes].sort();
    unconsolidatedDecisions = [...allDecisions].sort();
  } else {
    const changed = async (dir: string): Promise<string[]> => {
      const diff = await process.run(
        'git',
        [
          'diff',
          '--name-only',
          '--diff-filter=AM',
          `${oldestVerifiedAt}..${baseRef}`,
          '--',
          dir,
        ],
        root,
      );
      if (diff.exitCode !== 0) return [];
      return linesOf(diff.stdout)
        .filter((path) => path.endsWith('.md'))
        .sort();
    };
    unconsolidatedNotes = await changed(notesDirOf(memoryDir));
    unconsolidatedDecisions = await changed(decisionsDirOf(memoryDir));
  }

  const problems = await memoryProblemsOf(fs, root, memoryDir);
  const needsConsolidation =
    staleKnowledge.length > 0 ||
    unconsolidatedNotes.length > 0 ||
    unconsolidatedDecisions.length > 0 ||
    problems.length > 0;

  return {
    baseRef,
    baseShortSha,
    staleKnowledge,
    unconsolidatedNotes,
    unconsolidatedDecisions,
    problems,
    needsConsolidation,
  };
};
