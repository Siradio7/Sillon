import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { KeyboardShortcutsService } from './keyboard-shortcuts.service';
import { PlayerService } from './player.service';
import { AudioEngineService } from '../audio/audio-engine.service';
import { AbLoopService } from '../audio/loop/ab-loop.service';

describe('KeyboardShortcutsService — F16 [ ] \\', () => {
  let loop: { setA: ReturnType<typeof vi.fn>; setB: ReturnType<typeof vi.fn>; toggle: ReturnType<typeof vi.fn> };
  let service: KeyboardShortcutsService;
  const press = (key: string, target: EventTarget = document.body, extra: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra });
    target.dispatchEvent(e);
    return e;
  };

  beforeEach(() => {
    loop = { setA: vi.fn(), setB: vi.fn(), toggle: vi.fn() };
    TestBed.configureTestingModule({
      providers: [
        { provide: PlayerService, useValue: { queue: signal([{}]), currentTrack: signal({ id: 'a' }), currentTime: signal(0) } },
        { provide: AudioEngineService, useValue: { volume: signal(1), setVolume: vi.fn() } },
        { provide: AbLoopService, useValue: loop },
      ],
    });
    service = TestBed.inject(KeyboardShortcutsService);
  });
  afterEach(() => {
    service.ngOnDestroy();
    TestBed.resetTestingModule();
  });

  it('[ = A, ] = B, \\ = boucle (défaut empêché)', () => {
    expect(press('[').defaultPrevented).toBe(true);
    expect(press(']').defaultPrevented).toBe(true);
    expect(press('\\').defaultPrevented).toBe(true);
    expect(loop.setA).toHaveBeenCalledTimes(1);
    expect(loop.setB).toHaveBeenCalledTimes(1);
    expect(loop.toggle).toHaveBeenCalledTimes(1);
  });

  it('ignorés dans un champ de saisie, avec modificateur ou en répétition', () => {
    const input = document.createElement('input');
    document.body.appendChild(input);
    expect(press('[', input).defaultPrevented).toBe(false);
    input.remove();
    press(']', document.body, { ctrlKey: true });
    press('\\', document.body, { repeat: true });
    expect(loop.setA).not.toHaveBeenCalled();
    expect(loop.setB).not.toHaveBeenCalled();
    expect(loop.toggle).not.toHaveBeenCalled();
  });
});
