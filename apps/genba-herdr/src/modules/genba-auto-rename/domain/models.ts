export type RenameKind = 'space' | 'tab';

export type RenameCommandName = 'space.rename' | 'tab.rename';

export type RenameAction = {
  kind: RenameKind;
  id: string;
  name: string;
  command: RenameCommandName;
};
