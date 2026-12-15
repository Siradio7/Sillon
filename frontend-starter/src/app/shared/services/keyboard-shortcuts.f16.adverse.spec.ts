import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { KeyboardShortcutsService } from './keyboard-shortcuts.service';
import { PlayerService } from './player.service';
import { AudioEngineService } from '../audio/audio-engine.service';
import { AbLoopService } from '../audio/loop/ab-loop.service';

/* F16 — tests adverses des raccourcis [ ] \ . */

describe('F16 adverse — raccourcis clavier de la boucle A-B', () => {
  let loop: { setA: ReturnType<typeof vi.fn>; setB: ReturnType<typeof vi.fn>; toggle: ReturnType<typeof vi.fn> };
  let currentTrack: ReturnType<typeof signal<{ id: string } | null>>;
  let service: KeyboardShortcutsService;
  const press = (key: string, target: EventTarget = document.body, extra: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra });
    target.dispatchEvent(e);
    return e;
  };
  const calls = () => loop.setA.mock.calls.length + loop.setB.mock.calls.length + loop.toggle.mock.calls.length;

  beforeEach(() => {
    loop = { setA: vi.fn(), setB: vi.fn(), toggle: vi.fn() };
    currentTrack = signal<{ id: string } | null>({ id: 'a' });
    TestBed.configureTestingModule({
      providers: [
        { provide: PlayerService, useValue: { queue: signal([{}]), currentTrack, currentTime: signal(0), seek: vi.fn(), next: vi.fn(), previous: vi.fn() } },
        { provide: AudioEngineService, useValue: { volume: signal(1), setVolume: vi.fn() } },
        { provide: AbLoopService, useValue: loop },
      ],
    });
    service = TestBed.inject(KeyboardShortcutsService);
  });
  afterEach(() => {
    service.ngOnDestroy();
    TestBed.resetTestingModule();
    document.body.innerHTML = '';
  });

  it('ignorés dans input, textarea, select et contenteditable (défaut non empêché)', () => {
    const input = document.createElement('input');
    const area = document.createElement('textarea');
    const select = document.createElement('select');
    const editable = document.createElement('div');
    editable.contentEditable = 'true';
    // jsdom n'implémente pas isContentEditable : on le simule comme un navigateur.
    Object.defineProperty(editable, 'isContentEditable', { value: true });
    const child = document.createElement('span');
    editable.appendChild(child);
    document.body.append(input, area, select, editable);
    for (const target of [input, area, select, editable]) {
      for (const k of ['[', ']', '\\']) expect(press(k, target).defaultPrevented).toBe(false);
    }
    expect(calls()).toBe(0);
  });

  it('enfant d’un contenteditable : ignoré (isContentEditable hérité)', () => {
    const editable = document.createElement('div');
    const child = document.createElement('b');
    editable.appendChild(child);
    Object.defineProperty(child, 'isContentEditable', { value: true });
    document.body.append(editable);
    press('[', child);
    expect(loop.setA).not.toHaveBeenCalled();
  });

  it('touches répétées (maintien) ignorées', () => {
    press('[', document.body, { repeat: true });
    press(']', document.body, { repeat: true });
    press('\\', document.body, { repeat: true });
    expect(calls()).toBe(0);
  });

  it('avec Ctrl ou Cmd (QWERTY) : ignorés (raccourcis du navigateur)', () => {
    press('[', document.body, { metaKey: true }); // Cmd+[ = Précédent dans Safari/Chrome
    press(']', document.body, { ctrlKey: true });
    expect(calls()).toBe(0);
  });

  it('sans morceau en cours : ignorés, défaut non empêché', () => {
    currentTrack.set(null);
    expect(press('[').defaultPrevented).toBe(false);
    expect(calls()).toBe(0);
  });

  it('event.key fait foi, pas event.code (QWERTY : code BracketLeft)', () => {
    press('[', document.body, { code: 'BracketLeft' });
    expect(loop.setA).toHaveBeenCalledTimes(1);
    // AZERTY : la touche physique BracketLeft produit « ^ » (touche morte) → rien.
    press('Dead', document.body, { code: 'BracketLeft' });
    expect(loop.setA).toHaveBeenCalledTimes(1);
  });

  it('non-régression : AZERTY macOS — « [ » = ⌥⇧( → altKey vrai → raccourci A inaccessible', () => {
    const e = press('[', document.body, { altKey: true, shiftKey: true, code: 'Digit5' });
    expect(loop.setA).toHaveBeenCalledTimes(1);
    expect(e.defaultPrevented).toBe(true);
  });

  it('non-régression : AZERTY macOS — « ] » = ⌥⇧) et « \\ » = ⌥⇧: → B et boucle inaccessibles', () => {
    press(']', document.body, { altKey: true, shiftKey: true, code: 'Minus' });
    press('\\', document.body, { altKey: true, shiftKey: true, code: 'Period' });
    expect(loop.setB).toHaveBeenCalledTimes(1);
    expect(loop.toggle).toHaveBeenCalledTimes(1);
  });

  it('non-régression : AZERTY Windows — AltGr (ctrlKey + altKey) + 5/°/8 → [ ] \\ inaccessibles', () => {
    press('[', document.body, { ctrlKey: true, altKey: true, code: 'Digit5' });
    press(']', document.body, { ctrlKey: true, altKey: true, code: 'Minus' });
    press('\\', document.body, { ctrlKey: true, altKey: true, code: 'Digit8' });
    expect(calls()).toBe(3);
  });
});
