// Comprueba que cada icono usado en las plantillas (`lucideIcon="nombre"`) y en los mapas de iconos
// esté registrado en src/app/shared/icons.ts. Un nombre que falta rompe la pantalla en tiempo de
// ejecución, así que se revisa con `npm run lint`.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const registry = readFileSync('src/app/shared/icons.ts', 'utf8');
const known = new Set([...registry.matchAll(/\['([a-z0-9-]+)', [A-Za-z0-9]+\]/g)].map((m) => m[1]));

function sources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sources(path);
    return /\.(ts|html)$/.test(e.name) && !e.name.endsWith('.spec.ts') ? [path] : [];
  });
}

const missing = [];
for (const file of sources('src/app')) {
  for (const m of readFileSync(file, 'utf8').matchAll(/lucideIcon="([^"]+)"/g)) {
    if (!known.has(m[1])) missing.push(`${file}: ${m[1]}`);
  }
}
if (missing.length) {
  console.error('Iconos sin registrar en src/app/shared/icons.ts:\n' + missing.join('\n'));
  process.exit(1);
}
console.log(`Iconos: ${known.size} registrados, todos los usados están.`);
