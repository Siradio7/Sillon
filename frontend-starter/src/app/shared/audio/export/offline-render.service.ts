import { computed, inject, Injectable, signal } from '@angular/core';
import { PlayerService } from '../../services/player.service';
import { AudioEngineService } from '../audio-engine.service';
import { EffectsRackService } from '../effects-rack.service';
import { EqualizerService } from '../equalizer.service';
import { AudioEffect } from '../effects/effect';
import { EFFECT_REGISTRY } from '../effects/effect-registry';
import { EqualizerEffect } from '../effects/equalizer.effect';
import { RackSlot } from '../effects/rack-slot';
import { ensureBitcrusherModule, markOfflineContext } from '../effects/worklet-loader';
import { encodeWav, normalizePeak, pcmFromAudioBuffer } from './wav-encoder';

/** Durée maximale rendue (queue comprise), en secondes : 10 minutes. */
export const MAX_EXPORT_SECONDS = 600;
/** Marge minimale ajoutée en fin de rendu quand un effet à traîne (réverbération, écho) est actif. */
export const TAIL_SECONDS = 2;
/** Nombre de paliers de progression (via `suspend`). */
const PROGRESS_STEPS = 20;
const RENDER_QUANTUM = 128;

/** Étape courante de l'exportation. */
export type ExportStatus = 'idle' | 'decoding' | 'rendering' | 'encoding';

/** Erreur d'exportation au message affichable. */
export class ExportError extends Error {
  constructor(message: string, readonly aborted = false) {
    super(message);
    this.name = 'ExportError';
  }
}

/** Résultat d'une exportation. */
export interface ExportResult {
  blob: Blob;
  title: string;
  /** Gain de normalisation appliqué (1 si aucun). */
  gain: number;
  /** Avertissements à montrer à l'utilisateur (ex. effet impossible à reproduire hors ligne). */
  warnings: string[];
}

/** Réglages figés au moment du clic : les changer pendant l'export ne modifie pas le rendu en cours. */
interface ExportSettings {
  rate: number;
  slots: readonly RackSlot[];
  eqGains: readonly number[] | null;
}

type OfflineCtor = new (channels: number, length: number, sampleRate: number) => OfflineAudioContext;

/**
 * Rendu hors ligne du morceau courant avec sa chaîne d'effets (F18).
 *
 * La chaîne est reconstruite dans un OfflineAudioContext à partir de l'état sérialisé
 * (égaliseur si actif, puis pédales actives dans l'ordre, avec leurs réglages et leur mix).
 * Contournement global → rendu sans effets. La vitesse est appliquée par `playbackRate`
 * (la hauteur change comme sur un vinyle) : « conserver la hauteur » n'existe pas sur
 * AudioBufferSourceNode et n'est donc pas reproductible hors ligne. Le volume maître n'est pas appliqué.
 */
@Injectable({ providedIn: 'root' })
export class OfflineRenderService {
  private readonly player = inject(PlayerService);
  private readonly engine = inject(AudioEngineService);
  private readonly rack = inject(EffectsRackService);
  private readonly equalizer = inject(EqualizerService);

  private readonly _status = signal<ExportStatus>('idle');
  readonly status = this._status.asReadonly();
  /** Progression dans [0, 1], ou null si indéterminée. */
  private readonly _progress = signal<number | null>(null);
  readonly progress = this._progress.asReadonly();
  readonly busy = computed(() => this._status() !== 'idle');
  /** Vrai si l'option « conserver la hauteur » est active alors que la vitesse diffère de 1 (non reproductible). */
  readonly pitchWarning = computed(
    // Appels optionnels : certains doubles de test du lecteur n'exposent pas ces signaux.
    () => (this.player.preservePitch?.() ?? false) && Math.abs((this.player.playbackRate?.() ?? 1) - 1) > 1e-6,
  );

  private controller: AbortController | null = null;

  /** Annule l'exportation en cours (sans effet sinon). */
  cancel(): void {
    this.controller?.abort();
  }

