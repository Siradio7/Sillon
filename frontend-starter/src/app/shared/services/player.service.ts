import { Injectable, OnDestroy, computed, effect, inject, signal, untracked } from '@angular/core';
import { AudioEngineService } from '../audio/audio-engine.service';
import { Track } from '../models/track.model';
import { Subscription } from 'rxjs';
import { TrackService } from './track.service';

/** Vitesse de lecture minimale. */
export const MIN_PLAYBACK_RATE = 0.5;
/** Vitesse de lecture maximale. */
export const MAX_PLAYBACK_RATE = 1.5;
/** Pas de réglage de la vitesse. */
export const PLAYBACK_RATE_STEP = 0.05;

const PLAYBACK_STORAGE_KEY = 'gpc_playback';
const CROSSFADE_STORAGE_KEY = 'gpc_crossfade';
/** Durée maximale du fondu enchaîné (s). */
export const MAX_CROSSFADE = 12;
/** Pas de réglage du fondu enchaîné (s). */
export const CROSSFADE_STEP = 0.5;
/** Avance (s) du préchargement de la piste suivante sur le début du fondu. */
const PRELOAD_MARGIN = 5;
/** Nombre de points des courbes de gain du fondu. */
const CURVE_POINTS = 32;

/** Borne le fondu dans [0, MAX] et l'arrondit au pas (NaN → 0). */
function normalizeCrossfade(s: number): number {
  if (typeof s !== 'number' || !Number.isFinite(s)) return 0;
  const clamped = Math.min(MAX_CROSSFADE, Math.max(0, s));
  return Math.round(clamped / CROSSFADE_STEP) * CROSSFADE_STEP;
}

/** Courbe de gain à puissance constante entre les progressions from et 1 (sortante : cos, entrante : sin). */
function fadeCurve(from: number, out: boolean): Float32Array {
  const curve = new Float32Array(CURVE_POINTS);
  for (let k = 0; k < CURVE_POINTS; k++) {
    const p = from + ((1 - from) * k) / (CURVE_POINTS - 1);
    curve[k] = out ? Math.cos((Math.PI * p) / 2) : Math.sin((Math.PI * p) / 2);
  }
  return curve;
}

/** Élément audio avec les variantes préfixées de preservesPitch. */
type PitchAwareAudio = HTMLAudioElement & { webkitPreservesPitch?: boolean; mozPreservesPitch?: boolean };

/** Borne la vitesse dans [MIN, MAX] et l'arrondit au pas (NaN → 1). */
function normalizeRate(rate: number): number {
  if (typeof rate !== 'number' || !Number.isFinite(rate)) return 1;
  const clamped = Math.min(MAX_PLAYBACK_RATE, Math.max(MIN_PLAYBACK_RATE, rate));
  const steps = Math.round(clamped / PLAYBACK_RATE_STEP);
  // Arrondi à 2 décimales pour éviter les erreurs de flottants (0.8500000001).
  return Math.round(steps * PLAYBACK_RATE_STEP * 100) / 100;
}

/** Mode de répétition de la file d'attente. */
export type RepeatMode = 'off' | 'all' | 'one';

/**
 * Lecteur global : file d'attente, navigation, aléatoire/répétition.
 * Utilise la platine « active » (0 tant qu'aucun fondu n'a eu lieu) ; l'autre platine sert au fondu enchaîné.
 */
@Injectable({ providedIn: 'root' })
export class PlayerService implements OnDestroy {
  private readonly engine = inject(AudioEngineService);
  private readonly trackService = inject(TrackService);

