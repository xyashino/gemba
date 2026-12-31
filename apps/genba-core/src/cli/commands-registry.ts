import { parseArgs } from 'node:util';
import { INCIDENT_RESOLUTIONS } from '@repo/contracts/enums';
import { runCellList, runCellScale } from './commands/cells.ts';
import { runChecks } from './commands/checks.ts';
import { runClean } from './commands/clean.ts';
import { runScale, runStart, runStop, runWatch } from './commands/daemon.ts';
import { runDoctor } from './commands/doctor.ts';
import { runEndpoint } from './commands/endpoint.ts';
import { runIncidentList, runIncidentResolve } from './commands/incidents.ts';
import { runInit } from './commands/init.ts';
import {
  runCancel,
  runCreate,
  runImport,
  runInbox,
  runOrder,
  runOrderClose,
  runOrderUnlock,
  runPublish,
  runQueue,
  runRun,
} from './commands/orders.ts';
import { runPlanImport, runPlanUnlock } from './commands/plans.ts';
import {
  runPrClose,
  runPrDraft,
  runPrList,
  runPrMerge,
  runPrView,
} from './commands/pr.ts';
import {
  runProjectAdd,
  runProjectList,
  runProjectRm,
} from './commands/projects.ts';
import {
  runServerStart,
  runServerStatus,
  runServerStop,
} from './commands/server.ts';
import { runStats } from './commands/stats.ts';
import { runSync } from './commands/sync.ts';
import {
  runTunnelConnect,
  runTunnelDisconnect,
  runTunnelStatus,
} from './commands/tunnel.ts';
import { REPO_ENV, runUpdate } from './commands/update.ts';
import { runWatchFull } from './commands/watch-full.ts';
import { runMemoryConsolidate } from '../standalone/memory-consolidate.ts';
import { runRebase } from '../standalone/rebase.ts';
import type { CliDeps } from './context.ts';
import { CliError } from './context.ts';

