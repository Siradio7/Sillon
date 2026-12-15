import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { apiBaseUrlInterceptor } from './api-base-url.interceptor';
import { describe, it, afterEach } from 'vitest';
import { API_BASE_URL } from '../config/api-base-url';

function setup(base: string) {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(withInterceptors([apiBaseUrlInterceptor])),
      provideHttpClientTesting(),
      { provide: API_BASE_URL, useValue: base },
    ],
  });
  return { http: TestBed.inject(HttpClient), ctrl: TestBed.inject(HttpTestingController) };
}

describe('apiBaseUrlInterceptor', () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it("laisse /api/... relatif quand aucune adresse n'est configurée (proxy de développement)", () => {
    const { http, ctrl } = setup('');
    http.get('/api/tracks').subscribe();
    ctrl.expectOne('/api/tracks').flush({});
  });

  it("préfixe /api/... par l'adresse de l'API configurée", () => {
    const { http, ctrl } = setup('https://sillon-api.example.app');
    http.post('/api/auth/login', {}).subscribe();
    ctrl.expectOne('https://sillon-api.example.app/api/auth/login').flush({});
  });

  it('ne touche pas aux autres adresses', () => {
    const { http, ctrl } = setup('https://sillon-api.example.app');
    http.get('/assets/x.json').subscribe();
    http.get('https://ailleurs.example/api/x').subscribe();
    ctrl.expectOne('/assets/x.json').flush({});
    ctrl.expectOne('https://ailleurs.example/api/x').flush({});
  });
});
