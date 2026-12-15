import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { PlayerService } from '../../services/player.service';
import { BpmResult, MAX_ANALYSIS_SECONDS, detectBpm } from './bpm-detect';

export const BPM_CACHE_KEY = 'sillon.trackBpm';
/** Nombre maximal de tempos gardés en cache. */
export const BPM_CACHE_MAX = 500;
/** Fréquence de coupure du passe-bas (Hz) : ne garder que la grosse caisse et la basse. */
export const BPM_LOWPASS_HZ = 150;
/** Fréquence du rendu hors ligne : largement suffisante sous 150 Hz et 4× moins coûteuse. */
const RENDER_RATE = 11025;
/** Taille maximale analysée (60 Mo). */
const MAX_BYTES = 60 * 1024 * 1024;

type OfflineCtor = new (channels: number, length: number, sampleRate: number) => OfflineAudioContext;

/** Valeur mise en cache : tempo (null = indéterminable). */
type CacheEntry = number | null;

function readCache(): Record<string, CacheEntry> {
  try {
    const raw = localStorage.getItem(BPM_CACHE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        (e): e is [string, CacheEntry] => e[1] === null || (typeof e[1] === 'number' && Number.isFinite(e[1]) && e[1] > 0),
      ),
    );
  } catch {
    return {};
  }
}

class Aborted extends Error {}

/**
 * Détection du tempo du morceau courant (F17) : décodage, rendu hors ligne mono avec un passe-bas,
 * puis `detectBpm`. Analyse automatique au changement de morceau (la précédente est abandonnée),
 * un seul rendu à la fois, résultat mis en cache dans localStorage par id de piste.
 */
@Injectable({ providedIn: 'root' })
export class BpmService {
  private readonly player = inject(PlayerService);

  private readonly _cache = signal<Readonly<Record<string, CacheEntry>>>(readCache());
  /** Tempos connus par id de piste (null = indéterminable). */
  readonly cache = this._cache.asReadonly();
  private readonly _trackId = signal<string | null>(null);
  private readonly _analyzing = signal(false);
  readonly analyzing = this._analyzing.asReadonly();

  /** Tempo d'origine du morceau courant, ou null. */
  readonly baseBpm = computed(() => {
    const id = this._trackId();
    return id ? (this._cache()[id] ?? null) : null;
  });
  /** Tempo affiché : tempo d'origine × vitesse de lecture, arrondi à l'unité ; null pendant l'analyse ou si indéterminable. */
  readonly bpm = computed(() => {
    const base = this.baseBpm();
    if (base === null || this._analyzing()) return null;
    const raw = this.player.playbackRate?.() ?? 1;
    const rate = Number.isFinite(raw) && raw > 0 ? raw : 1;
    return Math.round(base * rate);
  });

  private controller: AbortController | null = null;
  /** Fin du rendu en cours : le suivant l'attend (un seul rendu à la fois). */
  private renderLock: Promise<unknown> = Promise.resolve();

  constructor() {
    effect(() => {
      const id = this.player.currentTrack()?.id ?? null;
      const blob = this.player.currentBlob?.() ?? null;
      untracked(() => void this.update(id, blob));
    });
  }

  /** Tempo connu (en cache) d'une piste, sans tenir compte de la vitesse. */
  /** Oublie tous les tempos mémorisés (« Effacer les données locales »). */
  clear(): void {
    this._cache.set({});
    try {
      localStorage.removeItem(BPM_CACHE_KEY);
    } catch {
      // Stockage indisponible : rien à effacer.
    }
  }

  get(id: string): number | null {
    return this._cache()[id] ?? null;
  }

  private async update(id: string | null, blob: Blob | null): Promise<void> {
    if (id !== this._trackId()) {
      this.controller?.abort();
      this.controller = null;
      this._trackId.set(id);
      this._analyzing.set(false);
    }
    if (!id || id in this._cache()) {
      this._analyzing.set(false);
      return;
    }
    if (!blob) {
      // Fichier pas encore chargé par le lecteur : l'analyse démarrera à son arrivée
      // (si une analyse de ce morceau est déjà en cours, « … BPM » reste affiché).
      if (!this.controller) this._analyzing.set(false);
      return;
    }
    if (this.controller || blob.size > MAX_BYTES) return;
    const controller = new AbortController();
    this.controller = controller;
    this._analyzing.set(true);
    try {
      const result = await this.analyse(blob, controller.signal);
      if (controller.signal.aborted) return;
      console.debug('[BpmService] Tempo estimé', id, result);
      this.remember(id, result?.bpm ?? null);
    } catch (err) {
      if (err instanceof Aborted || controller.signal.aborted) return;
      console.error('[BpmService] Analyse du tempo impossible', err);
      this.remember(id, null);
    } finally {
      if (this.controller === controller) {
        this.controller = null;
        this._analyzing.set(false);
      }
    }
  }

  /** Décode, rend 60 s centrales en mono filtrées passe-bas, puis estime le tempo. */
  private async analyse(blob: Blob, signal: AbortSignal): Promise<BpmResult | null> {
    const Ctor = (globalThis as { OfflineAudioContext?: OfflineCtor }).OfflineAudioContext;
    if (typeof Ctor !== 'function') throw new Error('OfflineAudioContext indisponible');
    // Attendre la fin d'un éventuel rendu précédent (abandonné) avant d'en lancer un autre.
    const previous = this.renderLock;
    let release!: () => void;
    this.renderLock = new Promise<void>((r) => (release = r));
    try {
      await previous.catch(() => undefined);
      const check = () => {
        if (signal.aborted) throw new Aborted();
      };
      check();
      const data = await blob.arrayBuffer();
      check();
      const decoder = new Ctor(1, 1, 44100);
      const decoded = await new Promise<AudioBuffer>((resolve, reject) => {
        const result = decoder.decodeAudioData(data, resolve, reject) as Promise<AudioBuffer> | undefined;
        result?.then(resolve, reject);
      });
      check();
      const duration = Math.min(decoded.duration, MAX_ANALYSIS_SECONDS);
      const offset = Math.max(0, (decoded.duration - duration) / 2);
      const length = Math.max(1, Math.round(duration * RENDER_RATE));
      const ctx = new Ctor(1, length, RENDER_RATE);
      const source = ctx.createBufferSource();
      source.buffer = decoded;
      const lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.value = BPM_LOWPASS_HZ;
      lowpass.Q.value = 1;
      source.connect(lowpass);
      lowpass.connect(ctx.destination);
      source.start(0, offset, duration);
      const rendered = await ctx.startRendering();
      source.disconnect();
      lowpass.disconnect();
      check();
      return detectBpm(rendered.getChannelData(0), rendered.sampleRate);
    } finally {
      release();
    }
  }

  private remember(id: string, bpm: number | null): void {
    const entries = Object.entries(this._cache()).filter(([k]) => k !== id);
    entries.push([id, bpm]);
    const next = Object.fromEntries(entries.slice(-BPM_CACHE_MAX));
    this._cache.set(next);
    try {
      localStorage.setItem(BPM_CACHE_KEY, JSON.stringify(next));
    } catch {
      // Stockage plein ou indisponible : le cache reste en mémoire.
    }
  }
}
