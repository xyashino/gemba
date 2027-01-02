import { describe, expect, it } from 'vitest';
import {
  decisionOf,
  deliverySections,
  prTitleOf,
  runRecordComments,
  scrubLocalPaths,
  stripCellPaths,
  summaryOf,
} from '../domain/pr-body.ts';
import { runSummaryLine } from '../domain/pr-body-format.ts';

describe('delivery summary', () => {
  it('takes the Objective section of the order', () => {
    const objective =
      '# Add login\n\nIntro.\n\n## Objective\n\nLet users sign in.\n\n## Scope\n\nNo signup.';

    expect(summaryOf(objective, 'Add login')).toBe('Let users sign in.');
  });

  it('stops the Objective section at the next top-level heading', () => {
    const objective =
      '# Add login\n\n## Objective\n\nLet users sign in.\n\n# Notes\n\nNot a summary.';

    expect(summaryOf(objective, 'Add login')).toBe('Let users sign in.');
  });

  it('falls back to the first paragraph, then to the title', () => {
    expect(summaryOf('# Add login\n\nLet users sign in.', 'Add login')).toBe(
      'Let users sign in.',
    );
    expect(summaryOf('# Add login', 'Add login')).toBe('Add login');
  });
});

describe('delivery title', () => {
  it('takes the subject of the commit message', () => {
    expect(prTitleOf('feat(auth): add login\n\n- a', 'Add login')).toBe(
      'feat(auth): add login',
    );
  });

  it('falls back to the order title when the commit message is empty', () => {
    expect(prTitleOf('  \n', 'Add login')).toBe('chore(genba): Add login');
  });
});

describe('decision entries', () => {
  it('reads summary and why from the frontmatter', () => {
    const text = [
      '---',
      'scope: genba',
      'summary: "Add login to the factory"',
      'why: Users need to sign in before orders run',
      '---',
      '',
      '- Adds the route',
    ].join('\n');

    expect(
      decisionOf('decisions/20261128-100000-genba-add-login.md', text),
    ).toEqual({
      path: 'decisions/20261128-100000-genba-add-login.md',
      summary: 'Add login to the factory',
      why: 'Users need to sign in before orders run',
    });
  });
});

