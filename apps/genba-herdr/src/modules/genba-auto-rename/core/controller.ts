import type { HerdrPane, HerdrSpace, HerdrTerminal } from 'herdr';
import type { RenameCommandName } from '../domain/models.ts';
import { planRenames } from '../domain/planner.ts';

export type RunRenameFn = (
  command: RenameCommandName,
  args: { id: string; name: string },
) => void;

export type AutoRenameController = {
  sync: (
    terms: readonly HerdrTerminal[],
    allPanes: readonly HerdrPane[],
    allSpaces: readonly HerdrSpace[],
  ) => void;
};

export const createAutoRenameController = (
  runCommand: RunRenameFn,
): AutoRenameController => {
  const attempted = new Set<string>();

  return {
    sync: (terms, allPanes, allSpaces) => {
      for (const action of planRenames(terms, allPanes, allSpaces)) {
        const key = `${action.kind}:${action.id}:${action.name}`;
        if (attempted.has(key)) continue;
        attempted.add(key);
        try {
          runCommand(action.command, { id: action.id, name: action.name });
        } catch {
          attempted.delete(key);
        }
      }
    },
  };
};
