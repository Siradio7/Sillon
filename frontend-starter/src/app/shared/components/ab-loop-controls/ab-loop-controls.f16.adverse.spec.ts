import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AbLoopControlsComponent } from './ab-loop-controls';
import { PlayerService } from '../../services/player.service';
import { AbLoopService } from '../../audio/loop/ab-loop.service';

/* F16 — tests adverses des boutons A / B / Boucle. */

describe('F16 adverse — AbLoopControlsComponent', () => {
  let player: {
    currentTrack: ReturnType<typeof signal<{ id: string } | null>>;
    currentTime: ReturnType<typeof signal<number>>;
    duration: ReturnType<typeof signal<number>>;
    isPlaying: ReturnType<typeof signal<boolean>>;
    playbackRate: ReturnType<typeof signal<number>>;
    setLoopGuard: ReturnType<typeof vi.fn>;
    seek: ReturnType<typeof vi.fn>;
  };
  let el: HTMLElement;
  let loop: AbLoopService;
  let fixture: ReturnType<typeof TestBed.createComponent<AbLoopControlsComponent>>;
  const btn = (text: string) => Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === text)!;
  const live = () => el.querySelector('[aria-live]')!;

  beforeEach(async () => {
    player = {
      currentTrack: signal<{ id: string } | null>({ id: 'a' }),
      currentTime: signal(72),
      duration: signal(200),
      isPlaying: signal(false),
      playbackRate: signal(1),
      setLoopGuard: vi.fn(),
      seek: vi.fn(),
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: PlayerService, useValue: player }] });
    fixture = TestBed.createComponent(AbLoopControlsComponent);
    el = fixture.nativeElement;
    loop = TestBed.inject(AbLoopService);
    await fixture.whenStable();
  });

  it('état initial : aria-pressed="false", Boucle désactivé, pas de × ni de libellé', () => {
    expect(btn('A').getAttribute('aria-pressed')).toBe('false');
    expect(btn('B').getAttribute('aria-pressed')).toBe('false');
    expect(btn('Boucle').disabled).toBe(true);
    expect(btn('Boucle').getAttribute('aria-label')).toBe('Activer la boucle A-B');
    expect(btn('×')).toBeUndefined();
    expect(el.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe('Boucle A-B');
  });

  it('B seul : × visible, Boucle toujours désactivé, libellé partiel', async () => {
    btn('B').click();
    await fixture.whenStable();
    expect(btn('B').getAttribute('aria-pressed')).toBe('true');
    expect(btn('B').getAttribute('aria-label')).toBe('Point B : 1:12 — refixer au temps courant');
    expect(btn('Boucle').disabled).toBe(true);
    expect(el.querySelector('.ab-range')?.textContent?.trim()).toBe('– → 1:12');
    expect(btn('×')).toBeDefined();
  });

  it('A puis B : Boucle activée (aria-pressed, libellé « Désactiver »), annonce aria-live', async () => {
    btn('A').click();
    player.currentTime.set(90);
    btn('B').click();
    await fixture.whenStable();
    expect(btn('Boucle').disabled).toBe(false);
    expect(btn('Boucle').getAttribute('aria-pressed')).toBe('true');
    expect(btn('Boucle').getAttribute('aria-label')).toBe('Désactiver la boucle A-B');
    expect(live().textContent?.trim()).toBe('Point B fixé à 1:30 — boucle activée');
    btn('Boucle').click();
    await fixture.whenStable();
    expect(btn('Boucle').getAttribute('aria-pressed')).toBe('false');
    expect(live().textContent?.trim()).toBe('Boucle désactivée');
  });

  it('× efface tout, Boucle redevient désactivé, annonce « Boucle effacée »', async () => {
    loop.setRange(10, 20);
    await fixture.whenStable();
    btn('×').click();
    await fixture.whenStable();
    expect(btn('Boucle').disabled).toBe(true);
    expect(btn('A').getAttribute('aria-pressed')).toBe('false');
    expect(live().textContent?.trim()).toBe('Boucle effacée');
    expect(btn('×')).toBeUndefined();
  });

  it('durée inconnue : A et B posés mais Boucle reste désactivé', async () => {
    player.duration.set(0);
    btn('A').click();
    btn('B').click();
    await fixture.whenStable();
    expect(btn('Boucle').disabled).toBe(true);
  });

  it('changement de morceau : boutons réinitialisés sans annonce trompeuse « boucle activée »', async () => {
    loop.setRange(10, 20);
    await fixture.whenStable();
    player.currentTrack.set({ id: 'b' });
    await fixture.whenStable();
    expect(btn('A').getAttribute('aria-pressed')).toBe('false');
    expect(btn('Boucle').disabled).toBe(true);
    expect(el.querySelector('.ab-range')).toBeNull();
  });
});