describe('local paths in a handoff', () => {
  it('names the repo root, home folders and root folder without their user', () => {
    const text =
      'Ran /home/ana/shop/make in /home/ana/shop, and /Users/ana/x, /root/tools';

    expect(scrubLocalPaths(text, '/home/ana/shop')).toBe(
      'Ran <repo>/make in <repo>, and ~/x, ~/tools',
    );
  });

  it('replaces other absolute paths and user@host, and keeps URLs', () => {
    const text =
      'at /tmp/claude-1003/-home-ana-shop/x /var/folders/ab/T/y /opt/ci/ana/tool /srv/ana/z ana@buildbox';

    expect(scrubLocalPaths(text, '/srv/shop')).toBe(
      'at [local path] [local path] [local path] [local path] [user@host]',
    );
    expect(
      scrubLocalPaths(
        'log /tmp/run.txt, see https://example.com/docs/a and packages/cell/x.ts',
        '/srv/shop',
      ),
    ).toBe(
      'log [local path], see https://example.com/docs/a and packages/cell/x.ts',
    );
  });

  it('replaces local paths that follow `:`, `>` or `=`', () => {
    const text =
      'error:/tmp/ana/x cwd:/srv/ana/shop cmd >/srv/ana/out PATH=/usr/bin:/opt/ci/ana/bin';

    expect(scrubLocalPaths(text, '/srv/shop')).toBe(
      'error:[local path] cwd:[local path] cmd >[local path] PATH=[local path]:[local path]',
    );
  });

  it('replaces paths wrapped in colour codes', () => {
    const text =
      '\u001b[31m/home/ana/.cache/x.ts\u001b[0m and \u001b[1;33m/tmp/x\u001b[0m';

    expect(scrubLocalPaths(text, '/srv/shop')).toBe(
      '~/.cache/x.ts and [local path]',
    );
  });

  it('keeps URLs whose path has home or Users folders', () => {
    const text =
      'see https://example.com/home/docs/a and https://github.com/o/r/blob/main/Users/guide.md';

    expect(scrubLocalPaths(text, '/srv/shop')).toBe(text);
  });

  it('replaces file URLs and local paths beside a URL', () => {
    const text =
      'open file:///home/ana/x then /home/ana/y, see https://example.com/home/a';

    expect(scrubLocalPaths(text, '/srv/shop')).toBe(
      'open [local path] then ~/y, see https://example.com/home/a',
    );
  });

  it('keeps HTTP routes, slash commands and closing tags in the goal text', () => {
    expect(
      scrubLocalPaths(
        'Add a `/health` endpoint; GET /api/users returns 500',
        '/srv/shop',
      ),
    ).toBe('Add a `/health` endpoint; GET /api/users returns 500');
    expect(scrubLocalPaths('<details>x</details>', '/srv/shop')).toBe(
      '<details>x</details>',
    );
    expect(scrubLocalPaths('Run `/caveman full`', '/srv/shop')).toBe(
      'Run `/caveman full`',
    );
  });

  it('replaces user@IPv4 and local paths attached to short flags', () => {
    expect(
      scrubLocalPaths(
        'ssh ana@10.0.0.5 gcc -L/opt/ci/ana/lib -I/usr/include',
        '/srv/shop',
      ),
    ).toBe('ssh [user@host] gcc -L[local path] -I[local path]');
  });

  it('keeps package versions and action refs, but not user@host', () => {
    expect(
      scrubLocalPaths(
        'bun@1.3.0 actions/checkout@v4 ana@buildbox',
        '/srv/shop',
      ),
    ).toBe('bun@1.3.0 actions/checkout@v4 [user@host]');
  });

  it('replaces user@host after `//` in ssh URLs and a bare `//`', () => {
    expect(
      scrubLocalPaths(
        'push ssh://ana@buildbox/repo.git, git+ssh://ana@10.0.0.5:22/x, clone //ana@buildbox/x',
        '/srv/shop',
      ),
    ).toBe(
      'push ssh://[user@host]/repo.git, git+ssh://[user@host]:22/x, clone //[user@host]/x',
    );
  });

  it('keeps home, Users and root names inside relative paths and routes', () => {
    const text = [
      'src/pages/home/index.tsx',
      'apps/web/src/routes/home/page.tsx',
      'FAIL src/features/home/__tests__/a.test.ts',
      'app/Users/model.ts',
      'packages/x/src/root/a.ts',
      'GET /api/home/feed returns 500',
      'GET /api/root returns 500',
    ].join('\n');

    expect(scrubLocalPaths(text, '/srv/shop')).toBe(text);
  });

  it('still scrubs real home and root paths after `:`, `>`, `=` and short flags', () => {
    expect(
      scrubLocalPaths(
        '/home/ana/x\nerror:/home/ana/x\n>/Users/ana/x\nHOME=/root\n-I/home/ana/include',
        '/srv/shop',
      ),
    ).toBe('~/x\nerror:~/x\n>~/x\nHOME=~\n-I~/include');
  });

  it('also strips internal .cell paths', () => {
    expect(scrubLocalPaths('see .cell/build/report.md', '/srv/shop')).toBe(
      'see genba run file',
    );
  });
});

describe('builder report', () => {
  it('replaces internal .cell paths with a neutral label', () => {
    expect(stripCellPaths('Read `.cell/build/report.md` now')).toBe(
      'Read `genba run file` now',
    );
  });
});