  /** Rend et encode le morceau courant ; une seule exportation à la fois. */
  async exportCurrent(external?: AbortSignal): Promise<ExportResult> {
    if (this.busy()) {
      throw new ExportError('Une exportation est déjà en cours.');
    }
    const track = this.player.currentTrack();
    const blob = this.player.currentBlob?.() ?? null;
    if (!track || !blob) {
      throw new ExportError('Aucun morceau chargé à exporter.');
    }
    // Réglages figés dès le clic, comme le morceau.
    const settings = this.snapshotSettings();
    const controller = new AbortController();
    this.controller = controller;
    const onExternal = () => controller.abort();
    external?.addEventListener('abort', onExternal);
    if (external?.aborted) controller.abort();
    const signal = controller.signal;
    this._progress.set(null);
    this._status.set('decoding');
    try {
      const decoded = await this.decode(blob, signal);
      this.throwIfAborted(signal);
      this._status.set('rendering');
      this._progress.set(0);
      const warnings: string[] = [];
      const rendered = await this.render(decoded, settings, signal, warnings);
      this.throwIfAborted(signal);
      this._status.set('encoding');
      const pcm = pcmFromAudioBuffer(rendered);
      const gain = normalizePeak(pcm.channels);
      return { blob: encodeWav(pcm), title: track.title, gain, warnings };
    } finally {
      external?.removeEventListener('abort', onExternal);
      if (this.controller === controller) this.controller = null;
      this._status.set('idle');
      this._progress.set(null);
    }
  }

  private throwIfAborted(signal: AbortSignal): void {
    if (signal.aborted) throw new ExportError('Exportation annulée.', true);
  }

  private offlineCtor(): OfflineCtor {
    const ctor = (globalThis as { OfflineAudioContext?: OfflineCtor }).OfflineAudioContext;
    if (typeof ctor !== 'function') {
      throw new ExportError("Ce navigateur ne permet pas l'export audio (OfflineAudioContext absent).");
    }
    return ctor;
  }

