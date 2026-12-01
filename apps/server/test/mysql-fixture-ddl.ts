import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { PROJECT_ROOT } from '../src/paths';

// MySQL's prepared-statement protocol cannot create triggers. Run fixture DDL
// through the migration engine, against the same isolated DB as the HTTP test.
export function fixtureDDL(url: string, sql: string) {
  const target = new URL(url);
  if (target.protocol !== 'mysql:' || !/^\/wanpet_test(?:_[a-z0-9]+)?$/.test(target.pathname))
    throw new Error('Expected isolated MySQL fixture database');
  execFileSync(
    process.execPath,
    [
      join(PROJECT_ROOT, 'node_modules/prisma/build/index.js'),
      'db',
      'execute',
      '--stdin',
      '--schema',
      join(PROJECT_ROOT, 'apps/server/prisma/schema.prisma'),
    ],
    {
      input: sql,
      env: { ...process.env, DATABASE_URL: url },
      stdio: ['pipe', 'pipe', 'pipe'],
    }
  );
}