describe('agent runs and decisions in delivery body', () => {
  it('renders agent runs as a compact table with session id only and total cost', () => {
    const body = deliverySections({
      title: 'Add login',
      objective: 'Let users sign in.',
      changes: '- Add login route',
      decisions: [
        {
          path: '.genba/memory/decisions/20261128-100000-genba-add-login.md',
          summary: 'Add login route',
          why: 'Users need to sign in before orders run',
        },
      ],
      report: '',
      checks: [],
      audit: null,
      stations: [{ stationId: 'plan', status: 'passed', attemptsUsed: 1 }],
      agentRuns: [
        {
          stationId: 'plan',
          attempt: 1,
          status: 'completed',
          runner: 'claude',
          model: 'claude-sonnet-4-6',
          durationMs: 42_000,
          session: {
            id: 'e0db879c-69c3-4646-9056-ef0c399a92e6',
            url: 'https://claude.ai/code/session_01FPtawZtgpyoezzVzypvGyB',
            command: 'claude --resume e0db879c-69c3-4646-9056-ef0c399a92e6',
          },
          costUsd: 0.14,
          usage: {
            inputTokens: 12_400,
            outputTokens: 3_100,
            cacheReadTokens: 48_200,
            cacheWriteTokens: 0,
          },
        },
        {
          stationId: 'build',
          attempt: 1,
          status: 'completed',
          runner: 'copilot',
          model: null,
          durationMs: 75_000,
          session: {
            id: 'cop_1',
            command: 'copilot --resume=cop_1',
          },
          costUsd: 0.06,
          usage: null,
        },
      ],
    });

    expect(body.full).toContain('<summary>Agent runs</summary>');
    expect(body.full).toContain(
      '| Step | Station | Status | Agent | Session | Cost | Usage | Duration |',
    );
    expect(body.full).toContain(
      '| 1 | `plan` (#1) | completed | `claude` / `claude-sonnet-4-6` | `e0db879c-69c3-4646-9056-ef0c399a92e6` | `$0.14` | `12.4k` in, `3.1k` out, `48.2k` cache read | 42s |',
    );
    expect(body.full).toContain(
      '| 2 | `build` (#1) | completed | `copilot` | `cop_1` | `$0.06` | _none_ | 1m 15s |',
    );
    expect(body.full).toContain('**Total cost:** `$0.20` (1m 57s)');
    expect(body.full).not.toContain('claude --resume');
    expect(body.full).not.toContain('https://claude.ai/code/');
    expect(body.full).toContain(
      '- **Add login route** - Users need to sign in before orders run',
    );
    expect(body.full).not.toContain('.genba/memory/decisions/');
  });

  it('omits the Agent runs block when there are no agent runs', () => {
    const body = deliverySections({
      title: 'Add login',
      objective: 'Let users sign in.',
      changes: '- Add login route',
      decisions: [],
      report: '',
      checks: [],
      audit: null,
      stations: [],
      agentRuns: [],
    });

    expect(body.full).not.toContain('Agent runs');
  });
});

describe('compact delivery body and run summary line', () => {
  it('omits verbose sections and adds a compact Run footer when compact is true', () => {
    const body = deliverySections({
      title: 'Add login',
      objective: 'Let users sign in.',
      changes: '- Add login route',
      decisions: [
        {
          path: '.genba/memory/decisions/20261128-100000-genba-add-login.md',
          summary: 'Add login route',
          why: 'Users need to sign in before orders run',
        },
      ],
      report: 'Built the login route.',
      checks: [{ command: 'bun run test', commit: 'abcdef1234567' }],
      audit: { commit: 'abcdef1234567', output: 'All good.' },
      stations: [
        { stationId: 'plan', status: 'passed', attemptsUsed: 1 },
        { stationId: 'build', status: 'passed', attemptsUsed: 1 },
        { stationId: 'audit', status: 'passed', attemptsUsed: 1 },
      ],
      agentRuns: [
        {
          stationId: 'plan',
          attempt: 1,
          status: 'completed',
          runner: 'claude',
          model: 'sonnet',
          durationMs: 120_000,
          session: { id: 'sess_1' },
          costUsd: 0.25,
          usage: null,
        },
        {
          stationId: 'build',
          attempt: 1,
          status: 'completed',
          runner: 'claude',
          model: 'sonnet',
          durationMs: 335_000,
          session: { id: 'sess_2' },
          costUsd: 0.61,
          usage: null,
        },
      ],
      compact: true,
    });

    expect(body.full).toContain('## Summary');
    expect(body.full).toContain('## Changes');
    expect(body.full).toContain(
      '- **Add login route** - Users need to sign in before orders run',
    );
    expect(body.full).not.toContain('.genba/memory/decisions/');
    expect(body.full).toContain('## Verification');
    expect(body.full).toContain('Audit verdict: pass at `abcdef1`');
    expect(body.full).toContain('Run: 3 steps | 7m 35s | $0.86');
    expect(body.full).not.toContain('<summary>Work order</summary>');
    expect(body.full).not.toContain('<summary>Stations</summary>');
    expect(body.full).not.toContain('<summary>Agent runs</summary>');
    expect(body.full).not.toContain('<summary>Builder report</summary>');
    expect(body.full).not.toContain('<summary>Audit output</summary>');
  });

  it('omits unavailable duration or cost from the run summary line', () => {
    const stations = [
      { stationId: 'build', status: 'passed', attemptsUsed: 1 },
    ];
    expect(
      runSummaryLine(stations, [
        {
          stationId: 'build',
          attempt: 1,
          status: 'completed',
          runner: 'claude',
          model: null,
          durationMs: null,
          session: null,
          costUsd: 0.12,
          usage: null,
        },
      ]),
    ).toBe('Run: 1 step | $0.12');
    expect(
      runSummaryLine(stations, [
        {
          stationId: 'build',
          attempt: 1,
          status: 'completed',
          runner: 'claude',
          model: null,
          durationMs: 45_000,
          session: null,
          costUsd: null,
          usage: null,
        },
      ]),
    ).toBe('Run: 1 step | 45s');
    expect(runSummaryLine(stations, [])).toBe('Run: 1 step');
    expect(runSummaryLine([], [])).toBe('');
  });
});