  private readonly _queue = signal<readonly Track[]>([]);
  readonly queue = this._queue.asReadonly();
  private readonly _currentIndex = signal(-1);
  readonly currentIndex = this._currentIndex.asReadonly();
  private readonly _isPlaying = signal(false);
  readonly isPlaying = this._isPlaying.asReadonly();
  private readonly _loading = signal(false);
  readonly loading = this._loading.asReadonly();
  private readonly _error = signal<string | null>(null);
  readonly error = this._error.asReadonly();
  private readonly _currentTime = signal(0);
  readonly currentTime = this._currentTime.asReadonly();
  private readonly _duration = signal(0);
  readonly duration = this._duration.asReadonly();
  private readonly _shuffle = signal(false);
  readonly shuffle = this._shuffle.asReadonly();
  private readonly _repeat = signal<RepeatMode>('off');
  readonly repeat = this._repeat.asReadonly();
  private readonly _playbackRate = signal(1);
  /** Vitesse de lecture (1 = normale). */
  readonly playbackRate = this._playbackRate.asReadonly();
  private readonly _preservePitch = signal(true);
  /** Conserve la hauteur du son quand la vitesse change. */
  readonly preservePitch = this._preservePitch.asReadonly();
  private readonly _currentBlob = signal<Blob | null>(null);
  /** Fichier audio de la piste chargée (même Blob que l'ObjectURL), ou null. */
  readonly currentBlob = this._currentBlob.asReadonly();

  private readonly _crossfade = signal(0);
  /** Durée du fondu enchaîné en secondes (0 = désactivé). */
  readonly crossfade = this._crossfade.asReadonly();
  private readonly _crossfading = signal(false);
  /** Vrai pendant un fondu enchaîné. */
  readonly crossfading = this._crossfading.asReadonly();

  /** Piste sélectionnée, ou null. */
  readonly currentTrack = computed<Track | null>(() => this._queue()[this._currentIndex()] ?? null);
  /** Indique si une piste suivante existe. */
  readonly hasNext = computed(() => {
    const len = this._queue().length;
    const i = this._currentIndex();
    if (len === 0) return false;
    return this._repeat() === 'all' || (this._shuffle() && len > 1) || i < len - 1;
  });
  /** Indique si une piste précédente existe. */
  readonly hasPrevious = computed(() => {
    const len = this._queue().length;
    return len > 0 && (this._currentIndex() > 0 || this._repeat() === 'all');
  });

  private objectUrl: string | null = null;
  private requestId = 0;
  /** Requête audio en cours, annulée si une autre piste est demandée. */
  private audioRequest: Subscription | null = null;
  private boundDeck: HTMLAudioElement | null = null;

  /** Génération du graphe sur lequel les gains de platine ont été réglés (détecte un graphe recréé). */
  private gainsGeneration = -1;
  /** Index de la platine active (0 ou 1). */
  private active: 0 | 1 = 0;
  /** Préchargement de la piste suivante sur la platine inactive. */
  private preloadId = 0;
  private preloadRequest: Subscription | null = null;
  private preloadTrackId: string | null = null;
  private preloadUrl: string | null = null;
  private preloadBlob: Blob | null = null;
  /** Vrai si la platine inactive a été touchée par le préchargement. */
  private preloadTouched = false;
  /** Fondu en cours : ancienne platine, son URL, minuterie et progression. */
  private fadingDeck: HTMLAudioElement | null = null;
  private fadingUrl: string | null = null;
  private fadeTimer: ReturnType<typeof setTimeout> | null = null;
  private fadeStart = 0;
  private fadeDuration = 0;
  /** Progression figée pendant une pause du fondu, sinon null. */
  private fadePausedAt: number | null = null;

  /**
   * Garde de bouclage (F16) : renvoie l'instant où reprendre si une boucle est active, sinon null.
   * Tant qu'elle renvoie une valeur, ni le fondu enchaîné ni le passage au suivant ne se déclenchent.
   */
  private loopGuard: (() => number | null) | null = null;

  /** Installe (ou retire avec null) la garde de bouclage A-B. */
  setLoopGuard(guard: (() => number | null) | null): void {
    this.loopGuard = guard;
  }