export const USAGE = `usage: gc <command>
  --version, -v                print the CLI version and build commit

Server / Projects / Cells:
  server start [--cells <n>] [--port <n>]
                               start the host gc server
  server stop                  stop cells and the host gc server
  server status [--json]       report host gc server status
  project add [<path>] [--adapter git-forge|dir] [--name <id>] [--max-cells <n>] [--json]
                               register a project on the host gc server
  project ls [--json]          list registered projects
  project rm <id> [--force] [--json]
                               unregister a project
  cell ls [--json]             list active cells on the host gc server
  cell scale <cells> [--force] change the number of cells (--force kills running cells)

Lifecycle:
  init [--force]               detect the repo and write .genba/config.json
  doctor [--test-pr] [--fix] [--dry-run] [--json]
                               check config, runners, forge login, server
  start [cells]                start the server with N cells
  stop                         stop cells and the server
  scale <cells> [--force]      change the number of cells (--force kills running cells)
  stats [--project <id>] [--json] [--line <name>] [--since <iso|duration>]
                               aggregate job cost, token, duration, and retry stats
  watch [--project <id>] [--json]
                               stream server events
  watch --full [--project <id>] [--clear] [--cell <name>] [--order <slug>]
                               Cell history in detail, then live
  clean [--project <id>] [--dry-run] [--json]
                               remove closed runs and worktrees and branches of
                               closed or merged orders
  update [--check] [--json] [--repo <path>] [--force] [--no-restart]
                               update from GitHub Releases or a local Genba checkout,
                               restart an idle server (--force: also a busy one)

Orders:
  order ls|list [--project <id>] [--since <iso|duration>] [--until <iso|duration>] [--limit <n>] [--all] [--json]
                               list recent orders (default: last 7d, limit 5)
  order show <slug> [--json]   show one order
  order inbox [--json]         list open order issues against daemon queue and lines
  order create --title <title> [--slug <slug>] [--line <line>] [--priority <p>] [--parent <slug|#n>] [--type <t>] [--body <text> | --body-stdin] [--input <json>] [--import] [--json]
                               create a forge order issue and optionally import it
  order import [<issue>...] [--json]
                               sync open labeled issues, or import the given issue numbers
  order publish [<path>...] [--dry-run] [--delete] [--import] [--json]
                               publish local orders/*.md files as forge issues in dependency order
  order run <#issue|issue> [--no-deliver]
                               queue one order issue on the daemon and follow it to the end
  order cancel <slug>          cancel an order
  order close <issue> [--json] close an open forge order issue
  order unlock <issue> [--project <id>] [--json]
                               release an order lock ref and clear active host/status labels
  plan import <plan> [--project <id>] [--json]
                               atomically claim and import all open issues in a plan
  plan unlock <plan> [--project <id>] [--json]
                               release a plan lock ref and clear active host/status labels

PRs:
  pr list [--base <branch>] [--state open|closed|merged|all] [--project <id>] [--json]
                               list PRs enriched with order metadata
  pr view <slug|pr-number> [--project <id>] [--json]
                               show PR details, CI checks and evidence files
  pr close <slug|pr-number> [--reason <text>] [--project <id>] [--json]
                               close a PR and sync linked delivered order state
  pr draft <slug|pr-number> [--ready] [--project <id>] [--json]
                               mark a PR as draft or ready for review
  pr merge <slug> [--project <id>] [--method squash|rebase|merge] [--no-delete-branch] [--json]
                               merge a delivered PR and sync Factory state
  pr checks [--json]           CI result of each delivered PR
  pr sync [--json]             record merged or closed PRs of delivered orders
  pr rebase [slug|pr] [--line <name>] [--dry-run] [--json]
                               rebase conflicting or behind delivered PRs

Incidents:
  incident ls|list [--project <id>] [--all] [--json]
                               list open incidents
  incident resolve <id> <resolution> [--step <station>] [--diagnosis <text>]
                               resolution: ${INCIDENT_RESOLUTIONS.join('|')}

Tunnel / Memory:
  tunnel connect [--ssh <target>] [--idle-ms <ms>] [--json]
                               open or reuse a host/SSH loopback tunnel
  tunnel status [--ssh <target>] [--idle-ms <ms>] [--json]
                               report cached tunnel state without spawning SSH
  tunnel disconnect [--ssh <target>] [--json]
                               close a cached SSH tunnel and remove its entry
  memory consolidate [--line <name>] [--base <ref>] [--dry-run] [--no-pr] [--json]
                               consolidate notes and decisions into knowledge/`;

type ParseConfig = NonNullable<Parameters<typeof parseArgs>[0]>;
type OptionSpec = NonNullable<ParseConfig['options']>;

type ParsedFor<TOptions extends OptionSpec> = ReturnType<
  typeof parseArgs<{ options: TOptions; allowPositionals: true }>
>;

export type CommandEntry = {
  prefix: readonly string[];
  run: (deps: CliDeps, rest: readonly string[]) => Promise<number> | null;
};

const defineCommand = <const TOptions extends OptionSpec>(
  prefix: readonly string[],
  options: TOptions,
  handler: (
    deps: CliDeps,
    parsed: ParsedFor<TOptions>,
  ) => Promise<number> | null,
): CommandEntry => ({
  prefix,
  run: (deps, rest) => {
    const parsed = parseArgs({
      args: [...rest],
      allowPositionals: true,
      options,
    }) as ParsedFor<TOptions>;
    return handler(deps, parsed);
  },
});

const stringOpt = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

