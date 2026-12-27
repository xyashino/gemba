import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRunnerCatalog } from '../catalog.ts';
import type { CommandProbe } from '../catalog.ts';
import { promptFor } from '../runner.ts';
import type { RunnerAdapter } from '../runner.ts';

const PROMPT_FILE = '.cell/build/prompt.md';
const PROMPT = `Read ${PROMPT_FILE} and follow the instructions in it.`;
const catalog = createRunnerCatalog(async (binary) => binary === 'agy');

const argvOf = (
  name: string,
  permission: 'read' | 'write',
  model?: string,
): string[] => {
  const line = catalog.commandLine(name, PROMPT_FILE, { permission, model });
  return line === undefined ? [] : [line.command, ...line.args];
};

describe('runner catalog', () => {
  it('knows the six CLIs', () => {
    expect(catalog.names()).toEqual([
      'claude',
      'codex',
      'cursor',
      'antigravity',
      'opencode',
      'copilot',
    ]);
  });

  it.each([
    [
      'codex',
      [
        'codex',
        'exec',
        '--dangerously-bypass-approvals-and-sandbox',
        '--json',
        '-m',
        'm1',
        PROMPT,
      ],
    ],
    [
      'cursor',
      [
        'cursor-agent',
        '-p',
        '--force',
        '--trust',
        '--approve-mcps',
        '--output-format',
        'json',
        '--model',
        'm1',
        PROMPT,
      ],
    ],
    [
      'antigravity',
      [
        'agy',
        '--new-project',
        '--mode',
        'auto',
        '--dangerously-skip-permissions',
        '--output-format',
        'json',
        '--model',
        'm1',
        '-p',
        PROMPT,
      ],
    ],
    ['opencode', ['opencode', 'run', '-m', 'm1', PROMPT]],
    [
      'copilot',
      [
        'copilot',
        '-p',
        PROMPT,
        '--allow-all-tools',
        '--no-ask-user',
        '--trust-folder',
        '--output-format',
        'json',
        '--model',
        'm1',
      ],
    ],
  ])('starts %s headless with the chosen model', (name, argv) => {
    expect(argvOf(name, 'write', 'm1')).toEqual(argv);
  });

  it.each([
    [
      'claude',
      [
        'claude',
        expect.stringContaining(PROMPT),
        '--dangerously-skip-permissions',
        '--model',
        'm1',
      ],
    ],
    [
      'antigravity',
      [
        'agy',
        '--new-project',
        '--mode',
        'auto',
        '--dangerously-skip-permissions',
        '--model',
        'm1',
        '-i',
        PROMPT,
      ],
    ],
  ])('starts %s with its own command outside headless', (name, argv) => {
    const line = catalog.commandLine(name, PROMPT_FILE, {
      model: 'm1',
      headless: false,
    })!;

    expect([line.command, ...line.args]).toEqual(argv);
  });

  it.each(['codex', 'cursor', 'opencode', 'copilot'])(
    'gives %s the same command headless or not',
    (name) => {
      const headless = catalog.commandLine(name, PROMPT_FILE);

      const plain = catalog.commandLine(name, PROMPT_FILE, { headless: false });

      expect(headless).toEqual(plain);
    },
  );

  it.each([
    ['cursor', ['--mode', 'plan']],
    ['copilot', ['--deny-tool', 'write']],
    ['claude', ['--disallowedTools', 'Write,Edit,MultiEdit,NotebookEdit']],
  ])('restricts %s in read mode', (name, flags) => {
    expect(argvOf(name, 'read').join(' ')).toContain(flags.join(' '));
  });

  it.each([
    [
      'codex',
      [
        'codex',
        '--ask-for-approval',
        'never',
        'exec',
        '--sandbox',
        'workspace-write',
        '-c',
        'sandbox_workspace_write.network_access=true',
        '--json',
        '-m',
        'm1',
        PROMPT,
      ],
    ],
    ['opencode', ['opencode', 'run', '--agent', 'plan', '-m', 'm1', PROMPT]],
  ])('starts %s in read mode with its read flags', (name, argv) => {
    expect(argvOf(name, 'read', 'm1')).toEqual(argv);
  });

  it('runs antigravity read roles with the write command', () => {
    expect(argvOf('antigravity', 'read', 'm1')).toEqual([
      'agy',
      '--new-project',
      '--mode',
      'auto',
      '--dangerously-skip-permissions',
      '--output-format',
      'json',
      '--model',
      'm1',
      '-p',
      PROMPT,
    ]);
  });

  it.each([
    ['claude', true],
    ['codex', true],
    ['cursor', true],
    ['antigravity', false],
    ['opencode', false],
    ['copilot', true],
  ])('reports read mode support for %s as %s', (name, supported) => {
    expect(catalog.restrictsReadMode(name)).toBe(supported);
  });

  it('tells a writing claude to avoid shell heredocs', () => {
    const [, , prompt] = argvOf('claude', 'write', 'opus');

    expect(prompt).toContain(PROMPT);
    expect(prompt).toContain('Do not write files through shell heredocs');
    expect(argvOf('claude', 'write', 'opus').slice(3)).toEqual([
      '--dangerously-skip-permissions',
      '--output-format',
      'json',
      '--model',
      'opus',
    ]);
  });

  it('tells a read-only claude to write outputs with a heredoc', () => {
    const [, , prompt] = argvOf('claude', 'read');

    expect(prompt).toContain('using a shell heredoc');
  });

  it('keeps claude guidance out of other runners', () => {
    expect(argvOf('codex', 'write').join(' ')).not.toContain('heredoc');
  });

  it('probes the binary name, not the runner name', async () => {
    expect(await catalog.isInstalled('antigravity')).toBe(true);
    expect(await catalog.isInstalled('claude')).toBe(false);
    expect(await catalog.isInstalled('unknown')).toBe(false);
  });

  it('has no command for an unknown runner', () => {
    expect(catalog.commandLine('unknown', PROMPT_FILE)).toBeUndefined();
  });

  it.each([
    ['claude', true, true],
    ['antigravity', true, true],
    ['codex', true, false],
    ['cursor', true, false],
    ['opencode', true, false],
    ['copilot', true, false],
    ['unknown', false, false],
  ])(
    'reports headless=%s and interactive=%s mode support for %s',
    (name, headless, interactive) => {
      expect(catalog.supportsMode(name, 'headless')).toBe(headless);
      expect(catalog.supportsMode(name, 'interactive')).toBe(interactive);
    },
  );

  it('rejects headless requests for an interactive-only adapter without falling back', () => {
    const interactiveOnly: RunnerAdapter = {
      name: 'tui-only',
      binary: 'tui-cli',
      restrictsReadMode: false,
      authEnv: [],
      buildInteractiveCommand: (spec) => [
        'tui-cli',
        promptFor(spec.promptFile),
      ],
    };
    const customCatalog = createRunnerCatalog(async () => true, undefined, [
      interactiveOnly,
    ]);

    expect(customCatalog.supportsMode('tui-only', 'headless')).toBe(false);
    expect(customCatalog.supportsMode('tui-only', 'interactive')).toBe(true);
    expect(customCatalog.commandLine('tui-only', PROMPT_FILE)).toBeUndefined();
    expect(
      customCatalog.commandLine('tui-only', PROMPT_FILE, { headless: true }),
    ).toBeUndefined();
    expect(
      customCatalog.commandLine('tui-only', PROMPT_FILE, { headless: false }),
    ).toEqual({ command: 'tui-cli', args: [PROMPT] });
  });
});

