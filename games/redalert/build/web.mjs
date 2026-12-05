import { cpSync, mkdirSync, rmSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from '../../../web/node_modules/vite/dist/node/index.js';
import react from '../../../web/node_modules/@vitejs/plugin-react/dist/index.js';
import { gameLoadManifest } from '../../../web/scripts/game-load-manifest.mjs';

const root = resolve(import.meta.dirname, '../../..');
const output = resolve(root, '.local/redalert/verification/browser');
const publicRoot = resolve(output, 'public');
const check = path => { for (const entry of readdirSync(path, { withFileTypes: true })) { if (entry.isSymbolicLink()) throw new Error('Browser assets cannot contain symbolic links'); if (entry.isDirectory()) check(resolve(path, entry.name)); } };
mkdirSync(output, { recursive: true });
check(resolve(root, 'web/public'));
check(resolve(root, 'games/redalert/assets/public'));
rmSync(publicRoot, { recursive: true, force: true });
mkdirSync(publicRoot, { recursive: true });
cpSync(resolve(root, 'web/public'), publicRoot, { recursive: true });
cpSync(resolve(root, 'games/redalert/assets/public'), publicRoot, { recursive: true });
await build({ configFile: false, root: resolve(root, 'web'), base: '/', publicDir: publicRoot, define: { 'import.meta.env.VITE_CDN_ORIGIN': JSON.stringify('') }, plugins: [react(), gameLoadManifest()], resolve: { dedupe: ['react', 'react-dom', 'lucide-react', 'three', 'fflate'] }, worker: { format: 'es' }, build: { target: 'es2022', outDir: resolve(output, 'web-dist'), emptyOutDir: true } });
