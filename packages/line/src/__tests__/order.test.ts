import { describe, expect, it } from 'vitest';
import {
  parseOrderIssue,
  parseOrderMarkdown,
  resolveIssueOrderRefs,
  resolveOrderDag,
  slugifyIssueTitle,
} from '../order.ts';

describe('Order markdown parser and single-parent DAG', () => {
  it('parses frontmatter, heading title, depends_on, and default line', () => {
    const order = parseOrderMarkdown(
      'add-auth',
      `---
priority: high
depends_on: add-users
plan: auth-v1
---

# Add OAuth login

Support GitHub OAuth.
`,
    );

    expect(order).toEqual({
      slug: 'add-auth',
      title: 'Add OAuth login',
      body: '# Add OAuth login\n\nSupport GitHub OAuth.',
      line: 'standard',
      type: null,
      priority: 'high',
      parentSlug: 'add-users',
      planId: 'auth-v1',
    });
  });

  it('orders a stacked single-parent DAG topologically from roots to children', () => {
    const child = parseOrderMarkdown(
      'add-ui',
      '---\ndepends_on: add-api\n---\n# UI',
    );
    const root = parseOrderMarkdown('add-db', '# DB');
    const mid = parseOrderMarkdown(
      'add-api',
      '---\ndepends_on: add-db\n---\n# API',
    );

    const dag = resolveOrderDag([child, root, mid]);
    expect(dag.ordered.map((order) => order.slug)).toEqual([
      'add-db',
      'add-api',
      'add-ui',
    ]);
    expect(dag.roots.map((order) => order.slug)).toEqual(['add-db']);
  });

  it('rejects duplicate slugs, missing parents, self-links, and cycles', () => {
    const a = parseOrderMarkdown('a', '---\ndepends_on: b\n---\n# A');
    const b = parseOrderMarkdown('b', '---\ndepends_on: a\n---\n# B');
    const missing = parseOrderMarkdown('c', '---\ndepends_on: ghost\n---\n# C');
    const self = parseOrderMarkdown('d', '---\ndepends_on: d\n---\n# D');

    expect(() => resolveOrderDag([a, b])).toThrow(/cycle/i);
    expect(() => resolveOrderDag([missing])).toThrow(/missing parent/i);
    expect(() => resolveOrderDag([self])).toThrow(/depend on itself/i);
    expect(() => resolveOrderDag([a, a])).toThrow(/duplicate/i);
  });

  it('parses optional conventional commit type and defaults omitted type to null', () => {
    const typed = parseOrderMarkdown(
      'add-auth',
      '---\ntype: feat\n---\n# Add auth',
    );
    const untyped = parseOrderMarkdown('add-docs', '# Add docs');

    expect(typed.type).toBe('feat');
    expect(untyped.type).toBeNull();
  });

  it('rejects invalid order type in frontmatter', () => {
    expect(() =>
      parseOrderMarkdown('bad-type', '---\ntype: feature\n---\n# Bad'),
    ).toThrow();
  });

  it('builds a slug from issue number and title with length cap', () => {
    expect(slugifyIssueTitle(42, 'Add OAuth Login & Sessions!')).toBe(
      '42-add-oauth-login-sessions',
    );
    const long = slugifyIssueTitle(123, 'word '.repeat(30));
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long.startsWith('123-')).toBe(true);
    expect(long.endsWith('-')).toBe(false);
    expect(slugifyIssueTitle(7, '!!!')).toBe('7');
  });

  it('parses issue frontmatter, allows slug override, and resolves #N dependencies', () => {
    const parent = parseOrderIssue({
      number: 10,
      url: 'https://github.com/acme/app/issues/10',
      title: 'Add database schema',
      body: '---\nslug: db-schema\npriority: high\n---\nCreate tables.',
    });
    const child = parseOrderIssue({
      number: 11,
      url: 'https://github.com/acme/app/issues/11',
      title: 'Build API layer',
      body: '---\nline: fast\ndepends_on: "#10"\n---\nExpose endpoints.',
    });

    const [resolvedParent, resolvedChild] = resolveIssueOrderRefs([
      parent,
      child,
    ]);

    expect(resolvedParent).toEqual({
      slug: 'db-schema',
      title: 'Add database schema',
      body: 'Create tables.',
      line: 'standard',
      type: null,
      priority: 'high',
      parentSlug: null,
      parentRef: null,
      planId: null,
      issueNumber: 10,
      issueUrl: 'https://github.com/acme/app/issues/10',
    });
    expect(resolvedChild).toMatchObject({
      slug: '11-build-api-layer',
      title: 'Build API layer',
      line: 'fast',
      parentSlug: 'db-schema',
      parentRef: null,
      issueNumber: 11,
      issueUrl: 'https://github.com/acme/app/issues/11',
    });
  });

  it('resolves #N dependencies from known orders and rejects missing issue refs', () => {
    const known = new Map([[5, 'existing-base']]);
    const order = parseOrderIssue(
      {
        number: 12,
        url: 'https://github.com/acme/app/issues/12',
        title: 'Add UI',
        body: '---\nparent: "#5"\n---\nRender page.',
      },
      'standard',
      known,
    );
    expect(order.parentSlug).toBe('existing-base');
    expect(order.parentRef).toBeNull();

    const dangling = parseOrderIssue({
      number: 13,
      url: 'https://github.com/acme/app/issues/13',
      title: 'Orphan',
      body: '---\ndepends_on: "#99"\n---\nWait.',
    });
    expect(() => resolveIssueOrderRefs([dangling])).toThrow(
      /missing issue "#99"/,
    );
  });

  it('ignores legacy status keys in markdown and issue frontmatter', () => {
    const markdownOrder = parseOrderMarkdown(
      'legacy-md',
      '---\nstatus: draft\npriority: low\n---\n# Legacy MD',
    );
    const issueOrder = parseOrderIssue({
      number: 14,
      url: 'https://github.com/acme/app/issues/14',
      title: 'Legacy issue',
      body: '---\nstatus: draft\npriority: low\n---\nBody.',
    });

    expect(markdownOrder).not.toHaveProperty('status');
    expect(markdownOrder.priority).toBe('low');
    expect(issueOrder).not.toHaveProperty('status');
    expect(issueOrder.priority).toBe('low');
  });
});
