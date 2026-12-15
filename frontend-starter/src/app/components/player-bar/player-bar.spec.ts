import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { Component, signal } from '@angular/core';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { PlayerBarComponent } from './player-bar';
import { EqualizerService } from '../../shared/audio/equalizer.service';
import { EffectsRackService } from '../../shared/audio/effects-rack.service';
import { RackSlot } from '../../shared/audio/effects/rack-slot';
import { FxPanelService } from '../../shared/services/fx-panel.service';
import { IconComponent } from '../../shared/components/icon/icon';
import { PlayerService, RepeatMode } from '../../shared/services/player.service';
import { AudioEngineService } from '../../shared/audio/audio-engine.service';
import { Track } from '../../shared/models/track.model';

const track: Track = {
  id: 'a',
  title: 'Blues en La',
  originalName: 'a.mp3',
  mimeType: 'audio/mpeg',
  size: 1000,
  createdAt: '2026-10-01T12:00:00.000Z',
};

function createPlayerDouble() {
  return {
    currentTrack: signal<Track | null>(null),
    isPlaying: signal(false),
    loading: signal(false),
    error: signal<string | null>(null),
    currentTime: signal(0),
    duration: signal(0),
    shuffle: signal(false),
    repeat: signal<RepeatMode>('off'),
    hasNext: signal(true),
    hasPrevious: signal(false),
    playbackRate: signal(1),
    preservePitch: signal(true),
    setPlaybackRate: vi.fn(),
    previous: vi.fn(),
    next: vi.fn(),
    togglePlay: vi.fn(),
    seek: vi.fn(),
    toggleShuffle: vi.fn(),
    cycleRepeat: vi.fn(),
  };
}

@Component({ template: '' })
class DummyPageComponent {}

const FLAT = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
const slot = (uid: string, enabled: boolean): RackSlot => ({ uid, kind: 'delay', enabled, mix: 0.5, params: {} });

