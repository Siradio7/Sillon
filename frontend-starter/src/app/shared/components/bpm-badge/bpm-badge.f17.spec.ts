import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { BpmBadgeComponent } from './bpm-badge';
import { BpmService } from '../../audio/bpm/bpm.service';
import { PlayerService } from '../../services/player.service';

/* F17 — Badge BPM : tests adverses. */

describe('BpmBadgeComponent (F17, adverse)', () => {
  const bpm = signal<number | null>(null);
  const analyzing = signal(false);
  const isPlaying = signal(true);

  beforeEach(() => {
    bpm.set(null);
    analyzing.set(false);
    isPlaying.set(true);
    TestBed.configureTestingModule({
      providers: [
        { provide: BpmService, useValue: { bpm, analyzing } },
        { provide: PlayerService, useValue: { isPlaying } },
      ],
    });
  });
  afterEach(() => TestBed.resetTestingModule());

  const mount = () => {
    const f = TestBed.createComponent(BpmBadgeComponent);
    f.detectChanges();
    return { f, el: f.nativeElement as HTMLElement };
  };

  it('masqué si BPM null et pas d’analyse (aucun élément, aucun texte)', () => {
    const { el } = mount();
    expect(el.querySelector('.bpm')).toBeNull();
    expect(el.textContent!.trim()).toBe('');
  });

  it('« … BPM » pendant l’analyse, avec title / aria-label explicites et sans point', () => {
    analyzing.set(true);
    const { el } = mount();
    const b = el.querySelector('.bpm.pending')!;
    expect(b.textContent!.trim()).toBe('… BPM');
    expect(b.getAttribute('title')).toBe('Tempo estimé : analyse en cours');
    expect(b.getAttribute('aria-label')).toBe('Tempo estimé : analyse en cours');
    expect(el.querySelector('.dot')).toBeNull();
  });

  it('valeur : texte, aria-label exact, title ; point décoratif aria-hidden', () => {
    bpm.set(128);
    const { el } = mount();
    const b = el.querySelector('.bpm')!;
    expect(b.classList.contains('pending')).toBe(false);
    expect(b.textContent!.replace(/\s+/g, ' ').trim()).toBe('128 BPM');
    expect(b.getAttribute('aria-label')).toBe('Tempo estimé : 128 BPM');
    expect(b.getAttribute('title')).toBe('Tempo estimé');
    expect(el.querySelector('.dot')!.getAttribute('aria-hidden')).toBe('true');
  });

  for (const [v, d] of [[60, '1.000s'], [90, '0.667s'], [174, '0.345s'], [180, '0.333s'], [257, '0.233s']] as const) {
    it(`durée d’animation du point = 60/${v} s (${d})`, () => {
      bpm.set(v);
      const { el } = mount();
      expect((el.querySelector('.dot') as HTMLElement).style.animationDuration).toBe(d);
    });
  }

  it('suit le BPM affiché (vitesse modifiée) sans recréer le composant', () => {
    bpm.set(120);
    const { f, el } = mount();
    bpm.set(150);
    f.detectChanges();
    expect(el.textContent).toContain('150 BPM');
    expect((el.querySelector('.dot') as HTMLElement).style.animationDuration).toBe('0.400s');
  });

  it('point pulsant seulement en lecture : coupé en pause, repris à la lecture', () => {
    bpm.set(120);
    const { f, el } = mount();
    const dot = () => el.querySelector('.dot')!;
    expect(dot().classList.contains('pulse')).toBe(true);
    isPlaying.set(false);
    f.detectChanges();
    expect(dot().classList.contains('pulse')).toBe(false);
    isPlaying.set(true);
    f.detectChanges();
    expect(dot().classList.contains('pulse')).toBe(true);
  });

  it('PlayerService sans isPlaying : pas de pulsation, pas d’exception', () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: BpmService, useValue: { bpm, analyzing } },
        { provide: PlayerService, useValue: {} },
      ],
    });
    bpm.set(100);
    const { el } = mount();
    expect(el.querySelector('.dot')!.classList.contains('pulse')).toBe(false);
  });

  it('passage analyse → valeur → null : le contenu suit', () => {
    analyzing.set(true);
    const { f, el } = mount();
    expect(el.textContent).toContain('… BPM');
    analyzing.set(false);
    bpm.set(99);
    f.detectChanges();
    expect(el.textContent).toContain('99 BPM');
    expect(el.textContent).not.toContain('…');
    bpm.set(null);
    f.detectChanges();
    expect(el.textContent!.trim()).toBe('');
  });

  it('animation coupée par prefers-reduced-motion et par html.reduce-motion (feuille de style du composant)', () => {
    bpm.set(120);
    mount();
    const css = Array.from(document.querySelectorAll('style'))
      .map((s) => s.textContent ?? '')
      .find((t) => t.includes('bpm-pulse'));
    expect(css, 'styles du badge injectés').toBeDefined();
    const flat = css!.replace(/\s+/g, ' ');
    expect(flat).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ \.dot\.pulse\[[^\]]+\] \{ animation: none; \} \}/);
    expect(flat).toMatch(/\.reduce-motion[^{]*\.dot\.pulse[^{]*\{ animation: none; \}/);
  });
});
