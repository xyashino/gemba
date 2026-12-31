import type { ForgeProvider } from '@repo/contracts/enums';
import { fitTitle, resolveMarkers } from '@repo/forge/body';
import { createForge } from '@repo/forge/client';
import { detectForgeRemote } from '@repo/forge/detect';
import type { ForgeClient } from '@repo/forge/types';
import { createNodeFs } from '@repo/os-kit/fs/node-fs';
import type { ProcessPort } from '@repo/os-kit/ports/process.port';
import { redactSecrets } from '@repo/line/secrets';
import { blocksBody } from '#domain/description.ts';
import { WIP_TITLE } from '#domain/pr-body.ts';
import { ForgeError } from '#ports/forge.port.ts';
import type { ForgePort } from '#ports/forge.port.ts';
import type { GitPort } from '#ports/git.port.ts';
import { guardedForge } from './secret-guard.ts';

const GENBA_MARKERS = { prefix: 'genba', issueLabel: 'andon' } as const;
const ANDON_LABEL = {
  name: 'genba:andon',
  color: 'D93F0B',
  description: 'Genba escalation waiting for a human',
};
const BODY_LIMITS: Record<ForgeProvider, number> = {
  github: 65_536,
  gitlab: 131_000,
};

export type ForgeRouterDeps = {
  process: ProcessPort;
  git: Pick<GitPort, 'remoteUrl'>;
  /** the manifest's `git` block; whatever it omits comes from the `origin` remote */
  config?: { provider?: ForgeProvider; host?: string };
};

const sizeOf = (text: string): number => new TextEncoder().encode(text).length;

const bodyBudget = (limit: number, title: string, extra = ''): number => {
  const markers = resolveMarkers(GENBA_MARKERS);
  const record = markers.titleRecordOf(fitTitle(title));
  const overhead =
    sizeOf(`${markers.start}\n${record}\n${extra}\n${markers.end}`) + 1;
  return Math.max(0, limit - overhead);
};

export const createForgeRouter = ({
  process,
  git,
  config = {},
}: ForgeRouterDeps): ForgePort => {
  const fs = createNodeFs();
  const resolveAt = async (
    cwd: string,
  ): Promise<{ provider: ForgeProvider; forge: ForgeClient }> => {
    const url = await git.remoteUrl(cwd);
    const remote = url === null ? null : detectForgeRemote(url);
    const provider = config.provider ?? remote?.provider;
    if (!provider) {
      throw new ForgeError(
        'cannot tell the forge from the origin remote: set git.provider',
      );
    }
    const forge = createForge({
      process,
      fs,
      config: {
        provider,
        host: config.host ?? remote?.host,
        redact: redactSecrets,
        markers: GENBA_MARKERS,
      },
    });
    return { provider, forge };
  };

  return guardedForge({
    publishPr: async (spec) => {
      const { provider, forge } = await resolveAt(spec.cwd);
      const budget = bodyBudget(BODY_LIMITS[provider], spec.title);
      return forge.publishPr({
        cwd: spec.cwd,
        branch: spec.branch,
        baseBranch: spec.baseBranch,
        title: spec.title,
        body: spec.body.fit(budget),
        draft: spec.draft,
        wipTitle: WIP_TITLE,
        ...(spec.preserveTitle === undefined
          ? {}
          : { preserveTitle: spec.preserveTitle }),
        ...(spec.labels === undefined ? {} : { labels: spec.labels }),
        ...(spec.removeLabels === undefined
          ? {}
          : { removeLabels: spec.removeLabels }),
      });
    },
    upsertAndonIssue: async (spec) => {
      const { provider, forge } = await resolveAt(spec.cwd);
      const markers = resolveMarkers(GENBA_MARKERS);
      const budget = bodyBudget(
        BODY_LIMITS[provider],
        spec.title,
        `\n\n${markers.issueMarkerOf(spec.orderSlug)}`,
      );
      const result = await forge.upsertIssue({
        cwd: spec.cwd,
        key: spec.orderSlug,
        title: spec.title,
        body: blocksBody(spec.body).fit(budget),
        labels: [ANDON_LABEL],
      });
      return {
        ...result,
        warnings: result.warnings.map((warning) =>
          warning.startsWith('issue not updated:')
            ? `andon ${warning}`
            : warning,
        ),
      };
    },
    listIssues: async (cwd, options) =>
      (await resolveAt(cwd)).forge.listIssues(cwd, options),
    getIssue: async (cwd, issueNumber) =>
      (await resolveAt(cwd)).forge.getIssue(cwd, issueNumber),
    createIssue: async (spec) =>
      (await resolveAt(spec.cwd)).forge.createIssue(spec),
    closeIssue: async (cwd, issueNumber) =>
      (await resolveAt(cwd)).forge.closeIssue(cwd, issueNumber),
    commentIssue: async (cwd, issueNumber, body) =>
      (await resolveAt(cwd)).forge.commentIssue(cwd, issueNumber, body),
    setIssueLabels: async (spec) =>
      (await resolveAt(spec.cwd)).forge.setIssueLabels(spec),
    listPrs: async (cwd, options) =>
      (await resolveAt(cwd)).forge.listPrs(cwd, options),
    closePr: async (cwd, prNumber, options) =>
      (await resolveAt(cwd)).forge.closePr(cwd, prNumber, options),
    setPrDraft: async (cwd, prNumber, isDraft) =>
      (await resolveAt(cwd)).forge.setPrDraft(cwd, prNumber, isDraft),
    getPrStatus: async (cwd, prNumber) =>
      (await resolveAt(cwd)).forge.getPrStatus(cwd, prNumber),
    getPrInfo: async (cwd, prNumber) =>
      (await resolveAt(cwd)).forge.getPrInfo(cwd, prNumber),
    getPrDetails: async (cwd, prNumber) =>
      (await resolveAt(cwd)).forge.getPrDetails(cwd, prNumber),
    mergePr: async (cwd, prNumber, options) =>
      (await resolveAt(cwd)).forge.mergePr(cwd, prNumber, options),
    getPrChecks: async (cwd, prNumber) =>
      (await resolveAt(cwd)).forge.getPrChecks(cwd, prNumber),
    checkAuth: async (cwd) => (await resolveAt(cwd)).forge.checkAuth(cwd),
  });
};
