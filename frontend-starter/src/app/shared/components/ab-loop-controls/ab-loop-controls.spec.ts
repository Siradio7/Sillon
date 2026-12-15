import { describe, it, expect, beforeEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AbLoopControlsComponent } from './ab-loop-controls';
import { PlayerService } from '../../services/player.service';
import { AbLoopService } from '../../audio/loop/ab-loop.service';

describe('AbLoopControlsComponent', () => {
  const player = {
    currentTrack: signal({ id: 'a' }),
    currentTime: signal(72),
    duration: signal(200),
    isPlaying: signal(false),
    playbackRate: signal(1),
    setLoopGuard: vi.fn(),
    seek: vi.fn(),
  };
  let el: HTMLElement;
  let fixture: ReturnType<typeof TestBed.createComponent<AbLoopControlsComponent>>;

  beforeEach(async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: PlayerService, useValue: player }] });
    fixture = TestBed.createComponent(AbLoopControlsComponent);
    el = fixture.nativeElement;
    await fixture.whenStable();
  });

  const btn = (text: string) => [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;

  it('boutons A, B, Boucle avec aria-pressed / aria-label, temps affichés et annonce', async () => {
    expect(btn('A').getAttribute('aria-pressed')).toBe('false');
    expect(btn('Boucle').disabled).toBe(true);
    btn('A').click();
    player.currentTime.set(88);
    btn('B').click();
    await fixture.whenStable();
    expect(btn('A').getAttribute('aria-pressed')).toBe('true');
    expect(btn('A').getAttribute('aria-label')).toContain('1:12');
    expect(btn('Boucle').getAttribute('aria-pressed')).toBe('true');
    expect(btn('Boucle').getAttribute('aria-label')).toBe('Désactiver la boucle A-B');
    expect(el.querySelector('.ab-range')?.textContent).toBe('1:12 → 1:28');
    expect(el.querySelector('[aria-live]')?.textContent).toContain('1:28');
    btn('Boucle').click();
    await fixture.whenStable();
    expect(TestBed.inject(AbLoopService).active()).toBe(false);
    expect(btn('Boucle').getAttribute('aria-pressed')).toBe('false');
  });
});
