import { EffectRef, Injectable, Injector, OnDestroy, effect, inject, untracked } from '@angular/core';
import { PlayerService } from './player.service';
import { TrackTagsService } from '../library/id3/track-tags.service';

/** Décalage par défaut (secondes) pour l'avance/le recul rapide. */
const DEFAULT_SEEK_OFFSET = 10;

const ACTIONS: readonly MediaSessionAction[] = [
  'play',
  'pause',
  'nexttrack',
  'previoustrack',
  'seekto',
  'seekbackward',
  'seekforward',
];

/**
 * Intégration de la Media Session API : touches multimédia, écran de verrouillage,
 * métadonnées et position. Ne fait rien si l'API n'est pas disponible.
 */
@Injectable({ providedIn: 'root' })
export class MediaSessionService implements OnDestroy {
  private readonly player = inject(PlayerService);
  private readonly injector = inject(Injector);
  private readonly tags = inject(TrackTagsService);
  private readonly session: MediaSession | null =
    typeof navigator !== 'undefined' && 'mediaSession' in navigator ? navigator.mediaSession : null;
  private readonly effects: EffectRef[] = [];

  constructor() {
    // Lecture paresseuse des tags ID3 des pistes déjà importées, dès que le lecteur a chargé le fichier.
    this.effects.push(
      effect(
        () => {
          const track = this.player.currentTrack();
          const blob = this.player.currentBlob?.() ?? null;
          if (track && blob && untracked(() => this.tags.tags(track.id)) === undefined) {
            void this.tags.ensure(track.id, blob);
          }
        },
        { injector: this.injector },
      ),
    );
    const session = this.session;
    if (!session) return;
    this.registerHandlers(session);

    this.effects.push(
      effect(
        () => {
          const track = this.player.currentTrack();
          if (track && typeof MediaMetadata !== 'undefined') {
            const tags = this.tags.tags(track.id);
            const art = this.tags.coverUrl(track.id);
            const picture = tags?.picture;
            session.metadata = new MediaMetadata({
              title: track.title,
              artist: tags?.artist ?? 'Guitar Practice Cloud',
              album: tags?.album ?? 'Bibliothèque',
              ...(art ? { artwork: [{ src: art, ...(picture?.type ? { type: picture.type } : {}) }] } : {}),
            });
          } else if (!track) {
            session.metadata = null;
          }
        },
        { injector: this.injector },
      ),
      effect(
        () => {
          const playing = this.player.isPlaying();
          session.playbackState = !this.player.currentTrack() ? 'none' : playing ? 'playing' : 'paused';
        },
        { injector: this.injector },
      ),
      effect(
        () => {
          const duration = this.player.duration();
          const position = this.player.currentTime();
          const playbackRate = this.player.playbackRate();
          if (typeof session.setPositionState !== 'function') return;
          if (!(duration > 0) || !Number.isFinite(duration)) return;
          try {
            session.setPositionState({ duration, position: Math.min(position, duration), playbackRate });
          } catch {
            // Valeurs refusées par le navigateur : on ignore.
          }
        },
        { injector: this.injector },
      ),
    );
  }

  ngOnDestroy(): void {
    this.effects.forEach((e) => e.destroy());
    const session = this.session;
    if (!session) return;
    for (const action of ACTIONS) this.setHandler(session, action, null);
    session.metadata = null;
    session.playbackState = 'none';
  }

  /** Enregistre les actions multimédia. */
  private registerHandlers(session: MediaSession): void {
    const p = this.player;
    this.setHandler(session, 'play', () => {
      if (!p.isPlaying()) p.togglePlay();
    });
    this.setHandler(session, 'pause', () => {
      if (p.isPlaying()) p.togglePlay();
    });
    this.setHandler(session, 'nexttrack', () => p.next());
    this.setHandler(session, 'previoustrack', () => p.previous());
    this.setHandler(session, 'seekto', (d) => {
      if (d.seekTime !== undefined) p.seek(d.seekTime);
    });
    this.setHandler(session, 'seekbackward', (d) =>
      p.seek(p.currentTime() - (d.seekOffset ?? DEFAULT_SEEK_OFFSET)),
    );
    this.setHandler(session, 'seekforward', (d) =>
      p.seek(p.currentTime() + (d.seekOffset ?? DEFAULT_SEEK_OFFSET)),
    );
  }

  /** setActionHandler protégé : certains navigateurs lèvent une erreur pour une action non supportée. */
  private setHandler(session: MediaSession, action: MediaSessionAction, handler: MediaSessionActionHandler | null): void {
    try {
      session.setActionHandler(action, handler);
    } catch {
      // Action non supportée.
    }
  }
}
