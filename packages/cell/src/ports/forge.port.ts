import { ForgeError } from '@repo/forge/types';
import type {
  CreateIssueSpec,
  ForgeIssue,
  ForgePrSummary,
  IssueLabel,
  IssueState,
  ListIssuesOptions,
  ListPrsOptions,
  PrCloseOptions,
  PrDetails,
  PrFileStat,
  PrInfo,
  PrMergeMethod,
  PrMergeOptions,
  PrMergeable,
  SetIssueLabelsSpec,
} from '@repo/forge/types';
import type { PrOutcome } from '@repo/contracts/enums';
import type { Body, Section } from '../domain/description.ts';
import type { PrCheck } from '../domain/ci.ts';

export type PublishPrSpec = {
  cwd: string;
  branch: string;
  baseBranch: string;
  title: string;
  /** genba's text only; the adapter keeps whatever a person wrote around it */
  body: Body;
  draft: boolean;
  /** keep the existing PR title untouched when updating an open PR */
  preserveTitle?: boolean;
  /** created when missing and attached; label failures record warnings instead of failing delivery */
  labels?: IssueLabel[];
  /** removed from an open PR when present; label failures record warnings instead of failing delivery */
  removeLabels?: string[];
};

export type AndonIssueSpec = {
  cwd: string;
  orderSlug: string;
  title: string;
  body: readonly Section[];
};

export type ForgeRef = {
  url: string;
  number: number;
};

export type ForgeResult = ForgeRef & {
  /** shown to whoever runs genba; a failed andon issue update keeps its ref */
  warnings: string[];
};

export type ForgePort = {
  publishPr(spec: PublishPrSpec): Promise<ForgeResult>;
  upsertAndonIssue(spec: AndonIssueSpec): Promise<ForgeResult>;
  listIssues(cwd: string, options?: ListIssuesOptions): Promise<ForgeIssue[]>;
  getIssue(cwd: string, issueNumber: number): Promise<ForgeIssue>;
  createIssue(spec: CreateIssueSpec): Promise<ForgeResult>;
  closeIssue(cwd: string, issueNumber: number): Promise<void>;
  commentIssue(cwd: string, issueNumber: number, body: string): Promise<void>;
  setIssueLabels(spec: SetIssueLabelsSpec): Promise<string[]>;
  listPrs(cwd: string, options?: ListPrsOptions): Promise<ForgePrSummary[]>;
  closePr(
    cwd: string,
    prNumber: number,
    options?: PrCloseOptions,
  ): Promise<void>;
  setPrDraft(cwd: string, prNumber: number, isDraft: boolean): Promise<void>;
  getPrStatus(cwd: string, prNumber: number): Promise<PrOutcome>;
  getPrInfo(cwd: string, prNumber: number): Promise<PrInfo>;
  getPrDetails(cwd: string, prNumber: number): Promise<PrDetails>;
  mergePr(
    cwd: string,
    prNumber: number,
    options?: PrMergeOptions,
  ): Promise<void>;
  getPrChecks(cwd: string, prNumber: number): Promise<PrCheck[]>;
  checkAuth(cwd: string): Promise<boolean>;
};

export { ForgeError };
export type {
  CreateIssueSpec,
  ForgeIssue,
  ForgePrSummary,
  IssueState,
  ListIssuesOptions,
  ListPrsOptions,
  PrCloseOptions,
  PrDetails,
  PrFileStat,
  PrInfo,
  PrMergeMethod,
  PrMergeOptions,
  PrMergeable,
  SetIssueLabelsSpec,
};
