import { isGenbaSpace } from '../../../shared/domain/genba-space.ts';

export const isLockedGenbaSpace = (
  spaceName: string | null | undefined,
): boolean => isGenbaSpace(spaceName);
