import { TrackTagsService } from '../../shared/library/id3/track-tags.service';
import { Component, computed, inject } from '@angular/core';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map } from 'rxjs';
import { PlayerService } from '../../shared/services/player.service';
import { ActiveEffectsService } from '../../shared/audio/active-effects.service';
import { IconComponent } from '../../shared/components/icon/icon';
import { CoverComponent } from '../../shared/components/cover/cover';

/** Mini-lecteur mobile : pochette, titre, résumé des effets, lecture/pause et progression. */
@Component({
  selector: 'app-mini-player',
  imports: [RouterLink, IconComponent, CoverComponent],
  templateUrl: './mini-player.html',
  styleUrl: './mini-player.css',
})
export class MiniPlayerComponent {
  readonly player = inject(PlayerService);
  readonly tags = inject(TrackTagsService);
  private readonly activeEffects = inject(ActiveEffectsService);
  private readonly router = inject(Router);

  /** Masqué sur la vue « En cours de lecture », qui affiche déjà toutes les commandes. */
  readonly onNowPlaying = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map(() => this.router.url.startsWith('/now-playing')),
    ),
    { initialValue: this.router.url.startsWith('/now-playing') },
  );

  /** Ligne secondaire : effets actifs (« FX · Réverb, Son 8D ») ou nom de fichier. */
  readonly subtitle = computed(() => {
    const tags = this.activeEffects.tags();
    if (tags.length && this.activeEffects.bypassed()) return 'FX off';
    return tags.length ? `FX · ${tags.join(', ')}` : (this.player.currentTrack()?.originalName ?? '');
  });

  /** Avancement de la lecture en pourcentage (0–100). */
  readonly progress = computed(() => {
    const d = this.player.duration();
    return d > 0 ? Math.min(100, (this.player.currentTime() / d) * 100) : 0;
  });
}