describe('runner output', () => {
  it('reads claude tokens, cost, session id, url and command from a noisy log', () => {
    const log = [
      'warning: something on stderr',
      '{not json',
      'https://claude.ai/code/session_01FPtawZtgpyoezzVzypvGyB',
      JSON.stringify({
        type: 'result',
        session_id: 'e0db879c-69c3-4646-9056-ef0c399a92e6',
        total_cost_usd: 0.14,
        usage: {
          input_tokens: 10,
          output_tokens: 20,
          cache_read_input_tokens: 30,
          cache_creation_input_tokens: 40,
        },
      }),
    ].join('\n');

    expect(catalog.parseOutput('claude', log)).toEqual({
      usage: {
        inputTokens: 10,
        outputTokens: 20,
        cacheReadTokens: 30,
        cacheWriteTokens: 40,
      },
      costUsd: 0.14,
      session: {
        id: 'e0db879c-69c3-4646-9056-ef0c399a92e6',
        url: 'https://claude.ai/code/session_01FPtawZtgpyoezzVzypvGyB',
        command: 'claude --resume e0db879c-69c3-4646-9056-ef0c399a92e6',
      },
    });
  });

  it('reads claude and antigravity session ids from interactive resume hints', () => {
    const claudeLog =
      'Resume this session with:\nclaude --resume e0db879c-69c3-4646-9056-ef0c399a92e6\n';
    const agyLog =
      'Resume with -c (or command below):\nagy --conversation=00000000-0000-4000-8000-000000000001\n';

    expect(catalog.parseOutput('claude', claudeLog)).toEqual({
      session: {
        id: 'e0db879c-69c3-4646-9056-ef0c399a92e6',
        command: 'claude --resume e0db879c-69c3-4646-9056-ef0c399a92e6',
      },
    });
    expect(catalog.parseOutput('antigravity', agyLog)).toEqual({
      session: {
        id: '00000000-0000-4000-8000-000000000001',
        command: 'agy --conversation=00000000-0000-4000-8000-000000000001',
      },
    });
  });

  it('sums codex turns, splits cached input and reads the thread session', () => {
    const started = JSON.stringify({
      type: 'thread.started',
      thread_id: 'thr_123',
    });
    const turn = JSON.stringify({
      type: 'turn.completed',
      usage: { input_tokens: 100, cached_input_tokens: 60, output_tokens: 7 },
    });

    expect(
      catalog.parseOutput('codex', `${started}\n${turn}\n${turn}\n`),
    ).toEqual({
      session: { id: 'thr_123', command: 'codex resume thr_123' },
      usage: {
        inputTokens: 80,
        outputTokens: 14,
        cacheReadTokens: 120,
        cacheWriteTokens: 0,
      },
    });
  });

  it('reads cursor, opencode and copilot sessions and metrics', () => {
    const cursorLog = JSON.stringify({
      type: 'result',
      session_id: 'cur_1',
      total_cost_usd: 0.05,
    });
    const opencodeLog = [
      'https://opncd.ai/s/abc123',
      JSON.stringify({
        sessionID: 'ses_1',
        part: {
          cost: 0.02,
          tokens: { input: 50, output: 15, cache: { read: 10, write: 5 } },
        },
      }),
    ].join('\n');
    const copilotLog = [
      JSON.stringify({ type: 'SessionStart', sessionId: 'cop_1' }),
      JSON.stringify({
        type: 'session.shutdown',
        modelMetrics: {
          'claude-sonnet': {
            usage: {
              inputTokens: 200,
              outputTokens: 40,
              cacheReadTokens: 80,
              cacheWriteTokens: 0,
            },
          },
        },
      }),
    ].join('\n');

    expect(catalog.parseOutput('cursor', cursorLog)).toEqual({
      costUsd: 0.05,
      session: { id: 'cur_1', command: 'cursor-agent --resume cur_1' },
    });
    expect(catalog.parseOutput('opencode', opencodeLog)).toEqual({
      costUsd: 0.02,
      usage: {
        inputTokens: 50,
        outputTokens: 15,
        cacheReadTokens: 10,
        cacheWriteTokens: 5,
      },
      session: {
        id: 'ses_1',
        url: 'https://opncd.ai/s/abc123',
        command: 'opencode -s ses_1',
      },
    });
    expect(catalog.parseOutput('copilot', copilotLog)).toEqual({
      usage: {
        inputTokens: 200,
        outputTokens: 40,
        cacheReadTokens: 80,
        cacheWriteTokens: 0,
      },
      session: { id: 'cop_1', command: 'copilot --resume=cop_1' },
    });
  });

  it.each(['claude', 'codex', 'cursor', 'antigravity', 'opencode', 'copilot'])(
    'omits usage for %s when the log has none',
    (name) => {
      expect(catalog.parseOutput(name, 'plain text\n')).toStrictEqual({});
    },
  );

  it('reads nothing for an unknown runner', () => {
    expect(catalog.parseOutput('unknown', 'plain text\n')).toBeUndefined();
  });
});

