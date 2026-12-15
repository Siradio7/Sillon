import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { TracksPageComponent } from './tracks-page';
import { TrackService } from '../../shared/services/track.service';
import { PlayerService } from '../../shared/services/player.service';
import { NotificationService } from '../../shared/services/notification.service';
import { BreakpointService } from '../../shared/services/breakpoint.service';
import { AuthService } from '../../shared/services/auth.service';
import { RECORD_STORE } from '../../shared/storage/record-store';
import { InMemoryRecordStore } from '../../shared/testing/in-memory-record-store';
import { BpmService } from '../../shared/audio/bpm/bpm.service';
import { TRACK_SORT_KEY } from '../../shared/library/sort-tracks';
import { DURATIONS_KEY } from '../../shared/library/track-duration.service';
import { Track } from '../../shared/models/track.model';
import { User } from '../../shared/models/user.model';

/* F17 — « · N BPM » dans la bibliothèque : tests adverses. */

const mk = (id: string): Track => ({
  id,
  title: `Titre ${id}`,
  originalName: `${id}.mp3`,
  mimeType: 'audio/mpeg',
  size: 2048,
  createdAt: '2026-10-01T12:00:00.000Z',
});

describe('TracksPageComponent (F17 BPM, adverse)', () => {
  let fixture: ComponentFixture<TracksPageComponent>;
  let el: HTMLElement;
  let cache: ReturnType<typeof signal<Record<string, number | null>>>;

  const setup = async (mobile: boolean) => {
    cache = signal<Record<string, number | null>>({ a: 127.6, b: null, c: 0 });
    const lib = [mk('a'), mk('b'), mk('c'), mk('d')];
    TestBed.configureTestingModule({
      imports: [TracksPageComponent],
      providers: [
        { provide: TrackService, useValue: { list: vi.fn(() => of({ items: lib, page: 1, limit: 20, total: lib.length, pages: 1 })), delete: vi.fn(), upload: vi.fn() } },
        {
          provide: PlayerService,
          useValue: {
            currentTrack: signal<Track | null>(null),
            isPlaying: signal(false),
            duration: signal(0),
            shuffle: signal(false),
            playTrack: vi.fn(),
            enqueue: vi.fn(),
            removeFromQueue: vi.fn(),
            playQueue: vi.fn(),
            toggleShuffle: vi.fn(),
          },
        },
        { provide: NotificationService, useValue: { show: vi.fn(() => 1) } },
        { provide: RECORD_STORE, useValue: new InMemoryRecordStore() },
        { provide: AuthService, useValue: { currentUser: signal<User | null>({ id: 'u1', name: 'A', email: 'a@x.fr', createdAt: '' } as User) } },
        { provide: BreakpointService, useValue: { isMobile: signal(mobile) } },
        { provide: BpmService, useValue: { cache, bpm: signal(null), analyzing: signal(false), get: (id: string) => cache()[id] ?? null } },
      ],
    });
    fixture = TestBed.createComponent(TracksPageComponent);
    el = fixture.nativeElement;
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise<void>((r) => setTimeout(r, 0));
    fixture.detectChanges();
  };

  beforeEach(() => {
    localStorage.removeItem(TRACK_SORT_KEY);
    localStorage.removeItem(DURATIONS_KEY);
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
  });

  it('bureau : « · 128 BPM » (arrondi) dans la cellule Durée des seules pistes en cache', async () => {
    await setup(false);
    const rows = Array.from(el.querySelectorAll('tr.track-item'));
    expect(rows.length).toBe(4);
    const bpmOf = (i: number) => rows[i].querySelector('.col-duration .row-bpm');
    expect(bpmOf(0)!.textContent!.trim()).toBe('· 128 BPM');
    expect(bpmOf(0)!.getAttribute('title')).toBe('Tempo estimé');
    expect(bpmOf(1)).toBeNull(); // null mémorisé
    expect(bpmOf(2)).toBeNull(); // 0
    expect(bpmOf(3)).toBeNull(); // inconnu
  });

  it('bureau : structure du tableau intacte (autant de cellules que d’en-têtes)', async () => {
    await setup(false);
    const headers = el.querySelectorAll('table.tracks-table thead th').length;
    for (const r of Array.from(el.querySelectorAll('tr.track-item'))) expect(r.querySelectorAll(':scope > td').length).toBe(headers);
  });

  it('le cache se met à jour en direct (nouvelle analyse terminée)', async () => {
    await setup(false);
    cache.set({ ...cache(), d: 174.2 });
    fixture.detectChanges();
    const last = Array.from(el.querySelectorAll('tr.track-item'))[3];
    expect(last.querySelector('.row-bpm')!.textContent).toContain('174 BPM');
  });

  it('mobile : liste intacte, pas de BPM injecté dans les lignes', async () => {
    await setup(true);
    expect(el.querySelector('table')).toBeNull();
    const rows = Array.from(el.querySelectorAll('ul.track-list > li.track-row'));
    expect(rows.length).toBe(4);
    for (const r of rows) {
      expect(r.querySelector('.row-bpm')).toBeNull();
      expect(r.querySelector('.row-text .track-title')).not.toBeNull();
      expect(r.querySelector('.more-btn')).not.toBeNull();
    }
  });
});
