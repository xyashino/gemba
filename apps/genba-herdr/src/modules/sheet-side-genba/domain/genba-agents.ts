import type { HerdrTerminal } from 'herdr';
import {
  genbaCellLabel,
  isGenbaSpace,
} from '../../../shared/domain/genba-space.ts';

export type AgentRef = {
  space_name?: string | null;
  address?: string;
};

export const isGenbaAgent = (
  agent: AgentRef,
  termByAddress: ReadonlyMap<string, HerdrTerminal>,
): boolean => {
  if (isGenbaSpace(agent.space_name)) return true;
  if (!agent.address) return false;
  return termByAddress.get(agent.address)?.labels?.genba === 'true';
};

export { genbaCellLabel };