describe('run record issue comments', () => {
  it('renders line name, tables, collapsible prompts without backslash headings, report, and audit output', () => {
    const comments = runRecordComments({
      lineName: 'standard',
      prNumber: 99,
      prUrl: 'https://github.com/acme/app/pull/99',
      stations: [{ stationId: 'build', status: 'passed', attemptsUsed: 1 }],
      agentRuns: [
        {
          stationId: 'build',
          attempt: 1,
          status: 'completed',
          runner: 'claude',
          model: 'sonnet',
          durationMs: 65_000,
          session: {
            id: 'sess_build',
            url: 'https://claude.ai/code/sess_build',
            command: 'claude --resume sess_build',
          },
          costUsd: 0.42,
          usage: {
            inputTokens: 1000,
            outputTokens: 500,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
          },
        },
      ],
      prompts: [
        {
          stationId: 'build',
          text: '# Role: Builder\n\n## Objective\n\nBuild it.\n\n```bash\n# shell comment\necho hi\n```\n\n</details>',
        },
      ],
      report: '# Report\n\nSee .cell/build/report.md',
      audit: { commit: 'abcdef1', output: '## Findings\n\nNone.' },
    });

    expect(comments).toHaveLength(1);
    const comment = comments[0]!;
    expect(comment).toContain('- Line: `standard`');
    expect(comment).toContain(
      '- PR: [#99](https://github.com/acme/app/pull/99)',
    );
    expect(comment).toContain('## Stations');
    expect(comment).toContain('| build | passed | 1 |');
    expect(comment).toContain('## Agent runs');
    expect(comment).toContain('`sess_build`');
    expect(comment).not.toContain('claude --resume');
    expect(comment).not.toContain('https://claude.ai/code/');
    expect(comment).toContain('**Total cost:** `$0.42` (1m 5s)');
    expect(comment).toContain('<summary>Prompt: `build`</summary>');
    expect(comment).toContain('#### Role: Builder');
    expect(comment).toContain('##### Objective');
    expect(comment).toContain('# shell comment');
    expect(comment).not.toContain('\\##');
    expect(comment).not.toContain('\\#');
    expect(comment).toContain('&lt;/details>');
    expect(comment).toContain('<summary>Builder report</summary>');
    expect(comment).toContain('genba run file');
    expect(comment).not.toContain('.cell/');
    expect(comment).toContain('<summary>Audit output</summary>');
    expect(comment).toContain('##### Findings');
  });

  it('splits oversized prompts into multiple comments within the byte limit', () => {
    const limit = 1_200;
    const comments = runRecordComments(
      {
        lineName: 'standard',
        stations: [
          { stationId: 'plan', status: 'passed', attemptsUsed: 1 },
          { stationId: 'build', status: 'passed', attemptsUsed: 1 },
        ],
        agentRuns: [],
        prompts: [
          { stationId: 'plan', text: 'p'.repeat(900) },
          { stationId: 'build', text: 'b'.repeat(2_000) },
        ],
        report: 'Short report.',
        audit: null,
      },
      limit,
    );

    expect(comments.length).toBeGreaterThan(1);
    for (const comment of comments) {
      expect(Buffer.byteLength(comment)).toBeLessThanOrEqual(limit);
    }
    expect(comments[0]).toContain('## Stations');
    expect(comments[0]).toContain('Short report.');
    expect(comments.slice(1).join('\n')).toContain('Prompt: `plan`');
    expect(comments.slice(1).join('\n')).toContain('Prompt: `build`');
    expect(comments.slice(1).join('\n')).toContain(
      '_Truncated to fit the forge limit._',
    );
  });
});
