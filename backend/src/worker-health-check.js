import { readFileSync, statSync } from 'node:fs';

try {
  const path = '/tmp/app-camin-worker-health.json';
  const passes = Object.values(JSON.parse(readFileSync(path, 'utf8')));
  const now = Date.now();
  if (!passes.length || now - statSync(path).mtimeMs > 10000 ||
      passes.some(time => typeof time !== 'number' || now - time > 60000)) process.exit(1);
} catch {
  process.exit(1);
}
