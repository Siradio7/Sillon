import { bootstrapApplication } from "@angular/platform-browser";
import { provideHttpClient, withInterceptors } from "@angular/common/http";
import { provideRouter, withViewTransitions } from "@angular/router";
import { provideAnimationsAsync } from "@angular/platform-browser/animations/async";
import { AppComponent } from './app/components/app/app';
import { routes } from './app/routes';
import { authInterceptor } from './app/shared/interceptors/auth.interceptor';
import { apiBaseUrlInterceptor } from './app/shared/interceptors/api-base-url.interceptor';

bootstrapApplication(AppComponent, {
  providers: [
    provideRouter(
      routes,
      withViewTransitions({
        skipInitialTransition: true,
        // Pas de transition animée si l'utilisateur préfère réduire les animations.
        onViewTransitionCreated: ({ transition }) => {
          if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) {
            transition.skipTransition();
          }
        },
      }),
    ),
    provideHttpClient(withInterceptors([apiBaseUrlInterceptor, authInterceptor])),
    provideAnimationsAsync(),
  ],
}).catch(console.error);
