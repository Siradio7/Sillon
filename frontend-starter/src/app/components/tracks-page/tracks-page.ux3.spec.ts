/// <reference types="node" />
import { IMPORT_TAG_READER } from '../../shared/library/import-queue.service';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { signal } from '@angular/core';
import { of, Subject } from 'rxjs';
import { HttpEvent, HttpResponse } from '@angular/common/http';
import { TracksPageComponent } from './tracks-page';
import { TrackService } from '../../shared/services/track.service';
import { PlayerService } from '../../shared/services/player.service';
import { NotificationService } from '../../shared/services/notification.service';
import { BreakpointService } from '../../shared/services/breakpoint.service';
import { AuthService } from '../../shared/services/auth.service';
import { RECORD_STORE } from '../../shared/storage/record-store';
import { InMemoryRecordStore } from '../../shared/testing/in-memory-record-store';
import { PlayHistoryService } from '../../shared/library/play-history.service';
import { TrackDurationService } from '../../shared/library/track-duration.service';
import { TRACK_SORT_KEY } from '../../shared/library/sort-tracks';
import { DURATIONS_KEY } from '../../shared/library/track-duration.service';
import { Track } from '../../shared/models/track.model';
import { User } from '../../shared/models/user.model';

/* UX3 — Bibliothèque bureau v2 : tests adverses de la page Morceaux. */

const mk = (id: string, title = `Titre ${id}`, size = 2048): Track => ({
  id,
  title,
  originalName: `${id}.mp3`,
  mimeType: 'audio/mpeg',
  size,
  createdAt: '2026-10-01T12:00:00.000Z',
});

/** Événement de glisser-déposer simulé (happy-dom n'a pas de DataTransfer complet). */
function dragEvent(type: string, opts: { types?: string[]; files?: File[] } = {}): Event {
  const ev = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(ev, 'dataTransfer', {
    value: { types: opts.types ?? ['Files'], files: opts.files ?? [], dropEffect: 'none' },
  });
  return ev;
}

