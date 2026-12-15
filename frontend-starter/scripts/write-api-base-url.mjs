// Écrit l'adresse de l'API (variable d'environnement API_BASE_URL) dans le code avant le build de production.
// Utilisé par Vercel (vercel.json → buildCommand). Sans API_BASE_URL, le fichier n'est pas modifié.
import { readFileSync, writeFileSync } from 'node:fs';

const raw = (process.env.API_BASE_URL ?? '').trim();
if (!raw) {
  console.warn('[api-base-url] API_BASE_URL non définie : les appels /api restent relatifs.');
  process.exit(0);
}
let url;
try {
  url = new URL(raw);
} catch {
  console.error(`[api-base-url] API_BASE_URL invalide : ${raw}`);
  process.exit(1);
}
if (url.protocol !== 'https:') {
  console.error('[api-base-url] API_BASE_URL doit commencer par https://');
  process.exit(1);
}
const base = url.origin + url.pathname.replace(/\/+$/, '');
const file = new URL('../src/app/shared/config/api-base-url.ts', import.meta.url);
const source = readFileSync(file, 'utf8');
const next = source.replace(/export const API_BASE_URL_VALUE = '.*';/, `export const API_BASE_URL_VALUE = ${JSON.stringify(base)};`);
if (next === source) {
  console.error('[api-base-url] Ligne API_BASE_URL_VALUE introuvable.');
  process.exit(1);
}
writeFileSync(file, next);
console.log(`[api-base-url] API : ${base}`);
