import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { WaveformComponent } from './waveform';
import { PlayerBarComponent } from '../player-bar/player-bar';
import { PlayerService } from '../../shared/services/player.service';
import { WaveformService } from '../../shared/audio/waveform/waveform.service';
import { AbLoopService } from '../../shared/audio/loop/ab-loop.service';

/* F16 — tests adverses : sélection Maj+glisser sur la forme d'onde et surlignage. */

describe('F16 adverse — forme d’onde et barre de progression', () => {
  let player: ReturnType<typeof makePlayer>;
  let loop: AbLoopService;

  function makePlayer() {
    return {
      queue: signal([]),
      currentTrack: signal<{ id: string; title: string; originalName: string } | null>({ id: 'a', title: 'A', originalName: 'a.mp3' }),
      currentTime: signal(0),
      duration: signal(200),
      isPlaying: signal(false),
      loading: signal(false),
      error: signal(null),
      shuffle: signal(false),
      repeat: signal('off'),
      hasNext: signal(true),
      playbackRate: signal(1),
      setLoopGuard: vi.fn(),
      seek: vi.fn(),
    };
  }

  beforeEach(() => {
    player = makePlayer();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: PlayerService, useValue: player },
        { provide: WaveformService, useValue: { peaks: signal(null), loading: signal(false), error: signal(null) } },
      ],
    });
    loop = TestBed.inject(AbLoopService);
  });

  async function wave() {
    const f = TestBed.createComponent(WaveformComponent);
    await f.whenStable();
    const el: HTMLElement = f.nativeElement;
    const slider = el.querySelector('[role="slider"]') as HTMLElement;
    slider.getBoundingClientRect = () =>
      ({ left: 100, width: 200, top: 0, height: 96, right: 300, bottom: 96, x: 100, y: 0, toJSON: () => ({}) }) as DOMRect;
    const capture = vi.fn();
    slider.setPointerCapture = capture;
    const ev = (type: string, x: number, init: PointerEventInit = {}) =>
      new PointerEvent(type, { clientX: 100 + x, button: 0, pointerId: 1, bubbles: true, ...init });
    return { f, el, slider, ev, capture };
  }

  it('Maj+glisser vers la gauche : zone inversée correctement, pas de seek', async () => {
    const { slider, ev } = await wave();
    slider.dispatchEvent(ev('pointerdown', 160, { shiftKey: true }));
    slider.dispatchEvent(ev('pointermove', 100, { shiftKey: true }));
    slider.dispatchEvent(ev('pointerup', 40, { shiftKey: true }));
    expect(loop.range()).toEqual({ a: 40, b: 160 });
    expect(loop.active()).toBe(true);
    expect(player.seek).not.toHaveBeenCalled();
  });

  it('Maj+glisser relâché hors du composant (pointer capture) : bornes ramenées dans la piste', async () => {
    const { slider, ev, capture } = await wave();
    slider.dispatchEvent(ev('pointerdown', 50, { shiftKey: true }));
    expect(capture).toHaveBeenCalledWith(1);
    slider.dispatchEvent(ev('pointerup', 900)); // bien au-delà du bord droit
    expect(loop.range()).toEqual({ a: 50, b: 200 });
    loop.clear();
    slider.dispatchEvent(ev('pointerdown', 50, { shiftKey: true }));
    slider.dispatchEvent(ev('pointerup', -300)); // au-delà du bord gauche
    expect(loop.range()).toEqual({ a: 0, b: 50 });
  });

  it('Maj+clic : zone de 4 s à partir du point cliqué', async () => {
    const { slider, ev } = await wave();
    slider.dispatchEvent(ev('pointerdown', 60, { shiftKey: true }));
    slider.dispatchEvent(ev('pointerup', 60.2, { shiftKey: true }));
    expect(loop.range()!.a).toBeCloseTo(60, 5);
    expect(loop.range()!.b).toBeCloseTo(64, 5);
  });

  it('Maj+clic près de la fin : zone tronquée à la fin de piste (1 s au lieu de 4 s)', async () => {
    const { slider, ev } = await wave();
    slider.dispatchEvent(ev('pointerdown', 199, { shiftKey: true }));
    slider.dispatchEvent(ev('pointerup', 199, { shiftKey: true }));
    expect(loop.range()).toEqual({ a: 199, b: 200 });
  });

  it('Maj+clic tout au bout (t = durée) : zone minimale de 0,5 s', async () => {
    const { slider, ev } = await wave();
    slider.dispatchEvent(ev('pointerdown', 200, { shiftKey: true }));
    slider.dispatchEvent(ev('pointerup', 200, { shiftKey: true }));
    expect(loop.range()).toEqual({ a: 199.5, b: 200 });
  });

  it('Maj relâchée pendant le glisser : reste une sélection (décidé au pointerdown)', async () => {
    const { slider, ev } = await wave();
    slider.dispatchEvent(ev('pointerdown', 20, { shiftKey: true }));
    slider.dispatchEvent(ev('pointerup', 80, { shiftKey: false }));
    expect(loop.range()).toEqual({ a: 20, b: 80 });
    expect(player.seek).not.toHaveBeenCalled();
  });

  it('annulation (pointercancel / perte de capture) pendant une sélection : rien n’est défini', async () => {
    const { slider, ev } = await wave();
    slider.dispatchEvent(ev('pointerdown', 20, { shiftKey: true }));
    slider.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, bubbles: true }));
    slider.dispatchEvent(ev('pointerup', 80));
    expect(loop.range()).toBeNull();
    expect(player.seek).not.toHaveBeenCalled();
  });

  it('clic simple sans Maj : seek inchangé, zone existante conservée', async () => {
    const { slider, ev } = await wave();
    loop.setRange(10, 20);
    slider.dispatchEvent(ev('pointerdown', 120));
    slider.dispatchEvent(ev('pointerup', 120));
    expect(player.seek).toHaveBeenCalledWith(120);
    expect(loop.range()).toEqual({ a: 10, b: 20 });
  });

  it('Maj+clic droit ignoré ; durée inconnue → aucune sélection', async () => {
    const { slider, ev } = await wave();
    slider.dispatchEvent(ev('pointerdown', 50, { shiftKey: true, button: 2 }));
    slider.dispatchEvent(ev('pointerup', 90, { shiftKey: true, button: 2 }));
    expect(loop.range()).toBeNull();
    player.duration.set(0);
    slider.dispatchEvent(ev('pointerdown', 50, { shiftKey: true }));
    slider.dispatchEvent(ev('pointerup', 90, { shiftKey: true }));
    expect(loop.a()).toBeNull();
  });

  it('surlignage : bornes extrêmes en % (0 % → 100 %) et disparition à clear()', async () => {
    const { f, el } = await wave();
    loop.setRange(0, 200);
    await f.whenStable();
    const z = el.querySelector('.loop-zone') as HTMLElement;
    expect(z.style.left).toBe('0%');
    expect(z.style.width).toBe('100%');
    expect(z.getAttribute('aria-hidden')).toBe('true');
    loop.clear();
    await f.whenStable();
    expect(el.querySelector('.loop-zone')).toBeNull();
  });

  it('surlignage suit la durée qui change (métadonnées tardives)', async () => {
    const { f, el } = await wave();
    loop.setRange(50, 100);
    player.duration.set(400);
    await f.whenStable();
    const z = el.querySelector('.loop-zone') as HTMLElement;
    expect(z.style.left).toBe('12.5%');
    expect(z.style.width).toBe('12.5%');
  });

  it('barre de progression : zone en % et masquée quand la durée devient inconnue', async () => {
    const f = TestBed.createComponent(PlayerBarComponent);
    loop.setRange(50, 150);
    await f.whenStable();
    const el: HTMLElement = f.nativeElement;
    const z = el.querySelector('.seek .loop-zone') as HTMLElement;
    expect(z.style.left).toBe('25%');
    expect(z.style.width).toBe('50%');
    expect(z.classList.contains('active')).toBe(true);
    player.duration.set(0);
    await f.whenStable();
    expect(el.querySelector('.seek .loop-zone')).toBeNull();
  });
});
