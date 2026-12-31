import { parseArgs } from 'node:util';
import type { ForgePort } from '@repo/cell/probes';
import type { Project } from '@repo/contracts/projects.contract';
import type { RepoManifest } from '@repo/line/manifest';
import { z } from 'zod';
import { EXIT } from '#domain/exit-codes.ts';
import type { CliDeps } from '../context.ts';
import { CliError, manifestOf, repoRootOf } from '../context.ts';
import type { DaemonLink } from '../daemon-link.ts';
import { requireDaemon, resolveProjectOf } from '../daemon-link.ts';

type ParseConfig = NonNullable<Parameters<typeof parseArgs>[0]>;
type OptionSpec = NonNullable<ParseConfig['options']>;

type ZodDefLike = {
  type?: string;
  innerType?: z.ZodTypeAny;
  in?: z.ZodTypeAny;
};

export type CommandContext = { deps: CliDeps };
export type DaemonContext = CommandContext & DaemonLink;
export type ProjectContext = DaemonContext & { project: Project };
export type RepoContext = CommandContext & {
  root: string;
  manifest: RepoManifest;
  forge: ForgePort;
};

export type CommandEntry = {
  prefix: readonly string[];
  runRaw: (deps: CliDeps, rest: readonly string[]) => Promise<number> | null;
};

export type CommandInput<
  TArgs extends z.ZodTypeAny,
  TFlags extends z.ZodObject<z.ZodRawShape>,
> = {
  args: z.infer<TArgs>;
  flags: z.infer<TFlags>;
};

export type CommandSpec<
  TArgs extends z.ZodTypeAny,
  TFlags extends z.ZodObject<z.ZodRawShape>,
  TResult,
  TCtx extends CommandContext,
> = {
  prefix: readonly string[];
  summary: string;
  args?: TArgs;
  flags?: TFlags;
  json?: boolean;
  handler: (
    input: CommandInput<TArgs, TFlags>,
    ctx: TCtx,
  ) => Promise<TResult> | TResult;
  format?: (result: TResult) => string;
};

export type CommandDefinition<
  TArgs extends z.ZodTypeAny,
  TFlags extends z.ZodObject<z.ZodRawShape>,
  TResult,
  TCtx extends CommandContext,
> = CommandEntry & {
  readonly summary: string;
  run: (
    input: CommandInput<TArgs, TFlags>,
    ctx: TCtx,
  ) => Promise<TResult> | TResult;
};

export class CliArgumentError extends CliError {}

const defOf = (schema: unknown): ZodDefLike | undefined => {
  if (typeof schema !== 'object' || schema === null || !('_zod' in schema)) {
    return undefined;
  }
  const zodMeta = schema._zod;
  if (typeof zodMeta !== 'object' || zodMeta === null || !('def' in zodMeta)) {
    return undefined;
  }
  const def = zodMeta.def;
  return typeof def === 'object' && def !== null ? def : undefined;
};

const isBooleanSchema = (schema: unknown): boolean => {
  const def = defOf(schema);
  if (def === undefined) return false;
  if (def.type === 'boolean') return true;
  if (
    def.type === 'optional' ||
    def.type === 'default' ||
    def.type === 'prefault' ||
    def.type === 'nullable' ||
    def.type === 'readonly' ||
    def.type === 'catch'
  ) {
    return def.innerType !== undefined && isBooleanSchema(def.innerType);
  }
  if (def.type === 'pipe') {
    return def.in !== undefined && isBooleanSchema(def.in);
  }
  return false;
};

const parseArgsOptionsOf = (
  flagsSchema: z.ZodObject<z.ZodRawShape> | undefined,
  hasJson: boolean,
): OptionSpec => {
  const options: OptionSpec = {};
  if (flagsSchema !== undefined) {
    for (const [key, field] of Object.entries(flagsSchema.shape)) {
      options[key] = isBooleanSchema(field as z.ZodTypeAny)
        ? { type: 'boolean', default: false }
        : { type: 'string' };
    }
  }
  if (hasJson && options.json === undefined) {
    options.json = { type: 'boolean', default: false };
  }
  return options;
};

