import { parseArgs } from 'node:util';
import { INCIDENT_RESOLUTIONS } from '@repo/contracts/enums';
import { runChecks } from './commands/checks.ts';
import { runClean } from './commands/clean.ts';
import { runScale, runStart, runStop, runWatch } from './commands/daemon.ts';
import { runDoctor } from './commands/doctor.ts';
import { runEndpoint } from './commands/endpoint.ts';
import { runHerdrInstallMod } from './commands/herdr.ts';
import { runIncidentList, runIncidentResolve } from './commands/incidents.ts';
import { runInit } from './commands/init.ts';
import {
  runCancel,
  runCreate,
  runImport,
  runInbox,
  runOrder,
  runPublish,
  runQueue,
  runRun,
} from './commands/orders.ts';
import { runPrMerge, runPrView } from './commands/pr.ts';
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
import { runStorePush } from '../standalone/store-push.ts';
import type { CliDeps } from './context.ts';
import { CliError } from './context.ts';

export const USAGE = `usage: genba <command>
  --version, -v                print the CLI version and build commit

Lifecycle:
  init [--force]               detect the repo and write .genba/config.json
  doctor [--test-pr] [--fix] [--dry-run] [--json]
                               check config, runners, forge login, daemon
  start [cells]                start the daemon with N cells
  stop                         stop cells and the daemon
  scale <cells> [--force]      change the number of cells (--force kills running cells)
  stats [--json] [--line <name>] [--since <iso|duration>]
                               aggregate job cost, token, duration, and retry stats
  watch [--json]               stream daemon events
  watch --full [--clear] [--cell <name>] [--order <slug>]
                               Cell history in detail, then live
  clean [--dry-run] [--json]   remove closed runs and worktrees and branches of
                               closed or merged orders
  update [--check] [--json] [--repo <path>] [--force] [--no-restart]
                               update from GitHub Releases or a local Genba checkout,
                               restart an idle daemon (--force: also a busy one)

Orders:
  order list [--since <iso|duration>] [--until <iso|duration>] [--limit <n>] [--all] [--json]
                               list recent orders (default: last 7d, limit 5)
  order show <slug> [--json]   show one order
  order inbox [--json]         list open order issues against daemon queue and lines
  order create --title <title> [--slug <slug>] [--line <line>] [--priority <p>] [--parent <slug|#n>] [--type <t>] [--body <text> | --body-stdin] [--import] [--json]
                               create a forge order issue and optionally import it
  order import [<issue>...] [--json]
                               sync open labeled issues, or import the given issue numbers
  order publish [<path>...] [--dry-run] [--delete] [--import] [--json]
                               publish local orders/*.md files as forge issues in dependency order
  order run <#issue|issue> [--no-deliver]
                               queue one order issue on the daemon and follow it to the end
  order cancel <slug>          cancel an order

PRs:
  pr view <slug> [--json]      show PR details, CI checks and evidence files
  pr merge <slug> [--method squash|rebase|merge] [--no-delete-branch] [--json]
                               merge a delivered PR and sync Factory state
  pr checks [--json]           CI result of each delivered PR
  pr sync [--json]             record merged or closed PRs of delivered orders
  pr rebase [slug|pr] [--line <name>] [--dry-run] [--json]
                               rebase conflicting or behind delivered PRs

Incidents:
  incident list [--all] [--json]
                               list open incidents
  incident resolve <id> <resolution> [--step <station>] [--diagnosis <text>]
                               resolution: ${INCIDENT_RESOLUTIONS.join('|')}

Tunnel / Herdr / Memory:
  tunnel connect [--ssh <target>] [--cwd <path>] [--idle-ms <ms>] [--json]
                               open or reuse a local/SSH loopback tunnel
  tunnel status [--ssh <target>] [--cwd <path>] [--idle-ms <ms>] [--json]
                               report cached tunnel state without spawning SSH
  tunnel disconnect [--ssh <target>] [--cwd <path>] [--json]
                               close a cached SSH tunnel and remove its entry
  herdr install-mod [--home <dir>] [--layout <name>] [--sidebar] [--dry-run] [--json]
                               install or update genba herdr-app mods (--sidebar adds grouped UI)
  store push [--json]          push local SQLite orders and jobs to Turso idempotently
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
      line: { type: 'string' },
      since: { type: 'string' },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runStats(deps, {
            json: Boolean(values.json),
            line: stringOpt(values.line),
            since: stringOpt(values.since),
          })
        : null,
  ),
  defineCommand(
    ['watch'],
    {
      json: { type: 'boolean', default: false },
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
              { clear: Boolean(values.clear) },
            );
      }
      return values.cell === undefined &&
        values.order === undefined &&
        !values.clear
        ? runWatch(deps, { json: Boolean(values.json) })
        : null;
    },
  ),
  defineCommand(
    ['clean'],
    {
      'dry-run': { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runClean(deps, {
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
    ['order', 'list'],
    {
      json: { type: 'boolean', default: false },
      since: { type: 'string' },
      until: { type: 'string' },
      limit: { type: 'string' },
      all: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runQueue(deps, {
            json: Boolean(values.json),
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
    ['pr', 'view'],
    { json: { type: 'boolean', default: false } },
    (deps, { values, positionals }) => {
      const [slug] = positionals;
      return positionals.length === 1 && slug !== undefined
        ? runPrView(deps, slug, { json: Boolean(values.json) })
        : null;
    },
  ),
  defineCommand(
    ['pr', 'merge'],
    {
      method: { type: 'string' },
      'no-delete-branch': { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) => {
      const [slug] = positionals;
      return positionals.length === 1 && slug !== undefined
        ? runPrMerge(deps, slug, {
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
    ['incident', 'list'],
    {
      all: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runIncidentList(deps, {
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
      cwd: { type: 'string' },
      'idle-ms': { type: 'string' },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runTunnelConnect(deps, {
            ssh: stringOpt(values.ssh),
            cwd: stringOpt(values.cwd),
            idleMs: stringOpt(values['idle-ms']),
            json: Boolean(values.json),
          })
        : null,
  ),
  defineCommand(
    ['tunnel', 'status'],
    {
      ssh: { type: 'string' },
      cwd: { type: 'string' },
      'idle-ms': { type: 'string' },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runTunnelStatus(deps, {
            ssh: stringOpt(values.ssh),
            cwd: stringOpt(values.cwd),
            idleMs: stringOpt(values['idle-ms']),
            json: Boolean(values.json),
          })
        : null,
  ),
  defineCommand(
    ['tunnel', 'disconnect'],
    {
      ssh: { type: 'string' },
      cwd: { type: 'string' },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runTunnelDisconnect(deps, {
            ssh: stringOpt(values.ssh),
            cwd: stringOpt(values.cwd),
            json: Boolean(values.json),
          })
        : null,
  ),
  defineCommand(
    ['herdr', 'install-mod'],
    {
      home: { type: 'string' },
      layout: { type: 'string' },
      sidebar: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runHerdrInstallMod(deps, {
            home: stringOpt(values.home),
            layout: stringOpt(values.layout),
            sidebar: Boolean(values.sidebar),
            dryRun: Boolean(values['dry-run']),
            json: Boolean(values.json),
          })
        : null,
  ),
  defineCommand(
    ['store', 'push'],
    { json: { type: 'boolean', default: false } },
    (deps, { values, positionals }) =>
      positionals.length === 0
        ? runStorePush(deps, { json: Boolean(values.json) })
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