describe('antigravity transcript usage', () => {
  const dirs: string[] = [];

  const makeTranscript = (
    sessionId: string,
    lines: readonly string[],
  ): string => {
    const baseDir = mkdtempSync(join(tmpdir(), 'agy-test-'));
    dirs.push(baseDir);
    const logDir = join(
      baseDir,
      'brain',
      sessionId,
      '.system_generated',
      'logs',
    );
    mkdirSync(logDir, { recursive: true });
    writeFileSync(join(logDir, 'transcript.jsonl'), `${lines.join('\n')}\n`);
    return baseDir;
  };

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('prefers JSON session id over context and exit banner', () => {
    const jsonLog = JSON.stringify({ conversation_id: 'from-json' });
    const bannerLog = 'agy --conversation=from-banner\n';

    expect(
      catalog.parseOutput('antigravity', jsonLog, { sessionId: 'from-ctx' }),
    ).toEqual({
      session: { id: 'from-json', command: 'agy --conversation=from-json' },
    });
    expect(
      catalog.parseOutput('antigravity', bannerLog, { sessionId: 'from-ctx' }),
    ).toEqual({
      session: { id: 'from-ctx', command: 'agy --conversation=from-ctx' },
    });
  });

  it('sums PLANNER_RESPONSE token usage and ignores other entry types', () => {
    const appDataDir = makeTranscript('conv-1', [
      JSON.stringify({
        type: 'USER_REQUEST',
        created_at: '2026-12-27T10:00:00.000Z',
        input_tokens: 999,
        output_tokens: 999,
      }),
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-27T10:01:00.000Z',
        input_tokens: 100,
        output_tokens: 20,
        cache_read_tokens: 50,
      }),
      '{malformed json',
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-27T10:02:00.000Z',
        input_tokens: 40,
        output_tokens: 10,
        cache_read_tokens: 15,
        cache_write_tokens: 5,
      }),
    ]);

    expect(
      catalog.parseOutput('antigravity', 'interactive tui\n', {
        sessionId: 'conv-1',
        appDataDir,
      }),
    ).toEqual({
      session: { id: 'conv-1', command: 'agy --conversation=conv-1' },
      usage: {
        inputTokens: 140,
        outputTokens: 30,
        cacheReadTokens: 65,
        cacheWriteTokens: 5,
      },
    });
  });

  it('filters transcript entries by sinceIso inclusively for warm retries', () => {
    const appDataDir = makeTranscript('conv-2', [
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-27T10:00:00.000Z',
        input_tokens: 10,
        output_tokens: 1,
      }),
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-27T10:05:00.000Z',
        input_tokens: 20,
        output_tokens: 2,
      }),
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-27T10:06:00.000Z',
        input_tokens: 30,
        output_tokens: 3,
      }),
    ]);

    expect(
      catalog.parseOutput('antigravity', '', {
        sessionId: 'conv-2',
        appDataDir,
        sinceIso: '2026-12-27T10:05:00.000Z',
      }),
    ).toEqual({
      session: { id: 'conv-2', command: 'agy --conversation=conv-2' },
      usage: {
        inputTokens: 50,
        outputTokens: 5,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
    });
  });

  it('leaves usage undefined for missing, malformed, empty-match, or traversal session ids', () => {
    const missingDir = mkdtempSync(join(tmpdir(), 'agy-missing-'));
    dirs.push(missingDir);
    const malformedDir = makeTranscript('conv-bad', ['not json', '{}']);
    const oldDir = makeTranscript('conv-old', [
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-27T09:00:00.000Z',
        input_tokens: 10,
        output_tokens: 1,
      }),
    ]);
    const traversalRoot = makeTranscript('secret', [
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-27T10:00:00.000Z',
        input_tokens: 10,
        output_tokens: 1,
      }),
    ]);

    expect(
      catalog.parseOutput('antigravity', '', {
        sessionId: 'conv-none',
        appDataDir: missingDir,
      }),
    ).toEqual({
      session: { id: 'conv-none', command: 'agy --conversation=conv-none' },
    });
    expect(
      catalog.parseOutput('antigravity', '', {
        sessionId: 'conv-bad',
        appDataDir: malformedDir,
      }),
    ).toEqual({
      session: { id: 'conv-bad', command: 'agy --conversation=conv-bad' },
    });
    expect(
      catalog.parseOutput('antigravity', '', {
        sessionId: 'conv-old',
        appDataDir: oldDir,
        sinceIso: '2026-12-27T10:00:00.000Z',
      }),
    ).toEqual({
      session: { id: 'conv-old', command: 'agy --conversation=conv-old' },
    });
    expect(
      catalog.parseOutput('antigravity', '', {
        sessionId: '../brain/secret',
        appDataDir: traversalRoot,
      }),
    ).toEqual({
      session: {
        id: '../brain/secret',
        command: 'agy --conversation=../brain/secret',
      },
    });
  });

  it('keeps JSON usage instead of overwriting it from transcript', () => {
    const appDataDir = makeTranscript('conv-json', [
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-27T10:00:00.000Z',
        input_tokens: 999,
        output_tokens: 888,
      }),
    ]);
    const jsonLog = JSON.stringify({
      conversation_id: 'conv-json',
      usage: { input_tokens: 5, output_tokens: 2 },
    });

    expect(catalog.parseOutput('antigravity', jsonLog, { appDataDir })).toEqual(
      {
        session: { id: 'conv-json', command: 'agy --conversation=conv-json' },
        usage: {
          inputTokens: 5,
          outputTokens: 2,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
      },
    );
  });

  it('estimates costUsd from transcript model and falls back to context model and pricing', () => {
    const appDataDir = makeTranscript('conv-cost', [
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-27T10:00:00.000Z',
        model: 'gemini-4-neon-high',
        input_tokens: 1_000_000,
        output_tokens: 100_000,
        cache_read_tokens: 200_000,
      }),
    ]);

    const fromTranscript = catalog.parseOutput('antigravity', '', {
      sessionId: 'conv-cost',
      appDataDir,
      model: 'gemini-helium-medium',
    });
    expect(fromTranscript?.costUsd).toBeCloseTo(3.0 + 1.5 + 0.03, 12);

    const noModelDir = makeTranscript('conv-nomodel', [
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-27T10:00:00.000Z',
        input_tokens: 1_000_000,
        output_tokens: 1_000_000,
      }),
    ]);
    const fromContext = catalog.parseOutput('antigravity', '', {
      sessionId: 'conv-nomodel',
      appDataDir: noModelDir,
      model: 'custom-agy',
      pricing: { 'custom-agy': { inputPer1M: 2, outputPer1M: 8 } },
    });
    expect(fromContext?.costUsd).toBe(10);
  });

  it('leaves costUsd undefined when transcript reports an unknown model even if context model is priced', () => {
    const appDataDir = makeTranscript('conv-unknown-model', [
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-27T10:00:00.000Z',
        model: 'unknown-model-v9',
        input_tokens: 1_000_000,
        output_tokens: 100_000,
      }),
    ]);

    const report = catalog.parseOutput('antigravity', '', {
      sessionId: 'conv-unknown-model',
      appDataDir,
      model: 'gemini-helium-medium',
    });

    expect(report?.usage).toEqual({
      inputTokens: 1_000_000,
      outputTokens: 100_000,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
    expect(report?.costUsd).toBeUndefined();
  });

  it('never overwrites explicit runner costUsd and estimates fallback cost in catalog', () => {
    const explicitAgy = JSON.stringify({
      conversation_id: 'conv-explicit',
      total_cost_usd: 0.42,
      usage: { input_tokens: 1_000_000, output_tokens: 1_000_000 },
    });
    expect(
      catalog.parseOutput('antigravity', explicitAgy, {
        model: 'gemini-4-carbon-high',
      })?.costUsd,
    ).toBe(0.42);

    const codexLog = JSON.stringify({
      type: 'turn.completed',
      usage: { input_tokens: 1_000_000, output_tokens: 500_000 },
    });
    expect(
      catalog.parseOutput('codex', codexLog, {
        model: 'codex-mini',
        pricing: { 'codex-mini': { inputPer1M: 1, outputPer1M: 4 } },
      })?.costUsd,
    ).toBe(3);
  });
});

