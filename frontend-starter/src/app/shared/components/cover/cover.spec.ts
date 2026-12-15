import { describe, it, expect, afterEach, vi } from 'vitest';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CoverComponent } from './cover';
import { coverStyle } from './cover-style';
import { TrackTagsService } from '../../library/id3/track-tags.service';
import { MemoryTagStore, TAG_STORE } from '../../library/id3/tag-store';

@Component({
  imports: [CoverComponent],
  template: `<app-cover [seed]="seed()" [size]="size()" [glow]="glow()" [playing]="playing()" />`,
})
class HostComponent {
  readonly seed = signal('abc');
  readonly size = signal(48);
  readonly glow = signal(false);
  readonly playing = signal(false);
}

@Component({ imports: [CoverComponent], template: `<app-cover seed="x" />` })
class DefaultHostComponent {}

describe('CoverComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  const mount = () => {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    const cover = () => fixture.nativeElement.querySelector('app-cover') as HTMLElement;
    const set = (fn: (h: HostComponent) => void) => {
      fn(fixture.componentInstance);
      fixture.detectChanges();
    };
    return { cover, set };
  };

  it('est décoratif (aria-hidden="true") et sans contenu textuel', () => {
    const { cover } = mount();
    expect(cover().getAttribute('aria-hidden')).toBe('true');
    expect(cover().textContent?.trim()).toBe('');
  });

  it('applique la taille (largeur = hauteur) et 48 px par défaut', () => {
    const { cover, set } = mount();
    expect(cover().style.width).toBe('48px');
    expect(cover().style.height).toBe('48px');
    set((h) => h.size.set(120));
    expect(cover().style.width).toBe('120px');
    expect(cover().style.height).toBe('120px');
    const d = TestBed.createComponent(DefaultHostComponent);
    d.detectChanges();
    expect((d.nativeElement.querySelector('app-cover') as HTMLElement).style.width).toBe('48px');
  });

  it('applique le fond et l’accent issus de coverStyle(seed) et suit le changement de graine', () => {
    const { cover, set } = mount();
    const expected = coverStyle('abc');
    expect(cover().style.getPropertyValue('--cover-accent')).toBe(expected.accent);
    const bg = cover().getAttribute('style')!;
    expect(bg).toMatch(/gradient/);
    set((h) => h.seed.set('zzz-autre-graine'));
    expect(cover().style.getPropertyValue('--cover-accent')).toBe(coverStyle('zzz-autre-graine').accent);
  });

  it('classes glow / playing selon les entrées', () => {
    const { cover, set } = mount();
    expect(cover().classList.contains('glow')).toBe(false);
    expect(cover().classList.contains('playing')).toBe(false);
    set((h) => h.glow.set(true));
    expect(cover().classList.contains('glow')).toBe(true);
    set((h) => h.playing.set(true));
    expect(cover().classList.contains('playing')).toBe(true);
    set((h) => {
      h.glow.set(false);
      h.playing.set(false);
    });
    expect(cover().classList.contains('glow')).toBe(false);
    expect(cover().classList.contains('playing')).toBe(false);
  });

  it('icône décorative uniquement si size ≥ 96 (95 : non ; 96 : oui)', () => {
    const { cover, set } = mount();
    expect(cover().querySelector('app-icon')).toBeNull();
    set((h) => h.size.set(95));
    expect(cover().querySelector('app-icon')).toBeNull();
    expect(cover().classList.contains('large')).toBe(false);
    set((h) => h.size.set(96));
    expect(cover().querySelector('app-icon')).not.toBeNull();
    expect(cover().classList.contains('large')).toBe(true);
    const svg = cover().querySelector('svg');
    if (svg) expect(svg.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('CoverComponent — pochette ID3 (F19)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('affiche la pochette réelle avec un texte alternatif, sinon le dégradé décoratif', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:pochette');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    TestBed.configureTestingModule({ providers: [{ provide: TAG_STORE, useValue: new MemoryTagStore() }] });
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    const cover = () => fixture.nativeElement.querySelector('app-cover') as HTMLElement;
    expect(cover().querySelector('img')).toBeNull();
    expect(cover().getAttribute('aria-hidden')).toBe('true');
    await TestBed.inject(TrackTagsService).set('abc', {
      artist: 'Band',
      album: 'LP',
      picture: { mime: 'image/png', data: Uint8Array.from([1]), type: 3 },
    });
    fixture.detectChanges();
    const img = cover().querySelector('img')!;
    expect(img.getAttribute('src')).toBe('blob:pochette');
    expect(cover().getAttribute('role')).toBe('img');
    expect(cover().getAttribute('aria-hidden')).toBeNull();
    expect(cover().getAttribute('aria-label')).toBe('Pochette : Band – LP');
    expect(cover().classList.contains('has-art')).toBe(true);
  });
});
