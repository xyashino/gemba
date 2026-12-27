import { spawnSync } from 'node:child_process';

const { stdout, error } = spawnSync('bun', ['audit', '--json'], {
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
});

const fail = (message) => {
  console.error(`audit: ${message}`);
  process.exit(1);
};

if (error) fail(`cannot run bun audit: ${error.message}`);

let report;
try {
  report = JSON.parse(stdout);
} catch {
  fail('bun audit returned no JSON (network down?), treating as failure');
}

if (typeof report !== 'object' || report === null || Array.isArray(report)) {
  fail('bun audit JSON has unexpected shape');
}

const entries = Object.entries(report).flatMap(([pkg, advisories]) =>
  Array.isArray(advisories) ? advisories.map((advisory) => [pkg, advisory]) : [],
);

if (entries.length === 0) {
  console.log('audit: 0 vulnerabilities');
  process.exit(0);
}

for (const [pkg, advisory] of entries) {
  console.error(
    `audit: ${advisory.severity} ${pkg} (${advisory.vulnerable_versions}) ${advisory.title} ${advisory.url}`,
  );
}
fail(`${entries.length} vulnerabilities found`);