describe('runner runtimes and models', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('reports runtime capabilities for all six runners', async () => {
    const probed = createRunnerCatalog(
      async (binary) => binary === 'agy' || binary === 'opencode',
    );

    const runtimes = await probed.runtimes();

    expect(runtimes).toEqual([
      {
        name: 'claude',
        binary: 'claude',
        installed: false,
        restrictsReadMode: true,
        modes: ['headless', 'interactive'],
        supportsModels: false,
      },
      {
        name: 'codex',
        binary: 'codex',
        installed: false,
        restrictsReadMode: true,
        modes: ['headless'],
        supportsModels: false,
      },
      {
        name: 'cursor',
        binary: 'cursor-agent',
        installed: false,
        restrictsReadMode: true,
        modes: ['headless'],
        supportsModels: false,
      },
      {
        name: 'antigravity',
        binary: 'agy',
        installed: true,
        restrictsReadMode: false,
        modes: ['headless', 'interactive'],
        supportsModels: true,
      },
      {
        name: 'opencode',
        binary: 'opencode',
        installed: true,
        restrictsReadMode: false,
        modes: ['headless'],
        supportsModels: true,
      },
      {
        name: 'copilot',
        binary: 'copilot',
        installed: false,
        restrictsReadMode: true,
        modes: ['headless'],
        supportsModels: false,
      },
    ]);
  });

  it('lists opencode models using allowlisted authEnv only', async () => {
    vi.stubEnv('OPENCODE_API_KEY', 'oc-secret');
    vi.stubEnv('GH_TOKEN', 'gh-secret');
    vi.stubEnv('GENBA_OPERATOR_TOKEN', 'genba-secret');
    const commandProbe = vi.fn<CommandProbe>(async () => ({
      exitCode: 0,
      stdout: 'anthropic/claude-sonnet-4-5\nopenai/gpt-5\n',
      stderr: '',
    }));
    const probed = createRunnerCatalog(
      async (binary) => binary === 'opencode',
      commandProbe,
    );

    const result = await probed.models('opencode');

    expect(result).toEqual({
      supported: true,
      models: [
        { id: 'anthropic/claude-sonnet-4-5', provider: 'anthropic' },
        { id: 'openai/gpt-5', provider: 'openai' },
      ],
    });
    expect(commandProbe).toHaveBeenCalledTimes(1);
    const [cmd, args, env] = commandProbe.mock.calls[0]!;
    expect(cmd).toBe('opencode');
    expect(args).toEqual(['models']);
    expect(env.OPENCODE_API_KEY).toBe('oc-secret');
    expect(env.GH_TOKEN).toBeUndefined();
    expect(env.GENBA_OPERATOR_TOKEN).toBeUndefined();
  });

  it('lists antigravity models stripping spinner lines and parsing display names', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'gem-secret');
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'aws-secret');
    const commandProbe = vi.fn<CommandProbe>(async () => ({
      exitCode: 0,
      stdout: [
        '\r⠋ Fetching available models...\r⠙ Fetching available models...\rgemini-4-neon-high            Gemini 4 Neon (High)',
        'gemini-4-hydrogen-medium      Gemini 4 Hydrogen (Medium)',
        'claude-opus-5-5-high\tClaude Opus 5.5 (High)',
      ].join('\n'),
      stderr: '',
    }));
    const probed = createRunnerCatalog(
      async (binary) => binary === 'agy',
      commandProbe,
    );

    const result = await probed.models('antigravity');

    expect(result).toEqual({
      supported: true,
      models: [
        { id: 'gemini-4-neon-high', name: 'Gemini 4 Neon (High)' },
        { id: 'gemini-4-hydrogen-medium', name: 'Gemini 4 Hydrogen (Medium)' },
        { id: 'claude-opus-5-5-high', name: 'Claude Opus 5.5 (High)' },
      ],
    });
    const [cmd, args, env] = commandProbe.mock.calls[0]!;
    expect(cmd).toBe('agy');
    expect(args).toEqual(['models']);
    expect(env.GEMINI_API_KEY).toBe('gem-secret');
    expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
  });

  it('returns empty models without spawning when supported runner is not installed', async () => {
    const commandProbe = vi.fn<CommandProbe>();
    const probed = createRunnerCatalog(async () => false, commandProbe);

    const result = await probed.models('opencode');

    expect(result).toEqual({ supported: true, models: [] });
    expect(commandProbe).not.toHaveBeenCalled();
  });

  it('returns empty models when models command exits non-zero', async () => {
    const commandProbe = vi.fn<CommandProbe>(async () => ({
      exitCode: 1,
      stdout: 'not authenticated\n',
      stderr: 'error',
    }));
    const probed = createRunnerCatalog(async () => true, commandProbe);

    const result = await probed.models('antigravity');

    expect(result).toEqual({ supported: true, models: [] });
  });

  it.each(['claude', 'codex', 'cursor', 'copilot', 'unknown'])(
    'returns unsupported for %s without probing or spawning',
    async (name) => {
      const binaryProbe = vi.fn(async () => true);
      const commandProbe = vi.fn<CommandProbe>();
      const probed = createRunnerCatalog(binaryProbe, commandProbe);

      const result = await probed.models(name);

      expect(result).toEqual({ supported: false, models: [] });
      expect(binaryProbe).not.toHaveBeenCalled();
      expect(commandProbe).not.toHaveBeenCalled();
    },
  );
});