describe('PlayerBarComponent', () => {
  let fixture: ComponentFixture<PlayerBarComponent>;
  let player: ReturnType<typeof createPlayerDouble>;
  let engine: AudioEngineService;
  let el: HTMLElement;
  let equalizer: { enabled: ReturnType<typeof signal<boolean>>; gains: ReturnType<typeof signal<readonly number[]>>; preset: ReturnType<typeof signal<string>> };
  let rack: { slots: ReturnType<typeof signal<readonly RackSlot[]>> };

  const button = (label: string) => el.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement | null;
  const render = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };

  beforeEach(() => {
    player = createPlayerDouble();
    equalizer = { enabled: signal(true), gains: signal<readonly number[]>(FLAT), preset: signal('flat') };
    rack = { slots: signal<readonly RackSlot[]>([]) };
    TestBed.configureTestingModule({
      imports: [PlayerBarComponent],
      providers: [
        provideRouter([{ path: 'now-playing', component: DummyPageComponent }]),
        { provide: PlayerService, useValue: player },
        { provide: EqualizerService, useValue: equalizer },
        { provide: EffectsRackService, useValue: rack },
      ],
    });
    engine = TestBed.inject(AudioEngineService);
    fixture = TestBed.createComponent(PlayerBarComponent);
    el = fixture.nativeElement;
  });

  afterEach(() => TestBed.resetTestingModule());

  it("n'affiche rien sans piste courante", async () => {
    await render();
    expect(el.querySelector('section')).toBeNull();
    expect(el.querySelectorAll('button').length).toBe(0);
  });

  it('affiche le titre et les contrôles accessibles', async () => {
    player.currentTrack.set(track);
    await render();
    expect(el.querySelector('section[aria-label="Lecteur audio"]')).not.toBeNull();
    expect(el.querySelector('.title')?.textContent).toContain('Blues en La');
    expect(button('Piste précédente')).not.toBeNull();
    expect(button('Lecture')).not.toBeNull();
    expect(button('Piste suivante')).not.toBeNull();
    const range = el.querySelector('input[aria-label="Position de lecture"]') as HTMLInputElement;
    expect(range).not.toBeNull();
    expect(range.type).toBe('range');
  });

  it('le bouton lecture/pause reflète isPlaying et appelle togglePlay', async () => {
    player.currentTrack.set(track);
    await render();
    button('Lecture')!.click();
    expect(player.togglePlay).toHaveBeenCalledTimes(1);
    player.isPlaying.set(true);
    await render();
    expect(button('Lecture')).toBeNull();
    expect(button('Pause')).not.toBeNull();
  });

  it('précédent / suivant appellent le service ; suivant désactivé sans hasNext', async () => {
    player.currentTrack.set(track);
    await render();
    button('Piste précédente')!.click();
    button('Piste suivante')!.click();
    expect(player.previous).toHaveBeenCalledTimes(1);
    expect(player.next).toHaveBeenCalledTimes(1);
    player.hasNext.set(false);
    await render();
    expect(button('Piste suivante')!.disabled).toBe(true);
  });

  it('la position affiche le temps formaté et un change appelle seek', async () => {
    player.currentTrack.set(track);
    player.currentTime.set(65);
    player.duration.set(200);
    await render();
    const range = el.querySelector('input[aria-label="Position de lecture"]') as HTMLInputElement;
    expect(range.max).toBe('200');
    expect(range.getAttribute('aria-valuetext')).toBe('1:05 sur 3:20');
    expect(el.querySelector('.position')?.textContent).toContain('1:05');
    range.value = '42';
    range.dispatchEvent(new Event('change'));
    expect(player.seek).toHaveBeenCalledWith(42);
  });

  it('le volume est relié à engine.setVolume', async () => {
    const spy = vi.spyOn(engine, 'setVolume');
    player.currentTrack.set(track);
    await render();
    const volume = el.querySelector('.volume input[type="range"]') as HTMLInputElement;
    expect(Number(volume.value)).toBeCloseTo(engine.volume());
    volume.value = '0.3';
    volume.dispatchEvent(new Event('input'));
    expect(spy).toHaveBeenCalledWith(0.3);
    expect(engine.volume()).toBeCloseTo(0.3);
  });

  it('aléatoire et répétition : libellés, aria-pressed et appels', async () => {
    player.currentTrack.set(track);
    await render();
    const shuffleBtn = button('Aléatoire')!;
    const repeatBtn = button('Répétition : désactivée')!;
    expect(shuffleBtn).not.toBeNull();
    expect(repeatBtn).not.toBeNull();
    expect(shuffleBtn.getAttribute('aria-pressed')).toBe('false');
    expect(repeatBtn.getAttribute('aria-pressed')).toBe('false');
    shuffleBtn.click();
    repeatBtn.click();
    expect(player.toggleShuffle).toHaveBeenCalled();
    expect(player.cycleRepeat).toHaveBeenCalled();
    player.shuffle.set(true);
    player.repeat.set('one');
    await render();
    expect(shuffleBtn.getAttribute('aria-pressed')).toBe('true');
    expect(repeatBtn.getAttribute('aria-pressed')).toBe('true');
    expect(repeatBtn.getAttribute('aria-label')).toBe('Répétition : ce morceau');
  });

  it('affiche le chargement (role=status) et l’erreur (role=alert)', async () => {
    player.currentTrack.set(track);
    player.loading.set(true);
    await render();
    expect(el.querySelector('[role="status"]')?.textContent).toContain('Chargement');
    expect(el.querySelector('[role="alert"]')).toBeNull();
    player.loading.set(false);
    player.error.set('Impossible de charger la piste.');
    await render();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('Impossible de charger la piste.');
  });
  it('affiche une aide « Raccourcis » listant Espace, ← →, ↑ ↓, N, P', async () => {
    player.currentTrack.set(track);
    await render();
    const details = el.querySelector('details.shortcuts') as HTMLDetailsElement;
    expect(details).not.toBeNull();
    expect(details.querySelector('summary')?.textContent?.trim()).toBe('Raccourcis');
    const keys = Array.from(details.querySelectorAll('kbd')).map((k) => k.textContent?.trim());
    expect(keys).toEqual(['Espace', '←', '→', '↑', '↓', 'N', 'P', '[', ']', '\\']);
    expect(details.querySelectorAll('li').length).toBe(7);
    expect(details.open).toBe(false);
  });

  describe('UI3 — barre refondue', () => {
    const fxBtn = () => el.querySelector('#fx-toggle') as HTMLButtonElement;
    const iconNames = (host: Element) =>
      fixture.debugElement
        .queryAll(By.directive(IconComponent))
        .filter((d) => host.contains(d.nativeElement))
        .map((d) => (d.componentInstance as IconComponent).name());

    beforeEach(async () => {
      player.currentTrack.set(track);
      await render();
    });

    it('la vignette est décorative (aria-hidden)', () => {
      const thumb = el.querySelector('.thumb') as HTMLElement;
      expect(thumb).not.toBeNull();
      expect(thumb.getAttribute('aria-hidden')).toBe('true');
    });

    it('le titre est un lien vers /now-playing avec un aria-label explicite', () => {
      const link = el.querySelector('a[href="/now-playing"]') as HTMLAnchorElement;
      expect(link).not.toBeNull();
      expect(link.getAttribute('aria-label')).toBe('Afficher la lecture en cours : Blues en La');
      expect(link.textContent).toContain('Blues en La');
    });

    it('cliquer le titre navigue vers /now-playing', async () => {
      const router = TestBed.inject(Router);
      const link = el.querySelector('a[href="/now-playing"]') as HTMLAnchorElement;
      link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
      await fixture.whenStable();
      expect(router.url).toBe('/now-playing');
    });

    it('le lien du titre suit le changement de piste', async () => {
      player.currentTrack.set({ ...track, id: 'b', title: 'Autre' });
      await render();
      const link = el.querySelector('a[href="/now-playing"]') as HTMLAnchorElement;
      expect(link.getAttribute('aria-label')).toBe('Afficher la lecture en cours : Autre');
    });

    it('boutons de transport en icônes avec aria-label conservés', () => {
      for (const label of ['Aléatoire', 'Piste précédente', 'Lecture', 'Piste suivante', 'Répétition : désactivée']) {
        const b = button(label);
        expect(b, label).not.toBeNull();
        expect(b!.querySelector('app-icon svg'), label).not.toBeNull();
        expect(b!.textContent!.trim(), label).toBe('');
      }
    });

    it('répétition : aria-label en français selon le mode, icône repeat-one en mode one', async () => {
      const cases: [string, string, string][] = [
        ['off', 'Répétition : désactivée', 'repeat'],
        ['all', 'Répétition : toute la file', 'repeat'],
        ['one', 'Répétition : ce morceau', 'repeat-one'],
      ];
      for (const [mode, label, icon] of cases) {
        player.repeat.set(mode as RepeatMode);
        await render();
        const b = button(label);
        expect(b, mode).not.toBeNull();
        expect(iconNames(b!), mode).toEqual([icon]);
      }
    });

    it('icône lecture/pause selon isPlaying', async () => {
      expect(iconNames(button('Lecture')!)).toEqual(['play']);
      player.isPlaying.set(true);
      await render();
      expect(iconNames(button('Pause')!)).toEqual(['pause']);
    });

    it('bouton FX : aria-controls, aria-expanded synchronisé avec le service, clic → toggle', async () => {
      const panel = TestBed.inject(FxPanelService);
      const b = fxBtn();
      expect(b).not.toBeNull();
      expect(b.getAttribute('aria-controls')).toBe('fx-panel');
      expect(b.getAttribute('aria-expanded')).toBe('false');
      b.click();
      await render();
      expect(panel.open()).toBe(true);
      expect(b.getAttribute('aria-expanded')).toBe('true');
      b.click();
      await render();
      expect(panel.open()).toBe(false);
      expect(b.getAttribute('aria-expanded')).toBe('false');
      panel.openPanel();
      await render();
      expect(b.getAttribute('aria-expanded')).toBe('true');
      panel.close();
      await render();
      expect(b.getAttribute('aria-expanded')).toBe('false');
    });

    it('compteur FX : 0 par défaut (égaliseur actif mais plat, aucun slot)', () => {
      expect(fxBtn().getAttribute('aria-label')).toBe('Effets (0 actif)');
      expect(fxBtn().querySelector('.count')!.textContent!.trim()).toBe('0');
    });

    it('compteur FX : combinaisons égaliseur / slots', async () => {
      const cases: { enabled: boolean; gains: number[]; slots: RackSlot[]; expected: number }[] = [
        { enabled: true, gains: FLAT, slots: [], expected: 0 },
        { enabled: true, gains: [3, 0, 0, 0, 0, 0, 0, 0, 0, 0], slots: [], expected: 1 },
        { enabled: false, gains: [3, 0, 0, 0, 0, 0, 0, 0, 0, 0], slots: [], expected: 0 },
        { enabled: true, gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, -0.5], slots: [], expected: 1 },
        { enabled: true, gains: FLAT, slots: [slot('a', true), slot('b', false), slot('c', true)], expected: 2 },
        { enabled: true, gains: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0], slots: [slot('a', true), slot('b', true)], expected: 3 },
        { enabled: false, gains: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0], slots: [slot('a', false)], expected: 0 },
      ];
      for (const c of cases) {
        equalizer.enabled.set(c.enabled);
        equalizer.gains.set(c.gains);
        rack.slots.set(c.slots);
        await render();
        const msg = JSON.stringify(c);
        expect(fxBtn().getAttribute('aria-label'), msg).toBe(`Effets (${c.expected} ${c.expected > 1 ? "actifs" : "actif"})`);
        expect(fxBtn().querySelector('.count')!.textContent!.trim(), msg).toBe(String(c.expected));
        expect(fxBtn().classList.contains('active'), msg).toBe(c.expected > 0);
      }
    });

    it('couper / rétablir le son : mémorise et restaure le volume', async () => {
      engine.setVolume(0.6);
      await render();
      const vol = el.querySelector('.volume input[type="range"]') as HTMLInputElement;
      expect(button('Couper le son')).not.toBeNull();
      expect(iconNames(button('Couper le son')!)).toEqual(['volume']);
      button('Couper le son')!.click();
      await render();
      expect(engine.volume()).toBe(0);
      expect(Number(vol.value)).toBe(0);
      expect(button('Couper le son')).toBeNull();
      expect(iconNames(button('Rétablir le son')!)).toEqual(['volume-mute']);
      button('Rétablir le son')!.click();
      await render();
      expect(engine.volume()).toBeCloseTo(0.6);
      expect(button('Couper le son')).not.toBeNull();
    });

    it('rétablir sans volume mémorisé (volume mis à 0 au curseur) : 0,8 par défaut', async () => {
      const vol = el.querySelector('.volume input[type="range"]') as HTMLInputElement;
      vol.value = '0';
      vol.dispatchEvent(new Event('input'));
      await render();
      button('Rétablir le son')!.click();
      await render();
      expect(engine.volume()).toBeCloseTo(0.8);
    });

    it('curseur bougé pendant la coupure : le nouveau volume est conservé et re-mémorisé', async () => {
      engine.setVolume(0.6);
      await render();
      button('Couper le son')!.click();
      await render();
      const vol = el.querySelector('.volume input[type="range"]') as HTMLInputElement;
      vol.value = '0.3';
      vol.dispatchEvent(new Event('input'));
      await render();
      expect(engine.volume()).toBeCloseTo(0.3);
      button('Couper le son')!.click();
      await render();
      expect(engine.volume()).toBe(0);
      button('Rétablir le son')!.click();
      await render();
      expect(engine.volume()).toBeCloseTo(0.3);
    });
  });

  describe('F10 — badge de vitesse', () => {
    const badge = () => el.querySelector('button.rate-badge') as HTMLButtonElement | null;

    beforeEach(async () => {
      player.currentTrack.set(track);
      await render();
    });

    it('absent à ×1', () => {
      expect(badge()).toBeNull();
      expect(el.textContent).not.toContain('×1');
    });

    it('« ×0,85 » affiché quand la vitesse ≠ 1, avec un aria-label explicite', async () => {
      player.playbackRate.set(0.85);
      await render();
      expect(badge()).not.toBeNull();
      expect(badge()!.textContent!.trim()).toBe('×0,85');
      expect(badge()!.getAttribute('aria-label')).toBe('Vitesse ×0,85 — revenir à la vitesse normale');
      expect(badge()!.type).toBe('button');
    });

    it('clic → setPlaybackRate(1)', async () => {
      player.playbackRate.set(1.25);
      await render();
      badge()!.click();
      expect(player.setPlaybackRate).toHaveBeenCalledTimes(1);
      expect(player.setPlaybackRate).toHaveBeenCalledWith(1);
    });

    it('disparaît quand la vitesse revient à 1 et suit les changements', async () => {
      player.playbackRate.set(1.5);
      await render();
      expect(badge()!.textContent!.trim()).toBe('×1,5');
      player.playbackRate.set(0.5);
      await render();
      expect(badge()!.textContent!.trim()).toBe('×0,5');
      player.playbackRate.set(1);
      await render();
      expect(badge()).toBeNull();
    });

    it('aucun badge sans piste courante', async () => {
      player.playbackRate.set(0.85);
      player.currentTrack.set(null);
      await render();
      expect(badge()).toBeNull();
    });
  });
});
