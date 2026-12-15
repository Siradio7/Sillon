import {
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { PlayerService } from '../../shared/services/player.service';
import { WaveformService } from '../../shared/audio/waveform/waveform.service';
import { timeAtX, xAtTime } from '../../shared/audio/waveform/compute-peaks';
import { AbLoopService } from '../../shared/audio/loop/ab-loop.service';
import { formatTime } from '../player-bar/format-time';

/** Largeur d'une barre (px CSS). */
const BAR_WIDTH = 2;
/** Pas entre deux barres (px CSS). */
const BAR_STEP = 3;

/** Forme d'onde cliquable du morceau en cours (slider accessible par-dessus un canevas). */
@Component({
  selector: 'app-waveform',
  templateUrl: './waveform.html',
  styleUrl: './waveform.css',
})
export class WaveformComponent {
  readonly player = inject(PlayerService);
  readonly waveform = inject(WaveformService);
  readonly abLoop = inject(AbLoopService);
  /** Zone A-B en % (surlignage), ou null. */
  readonly loopZone = computed(() => {
    const r = this.abLoop.range();
    const d = this.duration();
    if (!r || !(d > 0)) return null;
    return { left: (r.a / d) * 100, width: ((r.b - r.a) / d) * 100, active: this.abLoop.active() };
  });
  /** Début d'une sélection Maj+glisser, sinon null. */
  private selectFrom: number | null = null;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly destroyRef = inject(DestroyRef);

  /** Hauteur CSS de la forme d'onde (96 par défaut). */
  readonly height = input(96);

  private readonly canvasRef = viewChild<ElementRef<HTMLCanvasElement>>('canvas');

  /** Temps affiché pendant un glisser, sinon null. */
  readonly dragTime = signal<number | null>(null);
  /** Temps survolé, sinon null. */
  readonly hoverTime = signal<number | null>(null);
  /** Abscisse survolée (px CSS). */
  readonly hoverX = signal(0);
  /** Taille du canevas (px physiques), pour redessiner au redimensionnement. */
  private readonly size = signal({ w: 0, h: 0, dpr: 1 });

  /** Temps courant échantillonné à ~4 i/s (quart de seconde). */
  private readonly coarseTime = computed(() => Math.floor(this.player.currentTime() * 4) / 4);
  /** Position affichée : suit le doigt pendant un glisser. */
  readonly displayTime = computed(() => this.dragTime() ?? this.coarseTime());
  /** Durée exploitable (0 si inconnue : NaN, Infinity ou pas encore lue). */
  readonly duration = computed(() => {
    const d = this.player.duration();
    return Number.isFinite(d) && d > 0 ? d : 0;
  });
  readonly valueMax = computed(() => Math.round(this.duration()));
  readonly valueNow = computed(() => Math.round(this.dragTime() ?? this.player.currentTime()));
  readonly valueText = computed(
    () => `${formatTime(this.dragTime() ?? this.player.currentTime())} sur ${formatTime(this.duration())}`,
  );
  readonly hoverLabel = computed(() => formatTime(this.hoverTime() ?? 0));

  private ctx: CanvasRenderingContext2D | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private dragging = false;
  private boundCanvas: HTMLCanvasElement | null = null;

  constructor() {
    // Le canevas n'existe que lorsqu'une piste est sélectionnée : on (re)branche à chaque apparition.
    effect(() => this.attach(this.canvasRef()?.nativeElement ?? null));
    effect(() => {
      this.waveform.peaks();
      this.size();
      this.displayTime();
      this.hoverTime();
      this.duration();
      this.draw();
    });
    this.destroyRef.onDestroy(() => this.resizeObserver?.disconnect());
  }

  private attach(canvas: HTMLCanvasElement | null): void {
    if (canvas === this.boundCanvas) return;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.boundCanvas = canvas;
    this.ctx = null;
    this.size.set({ w: 0, h: 0, dpr: 1 });
    if (!canvas) return;
    try {
      this.ctx = canvas.getContext('2d');
    } catch {
      this.ctx = null;
    }
    this.resize();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(canvas);
    }
  }

  /** Clavier : ←/→ ∓5 s, PageUp/PageDown ±30 s, Home/End. */
  onKeydown(event: KeyboardEvent): void {
    const t = this.player.currentTime();
    const d = this.duration();
    // Durée inconnue : les touches ne doivent pas ramener la lecture au début.
    if (!(d > 0)) return;
    let target: number;
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowDown':
        target = t - 5;
        break;
      case 'ArrowRight':
      case 'ArrowUp':
        target = t + 5;
        break;
      case 'PageUp':
        target = t + 30;
        break;
      case 'PageDown':
        target = t - 30;
        break;
      case 'Home':
        target = 0;
        break;
      case 'End':
        target = d;
        break;
      default:
        return;
    }
    event.preventDefault();
    this.player.seek(Math.min(d, Math.max(0, target)));
  }

  onPointerDown(event: PointerEvent): void {
    if (event.button !== 0 || !(this.duration() > 0)) return;
    const el = event.currentTarget as HTMLElement;
    try {
      el.setPointerCapture(event.pointerId);
    } catch {
      // Capture indisponible : le glisser reste limité à l'élément.
    }
    el.focus();
    if (event.shiftKey) {
      // Maj+clic / Maj+glisser : définit la zone A-B au lieu de déplacer la lecture.
      this.selectFrom = this.timeFromEvent(event);
      return;
    }
    this.dragging = true;
    this.dragTime.set(this.timeFromEvent(event));
  }

  onPointerMove(event: PointerEvent): void {
    const t = this.timeFromEvent(event);
    this.hoverX.set(this.xFromEvent(event));
    this.hoverTime.set(t);
    if (this.dragging) this.dragTime.set(t);
  }

  /** Relâchement : un seul seek à la position finale. */
  onPointerUp(event: PointerEvent): void {
    if (this.selectFrom !== null) {
      const from = this.selectFrom;
      this.selectFrom = null;
      const to = this.timeFromEvent(event);
      // Simple Maj+clic : zone d'au moins la durée minimale à partir du point cliqué (normalisée).
      this.abLoop.setRange(from, Math.abs(to - from) < 0.5 ? from + 4 : to);
      return;
    }
    if (!this.dragging) return;
    this.dragging = false;
    const t = this.timeFromEvent(event);
    this.dragTime.set(null);
    this.player.seek(t);
  }

  /** Annulation ou perte de capture : on abandonne le glisser sans seek. */
  onPointerCancel(): void {
    this.selectFrom = null;
    this.dragging = false;
    this.dragTime.set(null);
  }

  onPointerLeave(): void {
    if (!this.dragging) this.hoverTime.set(null);
  }

  private xFromEvent(event: PointerEvent): number {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    return Math.min(rect.width, Math.max(0, event.clientX - rect.left));
  }

  private timeFromEvent(event: PointerEvent): number {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    return timeAtX(event.clientX - rect.left, rect.width, this.duration());
  }

  private resize(): void {
    const canvas = this.canvasRef()?.nativeElement;
    if (!canvas) return;
    const dpr = Math.min(2, typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1);
    const w = Math.round(canvas.clientWidth * dpr);
    const h = Math.round(canvas.clientHeight * dpr);
    if (w > 0 && h > 0 && (canvas.width !== w || canvas.height !== h)) {
      canvas.width = w;
      canvas.height = h;
      this.size.set({ w, h, dpr });
    }
  }

  /** Lit une variable CSS du thème sur l'hôte, avec repli. */
  /** Couleurs du thème, lues une fois (getComputedStyle est coûteux à chaque image). */
  private colors: { accent: string; muted: string; text: string } | null = null;

  private themeColors(): { accent: string; muted: string; text: string } {
    this.colors ??= {
      accent: this.cssVar('--color-accent', '#F5A524'),
      muted: this.cssVar('--color-off', '#3A4049'),
      text: this.cssVar('--color-text', '#F2F4F7'),
    };
    return this.colors;
  }

  private cssVar(name: string, fallback: string): string {
    if (typeof getComputedStyle !== 'function') return fallback;
    return getComputedStyle(this.host.nativeElement).getPropertyValue(name).trim() || fallback;
  }

  private draw(): void {
    const ctx = this.ctx;
    const { w, h, dpr } = this.size();
    const peaks = this.waveform.peaks();
    if (!ctx || w === 0 || h === 0) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!peaks || peaks.length === 0) return;
    ctx.scale(dpr, dpr);
    const cw = w / dpr;
    const ch = h / dpr;
    const mid = ch / 2;
    const { accent, muted, text } = this.themeColors();
    const d = this.duration();
    const playedX = xAtTime(this.displayTime(), cw, d);

    // Ré-échantillonnage des pics à la largeur : maximum des pics couverts par chaque barre.
    const bars = Math.max(1, Math.floor(cw / BAR_STEP));
    for (let b = 0; b < bars; b++) {
      const from = Math.floor((b * peaks.length) / bars);
      const to = Math.max(from + 1, Math.floor(((b + 1) * peaks.length) / bars));
      let v = 0;
      for (let i = from; i < to && i < peaks.length; i++) if (peaks[i] > v) v = peaks[i];
      const x = b * BAR_STEP;
      const half = Math.max(1, v * (mid - 1));
      ctx.fillStyle = x + BAR_WIDTH / 2 <= playedX ? accent : muted;
      ctx.fillRect(x, mid - half, BAR_WIDTH, half * 2);
    }

    if (d > 0) {
      ctx.fillStyle = text;
      ctx.fillRect(Math.min(cw - 2, playedX), 0, 2, ch);
      const hover = this.hoverTime();
      if (hover !== null) {
        ctx.globalAlpha = 0.5;
        ctx.fillRect(Math.min(cw - 1, xAtTime(hover, cw, d)), 0, 1, ch);
        ctx.globalAlpha = 1;
      }
    }
  }
}