const commandsList = (): readonly CommandEntry[] => [
  defineCommand(
    ['server', 'start'],
    {
      cells: { type: 'string' },
      port: { type: 'string' },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runServerStart(deps, {
            cells: stringOpt(values.cells),
            port: stringOpt(values.port),
          })
        : null,
  ),
  defineCommand(['server', 'stop'], {}, (deps, { positionals }) =>
    positionals.length === 0 ? runServerStop(deps) : null,
  ),
  defineCommand(
    ['server', 'status'],
    { json: { type: 'boolean', default: false } },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runServerStatus(deps, { json: Boolean(values.json) })
        : null,
  ),
  defineCommand(
    ['project', 'add'],
    {
      adapter: { type: 'string' },
      name: { type: 'string' },
      'max-cells': { type: 'string' },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length <= 1
        ? runProjectAdd(deps, {
            path: positionals[0],
            adapter: stringOpt(values.adapter),
            name: stringOpt(values.name),
            maxCells: stringOpt(values['max-cells']),
            json: Boolean(values.json),
          })
        : null,
  ),
  defineCommand(
    ['project', 'ls'],
    { json: { type: 'boolean', default: false } },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runProjectList(deps, { json: Boolean(values.json) })
        : null,
  ),
  defineCommand(
    ['project', 'rm'],
    {
      force: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) => {
      const [id] = positionals;
      return positionals.length === 1 && id !== undefined
        ? runProjectRm(deps, id, {
            force: Boolean(values.force),
            json: Boolean(values.json),
          })
        : null;
    },
  ),
  defineCommand(
    ['cell', 'ls'],
    { json: { type: 'boolean', default: false } },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runCellList(deps, { json: Boolean(values.json) })
        : null,
  ),
  defineCommand(
    ['cell', 'scale'],
    { force: { type: 'boolean', default: false } },
    (deps, { values, positionals }) => {
      const [count] = positionals;
      return positionals.length === 1 && count !== undefined
        ? runCellScale(deps, count, { force: Boolean(values.force) })
        : null;
    },
  ),
  defineCommand(
    ['init'],
    { force: { type: 'boolean', default: false } },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runInit(deps, { force: Boolean(values.force) })
        : null,
  ),
  defineCommand(
    ['doctor'],
    {
      json: { type: 'boolean', default: false },
      'test-pr': { type: 'boolean', default: false },
      fix: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) => {
      if (positionals.length !== 0) return null;
      if (values['test-pr'] && values.fix) {
        throw new CliError('--test-pr cannot be combined with --fix');
      }
      if (values['dry-run'] && !values.fix) {
        throw new CliError('--dry-run requires --fix');
      }
      return runDoctor(deps, {
        json: Boolean(values.json),
        testPr: Boolean(values['test-pr']),
        fix: Boolean(values.fix),
        dryRun: Boolean(values['dry-run']),
      });
    },
  ),
  defineCommand(
    ['__endpoint'],
    { json: { type: 'boolean', default: false } },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runEndpoint(deps, { json: Boolean(values.json) })
        : null,
  ),
  defineCommand(['start'], {}, (deps, { positionals }) =>
    positionals.length <= 1 ? runStart(deps, positionals[0]) : null,
  ),
  defineCommand(['stop'], {}, (deps, { positionals }) =>
    positionals.length === 0 ? runStop(deps) : null,
  ),
  defineCommand(
    ['scale'],
    { force: { type: 'boolean', default: false } },
    (deps, { values, positionals }) => {
      const [count] = positionals;
      return positionals.length === 1 && count !== undefined
        ? runScale(deps, count, { force: Boolean(values.force) })
        : null;
    },
  ),
  defineCommand(
    ['stats'],
    {
      json: { type: 'boolean', default: false },
      project: { type: 'string', short: 'p' },
      line: { type: 'string' },
      since: { type: 'string' },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runStats(deps, {
            json: Boolean(values.json),
            project: stringOpt(values.project),
            line: stringOpt(values.line),
            since: stringOpt(values.since),
          })
        : null,
  ),
  defineCommand(
    ['watch'],
    {
      json: { type: 'boolean', default: false },
      project: { type: 'string', short: 'p' },
      full: { type: 'boolean', default: false },
      clear: { type: 'boolean', default: false },
      cell: { type: 'string' },
      order: { type: 'string' },
    },
    (deps, { values, positionals }) => {
      if (positionals.length !== 0) return null;
      if (values.full) {
        return values.json
          ? null
          : runWatchFull(
              deps,
              {
                cell: stringOpt(values.cell),
                order: stringOpt(values.order),
              },
              {
                clear: Boolean(values.clear),
                project: stringOpt(values.project),
              },
            );
      }
      return values.cell === undefined &&
        values.order === undefined &&
        !values.clear
        ? runWatch(deps, {
            json: Boolean(values.json),
            project: stringOpt(values.project),
          })
        : null;
    },
  ),
  defineCommand(
    ['clean'],
    {
      project: { type: 'string', short: 'p' },
      'dry-run': { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runClean(deps, {
            project: stringOpt(values.project),
            dryRun: Boolean(values['dry-run']),
            json: Boolean(values.json),
          })
        : null,
  ),
  defineCommand(
    ['update'],
    {
      repo: { type: 'string' },
      force: { type: 'boolean', default: false },
      'no-restart': { type: 'boolean', default: false },
      check: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runUpdate(deps, {
            repo: stringOpt(values.repo) || process.env[REPO_ENV] || undefined,
            force: Boolean(values.force),
            noRestart: Boolean(values['no-restart']),
            check: Boolean(values.check),
            json: Boolean(values.json),
          })
        : null,
  ),
  defineCommand(
    ['order', 'ls'],
    {
      json: { type: 'boolean', default: false },
      project: { type: 'string', short: 'p' },
      since: { type: 'string' },
      until: { type: 'string' },
      limit: { type: 'string' },
      all: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runQueue(deps, {
            json: Boolean(values.json),
            project: stringOpt(values.project),
            since: stringOpt(values.since),
            until: stringOpt(values.until),
            limit: stringOpt(values.limit),
            all: Boolean(values.all),
          })
        : null,
  ),
  defineCommand(
    ['order', 'list'],
    {
      json: { type: 'boolean', default: false },
      project: { type: 'string', short: 'p' },
      since: { type: 'string' },
      until: { type: 'string' },
      limit: { type: 'string' },
      all: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runQueue(deps, {
            json: Boolean(values.json),
            project: stringOpt(values.project),
            since: stringOpt(values.since),
            until: stringOpt(values.until),
            limit: stringOpt(values.limit),
            all: Boolean(values.all),
          })
        : null,
  ),
  defineCommand(
    ['order', 'show'],
    { json: { type: 'boolean', default: false } },
    (deps, { values, positionals }) => {
      const [slug] = positionals;
      return positionals.length === 1 && slug !== undefined
        ? runOrder(deps, slug, { json: Boolean(values.json) })
        : null;
    },
  ),
  defineCommand(
    ['order', 'inbox'],
    { json: { type: 'boolean', default: false } },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runInbox(deps, { json: Boolean(values.json) })
        : null,
  ),
  defineCommand(
    ['order', 'create'],
    {
      title: { type: 'string' },
      slug: { type: 'string' },
      line: { type: 'string' },
      priority: { type: 'string' },
      parent: { type: 'string' },
      type: { type: 'string' },
      body: { type: 'string' },
      'body-stdin': { type: 'boolean', default: false },
      input: { type: 'string' },
      import: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runCreate(deps, {
            title: stringOpt(values.title),
            slug: stringOpt(values.slug),
            line: stringOpt(values.line),
            priority: stringOpt(values.priority),
            parent: stringOpt(values.parent),
            type: stringOpt(values.type),
            body: stringOpt(values.body),
            bodyStdin: Boolean(values['body-stdin']),
            input: stringOpt(values.input),
            import: Boolean(values.import),
            json: Boolean(values.json),
          })
        : null,
  ),
  defineCommand(
    ['order', 'import'],
    { json: { type: 'boolean', default: false } },
    (deps, { values, positionals }) =>
      runImport(deps, positionals, { json: Boolean(values.json) }),
  ),
  defineCommand(
    ['order', 'publish'],
    {
      'dry-run': { type: 'boolean', default: false },
      delete: { type: 'boolean', default: false },
      import: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      runPublish(deps, positionals, {
        dryRun: Boolean(values['dry-run']),
        delete: Boolean(values.delete),
        import: Boolean(values.import),
        json: Boolean(values.json),
      }),
  ),
  defineCommand(
    ['order', 'run'],
    { 'no-deliver': { type: 'boolean', default: false } },
    (deps, { values, positionals }) => {
      const [file] = positionals;
      return positionals.length === 1 && file !== undefined
        ? runRun(deps, file, { noDeliver: Boolean(values['no-deliver']) })
        : null;
    },
  ),
  defineCommand(['order', 'cancel'], {}, (deps, { positionals }) => {
    const [slug] = positionals;
    return positionals.length === 1 && slug !== undefined
      ? runCancel(deps, slug)
      : null;
  }),
  defineCommand(
    ['order', 'close'],
    { json: { type: 'boolean', default: false } },
    (deps, { values, positionals }) => {
      const [issue] = positionals;
      return positionals.length === 1 && issue !== undefined
        ? runOrderClose(deps, issue, { json: Boolean(values.json) })
        : null;
    },
  ),
  defineCommand(
    ['order', 'unlock'],
    {
      project: { type: 'string', short: 'p' },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) => {
      const [issue] = positionals;
      return positionals.length === 1 && issue !== undefined
        ? runOrderUnlock(deps, issue, {
            project: stringOpt(values.project),
            json: Boolean(values.json),
          })
        : null;
    },
  ),
  defineCommand(
    ['plan', 'import'],
    {
      project: { type: 'string', short: 'p' },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) => {
      const [planId] = positionals;
      return positionals.length === 1 && planId !== undefined
        ? runPlanImport(deps, planId, {
            project: stringOpt(values.project),
            json: Boolean(values.json),
          })
        : null;
    },
  ),
  defineCommand(
    ['plan', 'unlock'],
    {
      project: { type: 'string', short: 'p' },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) => {
      const [planId] = positionals;
      return positionals.length === 1 && planId !== undefined
        ? runPlanUnlock(deps, planId, {
            project: stringOpt(values.project),
            json: Boolean(values.json),
          })
        : null;
    },
  ),
  defineCommand(
    ['pr', 'list'],
    {
      project: { type: 'string', short: 'p' },
      base: { type: 'string' },
      state: { type: 'string' },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runPrList(deps, {
            project: stringOpt(values.project),
            base: stringOpt(values.base),
            state: stringOpt(values.state),
            json: Boolean(values.json),
          })
        : null,
  ),
  defineCommand(
    ['pr', 'view'],
    {
      project: { type: 'string', short: 'p' },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) => {
      const [ref] = positionals;
      return positionals.length === 1 && ref !== undefined
        ? runPrView(deps, ref, {
            json: Boolean(values.json),
            project: stringOpt(values.project),
          })
        : null;
    },
  ),
  defineCommand(
    ['pr', 'close'],
    {
      project: { type: 'string', short: 'p' },
      reason: { type: 'string' },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) => {
      const [ref] = positionals;
      return positionals.length === 1 && ref !== undefined
        ? runPrClose(deps, ref, {
            project: stringOpt(values.project),
            reason: stringOpt(values.reason),
            json: Boolean(values.json),
          })
        : null;
    },
  ),
  defineCommand(
    ['pr', 'draft'],
    {
      project: { type: 'string', short: 'p' },
      ready: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) => {
      const [ref] = positionals;
      return positionals.length === 1 && ref !== undefined
        ? runPrDraft(deps, ref, {
            project: stringOpt(values.project),
            ready: Boolean(values.ready),
            json: Boolean(values.json),
          })
        : null;
    },
  ),
  defineCommand(
    ['pr', 'merge'],
    {
      project: { type: 'string', short: 'p' },
      method: { type: 'string' },
      'no-delete-branch': { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) => {
      const [slug] = positionals;
      return positionals.length === 1 && slug !== undefined
        ? runPrMerge(deps, slug, {
            project: stringOpt(values.project),
            method: stringOpt(values.method),
            deleteBranch: !values['no-delete-branch'],
            json: Boolean(values.json),
          })
        : null;
    },
  ),
  defineCommand(
    ['pr', 'checks'],
    { json: { type: 'boolean', default: false } },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runChecks(deps, { json: Boolean(values.json) })
        : null,
  ),
  defineCommand(
    ['pr', 'sync'],
    { json: { type: 'boolean', default: false } },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runSync(deps, { json: Boolean(values.json) })
        : null,
  ),
  defineCommand(
    ['pr', 'rebase'],
    {
      line: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length <= 1
        ? runRebase(deps, positionals[0], {
            line: stringOpt(values.line),
            dryRun: Boolean(values['dry-run']),
            json: Boolean(values.json),
          })
        : null,
  ),
  defineCommand(
    ['incident', 'ls'],
    {
      project: { type: 'string', short: 'p' },
      all: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runIncidentList(deps, {
            project: stringOpt(values.project),
            all: Boolean(values.all),
            json: Boolean(values.json),
          })
        : null,
  ),
  defineCommand(
    ['incident', 'list'],
    {
      project: { type: 'string', short: 'p' },
      all: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runIncidentList(deps, {
            project: stringOpt(values.project),
            all: Boolean(values.all),
            json: Boolean(values.json),
          })
        : null,
  ),
  defineCommand(
    ['incident', 'resolve'],
    {
      step: { type: 'string' },
      diagnosis: { type: 'string' },
    },
    (deps, { values, positionals }) => {
      const [id, resolution] = positionals;
      return positionals.length === 2 &&
        id !== undefined &&
        resolution !== undefined
        ? runIncidentResolve(deps, id, resolution, {
            step: stringOpt(values.step),
            diagnosis: stringOpt(values.diagnosis),
          })
        : null;
    },
  ),
  defineCommand(
    ['tunnel', 'connect'],
    {
      ssh: { type: 'string' },
      'idle-ms': { type: 'string' },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runTunnelConnect(deps, {
            ssh: stringOpt(values.ssh),
            idleMs: stringOpt(values['idle-ms']),
            json: Boolean(values.json),
          })
        : null,
  ),
  defineCommand(
    ['tunnel', 'status'],
    {
      ssh: { type: 'string' },
      'idle-ms': { type: 'string' },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runTunnelStatus(deps, {
            ssh: stringOpt(values.ssh),
            idleMs: stringOpt(values['idle-ms']),
            json: Boolean(values.json),
          })
        : null,
  ),
  defineCommand(
    ['tunnel', 'disconnect'],
    {
      ssh: { type: 'string' },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runTunnelDisconnect(deps, {
            ssh: stringOpt(values.ssh),
            json: Boolean(values.json),
          })
        : null,
  ),
  defineCommand(
    ['memory', 'consolidate'],
    {
      line: { type: 'string' },
      base: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      'no-pr': { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runMemoryConsolidate(deps, {
            line: stringOpt(values.line),
            base: stringOpt(values.base),
            dryRun: Boolean(values['dry-run']),
            noPr: Boolean(values['no-pr']),
            json: Boolean(values.json),
          })
        : null,
  ),
];

export const matchCommand = (
  argv: readonly string[],
): { entry: CommandEntry; rest: readonly string[] } | null => {
  for (const entry of commandsList()) {
    if (entry.prefix.every((part, index) => argv[index] === part)) {
      return { entry, rest: argv.slice(entry.prefix.length) };
    }
  }
  return null;
};
