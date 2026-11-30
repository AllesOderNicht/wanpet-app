import { existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
// Runtime dist and TypeScript sources share a depth; compiled integration tests add one directory.
export const PROJECT_ROOT = resolve(__dirname, existsSync(join(__dirname, '../../../assets')) ? '../../..' : '../../../..');
export const CHARACTER_REFERENCE = join(PROJECT_ROOT, 'assets/characters/calico/calico-character-reference-v1.png');
