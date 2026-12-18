// A checkout serves dist/. A GitHub Pages release may serve the archive root.
import { existsSync } from 'node:fs';
const root = new URL('../', import.meta.url);
const source = existsSync(new URL('dist/core/model.js', root)) ? new URL('dist/', root) : root;
export const load = (path) => import(new URL(path, source));
