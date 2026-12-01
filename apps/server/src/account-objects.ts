import COS from 'cos-nodejs-sdk-v5';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile, mkdir, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Config } from './config';

export class AccountObjects {
  private client?: COS;
  constructor(private config: Pick<Config, 'cos' | 'mediaRoot'>) {
    if (config.cos)
      this.client = new COS({
        SecretId: config.cos.secretId,
        SecretKey: config.cos.secretKey,
        Protocol: 'https:',
      });
  }
  private key(owner: string, file: string) {
    if (
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(owner) ||
      !/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/.test(file)
    )
      throw new Error('Invalid account asset key');
    return 'wanpet-app/accounts/' + owner + '/' + file;
  }
  private remote(key: string) {
    const cos = this.config.cos!;
    return { Bucket: cos.bucket, Region: cos.region, Key: key };
  }
  async put(owner: string, file: string, bytes: Buffer) {
    const key = this.key(owner, file);
    if (this.client) {
      await this.client.putObject({
        ...this.remote(key),
        Body: bytes,
        ACL: 'private',
        Headers: { 'Content-MD5': createHash('md5').update(bytes).digest('base64') },
      });
    } else {
      const path = join(this.config.mediaRoot ?? '.data', key),
        tmp = path + '.' + randomUUID();
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      try {
        await writeFile(tmp, bytes, { mode: 0o600 });
        await rename(tmp, path);
      } finally {
        await rm(tmp, { force: true });
      }
    }
    return file;
  }
  async content(owner: string, bytes: Buffer) {
    return this.put(owner, createHash('sha256').update(bytes).digest('hex'), bytes);
  }
  async get(owner: string, file: string) {
    const key = this.key(owner, file);
    if (!this.client) return readFile(join(this.config.mediaRoot ?? '.data', key));
    const response = await this.client.getObject(this.remote(key));
    if (!Buffer.isBuffer(response.Body)) throw new Error('Missing COS object body');
    return response.Body;
  }
  async remove(owner: string, file: string) {
    const key = this.key(owner, file);
    if (this.client) await this.client.deleteObject(this.remote(key));
    else await rm(join(this.config.mediaRoot ?? '.data', key), { force: true });
  }
}
