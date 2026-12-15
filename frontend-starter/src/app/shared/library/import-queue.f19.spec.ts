import { describe, it, expect, afterEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { HttpEvent, HttpResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { IMPORT_TAG_READER, ImportQueueService } from './import-queue.service';
import { AuthService } from '../services/auth.service';
import { TrackService } from '../services/track.service';
import { Track } from '../models/track.model';
import { TrackTagsService } from './id3/track-tags.service';
import { MemoryTagStore, TAG_STORE } from './id3/tag-store';
import { Id3Tags } from './id3/id3';

const file = (name: string) => new File([new Uint8Array(10)], name, { type: 'audio/mpeg' });
const track = (id: string): Track => ({ id, title: id, originalName: `${id}.mp3`, mimeType: 'audio/mpeg', size: 1, createdAt: '' });
const flush = async (n = 10) => {
  for (let i = 0; i < n; i++) await Promise.resolve();
};

describe('F19 adverse — ImportQueueService et tags', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
  });

  const setup = (reader: (f: File) => unknown) => {
    const calls: [File, string][] = [];
    const uploads: Subject<HttpEvent<Track>>[] = [];
    const store = new MemoryTagStore();
    const currentUser = signal<{ id: string } | null>({ id: 'u1' });
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    TestBed.configureTestingModule({
      providers: [
        { provide: IMPORT_TAG_READER, useValue: reader },
        { provide: TAG_STORE, useValue: store },
        {
          provide: TrackService,
          useValue: {
            upload: (f: File, t: string) => {
              calls.push([f, t]);
              const s = new Subject<HttpEvent<Track>>();
              uploads.push(s);
              return s.asObservable();
            },
          },
        },
        { provide: AuthService, useValue: { currentUser } },
      ],
    });
    const q = TestBed.inject(ImportQueueService);
    TestBed.tick();
    return { q, calls, uploads, store, currentUser, tags: TestBed.inject(TrackTagsService) };
  };

  it('chaque piste reçoit ses propres tags (id renvoyé par le serveur), dans l’ordre de la file', async () => {
    const byName: Record<string, Id3Tags> = {
      'a.mp3': { title: 'Ta', artist: 'Aa' },
      'b.mp3': { title: 'Tb', artist: 'Ab' },
    };
    const { q, calls, uploads, tags } = setup((f) => Promise.resolve(byName[f.name]));
    q.add([file('a.mp3'), file('b.mp3')]);
    await flush();
    expect(calls.map((c) => c[1])).toEqual(['Aa – Ta']);
    uploads[0].next(new HttpResponse({ body: track('srv-A') }));
    await flush();
    expect(calls.map((c) => c[1])).toEqual(['Aa – Ta', 'Ab – Tb']);
    uploads[1].next(new HttpResponse({ body: track('srv-B') }));
    await flush();
    expect(tags.tags('srv-A')).toEqual({ title: 'Ta', artist: 'Aa' });
    expect(tags.tags('srv-B')).toEqual({ title: 'Tb', artist: 'Ab' });
  });

  it('échec du POST ou réponse vide : aucun tag orphelin (mémoire ni stockage)', async () => {
    const { q, uploads, store, tags } = setup(() => ({ title: 'T', artist: 'A' }));
    q.add([file('a.mp3'), file('b.mp3')]);
    uploads[0].error({ status: 500 });
    await flush();
    uploads[1].next(new HttpResponse<Track>({ body: null }));
    await flush();
    expect(q.items().map((i) => i.status)).toEqual(['error', 'error']);
    expect(store.map.size).toBe(0);
    expect(tags.tags('a.mp3')).toBeUndefined();
  });

  it('déconnexion pendant la lecture des tags : résultat tardif ignoré, rien n’est envoyé', async () => {
    let resolve!: (t: Id3Tags) => void;
    const { q, calls, currentUser } = setup(() => new Promise<Id3Tags>((r) => (resolve = r)));
    q.add([file('a.mp3')]);
    currentUser.set(null);
    TestBed.tick();
    expect(q.items()).toEqual([]);
    resolve({ title: 'Tard' });
    await flush();
    expect(calls).toEqual([]);
    expect(q.busy()).toBe(false);
  });

  it('reset pendant une lecture lente puis nouvel import : le nouveau fichier garde ses propres tags', async () => {
    const pending: ((t: Id3Tags) => void)[] = [];
    const { q, calls, uploads, tags } = setup((f) =>
      f.name === 'lent.mp3' ? new Promise<Id3Tags>((r) => pending.push(r)) : Promise.resolve({ title: 'Rapide' }),
    );
    q.add([file('lent.mp3')]);
    q.reset();
    q.add([file('vite.mp3')]);
    await flush();
    pending[0]({ title: 'Lent', artist: 'X' });
    await flush();
    expect(calls.map((c) => c[1])).toEqual(['Rapide']);
    uploads[0].next(new HttpResponse({ body: track('srv-V') }));
    await flush();
    expect(tags.tags('srv-V')).toEqual({ title: 'Rapide' });
  });

  it('lecteur de tags qui lève de façon synchrone : nom de fichier, envoi effectué', () => {
    const { q, calls } = setup(() => {
      throw new Error('lecture');
    });
    q.add([file('Mon morceau.mp3')]);
    expect(calls.map((c) => c[1])).toEqual(['Mon morceau']);
  });

  it('fichier sans tags (lecteur réel) : nom de fichier sans extension', async () => {
    const calls: string[] = [];
    TestBed.configureTestingModule({
      providers: [
        { provide: TAG_STORE, useValue: new MemoryTagStore() },
        { provide: TrackService, useValue: { upload: (_f: File, t: string) => (calls.push(t), new Subject().asObservable()) } },
        { provide: AuthService, useValue: { currentUser: signal({ id: 'u1' }) } },
      ],
    });
    TestBed.inject(ImportQueueService).add([new File([new Uint8Array(4000)], 'sans.tags.mp3', { type: 'audio/mpeg' })]);
    await vi.waitFor(() => expect(calls).toEqual(['sans.tags']));
  });
});
