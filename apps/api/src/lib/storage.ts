/**
 * Object storage abstraction.
 *  - "minio": S3-compatible MinIO bucket (docker-compose default).
 *  - "local": filesystem driver for tests and machines without MinIO. Same interface, same keys.
 * Media objects are never publicly readable: protected video bytes are only served by the
 * playback stream endpoint after token + entitlement checks.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import * as Minio from 'minio';
import { config } from './config.js';
import { AppError } from './errors.js';

export interface ObjectStat { size: number }
export interface Storage {
  putFile(key: string, filePath: string, contentType?: string): Promise<void>;
  putStream(key: string, stream: Readable, contentType?: string): Promise<void>;
  getToFile(key: string, dest: string): Promise<void>;
  stat(key: string): Promise<ObjectStat | null>;
  read(key: string, range?: { start: number; end: number }): Promise<Readable>;
  remove(key: string): Promise<void>;
  ping(): Promise<boolean>;
}

export function safeKey(key: string) {
  if (!/^[a-zA-Z0-9/_.-]+$/.test(key) || key.includes('..') || key.startsWith('/')) {
    throw new AppError(400, 'INVALID_KEY', 'Invalid storage key');
  }
  return key;
}

class LocalStorage implements Storage {
  constructor(private root: string) {}
  private p(key: string) { return path.join(path.resolve(this.root), safeKey(key)); }
  async putFile(key: string, filePath: string) {
    await fsp.mkdir(path.dirname(this.p(key)), { recursive: true });
    await fsp.copyFile(filePath, this.p(key));
  }
  async putStream(key: string, stream: Readable) {
    await fsp.mkdir(path.dirname(this.p(key)), { recursive: true });
    await pipeline(stream, fs.createWriteStream(this.p(key)));
  }
  async getToFile(key: string, dest: string) {
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.copyFile(this.p(key), dest);
  }
  async stat(key: string) {
    try { const s = await fsp.stat(this.p(key)); return { size: s.size }; } catch { return null; }
  }
  async read(key: string, range?: { start: number; end: number }) {
    return fs.createReadStream(this.p(key), range ? { start: range.start, end: range.end } : undefined);
  }
  async remove(key: string) { await fsp.rm(this.p(key), { force: true }); }
  async ping() { await fsp.mkdir(this.root, { recursive: true }); return true; }
}

class MinioStorage implements Storage {
  client = new Minio.Client({
    endPoint: config.MINIO_ENDPOINT, port: config.MINIO_PORT, useSSL: config.MINIO_USE_SSL,
    accessKey: config.MINIO_ACCESS_KEY, secretKey: config.MINIO_SECRET_KEY,
  });
  private ready: Promise<void> | null = null;
  constructor(private bucket: string) {}
  private ensure() {
    this.ready ??= (async () => {
      if (!(await this.client.bucketExists(this.bucket))) await this.client.makeBucket(this.bucket);
    })().catch((e) => { this.ready = null; throw e; });
    return this.ready;
  }
  async putFile(key: string, filePath: string, contentType = 'application/octet-stream') {
    await this.ensure(); await this.client.fPutObject(this.bucket, safeKey(key), filePath, { 'Content-Type': contentType });
  }
  async putStream(key: string, stream: Readable, contentType = 'application/octet-stream') {
    await this.ensure(); await this.client.putObject(this.bucket, safeKey(key), stream, undefined, { 'Content-Type': contentType });
  }
  async getToFile(key: string, dest: string) {
    await this.ensure(); await fsp.mkdir(path.dirname(dest), { recursive: true });
    await this.client.fGetObject(this.bucket, safeKey(key), dest);
  }
  async stat(key: string) {
    await this.ensure();
    try { const s = await this.client.statObject(this.bucket, safeKey(key)); return { size: s.size }; } catch { return null; }
  }
  async read(key: string, range?: { start: number; end: number }) {
    await this.ensure();
    if (range) return this.client.getPartialObject(this.bucket, safeKey(key), range.start, range.end - range.start + 1);
    return this.client.getObject(this.bucket, safeKey(key));
  }
  async remove(key: string) { await this.ensure(); await this.client.removeObject(this.bucket, safeKey(key)); }
  async ping() {
    const exists = await this.client.bucketExists(this.bucket);
    if (!exists) throw new Error(`Storage bucket "${this.bucket}" is unavailable`);
    return true;
  }
}

export const storage: Storage =
  config.STORAGE_DRIVER === 'minio' ? new MinioStorage(config.MINIO_BUCKET) : new LocalStorage(config.STORAGE_LOCAL_ROOT);