  /** Rejette dès que le signal est annulé. */
  private abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const onAbort = () => reject(new ExportError('Exportation annulée.', true));
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
      promise.then(
        (v) => {
          signal.removeEventListener('abort', onAbort);
          resolve(v);
        },
        (e) => {
          signal.removeEventListener('abort', onAbort);
          reject(e);
        },
      );
    });
  }

  private async decode(blob: Blob, signal: AbortSignal): Promise<AudioBuffer> {
    const Ctor = this.offlineCtor();
    const rate = this.engine.context?.sampleRate ?? 44100;
    const ctx = new Ctor(1, 1, rate);
    const data = await this.abortable(blob.arrayBuffer(), signal);
    try {
      return await this.abortable(
        new Promise<AudioBuffer>((resolve, reject) => {
          const result = ctx.decodeAudioData(data, resolve, reject) as Promise<AudioBuffer> | undefined;
          result?.then(resolve, reject);
        }),
        signal,
      );
    } catch (err) {
      if (err instanceof ExportError) throw err;
      console.error('[OfflineRender] décodage impossible', err);
      throw new ExportError('Impossible de décoder ce fichier audio.');
    }
  }

  private snapshotSettings(): ExportSettings {
    const raw = this.player.playbackRate();
    const rate = Number.isFinite(raw) && raw > 0 ? raw : 1;
    const bypassed = this.engine.bypassed();
    const slots = bypassed
      ? []
      : this.rack.slots().filter((s) => s.enabled && Object.hasOwn(EFFECT_REGISTRY, s.kind)).map((s) => ({ ...s, params: { ...s.params } }));
    const eqGains = !bypassed && this.equalizer.enabled() ? [...this.equalizer.gains()] : null;
    return { rate, slots, eqGains };
  }

  /** Durée de queue à ajouter selon les effets actifs (0 si aucun effet à traîne). */
  private tailSeconds(slots: readonly RackSlot[]): number {
    let tail = 0;
    for (const s of slots) {
      if (s.kind === 'reverb') {
        tail = Math.max(tail, TAIL_SECONDS, (s.params['duration'] ?? 0) + (s.params['preDelay'] ?? 0));
      }
      if (s.kind === 'delay') {
        // Répétitions jusqu'à −60 dB : time × ln(0,001) / ln(feedback), bornées à 30 s.
        const time = Math.max(0, s.params['time'] ?? 0);
        const fb = Math.min(0.99, Math.max(0, s.params['feedback'] ?? 0));
        const repeats = fb > 0 ? Math.ceil(Math.log(0.001) / Math.log(fb)) : 1;
        tail = Math.max(tail, TAIL_SECONDS, Math.min(30, time * repeats + time));
      }
    }
    return tail;
  }

  private async render(
    decoded: AudioBuffer,
    settings: ExportSettings,
    signal: AbortSignal,
    warnings: string[],
  ): Promise<AudioBuffer> {
    const Ctor = this.offlineCtor();
    const { rate, slots, eqGains } = settings;
    const seconds = decoded.duration / rate + this.tailSeconds(slots);
    if (seconds > MAX_EXPORT_SECONDS) {
      throw new ExportError(`Morceau trop long pour l'export (plus de ${MAX_EXPORT_SECONDS / 60} minutes).`);
    }
    const sampleRate = decoded.sampleRate;
    const length = Math.max(1, Math.ceil(seconds * sampleRate));
    // Les effets spatiaux (balance, son 8D) produisent de la stéréo : un morceau mono passe en stéréo s'il y a des pédales.
    const channels = Math.max(decoded.numberOfChannels, slots.length > 0 ? 2 : 1);
    const ctx = new Ctor(channels, length, sampleRate);
    markOfflineContext(ctx);

    const needsWorklet = slots.some((s) => s.kind === 'bitcrusher');
    if (needsWorklet && !(await ensureBitcrusherModule(ctx))) {
      warnings.push("le bitcrusher n'a pas pu être appliqué");
    }

    const effects: AudioEffect[] = [];
    const source = ctx.createBufferSource();
    try {
      if (eqGains) {
        const eq = new EqualizerEffect(ctx);
        eq.setGains(eqGains);
        effects.push(eq);
      }
      for (const slot of slots) {
        const entry = EFFECT_REGISTRY[slot.kind];
        const fx = entry.create(ctx, slot.params);
        for (const def of entry.paramDefs) {
          const v = slot.params[def.key];
          if (typeof v === 'number') fx.setParam(def.key, v);
        }
        fx.setMix(slot.mix);
        effects.push(fx);
      }
      if (needsWorklet) {
        // Laisse le bitcrusher installer son nœud AudioWorklet (rappel enregistré avant le nôtre).
        await ensureBitcrusherModule(ctx);
        await Promise.resolve();
      }
      source.buffer = decoded;
      source.playbackRate.value = rate;
      let node: AudioNode = source;
      for (const fx of effects) {
        node.connect(fx.input);
        node = fx.output;
      }
      node.connect(ctx.destination);
      this.scheduleProgress(ctx, seconds, length, sampleRate, signal);
      source.start(0);
      return await this.abortable(ctx.startRendering(), signal);
    } finally {
      try {
        source.disconnect();
      } catch {
        // Déjà déconnecté.
      }
      for (const fx of effects) fx.dispose();
    }
  }

  /** Paliers de progression via `suspend(t)` ; sans `suspend`, la progression reste indéterminée. */
  private scheduleProgress(
    ctx: OfflineAudioContext,
    seconds: number,
    length: number,
    sampleRate: number,
    signal: AbortSignal,
  ): void {
    if (typeof ctx.suspend !== 'function' || length < PROGRESS_STEPS * RENDER_QUANTUM * 2) {
      this._progress.set(null);
      return;
    }
    let lastQuantum = -1;
    for (let i = 1; i < PROGRESS_STEPS; i++) {
      const quantum = Math.floor((length * i) / PROGRESS_STEPS / RENDER_QUANTUM);
      if (quantum <= lastQuantum) continue;
      lastQuantum = quantum;
      const time = (quantum * RENDER_QUANTUM) / sampleRate;
      if (time >= seconds) break;
      try {
        ctx.suspend(time).then(() => {
          this._progress.set(i / PROGRESS_STEPS);
          // Annulé : on ne reprend pas, le contexte suspendu sera libéré par le ramasse-miettes.
          if (!signal.aborted) void ctx.resume();
        });
      } catch {
        // Instant refusé par le navigateur : on ignore ce palier.
      }
    }
  }
}
