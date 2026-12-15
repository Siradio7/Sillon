import { Injectable, OnDestroy, effect, inject, signal, untracked } from '@angular/core';
import { AuthService } from '../../services/auth.service';
import { Id3Tags, readId3 } from './id3';
import { StoredTags, TAG_STORE } from './tag-store';

/** Tags d'une piste exposés à l'interface. */
export interface TrackTags {
  title?: string;
  artist?: string;
  album?: string;
  year?: string;
  /** Pochette (Blob), si présente. */
  picture?: Blob;
}

/** Nombre maximal de pistes conservées en cache persistant. */
export const MAX_STORED_TAGS = 500;

/**
 * Tags ID3 par id de piste : cache mémoire (signal), persistance IndexedDB (pochette en Blob),
 * URL d'objet des pochettes créées à la demande et révoquées à l'éviction / destruction.
 */
@Injectable({ providedIn: 'root' })
export class TrackTagsService implements OnDestroy {
  private readonly store = inject(TAG_STORE);
  /** id → tags (null : lu, sans tags). */
  private readonly _tags = signal<ReadonlyMap<string, TrackTags | null>>(new Map());
  private readonly urls = new Map<string, string>();
  private readonly loading = new Map<string, Promise<TrackTags | null>>();
  /** Pistes absentes d'IndexedDB (évite de relire le store pour chaque pochette affichée). */
  private readonly notStored = new Set<string>();
  /** Génération par piste : `forget` l'incrémente, un `ensure` en cours ne réécrit alors rien. */
  private readonly gens = new Map<string, number>();
  /** Génération du compte : un changement d'utilisateur invalide tout ce qui est en cours. */
  private accountGen = 0;
  private readonly auth = inject(AuthService, { optional: true });
  /** Compte courant : préfixe des clés IndexedDB (les tags d'un compte ne sont pas servis à un autre). */
  private userId: string | null = this.auth?.currentUser()?.id ?? null;

  constructor() {
    if (this.auth) {
      effect(() => {
        const id = this.auth?.currentUser()?.id ?? null;
        untracked(() => {
          if (id !== this.userId) {
            this.userId = id;
            this.reset();
          }
        });
      });
    }
  }

  /** Tags connus d'une piste (undefined : inconnus ; null : aucun tag). Réactif. */
  tags(id: string): TrackTags | null | undefined {
    return this._tags().get(id);
  }

  /** URL d'objet de la pochette (créée à la demande, réutilisée), ou null. Réactif. */
  coverUrl(id: string): string | null {
    const pic = this._tags().get(id)?.picture;
    if (!pic) return null;
    let url = this.urls.get(id);
    if (!url) {
      url = URL.createObjectURL(pic);
      this.urls.set(id, url);
    }
    return url;
  }

  /** Associe des tags déjà lus (import) à une piste et les persiste. */
  async set(id: string, tags: Id3Tags | null): Promise<void> {
    const value = toTrackTags(tags);
    this.notStored.delete(id);
    this.put(id, value);
    if (value) await this.persist(id, value);
  }

  /**
   * Garantit le chargement des tags d'une piste : cache mémoire, puis IndexedDB,
   * puis lecture du Blob fourni (seulement l'en-tête ID3 et les 128 derniers octets).
   */
  ensure(id: string, blob?: Blob | null): Promise<TrackTags | null> {
    const known = untracked(() => this._tags().get(id));
    if (known !== undefined) return Promise.resolve(known);
    if (!blob && this.notStored.has(id)) return Promise.resolve(null);
    const pending = this.loading.get(id);
    if (pending) return pending;
    const gen = this.gens.get(id) ?? 0;
    const account = this.accountGen;
    const stale = () => (this.gens.get(id) ?? 0) !== gen || this.accountGen !== account;
    const ref: { p?: Promise<TrackTags | null> } = {};
    const p = (ref.p = (async () => {
      try {
        const stored = this.notStored.has(id) ? undefined : await this.store.get(this.key(id)).catch(() => undefined);
        if (stale()) return null;
        if (stored && isStoredTags(stored)) {
          const { id: _i, savedAt: _s, ...rest } = stored;
          this.put(id, rest);
          return rest;
        }
        this.notStored.add(id);
        if (!blob) return null;
        const value = toTrackTags(await readId3(blob));
        if (stale()) return null;
        this.put(id, value);
        if (value) await this.persist(id, value);
        return value;
      } finally {
        if (this.loading.get(id) === ref.p) this.loading.delete(id);
      }
    })());
    this.loading.set(id, p);
    return p;
  }

  /** Oublie une piste (supprimée) et révoque son URL. */
  async forget(id: string): Promise<void> {
    this.gens.set(id, (this.gens.get(id) ?? 0) + 1);
    this.loading.delete(id);
    this.notStored.delete(id);
    this.revoke(id);
    this._tags.update((m) => {
      const n = new Map(m);
      n.delete(id);
      return n;
    });
    await this.store.delete(this.key(id)).catch(() => undefined);
  }

  /** Efface tous les tags mémorisés sur cet appareil (« Effacer les données locales »). */
  async clear(): Promise<void> {
    this.reset();
    try {
      for (const r of await this.store.index()) await this.store.delete(r.id);
    } catch {
      // Stockage indisponible : rien à effacer.
    }
  }

  ngOnDestroy(): void {
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    this.urls.clear();
  }

  /** Vide le cache mémoire (changement de compte) et invalide les lectures en cours. */
  private reset(): void {
    this.accountGen++;
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    this.urls.clear();
    this.loading.clear();
    this.notStored.clear();
    this._tags.set(new Map());
  }

  /** Clé IndexedDB : préfixée par le compte connecté. */
  private key(id: string): string {
    return this.userId ? `${this.userId}:${id}` : id;
  }

  private put(id: string, value: TrackTags | null): void {
    this.revoke(id);
    this._tags.update((m) => new Map(m).set(id, value));
  }

  private revoke(id: string): void {
    const url = this.urls.get(id);
    if (url) URL.revokeObjectURL(url);
    this.urls.delete(id);
  }

  private async persist(id: string, value: TrackTags): Promise<void> {
    try {
      const record: StoredTags = { id: this.key(id), ...value, savedAt: Date.now() };
      await this.store.put(record);
      const index = await this.store.index();
      if (index.length > MAX_STORED_TAGS) {
        index.sort((a, b) => a.savedAt - b.savedAt);
        for (const old of index.slice(0, index.length - MAX_STORED_TAGS)) await this.store.delete(old.id);
      }
    } catch (e) {
      console.warn('[TrackTags] Persistance impossible', e);
    }
  }
}

function isStoredTags(v: unknown): v is StoredTags {
  if (!v || typeof v !== 'object') return false;
  const pic = (v as { picture?: unknown }).picture;
  return pic === undefined || pic instanceof Blob;
}

function toTrackTags(tags: Id3Tags | null): TrackTags | null {
  if (!tags) return null;
  const out: TrackTags = {};
  if (tags.title) out.title = tags.title;
  if (tags.artist) out.artist = tags.artist;
  if (tags.album) out.album = tags.album;
  if (tags.year) out.year = tags.year;
  if (tags.picture) {
    const d = tags.picture.data;
    out.picture = new Blob([d.slice().buffer as ArrayBuffer], { type: tags.picture.mime });
  }
  return Object.keys(out).length ? out : null;
}
