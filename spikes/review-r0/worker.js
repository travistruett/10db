// R0 spike: a Worker with one SQLite-backed Durable Object, run under workerd in CI.
import { DurableObject } from 'cloudflare:workers';

export class Install extends DurableObject {
  async fetch() {
    this.ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS hits (n INTEGER)');
    this.ctx.storage.sql.exec('INSERT INTO hits VALUES (1)');
    const row = this.ctx.storage.sql.exec('SELECT count(*) AS c FROM hits').one();
    return new Response(`hits=${row.c}\n`);
  }
}

export default {
  async fetch(request, env) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('pw'), 'PBKDF2', false, ['deriveBits']);
    const started = Date.now();
    await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new Uint8Array(16), iterations: 100000 }, key, 256);
    const stub = env.INSTALL.get(env.INSTALL.idFromName('one'));
    const body = await (await stub.fetch(request)).text();
    return new Response(`r0 workerd ok pbkdf2_ms=${Date.now() - started} ${body}`);
  },
};
