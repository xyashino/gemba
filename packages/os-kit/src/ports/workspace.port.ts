export type WorkspacePort = {
  /** ensures a detached logs terminal exists for this workspace label */
  ensure(label: string, argv: readonly string[]): Promise<void>;
  /** stops and removes genba's hc terminals carrying this workspace label */
  remove(label: string): Promise<void>;
};
