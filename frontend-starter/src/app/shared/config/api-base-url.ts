import { InjectionToken } from '@angular/core';

/**
 * Adresse de l'API en production (ex. https://sillon-api.up.railway.app), sans « / » final.
 * Vide en développement : `ng serve` relaie `/api` vers le backend local (proxy.conf.json).
 * Remplacée au build Vercel par `scripts/write-api-base-url.mjs` à partir de la variable API_BASE_URL.
 */
export const API_BASE_URL_VALUE = '';

export const API_BASE_URL = new InjectionToken<string>('API_BASE_URL', {
  providedIn: 'root',
  factory: () => API_BASE_URL_VALUE,
});
