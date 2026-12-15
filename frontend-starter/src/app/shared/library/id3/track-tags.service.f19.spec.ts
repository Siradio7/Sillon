import { describe, it, expect, afterEach, vi } from 'vitest';
import { Component, input, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TrackTagsService, MAX_STORED_TAGS } from './track-tags.service';
import { IdbTagStore, MemoryTagStore, StoredTags, TAG_STORE, TagStore } from './tag-store';
import { buf, frame, latin, tag, text } from './id3-builder';
import { AuthService } from '../../services/auth.service';
import { CoverComponent } from '../../components/cover/cover';

const pic = (bytes = [1, 2]) => ({ mime: 'image/png', data: Uint8Array.from(bytes), type: 3 });
const mp3 = (title: string) => new Blob([buf(tag(3, frame(3, 'TIT2', text(0, latin(title)))))]);

/** Store contrôlable : get() en attente jusqu'à release(). */
class SlowStore extends MemoryTagStore {
  gets = 0;
  private waiters: (() => void)[] = [];
  release() {
    this.waiters.splice(0).forEach((w) => w());
  }
  override async get(id: string) {
    this.gets++;
    await new Promise<void>((r) => this.waiters.push(r));
    return super.get(id);
  }
}

const flush = async (n = 10) => {
  for (let i = 0; i < n; i++) await Promise.resolve();
};

