// `wrangler dev` refuses to start if the static assets directory is missing.
// During development Vite serves the client, so an empty ./dist is enough.
import { mkdirSync, existsSync, writeFileSync } from 'node:fs';

if (!existsSync('dist')) {
  mkdirSync('dist', { recursive: true });
  writeFileSync(
    'dist/index.html',
    '<!doctype html><title>LOCKSTEP API</title><p>Development API server. Open the Vite dev server at http://localhost:5173.</p>',
  );
}
