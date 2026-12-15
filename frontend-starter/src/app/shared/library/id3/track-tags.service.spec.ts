import { describe, it, expect, afterEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { TrackTagsService, MAX_STORED_TAGS } from './track-tags.service';
import { MemoryTagStore, TAG_STORE } from './tag-store';
import { apic, buf, cat, frame, latin, tag, text } from './id3-builder';

const pictureTags = {
  title: 'T',
  artist: 'A',
  picture: { mime: 'image/png', data: Uint8Array.from([1, 2]), type: 3 },
};

describe('TrackTagsService', () => {
  let store: MemoryTagStore;
  const setup = () => {
    store = new MemoryTagStore();
    TestBed.configureTestingModule({ providers: [{ provide: TAG_STORE, useValue: store }] });
    return TestBed.inject(TrackTagsService);
  };
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('set : cache mémoire et persistance (pochette en Blob)', async () => {
    const s = setup();
    expect(s.tags('x')).toBeUndefined();
    await s.set('x', pictureTags);
    expect(s.tags('x')?.artist).toBe('A');
    const stored = await store.get('x');
    expect(stored?.picture).toBeInstanceOf(Blob);
    expect(stored?.picture?.type).toBe('image/png');
  });

  it('coverUrl : URL créée à la demande, réutilisée, révoquée à l’oubli et à la destruction', async () => {
    let n = 0;
    const create = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:${++n}`);
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const s = setup();
    await s.set('x', pictureTags);
    await s.set('y', pictureTags);
    expect(create).not.toHaveBeenCalled();
    expect(s.coverUrl('x')).toBe('blob:1');
    expect(s.coverUrl('x')).toBe('blob:1');
    expect(create).toHaveBeenCalledTimes(1);
    expect(s.coverUrl('nope')).toBeNull();
    await s.forget('x');
    expect(revoke).toHaveBeenCalledWith('blob:1');
    expect(s.tags('x')).toBeUndefined();
    expect(await store.get('x')).toBeUndefined();
    s.coverUrl('y');
    // Remplacement des tags : ancienne URL révoquée.
    await s.set('y', { title: 'sans image' });
    expect(revoke).toHaveBeenCalledWith('blob:2');
    expect(s.coverUrl('y')).toBeNull();
    await s.set('y', pictureTags);
    s.coverUrl('y');
    TestBed.resetTestingModule();
    expect(revoke).toHaveBeenCalledWith('blob:3');
  });

  it('ensure : relit depuis IndexedDB, sinon depuis le Blob (une seule lecture concurrente)', async () => {
    const s = setup();
    await store.put({ id: 'p', artist: 'Persisté', savedAt: 1 });
    expect((await s.ensure('p'))?.artist).toBe('Persisté');
    const blob = new Blob([buf(tag(3, frame(3, 'TPE1', text(0, latin('Lu')))))]);
    const [a, b] = await Promise.all([s.ensure('q', blob), s.ensure('q', blob)]);
    expect(a?.artist).toBe('Lu');
    expect(b).toBe(a);
    expect((await store.get('q'))?.artist).toBe('Lu');
    expect(await s.ensure('vide', new Blob([new Uint8Array(10)]))).toBeNull();
    expect(s.tags('vide')).toBeNull();
    // Avec image
    const withPic = new Blob([buf(tag(3, cat(frame(3, 'APIC', apic(3, 'image/jpeg', [9])))))]);
    expect((await s.ensure('r', withPic))?.picture?.type).toBe('image/jpeg');
  });

  it('borne le cache persistant (éviction des plus anciens)', async () => {
    const s = setup();
    for (let i = 0; i < MAX_STORED_TAGS; i++) await store.put({ id: `old${i}`, title: 't', savedAt: i });
    await s.set('neuf', { title: 'N' });
    expect(store.map.size).toBe(MAX_STORED_TAGS);
    expect(store.map.has('old0')).toBe(false);
    expect(store.map.has('neuf')).toBe(true);
  });
});
