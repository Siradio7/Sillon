import { InjectionToken } from '@angular/core';

/** Enregistrement persistant des tags d'une piste (pochette stockée en Blob). */
export interface StoredTags {
  id: string;
  title?: string;
  artist?: string;
  album?: string;
  year?: string;
  picture?: Blob;
  savedAt: number;
}

/** Stockage des tags par id de piste. */
export interface TagStore {
  get(id: string): Promise<StoredTags | undefined>;
  put(value: StoredTags): Promise<void>;
  delete(id: string): Promise<void>;
  /** Ids et dates d'enregistrement (pour l'éviction). */
  index(): Promise<{ id: string; savedAt: number }[]>;
}

/** Stockage en mémoire (repli sans IndexedDB, et tests). */
export class MemoryTagStore implements TagStore {
  readonly map = new Map<string, StoredTags>();
  async get(id: string) {
    return this.map.get(id);
  }
  async put(v: StoredTags) {
    this.map.set(v.id, v);
  }
  async delete(id: string) {
    this.map.delete(id);
  }
  async index() {
    return [...this.map.values()].map(({ id, savedAt }) => ({ id, savedAt }));
  }
}

/** IndexedDB, base dédiée « sillon-tags » (n'affecte pas la base « sillon » existante). */
export class IdbTagStore implements TagStore {
  private db: Promise<IDBDatabase> | null = null;

  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('sillon-tags', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('tags', { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('Base des tags bloquée'));
    });
    this.db.catch(() => (this.db = null));
    return this.db;
  }

  private async run<R>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest): Promise<R> {
    const db = await this.open();
    return new Promise<R>((resolve, reject) => {
      const tx = db.transaction('tags', mode);
      const req = op(tx.objectStore('tags'));
      tx.oncomplete = () => resolve(req.result as R);
      tx.onerror = tx.onabort = () => reject(tx.error ?? req.error);
    });
  }

  get(id: string) {
    return this.run<StoredTags | undefined>('readonly', (s) => s.get(id));
  }
  async put(v: StoredTags) {
    await this.run('readwrite', (s) => s.put(v));
  }
  async delete(id: string) {
    await this.run('readwrite', (s) => s.delete(id));
  }
  async index() {
    const all = await this.run<StoredTags[]>('readonly', (s) => s.getAll());
    return all.map(({ id, savedAt }) => ({ id, savedAt }));
  }
}

export const TAG_STORE = new InjectionToken<TagStore>('TAG_STORE', {
  providedIn: 'root',
  factory: () => (typeof indexedDB !== 'undefined' && indexedDB ? new IdbTagStore() : new MemoryTagStore()),
});
