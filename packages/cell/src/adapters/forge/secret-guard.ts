import { describeFindings, findSecrets } from '@repo/line/secrets';
import type { SecretFinding } from '@repo/line/secrets';
import type { ForgePort } from '#ports/forge.port.ts';
import { ForgeError } from '#ports/forge.port.ts';

const refuse = (findings: readonly SecretFinding[]): void => {
  if (findings.length === 0) return;
  throw new ForgeError(
    `secret found, nothing sent to the forge: ${describeFindings(findings)}`,
  );
};

/** Refuses genba's own title and text before any CLI call; human text already on the forge is not scanned. */
export const guardedForge = (forge: ForgePort): ForgePort => ({
  publishPr: async (spec) => {
    refuse([
      ...findSecrets('PR title', spec.title),
      ...findSecrets('PR body', spec.body.full),
    ]);
    return forge.publishPr(spec);
  },
  upsertAndonIssue: async (spec) => {
    refuse([
      ...findSecrets('issue title', spec.title),
      ...findSecrets('issue body', spec.body.map((s) => s.text).join('\n')),
    ]);
    return forge.upsertAndonIssue(spec);
  },
  listIssues: (cwd, options) => forge.listIssues(cwd, options),
  getIssue: (cwd, issueNumber) => forge.getIssue(cwd, issueNumber),
  createIssue: async (spec) => {
    refuse([
      ...findSecrets('issue title', spec.title),
      ...findSecrets('issue body', spec.body),
    ]);
    return forge.createIssue(spec);
  },
  closeIssue: (cwd, issueNumber) => forge.closeIssue(cwd, issueNumber),
  commentIssue: async (cwd, issueNumber, body) => {
    refuse(findSecrets('issue comment', body));
    return forge.commentIssue(cwd, issueNumber, body);
  },
  setIssueLabels: (spec) => forge.setIssueLabels(spec),
  listPrs: (cwd, options) => forge.listPrs(cwd, options),
  closePr: async (cwd, prNumber, options) => {
    if (options?.comment) {
      refuse(findSecrets('PR close comment', options.comment));
    }
    return forge.closePr(cwd, prNumber, options);
  },
  setPrDraft: (cwd, prNumber, isDraft) =>
    forge.setPrDraft(cwd, prNumber, isDraft),
  getPrStatus: (cwd, prNumber) => forge.getPrStatus(cwd, prNumber),
  getPrInfo: (cwd, prNumber) => forge.getPrInfo(cwd, prNumber),
  getPrDetails: (cwd, prNumber) => forge.getPrDetails(cwd, prNumber),
  mergePr: (cwd, prNumber, options) => forge.mergePr(cwd, prNumber, options),
  getPrChecks: (cwd, prNumber) => forge.getPrChecks(cwd, prNumber),
  checkAuth: (cwd) => forge.checkAuth(cwd),
});
