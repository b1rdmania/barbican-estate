// Keep our own copy of every listing photo and floorplan, so pages survive an agent moving site.
// Usage: node images.mjs      (./flat runs it between fetch and build)
// Copies go to media/<listing>/<hash>.webp (not in git: they are the agents' photos).
// data/media.json maps each original URL to its copy, or to null when the agent's file is gone.
// Only new URLs are fetched. A network error is left out of the map, so the next run retries it.
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { promisify } from 'node:util';

const run = promisify(execFile);
const MAP = 'data/media.json';
const map = existsSync(MAP) ? JSON.parse(readFileSync(MAP, 'utf8')) : {};
const jobs = [];
for (const f of readdirSync('data').filter((f) => /^(\d+|[a-z]+-[\w-]+)\.json$/.test(f))) {
  const d = JSON.parse(readFileSync(`data/${f}`, 'utf8'));
  for (const u of [...(d.photos || []), ...(d.floorplans || [])]) {
    if (map[u] === null || (map[u] && existsSync(map[u]))) continue;
    jobs.push({ u, dir: `media/${f.replace('.json', '')}` });
  }
}
console.log(`images: ${jobs.length} to fetch`);
let ok = 0, gone = 0, failed = 0;
async function one({ u, dir }) {
  // Homeflow serves any size: ask for 1600px wide. Floorplans keep the size given.
  const src = (u.startsWith('//') ? 'https:' + u : u).replace(/\/\d+x\d*\//, '/1600x/');
  const out = `${dir}/${createHash('sha256').update(u).digest('hex').slice(0, 16)}.webp`;
  try {
    const res = await fetch(src, { signal: AbortSignal.timeout(30000), headers: { 'user-agent': 'Mozilla/5.0' } });
    if (res.status === 404 || res.status === 410) { map[u] = null; gone++; return; }
    if (!res.ok || !/^image\//.test(res.headers.get('content-type') || '')) throw new Error(`HTTP ${res.status}`);
    mkdirSync(dir, { recursive: true });
    const tmp = out + '.src';
    writeFileSync(tmp, Buffer.from(await res.arrayBuffer()));
    try {
      await run('magick', [`${tmp}[0]`, '-auto-orient', '-resize', '1600x1600>', '-strip', '-quality', '78', `webp:${out}.tmp`]);
      renameSync(out + '.tmp', out);
    } finally { rmSync(tmp, { force: true }); }
    map[u] = out; ok++;
  } catch (e) { failed++; console.error(`${src}: ${e.message.split('\n')[0]}`); }
}
await Promise.all(Array.from({ length: 6 }, async () => { while (jobs.length) await one(jobs.shift()); }));
writeFileSync(MAP, JSON.stringify(map, null, 1));
console.log(`images: ${ok} stored, ${gone} gone at source, ${failed} failed (will retry)`);