  private readonly onPlay = () => this._isPlaying.set(true);
  private readonly onPause = () => this._isPlaying.set(false);
  // Pendant un chargement, les événements viennent encore de l'ancienne piste : on les ignore.
  private readonly onTimeUpdate = () => {
    if (!this._loading()) {
      this._currentTime.set(this.deck.currentTime);
      this.checkCrossfade();
    }
  };
  /** Fin de l'ancienne platine pendant un fondu. */
  private readonly onFadingEnded = () => this.finishCrossfade();
  private readonly onDuration = () => {
    const d = this.deck.duration;
    this._duration.set(Number.isFinite(d) ? d : 0);
  };
  private readonly onEnded = () => {
    if (!this._loading()) this.handleEnded();
  };

  constructor() {
    this.loadPlayback();
    this.loadCrossfade();
    this.bindDeck();
    // Le moteur peut remplacer les éléments audio (nouveau contexte) : on se raccroche et on réapplique la vitesse.
    effect(() => {
      const generation = this.engine.generation();
      this.engine.state();
      untracked(() => {
        // Nouveau graphe (et seulement dans ce cas, pas sur un simple changement d'état running/suspended) :
        // ses gains repartent de A = 1 / B = 0. Un fondu en cours est abandonné et les gains sont recalés
        // sur la platine active (sinon, après un nombre impair de fondus, la lecture serait muette).
        if (generation !== this.gainsGeneration) {
          if (this._crossfading()) this.cancelTransition();
          this.resetGains();
        }
        this.bindDeck();
        this.applyPlayback();
      });
    });
  }

  /** Règle la vitesse de lecture (bornée, arrondie au pas). */
  setPlaybackRate(rate: number): void {
    this._playbackRate.set(normalizeRate(rate));
    this.applyPlayback();
    this.savePlayback();
  }

  /** Active ou non la conservation de la hauteur. */
  setPreservePitch(b: boolean): void {
    this._preservePitch.set(b);
    this.applyPlayback();
    this.savePlayback();
  }

  /** Revient à la vitesse normale avec hauteur conservée. */
  resetPlayback(): void {
    this._playbackRate.set(1);
    this._preservePitch.set(true);
    this.applyPlayback();
    this.savePlayback();
  }

  /** Règle la durée du fondu enchaîné (bornée, arrondie au pas ; NaN → 0). */
  setCrossfade(seconds: number): void {
    this._crossfade.set(normalizeCrossfade(seconds));
    if (this._crossfade() === 0 && !this._crossfading()) this.cancelPreload();
    try {
      localStorage.setItem(CROSSFADE_STORAGE_KEY, String(this._crossfade()));
    } catch {
      // Stockage indisponible : on ignore.
    }
  }

  private get deck(): HTMLAudioElement {
    return this.engine.decks[this.active];
  }

  private get inactiveDeck(): HTMLAudioElement {
    return this.engine.decks[this.active === 0 ? 1 : 0];
  }

  /** Joue une piste, en l'insérant après la piste courante si elle n'est pas déjà en file. */
  playTrack(track: Track): void {
    const queue = this._queue();
    const existing = queue.findIndex((t) => t.id === track.id);
    if (existing >= 0) {
      void this.load(existing);
      return;
    }
    const insertAt = queue.length === 0 ? 0 : this._currentIndex() + 1;
    const next = [...queue];
    next.splice(insertAt, 0, track);
    this._queue.set(next);
    void this.load(insertAt);
  }

  /** Remplace la file et lance la lecture à startIndex. */
  playQueue(tracks: Track[], startIndex = 0): void {
    this._queue.set([...tracks]);
    if (startIndex >= 0 && startIndex < tracks.length) {
      void this.load(startIndex);
    } else {
      this.stop();
    }
  }

  /** Ajoute une piste en fin de file si absente (ne lance pas la lecture). */
  enqueue(track: Track): void {
    if (this._queue().some((t) => t.id === track.id)) return;
    this._queue.update((q) => [...q, track]);
    // La piste suivante peut avoir changé : un préchargement pas encore fondu est refait.
    this.invalidatePreload();
  }

