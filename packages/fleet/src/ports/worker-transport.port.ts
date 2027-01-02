import type { CliFactoryClient } from '@repo/factory-client/cli-client';

export type WorkerTarget = {
  machineId: string;
  kind: 'local' | 'vps';
  label: string;
  machine: string | null;
  cwd: string | null;
};

export type WorkerConnectionStatus =
  | { state: 'disconnected' }
  | { state: 'connecting' }
  | { state: 'live' }
  | { state: 'no_daemon' }
  | { state: 'offline'; message?: string }
  | { state: 'needs_login'; message?: string }
  | { state: 'reconnecting'; attempt: number; message?: string }
  | { state: 'error'; message: string };

export type WorkerConnectResult =
  | { status: 'connected'; client: CliFactoryClient; eventSeq: number }
  | { status: 'no_daemon' }
  | { status: 'error'; message: string };

export type WorkerTransportPort = {
  connect(target: WorkerTarget): Promise<WorkerConnectResult>;
  disconnect(machineId: string): Promise<void>;
  clientFor(machineId: string): CliFactoryClient | null;
};