describe('F19 adverse — TrackTagsService', () => {
  const setup = (store: TagStore = new MemoryTagStore(), extra: unknown[] = []) => {
    TestBed.configureTestingModule({ providers: [{ provide: TAG_STORE, useValue: store }, ...(extra as never[])] });
    return TestBed.inject(TrackTagsService);
  };
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    TestBed.resetTestingModule();
  });

  it('ensure concurrent : une seule lecture du store et du Blob', async () => {
    const store = new SlowStore();
    const s = setup(store);
    const blob = mp3('Une');
    const slice = vi.spyOn(blob, 'slice');
    const p1 = s.ensure('x', blob);
    const p2 = s.ensure('x', blob);
    expect(p1).toBe(p2);
    store.release();
    expect(await p1).toEqual({ title: 'Une' });
    expect(store.gets).toBe(1);
    expect(slice.mock.calls.filter((c) => c[0] === 0 && c[1] === 10).length).toBe(1);
    // Déjà connu : plus aucune lecture.
    expect(await s.ensure('x', blob)).toEqual({ title: 'Une' });
    expect(store.gets).toBe(1);
  });

  it('ensure sans Blob ni enregistrement : null non mémorisé (une lecture ultérieure avec Blob reste possible)', async () => {
    const s = setup();
    expect(await s.ensure('x')).toBeNull();
    expect(s.tags('x')).toBeUndefined();
    expect(await s.ensure('x', mp3('Plus tard'))).toEqual({ title: 'Plus tard' });
  });

  it('ensure : fichier sans tags → null mémorisé, rien de persisté', async () => {
    const store = new MemoryTagStore();
    const s = setup(store);
    expect(await s.ensure('x', new Blob([new Uint8Array(500)]))).toBeNull();
    expect(s.tags('x')).toBeNull();
    expect(store.map.size).toBe(0);
  });

  it('non-régression : forget pendant un ensure en cours → les tags de la piste supprimée réapparaissent (mémoire + IndexedDB)', async () => {
    const store = new SlowStore();
    const s = setup(store);
    const p = s.ensure('x', mp3('Fantôme'));
    await s.forget('x');
    store.release();
    await p;
    await flush();
    expect(s.tags('x')).toBeUndefined();
    expect(store.map.has('x')).toBe(false);
  });

  it('révocation : remplacer les tags révoque l’ancienne URL et la suivante est neuve', async () => {
    let n = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:${++n}`);
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const s = setup();
    await s.set('x', { picture: pic() });
    const u1 = s.coverUrl('x');
    await s.set('x', { picture: pic([9]) });
    expect(revoke).toHaveBeenCalledWith(u1);
    const u2 = s.coverUrl('x');
    expect(u2).not.toBe(u1);
    s.ngOnDestroy();
    expect(revoke).toHaveBeenCalledWith(u2);
  });

  it('la pochette affichée n’est jamais une URL révoquée (remplacement puis oubli)', async () => {
    let n = 0;
    const revoked = new Set<string>();
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:${++n}`);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u) => void revoked.add(u));
    @Component({ imports: [CoverComponent], template: `<app-cover [seed]="seed()" />` })
    class Host {
      readonly seed = input('x');
    }
    const s = setup();
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const src = () => fixture.nativeElement.querySelector('img')?.getAttribute('src') ?? null;
    await s.set('x', { picture: pic() });
    fixture.detectChanges();
    expect(src()).toBe('blob:1');
    await s.set('x', { picture: pic([3]) });
    fixture.detectChanges();
    expect(src()).toBe('blob:2');
    expect(revoked.has(src()!)).toBe(false);
    await s.forget('x');
    fixture.detectChanges();
    expect(src()).toBeNull();
  });

  it(`borne ${MAX_STORED_TAGS} : les plus anciennes sont évincées du stockage persistant`, async () => {
    let now = 1000;
    vi.spyOn(Date, 'now').mockImplementation(() => now++);
    const store = new MemoryTagStore();
    const s = setup(store);
    for (let i = 0; i < MAX_STORED_TAGS + 5; i++) await s.set(`t${i}`, { title: `T${i}` });
    expect(store.map.size).toBe(MAX_STORED_TAGS);
    expect(store.map.has('t0')).toBe(false);
    expect(store.map.has('t4')).toBe(false);
    expect(store.map.has('t5')).toBe(true);
    expect(store.map.has(`t${MAX_STORED_TAGS + 4}`)).toBe(true);
  });

  it('IndexedDB en erreur (get/put/index/delete rejetés, quota) : aucune exception, cache mémoire utilisable', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const quota = Object.assign(new Error('QuotaExceededError'), { name: 'QuotaExceededError' });
    const broken: TagStore = {
      get: () => Promise.reject(new Error('get')),
      put: () => Promise.reject(quota),
      delete: () => Promise.reject(new Error('delete')),
      index: () => Promise.reject(new Error('index')),
    };
    const s = setup(broken);
    await expect(s.set('a', { title: 'A' })).resolves.toBeUndefined();
    expect(s.tags('a')).toEqual({ title: 'A' });
    expect(warn).toHaveBeenCalled();
    expect(await s.ensure('b', mp3('B'))).toEqual({ title: 'B' });
    await expect(s.forget('a')).resolves.toBeUndefined();
  });

  it('IndexedDB indisponible (open lève de façon synchrone) : IdbTagStore rejette, réessaie, le service se replie sur le Blob', async () => {
    const open = vi.fn(() => {
      throw new Error('SecurityError');
    });
    vi.stubGlobal('indexedDB', { open });
    const idb = new IdbTagStore();
    await expect(idb.get('x')).rejects.toThrow('SecurityError');
    await expect(idb.get('x')).rejects.toThrow();
    expect(open).toHaveBeenCalledTimes(2);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const s = setup(idb);
    expect(await s.ensure('x', mp3('Repli'))).toEqual({ title: 'Repli' });
  });

  it('enregistrement persistant relu : pochette Blob restituée et URL créée', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:stocké');
    const store = new MemoryTagStore();
    const rec: StoredTags = { id: 'x', artist: 'A', picture: new Blob([new Uint8Array([1])], { type: 'image/png' }), savedAt: 1 };
    await store.put(rec);
    const s = setup(store);
    expect(await s.ensure('x')).toMatchObject({ artist: 'A' });
    expect(s.coverUrl('x')).toBe('blob:stocké');
    expect(s.tags('x')).not.toHaveProperty('savedAt');
  });

  it('non-régression : changement de compte (déconnexion) → tags/pochettes du compte précédent toujours servis par le cache', async () => {
    const currentUser = signal<{ id: string } | null>({ id: 'u1' });
    const s = setup(new MemoryTagStore(), [{ provide: AuthService, useValue: { currentUser } }]);
    await s.set('x', { title: 'Privé', picture: pic() });
    currentUser.set(null);
    TestBed.tick();
    currentUser.set({ id: 'u2' });
    TestBed.tick();
    expect(s.tags('x')).toBeUndefined();
  });
});

describe('F19 adverse — pochettes persistées dans la liste', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('non-régression : après rechargement, une pochette persistée (IndexedDB) n’est jamais affichée dans une liste tant que la piste n’est pas lue', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:persistée');
    const store = new MemoryTagStore();
    await store.put({ id: 'x', picture: new Blob([new Uint8Array([1])], { type: 'image/png' }), savedAt: 1 });
    TestBed.configureTestingModule({ providers: [{ provide: TAG_STORE, useValue: store }] });
    @Component({ imports: [CoverComponent], template: `<app-cover seed="x" [size]="48" />` })
    class Host {}
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    await flush(20);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('img')?.getAttribute('src')).toBe('blob:persistée');
  });
});