  /** Retire une piste de la file ; arrête la lecture si c'était la piste en cours. */
  removeFromQueue(trackId: string): void {
    const index = this._queue().findIndex((t) => t.id === trackId);
    if (index < 0) return;
    const current = this._currentIndex();
    this._queue.update((q) => q.filter((t) => t.id !== trackId));
    if (index === current) {
      this.stop();
    } else if (this.preloadTrackId === trackId) {
      this.cancelTransition();
      if (index < current) this._currentIndex.set(current - 1);
    } else if (index < current) {
      this._currentIndex.set(current - 1);
    }
  }

  /** Bascule lecture/pause (lance la première piste si rien n'est sélectionné). */
  togglePlay(): void {
    if (this._currentIndex() < 0) {
      if (this._queue().length > 0) void this.load(0);
      return;
    }
    const deck = this.deck;
    if (this._crossfading() && this.fadingDeck) {
      const old = this.fadingDeck;
      if (deck.paused) {
        void this.engine.ensureStarted().then(() => {
          // Le fondu a pu être annulé (next, seek…) pendant le démarrage du moteur : l'ancienne platine
          // est alors libérée et ne doit pas être relancée (play() serait rejeté → fausse erreur).
          // load() (next, playTrack…) se charge lui-même de lancer la nouvelle piste.
          if (!this._crossfading() || this.fadingDeck !== old) return;
          this.safePlay(deck);
          this.safePlay(old);
          this.resumeFade();
        });
      } else {
        this.pauseFade();
        deck.pause();
        old.pause();
      }
      return;
    }
    if (deck.paused) {
      void this.engine.ensureStarted().then(() => this.safePlay(deck));
    } else {
      deck.pause();
    }
  }

  /** Passe à la piste suivante (action manuelle). */
  next(): void {
    const target = this.nextIndex();
    if (target !== null) void this.load(target);
  }

  /** Revient au début ou à la piste précédente. */
  previous(): void {
    if (this._currentTime() > 3) {
      this.seek(0);
      return;
    }
    const i = this._currentIndex();
    if (i > 0) {
      void this.load(i - 1);
    } else if (i === 0 && this._repeat() === 'all' && this._queue().length > 0) {
      void this.load(this._queue().length - 1);
    } else {
      this.seek(0);
    }
  }

  /** Déplace la position de lecture, bornée dans [0, duration]. */
  seek(seconds: number): void {
    const max = this._duration();
    const value = Math.min(Math.max(Number.isFinite(seconds) ? seconds : 0, 0), max);
    this.cancelTransition();
    this.deck.currentTime = value;
    this._currentTime.set(value);
  }

  toggleShuffle(): void {
    this._shuffle.update((s) => !s);
    this.invalidatePreload();
  }

