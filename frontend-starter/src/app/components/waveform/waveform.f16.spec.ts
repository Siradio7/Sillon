import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { WaveformComponent } from './waveform';
import { PlayerBarComponent } from '../player-bar/player-bar';
import { PlayerService } from '../../shared/services/player.service';
import { WaveformService } from '../../shared/audio/waveform/waveform.service';
import { AbLoopService } from '../../shared/audio/loop/ab-loop.service';
import { provideRouter } from '@angular/router';

describe('F16 : surlignage de la zone A-B', () => {
  const player = {
    queue: signal([]),
    currentTrack: signal({ id: 'a', title: 'A', originalName: 'a.mp3' }),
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
  let loop: AbLoopService;

  beforeEach(() => {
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

  it('forme d’onde : zone positionnée en %, classe active ; Maj+glisser définit la zone', async () => {
    const f = TestBed.createComponent(WaveformComponent);
    await f.whenStable();
    const el: HTMLElement = f.nativeElement;
    expect(el.querySelector('.loop-zone')).toBeNull();
    loop.setA(50);
    loop.setB(100);
    await f.whenStable();
    const z = el.querySelector('.loop-zone') as HTMLElement;
    expect(z.style.left).toBe('25%');
    expect(z.style.width).toBe('25%');
    expect(z.classList.contains('active')).toBe(true);

    const slider = el.querySelector('[role="slider"]') as HTMLElement;
    slider.getBoundingClientRect = () => ({ left: 0, width: 200, top: 0, height: 96, right: 200, bottom: 96, x: 0, y: 0, toJSON: () => ({}) });
    const ev = (type: string, x: number) => new PointerEvent(type, { clientX: x, button: 0, shiftKey: true, pointerId: 1, bubbles: true });
    slider.dispatchEvent(ev('pointerdown', 150));
    slider.dispatchEvent(ev('pointerup', 20));
    expect(loop.range()).toEqual({ a: 20, b: 150 });
    expect(player.seek).not.toHaveBeenCalled();
  });

  it('barre de lecture : zone surlignée et contrôles A-B présents', async () => {
    const f = TestBed.createComponent(PlayerBarComponent);
    loop.setA(20);
    loop.setB(40);
    loop.toggle();
    await f.whenStable();
    const el: HTMLElement = f.nativeElement;
    const z = el.querySelector('.seek .loop-zone') as HTMLElement;
    expect(z.style.left).toBe('10%');
    expect(z.classList.contains('active')).toBe(false);
    expect(el.querySelector('app-ab-loop-controls [aria-label="Activer la boucle A-B"]')).not.toBeNull();
  });
});
