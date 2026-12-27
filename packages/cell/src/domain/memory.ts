import { basename, join, relative } from 'node:path';
import type { FsPort } from '@repo/host/ports/fs.port';
import type { ProcessPort } from '@repo/host/ports/process.port';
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
const COMMIT_ID = /^[0-9a-f]{4,40}$/i;
const SHORT_SHA_LEN = 7;

export type StaleKnowledgeReason =
  'missing-verified-at' | 'invalid-verified-at' | 'paths-changed';

export type StaleKnowledgePage = {
  path: string;
  verifiedAt: string | null;
  reason: StaleKnowledgeReason;
};

export type ConsolidationPlan = {
  baseRef: string;
  baseShortSha: string;
  staleKnowledge: StaleKnowledgePage[];
  unconsolidatedNotes: string[];
  unconsolidatedDecisions: string[];
  problems: string[];
  needsConsolidation: boolean;
};

export type ConsolidationPlanInput = {
  fs: MemoryFs;
  process: ProcessPort;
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

const linesFrom = (stdout: string): string[] =>
  stdout
    .split('\n')
    .map((line) => toPosixPath(line.trim()))
    .filter((line) => line.length > 0);

const oldestAncestorOf = async (
  process: ProcessPort,
  root: string,
  shas: readonly string[],
): Promise<string | null> => {
  if (shas.length === 0) return null;
  if (shas.length === 1) return shas[0] ?? null;
  const result = await process.run(
    'git',
    ['merge-base', '--octopus', ...shas],
    root,
  );
  if (result.exitCode === 0 && result.stdout.trim().length > 0) {
    return result.stdout.trim();
  }
  return null;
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
  const shortResult = await process.run(
    'git',
    ['rev-parse', `--short=${SHORT_SHA_LEN}`, baseRef],
    root,
  );
  const baseShortSha =
    shortResult.exitCode === 0 && shortResult.stdout.trim().length > 0
      ? shortResult.stdout.trim()
      : baseRef.slice(0, SHORT_SHA_LEN);

  const knowledgePrefix = `${knowledgeDirOf(memoryDir)}/`;
  const notesDir = notesDirOf(memoryDir);
  const notesPrefix = `${notesDir}/`;
  const decisionsDir = decisionsDirOf(memoryDir);
  const decisionsPrefix = `${decisionsDir}/`;

  const files = (await fs.filesAt(join(root, memoryDir))).filter((file) =>
    file.endsWith('.md'),
  );
  const pages = await Promise.all(
    files.map(async (file) => {
      const path = toPosixPath(relative(root, file));
      return parseMemoryPage(path, await fs.readText(file));
    }),
  );

  const knowledgePages = pages
    .filter((page) => page.path.startsWith(knowledgePrefix))
    .sort((a, b) => a.path.localeCompare(b.path));
  const notePaths = pages
    .filter((page) => page.path.startsWith(notesPrefix))
    .map((page) => page.path)
    .sort();
  const decisionPaths = pages
    .filter((page) => page.path.startsWith(decisionsPrefix))
    .map((page) => page.path)
    .sort();

  const staleKnowledge: StaleKnowledgePage[] = [];
  const validVerifiedAt = new Set<string>();

  for (const page of knowledgePages) {
    if (!page.verifiedAt) {
      staleKnowledge.push({
        path: page.path,
        verifiedAt: null,
        reason: 'missing-verified-at',
      });
      continue;
    }
    if (!COMMIT_ID.test(page.verifiedAt)) {
      staleKnowledge.push({
        path: page.path,
        verifiedAt: page.verifiedAt,
        reason: 'invalid-verified-at',
      });
      continue;
    }
    const ancestor = await process.run(
      'git',
      ['merge-base', '--is-ancestor', page.verifiedAt, baseRef],
      root,
    );
    if (ancestor.exitCode !== 0) {
      staleKnowledge.push({
        path: page.path,
        verifiedAt: page.verifiedAt,
        reason: 'invalid-verified-at',
      });
      continue;
    }
    validVerifiedAt.add(page.verifiedAt);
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
        staleKnowledge.push({
          path: page.path,
          verifiedAt: page.verifiedAt,
          reason: 'paths-changed',
        });
      }
    }
  }

  const oldestVerifiedAt = await oldestAncestorOf(process, root, [
    ...validVerifiedAt,
  ]);

  let unconsolidatedNotes: string[];
  let unconsolidatedDecisions: string[];
  if (oldestVerifiedAt === null) {
    unconsolidatedNotes = notePaths;
    unconsolidatedDecisions = decisionPaths;
  } else {
    const diff = await process.run(
      'git',
      [
        'diff',
        '--name-only',
        `${oldestVerifiedAt}..${baseRef}`,
        '--',
        notesDir,
        decisionsDir,
      ],
      root,
    );
    if (diff.exitCode !== 0) {
      unconsolidatedNotes = notePaths;
      unconsolidatedDecisions = decisionPaths;
    } else {
      const changed = new Set(linesFrom(diff.stdout));
      unconsolidatedNotes = notePaths.filter((path) => changed.has(path));
      unconsolidatedDecisions = decisionPaths.filter((path) =>
        changed.has(path),
      );
    }
  }

  const problems = (await memoryProblemsOf(fs, root, memoryDir)).sort();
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
