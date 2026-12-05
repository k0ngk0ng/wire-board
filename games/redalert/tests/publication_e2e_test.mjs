import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '../../..');
const output = resolve(root, '.local/redalert/verification/publication');
mkdirSync(output, { recursive: true });
const require = createRequire(resolve(root, 'web/package.json'));
const { buildSync } = require('esbuild');
const manifest = JSON.parse(readFileSync(resolve(root, 'games/redalert/build/runtime-manifest.json'), 'utf8'));
const registry = JSON.parse(readFileSync(resolve(root, 'assets/resources.json'), 'utf8'));
for (const origin of ['', 'https://cdn.example.invalid']) {
  const target = resolve(output, origin ? 'published.mjs' : 'local.mjs');
  buildSync({ entryPoints: [resolve(root, 'games/redalert/web/publication.ts')], outfile: target, bundle: true, format: 'esm', platform: 'browser', define: { 'import.meta.env.VITE_CDN_ORIGIN': JSON.stringify(origin) } });
  const publication = await import(pathToFileURL(target).href);
  for (const resource of Object.values(manifest.files)) {
    const url = publication.resourceURL('https://app.example.invalid/bga', resource);
    const record = registry.files['games/redalert/assets/public/' + resource.file];
    assert.equal(url, origin ? origin + '/' + record.key : 'https://app.example.invalid/bga/' + resource.file);
  }
  assert.equal(publication.residentResources('').length, 6);
}
writeFileSync(resolve(output, 'result.json'), JSON.stringify({ passed: true, objects: 6, productionUsesDirectCDN: true, localDevelopmentPreserved: true }, null, 2) + '\n');
