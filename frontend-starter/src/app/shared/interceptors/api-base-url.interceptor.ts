import { inject } from '@angular/core';
import { HttpInterceptorFn } from '@angular/common/http';
import { API_BASE_URL } from '../config/api-base-url';

/**
 * Préfixe les appels relatifs `/api/...` par l'adresse de l'API quand elle est configurée.
 * En production, le frontend (Vercel) appelle ainsi l'API (Railway) directement : pas de relais,
 * donc pas de limite de taille sur l'import ou la lecture des MP3. Le backend autorise déjà CORS.
 */
export const apiBaseUrlInterceptor: HttpInterceptorFn = (request, next) => {
  const base = inject(API_BASE_URL);
  if (!base || !request.url.startsWith('/api/')) return next(request);
  return next(request.clone({ url: base + request.url }));
};