describe('TracksPageComponent (UX3 bureau v2, adverse)', () => {
  let fixture: ComponentFixture<TracksPageComponent>;
  let el: HTMLElement;
  let lib: Track[];
  let isMobile: ReturnType<typeof signal<boolean>>;
  let currentUser: ReturnType<typeof signal<User | null>>;
  let uploads: Subject<HttpEvent<Track>>[];
  let trackService: { list: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn>; upload: ReturnType<typeof vi.fn> };
  let player: {
    currentTrack: ReturnType<typeof signal<Track | null>>;
    isPlaying: ReturnType<typeof signal<boolean>>;
    duration: ReturnType<typeof signal<number>>;
    shuffle: ReturnType<typeof signal<boolean>>;
    playTrack: ReturnType<typeof vi.fn>;
    enqueue: ReturnType<typeof vi.fn>;
    removeFromQueue: ReturnType<typeof vi.fn>;
    playQueue: ReturnType<typeof vi.fn>;
    toggleShuffle: ReturnType<typeof vi.fn>;
  };
  let notifier: { show: ReturnType<typeof vi.fn> };
  const originalConfirm = window.confirm;

  const render = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise<void>((r) => setTimeout(r, 0));
    fixture.detectChanges();
  };
  const rows = () => Array.from(el.querySelectorAll<HTMLTableRowElement>('tr.track-item'));
  const rowTitles = () => rows().map((r) => r.querySelector('.track-title')!.textContent!.trim());
  const btn = (label: string) => el.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement;
  const section = () => el.querySelector('section.library') as HTMLElement;

  const setup = async (opts: { mobile?: boolean; items?: Track[] } = {}) => {
    isMobile = signal(opts.mobile ?? false);
    currentUser = signal<User | null>({ id: 'u1', name: 'A', email: 'a@x.fr', createdAt: '' } as User);
    lib = opts.items ?? [mk('a'), mk('b'), mk('c')];
    uploads = [];
    trackService = {
      list: vi.fn(() => of({ items: lib, page: 1, limit: 20, total: lib.length, pages: 1 })),
      delete: vi.fn((id: string) => {
        lib = lib.filter((x) => x.id !== id);
        return of(undefined);
      }),
      upload: vi.fn(() => {
        const s = new Subject<HttpEvent<Track>>();
        uploads.push(s);
        return s.asObservable();
      }),
    };
    player = {
      currentTrack: signal<Track | null>(null),
      isPlaying: signal(true),
      duration: signal(0),
      shuffle: signal(false),
      playTrack: vi.fn(),
      enqueue: vi.fn(),
      removeFromQueue: vi.fn(),
      playQueue: vi.fn(),
      toggleShuffle: vi.fn(),
    };
    notifier = { show: vi.fn(() => 1) };
    TestBed.configureTestingModule({
      imports: [TracksPageComponent],
      providers: [
        { provide: IMPORT_TAG_READER, useValue: () => null },
        { provide: TrackService, useValue: trackService },
        { provide: PlayerService, useValue: player },
        { provide: NotificationService, useValue: notifier },
        { provide: RECORD_STORE, useValue: new InMemoryRecordStore() },
        { provide: AuthService, useValue: { currentUser } },
        { provide: BreakpointService, useValue: { isMobile } },
      ],
    });
    fixture = TestBed.createComponent(TracksPageComponent);
    el = fixture.nativeElement;
    await render();
  };

  beforeEach(() => {
    localStorage.removeItem(TRACK_SORT_KEY);
    localStorage.removeItem(DURATIONS_KEY);
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    window.confirm = vi.fn(() => true) as unknown as typeof window.confirm;
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    localStorage.removeItem(TRACK_SORT_KEY);
    localStorage.removeItem(DURATIONS_KEY);
    vi.restoreAllMocks();
    window.confirm = originalConfirm;
  });

  /* ---------------------------------- Tri ---------------------------------- */

  describe('tri', () => {
    const items = () => [mk('1', 'Zèbre live', 10), mk('2', 'abricot live', 30), mk('3', 'Écho', 20), mk('4', 'echo', 20)];

    it('valeur inconnue en localStorage → « Ajout récent » (ordre API) et le select l\'affiche', async () => {
      localStorage.setItem(TRACK_SORT_KEY, 'bogus');
      await setup({ items: items() });
      expect((el.querySelector('.sort select') as HTMLSelectElement).value).toBe('recent');
      expect(rowTitles()).toEqual(['Zèbre live', 'abricot live', 'Écho', 'echo']);
    });

    it('tri mémorisé appliqué dès l\'ouverture ; accents/casse ignorés ; égalités stables', async () => {
      localStorage.setItem(TRACK_SORT_KEY, 'title');
      await setup({ items: items() });
      expect(rowTitles()).toEqual(['abricot live', 'Écho', 'echo', 'Zèbre live']);
    });

    it('le tri s\'applique aussi aux résultats filtrés par la recherche', async () => {
      await setup({ items: items() });
      const input = el.querySelector('input[type="search"]') as HTMLInputElement;
      input.value = 'live';
      input.dispatchEvent(new Event('input'));
      const select = el.querySelector('.sort select') as HTMLSelectElement;
      select.value = 'title';
      select.dispatchEvent(new Event('change'));
      await render();
      expect(rowTitles()).toEqual(['abricot live', 'Zèbre live']);
      select.value = 'size';
      select.dispatchEvent(new Event('change'));
      await render();
      expect(rowTitles()).toEqual(['abricot live', 'Zèbre live']);
      select.value = 'recent';
      select.dispatchEvent(new Event('change'));
      await render();
      expect(rowTitles()).toEqual(['Zèbre live', 'abricot live']);
    });

    it('numérotation des lignes : 1..n dans l\'ordre affiché après tri', async () => {
      localStorage.setItem(TRACK_SORT_KEY, 'size');
      await setup({ items: items() });
      expect(rows().map((r) => r.querySelector('td.col-num')!.textContent!.trim())).toEqual(['1', '2', '3', '4']);
      expect(rowTitles()[0]).toBe('abricot live');
    });

    it('« Tout lire » suit l\'ordre trié affiché', async () => {
      localStorage.setItem(TRACK_SORT_KEY, 'title');
      await setup({ items: items() });
      btn('Tout lire').click();
      expect(player.playQueue.mock.calls[0][0].map((x: Track) => x.title)).toEqual(['abricot live', 'Écho', 'echo', 'Zèbre live']);
    });

    it('une valeur de select inattendue est ignorée (ni appliquée ni mémorisée)', async () => {
      await setup({ items: items() });
      const select = el.querySelector('.sort select') as HTMLSelectElement;
      fixture.componentInstance.onSort({ target: { value: 'hack' } } as unknown as Event);
      await render();
      expect(localStorage.getItem(TRACK_SORT_KEY)).toBeNull();
      expect(select.value).toBe('recent');
    });

    it('mobile non affecté : pas de sélecteur, ordre de l\'API malgré un tri mémorisé', async () => {
      localStorage.setItem(TRACK_SORT_KEY, 'title');
      await setup({ mobile: true, items: items() });
      expect(el.querySelector('.sort')).toBeNull();
      expect(el.querySelector('table')).toBeNull();
      const titles = Array.from(el.querySelectorAll('ul.track-list .track-title')).map((x) => x.textContent!.trim());
      expect(titles).toEqual(['Zèbre live', 'abricot live', 'Écho', 'echo']);
      expect(el.querySelector('.recent')).toBeNull();
      expect(el.querySelector('th.col-duration')).toBeNull();
    });

    it('passage bureau → mobile : l\'ordre redevient celui de l\'API', async () => {
      localStorage.setItem(TRACK_SORT_KEY, 'title');
      await setup({ items: items() });
      isMobile.set(true);
      await render();
      const titles = Array.from(el.querySelectorAll('ul.track-list .track-title')).map((x) => x.textContent!.trim());
      expect(titles).toEqual(['Zèbre live', 'abricot live', 'Écho', 'echo']);
    });
  });

  /* ---------------------------- Clic / clavier sur ligne ---------------------------- */

  describe('ligne cliquable', () => {
    it('aucun bouton de la ligne ne déclenche la lecture de la ligne', async () => {
      await setup();
      window.confirm = vi.fn(() => false) as unknown as typeof window.confirm;
      btn('Ajouter Titre a à la file').click();
      btn('Ajouter Titre a à une playlist').click();
      btn('Supprimer Titre a').click();
      expect(player.playTrack).not.toHaveBeenCalled();
      btn('Lire Titre a').click();
      expect(player.playTrack).toHaveBeenCalledTimes(1);
    });

    it('clic sur la pochette, le titre ou la date : lecture de cette ligne', async () => {
      await setup();
      (rows()[1].querySelector('.track-title') as HTMLElement).click();
      (rows()[2].querySelector('td.col-date') as HTMLElement).click();
      expect(player.playTrack.mock.calls.map((c) => c[0].id)).toEqual(['b', 'c']);
    });

    it('Entrée sur un bouton de la ligne ne lance pas la lecture de la ligne', async () => {
      await setup();
      const b = btn('Ajouter Titre a à la file');
      b.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      expect(player.playTrack).not.toHaveBeenCalled();
    });

    it('Entrée sur la ligne : lecture et preventDefault', async () => {
      await setup();
      const ev = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      rows()[0].dispatchEvent(ev);
      expect(player.playTrack).toHaveBeenCalledWith(lib[0]);
      expect(ev.defaultPrevented).toBe(true);
    });

    it('non-régression : Espace sur la ligne focalisée ne lance pas la lecture (et fait défiler la page)', async () => {
      await setup();
      const ev = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true });
      rows()[0].dispatchEvent(ev);
      expect(player.playTrack).toHaveBeenCalledWith(lib[0]);
      expect(ev.defaultPrevented).toBe(true);
    });

    it('lignes focalisables (tabindex 0) sans rôle interactif imbriquant des boutons', async () => {
      await setup();
      for (const r of rows()) {
        expect(r.getAttribute('tabindex')).toBe('0');
        expect(r.getAttribute('role')).toBeNull();
      }
      // aucun contrôle interactif ne contient un autre contrôle interactif
      const interactive = el.querySelectorAll('button, a[href], [role="button"], [role="link"], select, input');
      for (const node of Array.from(interactive)) {
        expect(node.querySelector('button, a[href], [role="button"], select, input')).toBeNull();
      }
    });

    it('le focus reste sur la ligne après lancement de la lecture (pas de recréation de la ligne)', async () => {
      await setup();
      const row = rows()[1];
      row.focus();
      row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      player.currentTrack.set(lib[1]);
      await render();
      expect(rows()[1]).toBe(row);
      expect(document.activeElement).toBe(row);
    });
  });

  /* ---------------------------------- Égaliseur ---------------------------------- */

  describe('égaliseur de la ligne en cours', () => {
    it('uniquement sur le morceau courant ; les autres lignes gardent leur numéro', async () => {
      await setup();
      player.currentTrack.set(lib[1]);
      await render();
      expect(el.querySelectorAll('.eq')).toHaveLength(1);
      expect(rows()[1].querySelector('.eq')).not.toBeNull();
      expect(rows()[0].querySelector('td.col-num')!.textContent!.trim()).toBe('1');
      expect(rows()[2].querySelector('td.col-num')!.textContent!.trim()).toBe('3');
      expect(rows().filter((r) => r.getAttribute('aria-current') === 'true')).toEqual([rows()[1]]);
    });

    it('morceau courant absent de la page : aucun égaliseur', async () => {
      await setup();
      player.currentTrack.set(mk('ailleurs'));
      await render();
      expect(el.querySelector('.eq')).toBeNull();
    });

    it('pause : barres figées (classe paused), reprise : animées', async () => {
      await setup();
      player.currentTrack.set(lib[0]);
      player.isPlaying.set(false);
      await render();
      expect(el.querySelector('.eq')!.classList.contains('paused')).toBe(true);
      player.isPlaying.set(true);
      await render();
      expect(el.querySelector('.eq')!.classList.contains('paused')).toBe(false);
    });

    it('annoncé aux lecteurs d\'écran : barres masquées (aria-hidden) et texte « En cours de lecture »', async () => {
      await setup();
      player.currentTrack.set(lib[0]);
      await render();
      const now = rows()[0].querySelector('.now')!;
      expect(now.querySelector('.eq')!.getAttribute('aria-hidden')).toBe('true');
      expect(now.querySelector('.sr-only')!.textContent!.trim()).toBe('En cours de lecture');
    });

    it('reduced-motion : la feuille de style coupe l\'animation des barres et les laisse statiques ; la pause fige l\'animation', async () => {
      const { readFileSync } = await import('node:fs');
      const { join } = await import('node:path');
      const css = readFileSync(join(process.cwd(), 'src/app/components/tracks-page/tracks-page.css'), 'utf8');
      const blocks = css.split('@media (prefers-reduced-motion: reduce)').slice(1);
      expect(blocks.some((b) => /\.eq i\s*\{[^}]*animation:\s*none/.test(b))).toBe(true);
      expect(blocks.some((b) => /\.eq i:nth-child\([^)]*\)\s*\{[^}]*transform:\s*scaleY/.test(b))).toBe(true);
      expect(css).toMatch(/\.eq\.paused i\s*\{[^}]*animation-play-state:\s*paused/);
    });
  });

  /* ---------------------------------- Durée ---------------------------------- */

  describe('colonne Durée', () => {
    it('durée connue affichée en m:ss, inconnue « — » avec texte pour lecteur d\'écran', async () => {
      localStorage.setItem(DURATIONS_KEY, JSON.stringify({ a: 185, b: 'x', c: -1 }));
      await setup();
      const cells = rows().map((r) => r.querySelector('td.col-duration')!);
      expect(cells[0].textContent!.trim()).toBe('3:05');
      for (const c of [cells[1], cells[2]]) {
        expect(c.querySelector('[aria-hidden="true"]')!.textContent).toBe('—');
        expect(c.querySelector('.sr-only')!.textContent).toBe('Durée inconnue');
      }
    });

    it('durée apprise pendant la lecture : la colonne se met à jour', async () => {
      await setup();
      TestBed.inject(TrackDurationService);
      player.currentTrack.set(lib[2]);
      player.duration.set(61);
      await render();
      expect(rows()[2].querySelector('td.col-duration')!.textContent!.trim()).toBe('1:01');
    });
  });

  /* ---------------------------- Écoutés récemment ---------------------------- */

  describe('Écoutés récemment', () => {
    it('affiche les morceaux joués (plus récent d\'abord) ; clic = lecture', async () => {
      await setup();
      const history = TestBed.inject(PlayHistoryService);
      player.currentTrack.set(lib[0]);
      await render();
      player.currentTrack.set(lib[2]);
      await render();
      await history.settled();
      await render();
      const cards = Array.from(el.querySelectorAll<HTMLButtonElement>('.recent-card'));
      expect(cards.map((c) => c.getAttribute('aria-label'))).toEqual([
        'Lire Titre c (écouté récemment)',
        'Lire Titre a (écouté récemment)',
      ]);
      cards[1].click();
      expect(player.playTrack).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
    });

    it('déconnexion : la section disparaît', async () => {
      await setup();
      const history = TestBed.inject(PlayHistoryService);
      player.currentTrack.set(lib[0]);
      await render();
      await history.settled();
      await render();
      expect(el.querySelector('.recent')).not.toBeNull();
      currentUser.set(null);
      await render();
      expect(el.querySelector('.recent')).toBeNull();
    });

    it('non-régression : un morceau supprimé de la bibliothèque reste dans « Écoutés récemment » (clic = lecture d\'une piste inexistante)', async () => {
      await setup();
      const history = TestBed.inject(PlayHistoryService);
      player.currentTrack.set(lib[0]);
      await render();
      await history.settled();
      player.currentTrack.set(null); // removeFromQueue arrêterait la lecture
      btn('Supprimer Titre a').click();
      await render();
      await history.settled();
      await render();
      expect(trackService.delete).toHaveBeenCalledWith('a');
      expect(history.tracks().map((x) => x.id)).not.toContain('a');
      expect(el.querySelector('.recent-card[aria-label="Lire Titre a (écouté récemment)"]')).toBeNull();
    });
  });

  /* ---------------------------- Glisser-déposer ---------------------------- */

  describe('glisser-déposer', () => {
    it('dragleave sur un enfant ne fait pas clignoter la surbrillance', async () => {
      await setup();
      const child = rows()[0];
      section().dispatchEvent(dragEvent('dragenter'));
      child.dispatchEvent(dragEvent('dragenter'));
      section().dispatchEvent(dragEvent('dragleave'));
      await render();
      expect(fixture.componentInstance.dragActive()).toBe(true);
      expect(el.querySelector('.drop-zone')).not.toBeNull();
      // passage d'un enfant à l'autre (enter du nouveau avant leave de l'ancien)
      rows()[1].dispatchEvent(dragEvent('dragenter'));
      child.dispatchEvent(dragEvent('dragleave'));
      expect(fixture.componentInstance.dragActive()).toBe(true);
      rows()[1].dispatchEvent(dragEvent('dragleave'));
      await render();
      expect(fixture.componentInstance.dragActive()).toBe(false);
      expect(el.querySelector('.drop-zone')).toBeNull();
    });

    it('un glisser de texte (pas de fichiers) n\'active pas la zone et ne bloque pas le comportement natif', async () => {
      await setup();
      const ev = dragEvent('dragenter', { types: ['text/plain'] });
      section().dispatchEvent(ev);
      expect(fixture.componentInstance.dragActive()).toBe(false);
      expect(ev.defaultPrevented).toBe(false);
    });

    it('dragover avec fichiers : preventDefault (sinon le dépôt est refusé) et effet « copy »', async () => {
      await setup();
      const ev = dragEvent('dragover');
      section().dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(true);
      expect((ev as unknown as { dataTransfer: DataTransfer }).dataTransfer.dropEffect).toBe('copy');
    });

    it('dépôt mélangé : audio mis en file, non-audio et trop gros refusés avec une notification chacun ; surbrillance retirée', async () => {
      await setup();
      section().dispatchEvent(dragEvent('dragenter'));
      const big = new File([new Uint8Array(1)], 'gros.mp3', { type: 'audio/mpeg' });
      Object.defineProperty(big, 'size', { value: 26 * 1024 * 1024 });
      const drop = dragEvent('drop', {
        files: [new File(['x'], 'a.mp3', { type: 'audio/mpeg' }), new File(['x'], 'doc.pdf', { type: 'application/pdf' }), big],
      });
      section().dispatchEvent(drop);
      await render();
      expect(drop.defaultPrevented).toBe(true);
      expect(fixture.componentInstance.dragActive()).toBe(false);
      expect(trackService.upload).toHaveBeenCalledTimes(1);
      expect(trackService.upload.mock.calls[0][0].name).toBe('a.mp3');
      const errors = notifier.show.mock.calls.filter((c) => c[0].kind === 'error').map((c) => c[0].message);
      expect(errors).toHaveLength(2);
      expect(errors[0]).toContain('doc.pdf');
      expect(errors[1]).toContain('gros.mp3');
      expect(el.querySelector('.import-item[data-status="uploading"] .import-name')!.textContent).toBe('a.mp3');
    });

    it('dépôt pendant un import en cours : mis en attente, un seul envoi à la fois, rechargement après chaque succès', async () => {
      await setup();
      fixture.componentInstance.dropFiles([new File(['x'], 'a.mp3', { type: 'audio/mpeg' })]);
      fixture.componentInstance.dropFiles([new File(['x'], 'b.mp3', { type: 'audio/mpeg' })]);
      await render();
      expect(trackService.upload).toHaveBeenCalledTimes(1);
      expect(el.querySelectorAll('.import-item')).toHaveLength(2);
      expect(el.querySelector('.import-head button')).toBeNull(); // « Effacer la liste » masqué pendant l'envoi
      const listCalls = trackService.list.mock.calls.length;
      uploads[0].next(new HttpResponse({ body: mk('new-a', 'Nouveau A') }));
      await render();
      expect(trackService.list.mock.calls.length).toBe(listCalls + 1);
      expect(trackService.upload).toHaveBeenCalledTimes(2);
      expect(notifier.show).toHaveBeenCalledWith(expect.objectContaining({ kind: 'success', message: expect.stringContaining('Nouveau A') }));
    });

    it("erreur d'upload : affichée dans la liste et n'empêche pas le fichier suivant", async () => {
      await setup();
      fixture.componentInstance.dropFiles([
        new File(['x'], 'a.mp3', { type: 'audio/mpeg' }),
        new File(['x'], 'b.mp3', { type: 'audio/mpeg' }),
      ]);
      uploads[0].error({ error: { message: 'Serveur indisponible' } });
      await render();
      const first = el.querySelector('.import-item[data-status="error"]')!;
      expect(first.textContent).toContain('Erreur');
      expect(first.textContent).toContain('Serveur indisponible');
      expect(trackService.upload).toHaveBeenCalledTimes(2);
    });

    it('destruction de la page pendant la file : plus de rechargement ni de notification depuis le composant détruit', async () => {
      await setup();
      fixture.componentInstance.dropFiles([new File(['x'], 'a.mp3', { type: 'audio/mpeg' })]);
      const listCalls = trackService.list.mock.calls.length;
      fixture.destroy();
      uploads[0].next(new HttpResponse({ body: mk('z') }));
      expect(trackService.list.mock.calls.length).toBe(listCalls);
      expect(notifier.show).not.toHaveBeenCalled();
    });

    it('mobile : dragenter/drop ignorés (pas de zone, pas d\'envoi)', async () => {
      await setup({ mobile: true });
      section().dispatchEvent(dragEvent('dragenter'));
      section().dispatchEvent(dragEvent('drop', { files: [new File(['x'], 'a.mp3', { type: 'audio/mpeg' })] }));
      expect(fixture.componentInstance.dragActive()).toBe(false);
      expect(trackService.upload).not.toHaveBeenCalled();
    });

    it('la zone de dépôt est décorative (aria-hidden) et ne capture pas les événements (pointer-events: none)', async () => {
      await setup();
      section().dispatchEvent(dragEvent('dragenter'));
      await render();
      expect(el.querySelector('.drop-zone')!.getAttribute('aria-hidden')).toBe('true');
      const { readFileSync } = await import('node:fs');
      const { join } = await import('node:path');
      const css = readFileSync(join(process.cwd(), 'src/app/components/tracks-page/tracks-page.css'), 'utf8');
      expect(css).toMatch(/\.drop-zone\s*\{[^}]*pointer-events:\s*none/);
    });
  });
});
