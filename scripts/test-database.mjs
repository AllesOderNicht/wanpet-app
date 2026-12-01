// Integration workers inherit only the isolated database URL from the local configuration.
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const url = process.env.TEST_DATABASE_URL ?? parseEnv(readFileSync(new URL('../.env', import.meta.url), 'utf8')).TEST_DATABASE_URL;
const target = new URL(url);
if (target.protocol !== 'mysql:' || !/^\/wanpet_test(?:_[a-z0-9]+)?$/.test(target.pathname)) {
  throw new Error('TEST_DATABASE_URL must identify a dedicated MySQL integration database');
}
process.env.TEST_DATABASE_URL = url;
process.env.DATABASE_URL = url;
