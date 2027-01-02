// Every branch imports lazily, so `gc operator` never loads the daemon, SQLite, or the CLI.
const runOperatorVerb = async (args: string[]): Promise<number> => {
  const [{ runOperator }, { createOperatorClient }, exits, contract] =
    await Promise.all([
      import('./operator/main.ts'),
      import('./operator/client.ts'),
      import('./operator/exit-map.ts'),
      import('@repo/contracts/operator.contract'),
    ]);
  const url = process.env[contract.OPERATOR_URL_ENV];
  const token = process.env[contract.CYCLE_TOKEN_ENV];
  if (!url || !token) {
    console.error('gc operator only works inside a station run by a Cell');
    return 3;
  }
  return runOperator(args, {
    client: createOperatorClient({ url, token }),
    exitCodeFor: exits.exitCodeFor,
    errorLineFor: exits.errorLineFor,
    out: (text) => console.log(text),
    err: (text) => console.error(text),
  });
};

const dispatch = async (argv: string[]): Promise<number> => {
  const [command, ...rest] = argv;
  switch (command) {
    case 'operator':
      return runOperatorVerb(rest);
    case '__daemon': {
      const [
        { startHostFactory },
        { selfCommand },
        { startDaemonIssuePoller },
      ] = await Promise.all([
        import('@repo/factory/start'),
        import('@repo/os-kit/process/self'),
        import('./cli/services/issue-poller.ts'),
      ]);
      return startHostFactory({
        version:
          typeof GENBA_VERSION === 'string' && GENBA_VERSION.trim().length > 0
            ? GENBA_VERSION.trim()
            : undefined,
        selfCommand: selfCommand(),
        cellVerb: '__cell',
        onStarted: (info) => startDaemonIssuePoller(info),
      });
    }
    case '__cell': {
      const { runCell } = await import('@repo/cell/main');
      return runCell(rest[0] ?? '');
    }
    case '__exec': {
      const { runPaneSpec } = await import('@repo/runners/pane-exec');
      return runPaneSpec(rest[0] ?? '');
    }
    default: {
      const { runCli } = await import('./cli/main.ts');
      return runCli(argv);
    }
  }
};

process.exit(await dispatch(process.argv.slice(2)));
