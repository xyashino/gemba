import type { Project } from '@repo/contracts/projects.contract';
import { describe, expect, it } from 'vitest';
import { isPlaceholderProject, visibleProjects } from '../projects.ts';

const project = (
  id: string,
  rootPath: string,
  overrides: Partial<Project> = {},
): Project => ({
  id,
  name: id,
  adapter: 'git-forge',
  rootPath,
  maxCells: 1,
  configJson: null,
  createdAt: '2027-01-01T00:00:00.000Z',
  updatedAt: '2027-01-01T00:00:00.000Z',
  ...overrides,
});

describe('projects domain', () => {
  it('hides the legacy __default__ placeholder only when no orders reference it', () => {
    const placeholder = project('default', '__default__');
    const real = project('proj-1', '/repo/genba', { name: 'genba' });

    expect(isPlaceholderProject(placeholder)).toBe(true);
    expect(isPlaceholderProject(real)).toBe(false);
    expect(visibleProjects([placeholder, real], []).map((p) => p.id)).toEqual([
      'proj-1',
    ]);
    expect(
      visibleProjects([placeholder, real], [{ projectId: 'proj-1' }]).map(
        (p) => p.id,
      ),
    ).toEqual(['proj-1']);
    expect(
      visibleProjects([placeholder, real], [{ projectId: 'default' }]).map(
        (p) => p.id,
      ),
    ).toEqual(['default', 'proj-1']);
  });
});
