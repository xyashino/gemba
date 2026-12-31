import type { HerdrTerminal } from 'herdr';
import {
  gembaCellLabel,
  isGembaSpace,
} from '../../../shared/domain/gemba-space.ts';

export type AgentRef = {
  space_name?: string | null;
  address?: string;
};

export const isGembaAgent = (
  agent: AgentRef,
  termByAddress: ReadonlyMap<string, HerdrTerminal>,
): boolean => {
  if (isGembaSpace(agent.space_name)) return true;
  if (!agent.address) return false;
  return termByAddress.get(agent.address)?.labels?.genba === 'true';
};

export { gembaCellLabel };
