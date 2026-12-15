import { describe, it, expect, afterEach, vi } from 'vitest';
import { Component, computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { CoverComponent } from './cover';
import { TrackTagsService } from '../../library/id3/track-tags.service';
import { MemoryTagStore, TAG_STORE } from '../../library/id3/tag-store';
import { MiniPlayerComponent } from '../../../components/mini-player/mini-player';
import { PlayerService } from '../../services/player.service';
import { ActiveEffectsService } from '../../audio/active-effects.service';
import { Track } from '../../models/track.model';

@Component({
  imports: [CoverComponent],
  template: `<app-cover [seed]="seed()" [label]="label()" [size]="size()" />`,
})
class HostComponent {
  readonly seed = signal('x');
  readonly label = signal('Titre de piste');
  readonly size = signal(120);
}

const png = { mime: 'image/png', data: Uint8Array.from([1]), type: 3 };
const XSS = '<img src=x onerror="window.__f19=1">';

describe('F19 adverse — CoverComponent', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  const mount = async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:img');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    TestBed.configureTestingModule({ providers: [{ provide: TAG_STORE, useValue: new MemoryTagStore() }] });
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    const tags = TestBed.inject(TrackTagsService);
    const cover = () => fixture.nativeElement.querySelector('app-cover') as HTMLElement;
    return { fixture, tags, cover };
  };

  it('image réelle : <img alt=""> décoratif, nom accessible sur l’hôte, icône d’onde masquée', async () => {
    const { fixture, tags, cover } = await mount();
    expect(cover().querySelector('app-icon')).not.toBeNull();
    await tags.set('x', { picture: png });
    fixture.detectChanges();
    const img = cover().querySelector('img')!;
    expect(img.getAttribute('alt')).toBe('');
    expect(cover().getAttribute('role')).toBe('img');
    expect(cover().getAttribute('aria-label')).toBe('Pochette : Titre de piste');
    expect(cover().querySelector('app-icon')).toBeNull();
  });

  it('libellé : artiste – album, sinon artiste – titre du tag, sinon « Pochette »', async () => {
    const { fixture, tags, cover } = await mount();
    await tags.set('x', { artist: 'A', title: 'T', picture: png });
    fixture.detectChanges();
    expect(cover().getAttribute('aria-label')).toBe('Pochette : A – T');
    fixture.componentInstance.label.set('');
    await tags.set('x', { picture: png });
    fixture.detectChanges();
    expect(cover().getAttribute('aria-label')).toBe('Pochette');
  });

  it('tags contenant du HTML : rendus comme texte dans aria-label, aucune injection', async () => {
    const { fixture, tags, cover } = await mount();
    await tags.set('x', { artist: XSS, album: '"><script>', picture: png });
    fixture.detectChanges();
    expect(cover().getAttribute('aria-label')).toBe(`Pochette : ${XSS} – "><script>`);
    expect(cover().querySelectorAll('img').length).toBe(1);
    expect(cover().querySelector('script')).toBeNull();
  });

  it('non-régression : image cassée (onerror, ex. données APIC corrompues) → pas de repli sur le dégradé, rôle « img » annoncé', async () => {
    const { fixture, tags, cover } = await mount();
    await tags.set('x', { picture: png });
    fixture.detectChanges();
    cover().querySelector('img')!.dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(cover().querySelector('img')).toBeNull();
    expect(cover().classList.contains('has-art')).toBe(false);
  });
});

describe('F19 adverse — artiste dans le mini-lecteur', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  const tr: Track = { id: 'a', title: 'Blues', originalName: 'a.mp3', mimeType: 'audio/mpeg', size: 1, createdAt: '' };

  const mount = async () => {
    const effects = signal<string[]>([]);
    TestBed.configureTestingModule({
      imports: [MiniPlayerComponent],
      providers: [
        provideRouter([]),
        { provide: TAG_STORE, useValue: new MemoryTagStore() },
        {
          provide: PlayerService,
          useValue: {
            currentTrack: signal<Track | null>(tr),
            isPlaying: signal(false),
            currentTime: signal(0),
            duration: signal(0),
            togglePlay: vi.fn(),
          },
        },
        { provide: ActiveEffectsService, useValue: { tags: effects, count: computed(() => 0), bypassed: computed(() => false) } },
      ],
    });
    const fixture = TestBed.createComponent(MiniPlayerComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    return { fixture, tags: TestBed.inject(TrackTagsService), el: fixture.nativeElement as HTMLElement };
  };

  it('artiste masqué sans tags, affiché ensuite, échappé (pas d’injection HTML)', async () => {
    const { fixture, tags, el } = await mount();
    expect(el.querySelector('.artist')).toBeNull();
    await tags.set('a', { artist: XSS });
    fixture.detectChanges();
    const artist = el.querySelector('.artist')!;
    expect(artist.textContent).toBe(XSS);
    expect(artist.querySelector('img')).toBeNull();
    expect((window as unknown as { __f19?: number }).__f19).toBeUndefined();
    await tags.forget('a');
    fixture.detectChanges();
    expect(el.querySelector('.artist')).toBeNull();
  });
});
