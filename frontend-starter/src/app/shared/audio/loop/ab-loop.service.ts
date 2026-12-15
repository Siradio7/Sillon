import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { PlayerService } from '../../services/player.service';
import { formatTime } from '../../../components/player-bar/format-time';
import { LOOP_TOLERANCE, LoopRange, clampTime, normalizeLoop, shouldLoopBack } from './ab-loop';

/** Boucle A-B (F16) sur le morceau en cours. */
@Injectable({ providedIn: 'root' })
export class AbLoopService {
  private readonly player = inject(PlayerService);

  private readonly _a = signal<number | null>(null);
  private readonly _b = signal<number | null>(null);
  private readonly _active = signal(false);
  private readonly _announcement = signal('');
  readonly a = this._a.asReadonly();
  readonly b = this._b.asReadonly();
  readonly active = this._active.asReadonly();
  /** Message pour la région aria-live. */
  readonly announcement = this._announcement.asReadonly();

  /** Zone normalisée si A et B sont posés. */
  readonly range = computed<LoopRange | null>(() => {
    const a = this._a();
    const b = this._b();
    return a === null || b === null ? null : normalizeLoop(a, b, this.player.duration());
  });
  /** « 1:12 → 1:28 » (ou partiel). */
  readonly label = computed(() => {
    const a = this._a();
    const b = this._b();
    if (a === null && b === null) return '';
    return `${a === null ? '–' : formatTime(a)} → ${b === null ? '–' : formatTime(b)}`;
  });

  private rafId: number | null = null;
  private lastTime = 0;
  private lastStamp = 0;

  constructor() {
    // Garde du lecteur : ni fondu ni suivant tant que la boucle tourne.
    this.player.setLoopGuard?.(() => {
      const r = this.range();
      return this._active() && r ? r.a : null;
    });
    inject(DestroyRef).onDestroy(() => {
      this.player.setLoopGuard?.(null);
      this.stopRaf();
    });

    // Changement de morceau : la boucle est effacée.
    let trackId: string | null | undefined;
    effect(() => {
      const id = this.player.currentTrack()?.id ?? null;
      untracked(() => {
        if (trackId !== undefined && id !== trackId) this.reset();
        trackId = id;
      });
    });

    // Chaque timeupdate (ou seek) : retour à A si on a atteint/dépassé B.
    effect(() => {
      const t = this.player.currentTime();
      untracked(() => {
        this.lastTime = t;
        this.lastStamp = now();
        const tol = typeof requestAnimationFrame === 'function' ? 0 : LOOP_TOLERANCE;
        this.check(t, tol);
      });
    });

    // Surveillance image par image pendant la lecture.
    effect(() => {
      const run = this._active() && this.range() !== null && this.player.isPlaying();
      untracked(() => (run ? this.startRaf() : this.stopRaf()));
    });
  }

  setA(time: number = this.player.currentTime()): void {
    this._a.set(this.bound(time));
    this.fixOrder();
    this._announcement.set(`Point A fixé à ${formatTime(this._a()!)}`);
  }

  setB(time: number = this.player.currentTime()): void {
    this._b.set(this.bound(time));
    this.fixOrder();
    if (this._a() !== null && !this._active()) this._active.set(true);
    this._announcement.set(`Point B fixé à ${formatTime(this._b()!)}${this._active() ? ' — boucle activée' : ''}`);
  }

  /** Définit la zone d'un coup (glisser sur la forme d'onde) et l'active. */
  setRange(a: number, b: number): void {
    const r = normalizeLoop(a, b, this.player.duration());
    if (!r) return;
    this._a.set(r.a);
    this._b.set(r.b);
    this._active.set(true);
    this._announcement.set(`Boucle activée : ${this.label()}`);
  }

  toggle(): void {
    if (this.range() === null) {
      this._announcement.set('Définissez A et B pour activer la boucle');
      return;
    }
    this._active.update((v) => !v);
    this._announcement.set(this._active() ? `Boucle activée : ${this.label()}` : 'Boucle désactivée');
    if (this._active()) this.check(this.player.currentTime(), 0);
  }

  clear(): void {
    this.reset();
    this._announcement.set('Boucle effacée');
  }

  private reset(): void {
    this._a.set(null);
    this._b.set(null);
    this._active.set(false);
    this.stopRaf();
  }

  /** Borne un point ; durée encore inconnue (métadonnées pas chargées) : seulement ≥ 0, normalisé plus tard. */
  private bound(time: number): number {
    const d = this.player.duration();
    return Number.isFinite(d) && d > 0 ? clampTime(time, d) : Math.max(0, Number.isFinite(time) ? time : 0);
  }

  /** Stocke A ≤ B, avec la durée minimale. */
  private fixOrder(): void {
    const r = this.range();
    if (r) {
      this._a.set(r.a);
      this._b.set(r.b);
    }
  }

  private check(t: number, tolerance: number): void {
    const r = this.range();
    if (!this._active() || !r) return;
    if (shouldLoopBack(t, r, tolerance)) {
      this.lastTime = r.a;
      this.lastStamp = now();
      this.player.seek(r.a);
    }
  }

  private startRaf(): void {
    if (this.rafId !== null || typeof requestAnimationFrame !== 'function') return;
    // Reprise (après une pause ou un seek en pause) : l'extrapolation repart de maintenant.
    this.lastTime = this.player.currentTime();
    this.lastStamp = now();
    const tick = () => {
      this.rafId = requestAnimationFrame(tick);
      const rate = this.player.playbackRate() || 1;
      // Extrapolation plafonnée : sans timeupdate (mise en mémoire tampon), on n'avance pas au-delà de MAX_EXTRAPOLATION.
      const elapsed = Math.min(MAX_EXTRAPOLATION, (now() - this.lastStamp) / 1000);
      this.check(this.lastTime + elapsed * rate, 0);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopRaf(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.rafId);
    this.rafId = null;
  }
}

/** Avance maximale extrapolée depuis le dernier timeupdate (s) : timeupdate arrive toutes les ~250 ms, au-delà la lecture est sans doute en attente de données. */
const MAX_EXTRAPOLATION = 1;

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
