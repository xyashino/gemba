import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const BUILTIN_ENV = new Set(['NODE_ENV']);

const turboEnvCache = new Map<string, Set<string>>();

type AstNode = {
  type: string;
  source?: unknown;
  expression?: AstNode;
  typeAnnotation?: AstNode;
  object?: AstNode;
  property?: AstNode;
  computed?: boolean;
  name?: string;
  value?: unknown;
};

type RuleContext = {
  cwd?: string;
  filename?: string;
  options?: Array<{ allow?: string[] }>;
  report: (descriptor: { node: AstNode; message: string }) => void;
};

type TurboConfig = {
  globalEnv?: string[];
  globalPassThroughEnv?: string[];
  tasks?: Record<string, { env?: string[]; passThroughEnv?: string[] }>;
  pipeline?: Record<string, { env?: string[]; passThroughEnv?: string[] }>;
};

const findTurboJson = (startDir: string): string | null => {
  let dir = resolve(startDir);
  while (true) {
    const candidate = join(dir, 'turbo.json');
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
};

const collectTaskEnv = (
  target: Set<string>,
  tasks: TurboConfig['tasks'],
): void => {
  if (!tasks) return;
  for (const task of Object.values(tasks)) {
    for (const key of task.env ?? []) target.add(key);
    for (const key of task.passThroughEnv ?? []) target.add(key);
  }
};

const loadTurboEnv = (startDir: string): Set<string> => {
  const turboPath = findTurboJson(startDir);
  if (!turboPath) return BUILTIN_ENV;
  const cached = turboEnvCache.get(turboPath);
  if (cached) return cached;
  const parsed = JSON.parse(readFileSync(turboPath, 'utf8')) as TurboConfig;
  const allowed = new Set(BUILTIN_ENV);
  for (const key of parsed.globalEnv ?? []) allowed.add(key);
  for (const key of parsed.globalPassThroughEnv ?? []) allowed.add(key);
  collectTaskEnv(allowed, parsed.tasks);
  collectTaskEnv(allowed, parsed.pipeline);
  turboEnvCache.set(turboPath, allowed);
  return allowed;
};

const isProcessEnv = (node: AstNode | undefined): boolean =>
  node?.type === 'MemberExpression' &&
  node.object?.type === 'Identifier' &&
  node.object.name === 'process' &&
  !node.computed &&
  node.property?.type === 'Identifier' &&
  node.property.name === 'env';

const envKeyOf = (node: AstNode): string | null => {
  if (!node.computed && node.property?.type === 'Identifier') {
    return node.property.name ?? null;
  }
  if (
    node.computed &&
    node.property?.type === 'Literal' &&
    typeof node.property.value === 'string'
  ) {
    return node.property.value;
  }
  return null;
};

const noBarrelExports = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow barrel re-exports.',
    },
    schema: [],
  },
  create: (context: RuleContext) => ({
    ExportAllDeclaration: (node: AstNode) => {
      context.report({
        node,
        message: 'Barrel exports are not allowed: import from the module.',
      });
    },
    ExportNamedDeclaration: (node: AstNode) => {
      if (node.source) {
        context.report({
          node,
          message: 'Barrel exports are not allowed: import from the module.',
        });
      }
    },
  }),
};

const noDoubleCast = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow `as unknown as` double type assertions.',
    },
    schema: [],
  },
  create: (context: RuleContext) => ({
    TSAsExpression: (node: AstNode) => {
      if (
        node.expression?.type === 'TSAsExpression' &&
        node.expression.typeAnnotation?.type === 'TSUnknownKeyword'
      ) {
        context.report({
          node,
          message: 'Avoid `as unknown as`: narrow the type instead.',
        });
      }
    },
  }),
};

const noUndeclaredEnvVars = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow process.env reads not declared in turbo.json.',
    },
    schema: [
      {
        type: 'object',
        properties: {
          allow: { type: 'array', items: { type: 'string' } },
        },
        additionalProperties: false,
      },
    ],
  },
  create: (context: RuleContext) => {
    const startDir = context.filename
      ? dirname(resolve(context.filename))
      : (context.cwd ?? process.cwd());
    const allowed = loadTurboEnv(startDir);
    const extraAllow = new Set(context.options?.[0]?.allow ?? []);
    return {
      MemberExpression: (node: AstNode) => {
        if (!isProcessEnv(node.object)) return;
        const key = envKeyOf(node);
        if (!key || allowed.has(key) || extraAllow.has(key)) return;
        context.report({
          node,
          message: `Env var \`${key}\` is not declared in turbo.json.`,
        });
      },
    };
  },
};

export default {
  meta: { name: 'repo' },
  rules: {
    'no-barrel-exports': noBarrelExports,
    'no-double-cast': noDoubleCast,
    'no-undeclared-env-vars': noUndeclaredEnvVars,
  },
};
