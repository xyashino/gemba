import { isGembaSpace } from '../../../shared/domain/gemba-space.ts';

export const isLockedGembaSpace = (
  spaceName: string | null | undefined,
): boolean => isGembaSpace(spaceName);