  /** Fait tourner le mode de répétition : off → all → one → off. */
  cycleRepeat(): void {
    this._repeat.update((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'));
    this.invalidatePreload();
  }

  /**
   * Annule un préchargement pas encore fondu : la piste suivante (file, aléatoire, répétition) a pu changer.
   * Il sera relancé au prochain timeupdate s'il y a toujours une piste suivante.
   */
  private invalidatePreload(): void {
    if (!this._crossfading() && this.preloadTrackId !== null) this.cancelPreload();
  }

  /** Arrête la lecture et vide la file (déconnexion). La vitesse, réglage utilisateur, est conservée. */
  reset(): void {
    this.stop();
    this._queue.set([]);
    this._shuffle.set(false);
    this._repeat.set('off');
  }

  ngOnDestroy(): void {
    this.cancelTransition();
    this.cancelRequest();
    this.unbindDeck();
    this.revokeUrl();
  }

  /** Calcule l'index suivant selon aléatoire/répétition, ou null en fin de file. */
  private nextIndex(): number | null {
    const len = this._queue().length;
    const i = this._currentIndex();
    if (len === 0) return null;
    if (this._shuffle() && len > 1) {
      // Sans piste courante, toutes les pistes sont candidates ; sinon on exclut l'index courant.
      if (i < 0) return Math.floor(Math.random() * len);
      let r = Math.floor(Math.random() * (len - 1));
      if (r >= i) r += 1;
      return r;
    }
    if (i + 1 < len) return i + 1;
    return this._repeat() === 'all' ? 0 : null;
  }

  private handleEnded(): void {
    const loopStart = this.loopGuard?.() ?? null;
    if (loopStart !== null) {
      const deck = this.deck;
      deck.currentTime = loopStart;
      this._currentTime.set(loopStart);
      this.safePlay(deck);
      return;
    }
    if (this._repeat() === 'one') {
      const deck = this.deck;
      deck.currentTime = 0;
      this._currentTime.set(0);
      this.safePlay(deck);
      return;
    }
    // Une piste préchargée mais pas encore fondue reste la suivante (cohérence en aléatoire).
    const preloaded = this.preloadTrackId ? this._queue().findIndex((t) => t.id === this.preloadTrackId) : -1;
    const target = preloaded >= 0 ? preloaded : this.nextIndex();
    if (target !== null) {
      void this.load(target);
    } else {
      this._isPlaying.set(false);
    }
  }

  /** Arrête la lecture et libère la ressource courante. */
  private stop(): void {
    this.requestId++;
    this.cancelRequest();
    this.cancelTransition();
    const deck = this.deck;
    deck.pause();
    deck.removeAttribute('src');
    deck.load();
    this.revokeUrl();
    this._currentBlob.set(null);
    this._currentIndex.set(-1);
    this._isPlaying.set(false);
    this._loading.set(false);
    this._error.set(null);
    this._currentTime.set(0);
    this._duration.set(0);
  }

  private cancelRequest(): void {
    this.audioRequest?.unsubscribe();
    this.audioRequest = null;
  }

  /** Charge et joue la piste à l'index donné, en ignorant les réponses obsolètes. */
  private async load(index: number): Promise<void> {
    const track = this._queue()[index];
    if (!track) return;
    const id = ++this.requestId;
    this.cancelRequest();
    this.cancelTransition();
    // L'ancienne piste ne doit pas continuer à jouer pendant le chargement de la nouvelle.
    this.boundDeck?.pause();
    this._currentBlob.set(null);
    this._currentIndex.set(index);
    this._loading.set(true);
    this._error.set(null);
    this._currentTime.set(0);
    this._duration.set(0);
    try {
      await this.engine.ensureStarted();
    } catch (err) {
      console.error('[PlayerService] Démarrage du moteur impossible', err);
    }
    if (id !== this.requestId) return;
    // Graphe recréé depuis le dernier réglage des gains : on les recale sur la platine active tout de suite,
    // sans attendre l'effect (sinon la piste pourrait démarrer sur une platine au gain nul).
    if (this.gainsGeneration !== this.engine.generation()) this.resetGains();
    this.bindDeck();

    this.audioRequest = this.trackService.audio(track.id).subscribe({
      next: (blob) => {
        if (id !== this.requestId) return;
        this.revokeUrl();
        this.objectUrl = URL.createObjectURL(blob);
        this._currentBlob.set(blob);
        const deck = this.deck;
        deck.src = this.objectUrl;
        this.applyPlayback();
        this._loading.set(false);
        this.safePlay(deck);
      },
      error: (err) => {
        if (id !== this.requestId) return;
        console.error('[PlayerService] Chargement impossible', err);
        this._loading.set(false);
        this._error.set('Impossible de charger la piste.');
      },
    });
  }

  /** Appelle play() en capturant le rejet éventuel de la promesse. */
  private safePlay(deck: HTMLAudioElement): void {
    const result = deck.play() as Promise<void> | undefined;
    result?.catch((err: unknown) => {
      console.error('[PlayerService] Lecture refusée', err);
      this._error.set('Lecture impossible.');
    });
  }

  /** Pose les écouteurs sur la platine active (le moteur peut la remplacer). */
  private bindDeck(): void {
    const deck = this.deck;
    if (deck === this.boundDeck) return;
    this.unbindDeck();
    deck.addEventListener('play', this.onPlay);
    deck.addEventListener('pause', this.onPause);
    deck.addEventListener('timeupdate', this.onTimeUpdate);
    deck.addEventListener('loadedmetadata', this.onDuration);
    deck.addEventListener('durationchange', this.onDuration);
    deck.addEventListener('ended', this.onEnded);
    this.boundDeck = deck;
    this.applyPlayback();
  }

  /** Applique vitesse et conservation de la hauteur aux deux platines. */
  private applyPlayback(): void {
    const rate = this._playbackRate();
    const keep = this._preservePitch();
    for (const d of this.engine.decks) {
      const deck = d as PitchAwareAudio;
      // defaultPlaybackRate : sinon un load() remet la vitesse à 1.
      deck.defaultPlaybackRate = rate;
      deck.playbackRate = rate;
      deck.preservesPitch = keep;
      if ('webkitPreservesPitch' in deck) deck.webkitPreservesPitch = keep;
      if ('mozPreservesPitch' in deck) deck.mozPreservesPitch = keep;
    }
  }

  /** Lance le préchargement puis le fondu quand la fin de la piste approche. */
  private checkCrossfade(): void {
    const cf = this._crossfade();
    if (cf <= 0 || this._crossfading() || !this.engine.context || this._repeat() === 'one') return;
    if (this.loopGuard?.() != null) return;
    const deck = this.deck;
    const dur = this._duration();
    if (deck.paused || dur <= 0 || this._currentIndex() < 0) return;
    // Temps restant réel (la vitesse de lecture raccourcit ou allonge la fin).
    const remaining = (dur - deck.currentTime) / (this._playbackRate() || 1);
    if (remaining <= cf + PRELOAD_MARGIN && this.preloadTrackId === null) this.startPreload();
    if (remaining <= cf && this.preloadUrl) this.startCrossfade(remaining);
  }

  /** Télécharge la piste suivante et la charge, en pause, sur la platine inactive. */
  private startPreload(): void {
    const index = this.nextIndex();
    const track = index === null ? undefined : this._queue()[index];
    if (!track) return;
    const id = ++this.preloadId;
    this.preloadTrackId = track.id;
    this.preloadRequest = this.trackService.audio(track.id).subscribe({
      next: (blob) => {
        if (id !== this.preloadId) return;
        this.revokePreloadUrl();
        this.preloadUrl = URL.createObjectURL(blob);
        this.preloadBlob = blob;
        const deck = this.inactiveDeck;
        this.preloadTouched = true;
        deck.pause();
        deck.preload = 'auto';
        deck.src = this.preloadUrl;
        deck.currentTime = 0;
        this.applyPlayback();
      },
      error: (err) => {
        if (id !== this.preloadId) return;
        // Pas de fondu : l'enchaînement normal (ended → load) prendra le relais.
        console.error('[PlayerService] Préchargement impossible', err);
      },
    });
  }

  /** Démarre le fondu : la platine inactive joue et devient la platine visible. */
  private startCrossfade(remaining: number): void {
    const ctx = this.engine.context;
    const index = this._queue().findIndex((t) => t.id === this.preloadTrackId);
    const oldIdx = this.active;
    const newIdx: 0 | 1 = oldIdx === 0 ? 1 : 0;
    const gOld = this.engine.deckGain(oldIdx);
    const gNew = this.engine.deckGain(newIdx);
    if (!ctx || !gOld || !gNew || index < 0) {
      this.cancelPreload();
      return;
    }
    const oldDeck = this.deck;
    const newDeck = this.inactiveDeck;
    this.safePlay(newDeck);
    this.fadeDuration = Math.max(0.05, Math.min(this._crossfade(), remaining));
    this.fadeStart = ctx.currentTime;
    this.fadePausedAt = null;
    this.scheduleFade(0);

    // Bascule de l'état visible vers la nouvelle piste.
    this.unbindDeck();
    oldDeck.addEventListener('ended', this.onFadingEnded);
    this.fadingDeck = oldDeck;
    this.fadingUrl = this.objectUrl;
    this.objectUrl = this.preloadUrl;
    this.preloadUrl = null;
    this.preloadTrackId = null;
    this.preloadRequest = null;
    this.preloadTouched = false;
    this.active = newIdx;
    this.bindDeck();
    this._currentIndex.set(index);
    this._currentBlob.set(this.preloadBlob);
    this.preloadBlob = null;
    this._currentTime.set(newDeck.currentTime);
    const d = newDeck.duration;
    this._duration.set(Number.isFinite(d) ? d : 0);
    this._isPlaying.set(true);
    this._crossfading.set(true);
  }

  /** Programme les courbes de gain depuis la progression `from` jusqu'à la fin du fondu. */
  private scheduleFade(from: number): void {
    const ctx = this.engine.context;
    const oldIdx = this.fadingDeck ? (this.active === 0 ? 1 : 0) : this.active;
    const gOld = this.engine.deckGain(oldIdx);
    const gNew = this.engine.deckGain(oldIdx === 0 ? 1 : 0);
    if (!ctx || !gOld || !gNew) return;
    const now = ctx.currentTime;
    const left = Math.max(0.05, (1 - from) * this.fadeDuration);
    gOld.gain.cancelScheduledValues(now);
    gNew.gain.cancelScheduledValues(now);
    gOld.gain.setValueCurveAtTime(fadeCurve(from, true), now, left);
    gNew.gain.setValueCurveAtTime(fadeCurve(from, false), now, left);
    this.gainsGeneration = this.engine.generation();
    this.clearFadeTimer();
    this.fadeTimer = setTimeout(() => this.finishCrossfade(), left * 1000 + 50);
  }

  /** Fige les gains du fondu (pause). */
  private pauseFade(): void {
    const ctx = this.engine.context;
    if (!ctx || this.fadePausedAt !== null) return;
    const p = Math.min(1, Math.max(0, (ctx.currentTime - this.fadeStart) / this.fadeDuration));
    this.fadePausedAt = p;
    this.clearFadeTimer();
    const fresh = this.engine.deckGain(this.active);
    const old = this.engine.deckGain(this.active === 0 ? 1 : 0);
    if (fresh && old) {
      fresh.gain.cancelScheduledValues(ctx.currentTime);
      old.gain.cancelScheduledValues(ctx.currentTime);
      fresh.gain.value = Math.sin((Math.PI * p) / 2);
      old.gain.value = Math.cos((Math.PI * p) / 2);
    }
  }

  /** Reprend le fondu là où il avait été figé. */
  private resumeFade(): void {
    const ctx = this.engine.context;
    const p = this.fadePausedAt;
    if (!ctx || p === null || !this._crossfading()) return;
    this.fadePausedAt = null;
    this.fadeStart = ctx.currentTime - p * this.fadeDuration;
    this.scheduleFade(p);
  }

  /** Termine le fondu : arrête l'ancienne platine et fixe les gains finaux. */
  private finishCrossfade(): void {
    if (!this._crossfading()) return;
    this.clearFadeTimer();
    this.releaseFadingDeck();
    this.resetGains();
    this._crossfading.set(false);
  }

  /** Annule préchargement et fondu en cours, et remet les gains (active 1, inactive 0). */
  private cancelTransition(): void {
    const busy = this._crossfading() || this.preloadTrackId !== null || this.preloadTouched;
    this.cancelPreload();
    if (this._crossfading()) {
      this.clearFadeTimer();
      this.releaseFadingDeck();
      this._crossfading.set(false);
    }
    if (busy) this.resetGains();
  }

  /** Annule le préchargement et nettoie la platine inactive. */
  private cancelPreload(): void {
    this.preloadId++;
    this.preloadRequest?.unsubscribe();
    this.preloadRequest = null;
    this.preloadTrackId = null;
    this.preloadBlob = null;
    if (this.preloadTouched) {
      const deck = this.inactiveDeck;
      deck.pause();
      deck.removeAttribute('src');
      deck.load();
      this.preloadTouched = false;
    }
    this.revokePreloadUrl();
  }

  private releaseFadingDeck(): void {
    const deck = this.fadingDeck;
    if (deck) {
      deck.removeEventListener('ended', this.onFadingEnded);
      deck.pause();
      deck.removeAttribute('src');
      deck.load();
    }
    this.fadingDeck = null;
    this.fadePausedAt = null;
    if (this.fadingUrl) {
      URL.revokeObjectURL(this.fadingUrl);
      this.fadingUrl = null;
    }
  }

  private resetGains(): void {
    const ctx = this.engine.context;
    const g = [this.engine.deckGain(0), this.engine.deckGain(1)];
    for (const [i, node] of g.entries()) {
      if (!node) continue;
      if (ctx) node.gain.cancelScheduledValues(ctx.currentTime);
      node.gain.value = i === this.active ? 1 : 0;
    }
    this.gainsGeneration = this.engine.generation();
  }

  private clearFadeTimer(): void {
    if (this.fadeTimer !== null) {
      clearTimeout(this.fadeTimer);
      this.fadeTimer = null;
    }
  }

  private revokePreloadUrl(): void {
    if (this.preloadUrl) {
      URL.revokeObjectURL(this.preloadUrl);
      this.preloadUrl = null;
    }
  }

  private loadCrossfade(): void {
    try {
      const raw = localStorage.getItem(CROSSFADE_STORAGE_KEY);
      if (raw === null) return;
      const n = Number(raw);
      if (raw.trim() !== '' && Number.isFinite(n)) this._crossfade.set(normalizeCrossfade(n));
    } catch {
      // Stockage indisponible : valeur par défaut.
    }
  }

  private loadPlayback(): void {
    try {
      const raw = localStorage.getItem(PLAYBACK_STORAGE_KEY);
      if (!raw) return;
      const data: unknown = JSON.parse(raw);
      if (typeof data !== 'object' || data === null) return;
      const { rate, preservePitch } = data as { rate?: unknown; preservePitch?: unknown };
      if (typeof rate === 'number' && Number.isFinite(rate)) this._playbackRate.set(normalizeRate(rate));
      if (typeof preservePitch === 'boolean') this._preservePitch.set(preservePitch);
    } catch {
      // JSON invalide ou stockage indisponible : valeurs par défaut.
    }
  }

  private savePlayback(): void {
    try {
      localStorage.setItem(
        PLAYBACK_STORAGE_KEY,
        JSON.stringify({ rate: this._playbackRate(), preservePitch: this._preservePitch() }),
      );
    } catch {
      // Stockage indisponible : on ignore.
    }
  }

  private unbindDeck(): void {
    const deck = this.boundDeck;
    if (!deck) return;
    deck.removeEventListener('play', this.onPlay);
    deck.removeEventListener('pause', this.onPause);
    deck.removeEventListener('timeupdate', this.onTimeUpdate);
    deck.removeEventListener('loadedmetadata', this.onDuration);
    deck.removeEventListener('durationchange', this.onDuration);
    deck.removeEventListener('ended', this.onEnded);
    this.boundDeck = null;
  }

  private revokeUrl(): void {
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
  }
}