const formatIssues = (issues: readonly z.core.$ZodIssue[]): string =>
  issues
    .map((issue) =>
      issue.path.length > 0
        ? `${issue.path.join('.')}: ${issue.message}`
        : issue.message,
    )
    .join('; ');

const parseAndValidate = <
  TArgs extends z.ZodTypeAny,
  TFlags extends z.ZodObject<z.ZodRawShape>,
  TResult,
  TCtx extends CommandContext,
>(
  rest: readonly string[],
  spec: CommandSpec<TArgs, TFlags, TResult, TCtx>,
): { args: z.infer<TArgs>; flags: z.infer<TFlags>; json: boolean } => {
  const hasJson = spec.json === true;
  const options = parseArgsOptionsOf(spec.flags, hasJson);
  const parsed = parseArgs({
    args: [...rest],
    allowPositionals: true,
    options,
  });
  const argsSchema = spec.args ?? z.tuple([]);
  const argsResult = argsSchema.safeParse(parsed.positionals);
  if (!argsResult.success) {
    throw new CliArgumentError(
      `invalid arguments: ${formatIssues(argsResult.error.issues)}`,
    );
  }
  const rawValues: Record<string, unknown> = { ...parsed.values };
  const json = hasJson && Boolean(rawValues.json);
  if (hasJson && !(spec.flags !== undefined && 'json' in spec.flags.shape)) {
    delete rawValues.json;
  }
  const flagsSchema = spec.flags ?? z.object({});
  const flagsResult = flagsSchema.safeParse(rawValues);
  if (!flagsResult.success) {
    throw new CliArgumentError(
      `invalid flags: ${formatIssues(flagsResult.error.issues)}`,
    );
  }
  return {
    args: argsResult.data as z.infer<TArgs>,
    flags: flagsResult.data as z.infer<TFlags>,
    json,
  };
};

export const createCommandFactory = <TCtx extends CommandContext>(
  resolveContext: (
    deps: CliDeps,
    flags: Record<string, unknown>,
  ) => Promise<TCtx> | TCtx,
) => {
  return <
    TArgs extends z.ZodTypeAny = z.ZodTuple<[], null>,
    TFlags extends z.ZodObject<z.ZodRawShape> = z.ZodObject<
      Record<string, never>
    >,
    TResult = number | void,
  >(
    spec: CommandSpec<TArgs, TFlags, TResult, TCtx>,
  ): CommandDefinition<TArgs, TFlags, TResult, TCtx> => ({
    prefix: spec.prefix,
    summary: spec.summary,
    run: spec.handler,
    runRaw: async (deps, rest) => {
      const { args, flags, json } = parseAndValidate(rest, spec);
      const ctx = await resolveContext(deps, flags as Record<string, unknown>);
      const result = await spec.handler({ args, flags }, ctx);
      if (spec.format !== undefined) {
        deps.out(json ? JSON.stringify(result, null, 2) : spec.format(result));
        return EXIT.ok;
      }
      return typeof result === 'number' ? result : EXIT.ok;
    },
  });
};

export const cliCommand = createCommandFactory<CommandContext>((deps) => ({
  deps,
}));

export const daemonCommand = createCommandFactory<DaemonContext>(
  async (deps) => ({
    deps,
    ...(await requireDaemon(deps)),
  }),
);

export const projectCommand = createCommandFactory<ProjectContext>(
  async (deps, flags) => {
    const link = await requireDaemon(deps);
    const projectFlag =
      typeof flags.project === 'string' ? flags.project : undefined;
    const project = await resolveProjectOf(deps, link.api, projectFlag);
    return { deps, ...link, project };
  },
);

export const repoCommand = createCommandFactory<RepoContext>(async (deps) => {
  const root = await repoRootOf(deps);
  const manifest = await manifestOf(deps, root);
  const forge = deps.forgeOf(manifest);
  return { deps, root, manifest, forge };
});
