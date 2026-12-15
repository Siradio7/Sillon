import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { EMPTY, Subject, config as rxConfig } from 'rxjs';
import { HttpEvent, HttpEventType, HttpResponse } from '@angular/common/http';
import { IMPORT_TAG_READER, ImportQueueService } from './import-queue.service';
import { MAX_FILE_SIZE, validateAudioFile } from './audio-file';
import { TrackService } from '../services/track.service';
import { AuthService } from '../services/auth.service';
import { Track } from '../models/track.model';
import { User } from '../models/user.model';

/* UX3 — tests adverses de la file d'imports (glisser-déposer). */

/** Fichier factice : la taille est simulée (pas d'allocation de 25 Mo). */
const file = (name: string, type = 'audio/mpeg', size = 10): File => {
  const f = new File([new Uint8Array(1)], name, { type });
  Object.defineProperty(f, 'size', { value: size });
  return f;
};
const track = (id: string): Track => ({ id, title: id, originalName: `${id}.mp3`, mimeType: 'audio/mpeg', size: 1, createdAt: '' });

describe('validateAudioFile (UX3, adverse)', () => {
  it('limite de taille : exactement 25 Mo accepté, 1 octet de plus refusé', () => {
    expect(validateAudioFile(file('a.mp3', 'audio/mpeg', MAX_FILE_SIZE))).toBeNull();
    expect(validateAudioFile(file('a.mp3', 'audio/mpeg', MAX_FILE_SIZE + 1))).toMatch(/trop volumineux/);
  });

  it('type MIME générique : repli sur l\'extension (casse ignorée)', () => {
    expect(validateAudioFile(file('CHANSON.MP3', ''))).toBeNull();
    expect(validateAudioFile(file('x.m4a', 'application/octet-stream'))).toBeNull();
    expect(validateAudioFile(file('x.flac', 'application/octet-stream'))).toMatch(/Format/);
    expect(validateAudioFile(file('sans-extension', ''))).toMatch(/Format/);
  });

  it('fichier non audio déguisé par le type MIME seul est accepté (contrôle délégué au backend)', () => {
    // Comportement documenté : MIME OU extension suffit.
    expect(validateAudioFile(file('photo.png', 'audio/mpeg'))).toBeNull();
  });
});

describe('ImportQueueService (UX3, adverse)', () => {
  let uploads: Subject<HttpEvent<Track>>[];
  let upload: ReturnType<typeof vi.fn>;
  const currentUser = signal<User | null>({ id: 'u1' } as User);

  beforeEach(() => {
    uploads = [];
    currentUser.set({ id: 'u1' } as User);
    upload = vi.fn(() => {
      const s = new Subject<HttpEvent<Track>>();
      uploads.push(s);
      return s.asObservable();
    });
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    TestBed.configureTestingModule({
      providers: [
        { provide: IMPORT_TAG_READER, useValue: () => null },
        { provide: TrackService, useValue: { upload } },
        { provide: AuthService, useValue: { currentUser } },
      ],
    });
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
  });

  const respond = (i: number, id: string) => {
    uploads[i].next(new HttpResponse({ body: track(id) }));
    uploads[i].complete();
  };

  it('mélange de fichiers : seuls les audio valides sont mis en file (dans l\'ordre), chaque refus nomme le fichier', () => {
    const q = TestBed.inject(ImportQueueService);
    const rejected = q.add([
      file('a.mp3'),
      file('photo.png', 'image/png'),
      file('gros.wav', 'audio/wav', MAX_FILE_SIZE + 1),
      file('b.ogg', 'audio/ogg'),
    ]);
    expect(rejected).toHaveLength(2);
    expect(rejected[0]).toMatch(/^photo\.png : .*Format/);
    expect(rejected[1]).toMatch(/^gros\.wav : .*trop volumineux/);
    expect(q.items().map((i) => i.name)).toEqual(['a.mp3', 'b.ogg']);
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it('uniquement des refus : aucune entrée, aucun envoi', () => {
    const q = TestBed.inject(ImportQueueService);
    expect(q.add([file('x.txt', 'text/plain'), file('y.pdf', 'application/pdf')])).toHaveLength(2);
    expect(q.items()).toEqual([]);
    expect(q.busy()).toBe(false);
    expect(upload).not.toHaveBeenCalled();
  });

  it('titre envoyé = nom sans extension ; nom réduit à l\'extension → nom complet', () => {
    const q = TestBed.inject(ImportQueueService);
    q.add([file('ma.chanson.mp3'), file('.mp3')]);
    expect(upload.mock.calls[0][1]).toBe('ma.chanson');
    respond(0, 'x');
    expect(upload.mock.calls[1][1]).toBe('.mp3');
  });

  it('dépôt pendant un import en cours : jamais deux envois simultanés, ordre FIFO', () => {
    const q = TestBed.inject(ImportQueueService);
    q.add([file('a.mp3')]);
    q.add([file('b.mp3')]);
    q.add([file('c.mp3')]);
    expect(upload).toHaveBeenCalledTimes(1);
    respond(0, 'a');
    expect(upload).toHaveBeenCalledTimes(2);
    expect(upload.mock.calls[1][0].name).toBe('b.mp3');
    respond(1, 'b');
    expect(upload.mock.calls[2][0].name).toBe('c.mp3');
    respond(2, 'c');
    expect(q.busy()).toBe(false);
    expect(q.items().every((i) => i.status === 'done')).toBe(true);
  });

  it("une erreur d'upload ne bloque pas la file ; message par défaut si l'erreur n'a pas de message", () => {
    const q = TestBed.inject(ImportQueueService);
    const done = vi.fn();
    q.onImported(done);
    q.add([file('a.mp3'), file('b.mp3'), file('c.mp3')]);
    uploads[0].error({ status: 0 });
    expect(q.items()[0]).toMatchObject({ status: 'error', error: 'Échec du téléversement' });
    uploads[1].error({ error: { message: 'Format refusé par le serveur' } });
    expect(q.items()[1]).toMatchObject({ status: 'error', error: 'Format refusé par le serveur' });
    respond(2, 'c');
    expect(q.items()[2].status).toBe('done');
    expect(done).toHaveBeenCalledTimes(1);
    expect(q.busy()).toBe(false);
  });

  it('progression sans total connu → 0 % (pas de NaN)', () => {
    const q = TestBed.inject(ImportQueueService);
    q.add([file('a.mp3')]);
    uploads[0].next({ type: HttpEventType.UploadProgress, loaded: 5 } as HttpEvent<Track>);
    expect(q.items()[0].progress).toBe(0);
  });

  it('clearFinished pendant un envoi garde les entrées en cours et en attente', () => {
    const q = TestBed.inject(ImportQueueService);
    q.add([file('a.mp3'), file('b.mp3'), file('c.mp3')]);
    uploads[0].error({});
    q.clearFinished();
    expect(q.items().map((i) => [i.name, i.status])).toEqual([
      ['b.mp3', 'uploading'],
      ['c.mp3', 'pending'],
    ]);
  });

  it("désabonnement d'un écouteur (composant détruit) : plus notifié", () => {
    const q = TestBed.inject(ImportQueueService);
    const l = vi.fn();
    const off = q.onImported(l);
    off();
    q.add([file('a.mp3')]);
    respond(0, 'a');
    expect(l).not.toHaveBeenCalled();
  });

  it("non-régression : un écouteur onImported qui lève une exception bloque définitivement la file (busy reste vrai)", async () => {
    // RxJS signale l'exception de l'observateur de façon asynchrone : on la capte pour ne pas polluer la suite.
    const previous = rxConfig.onUnhandledError;
    rxConfig.onUnhandledError = () => undefined;
    try {
      const q = TestBed.inject(ImportQueueService);
      q.onImported(() => {
        throw new Error('écouteur en panne');
      });
      q.add([file('a.mp3'), file('b.mp3')]);
      respond(0, 'a');
      // la file continue : « a » est terminé et « b » part aussitôt (busy redevient vrai pour b)
      expect(q.items()[0].status).toBe('done');
      expect(q.items()[1].status).toBe('uploading');
      expect(upload).toHaveBeenCalledTimes(2);
    } finally {
      // le signalement RxJS passe par un setTimeout : on le laisse s'exécuter avant de restaurer
      await new Promise((r) => setTimeout(r, 0));
      rxConfig.onUnhandledError = previous;
    }
  });

  it("non-régression : un envoi qui se termine sans réponse (complete sans HttpResponse, ou réponse sans corps) reste « En cours » et bloque la file", () => {
    upload.mockImplementationOnce(() => EMPTY);
    const q = TestBed.inject(ImportQueueService);
    q.add([file('a.mp3'), file('b.mp3')]);
    expect(q.items()[0].status).not.toBe('uploading');
    expect(upload).toHaveBeenCalledTimes(2);
  });

  it("non-régression : déconnexion pendant la file — les fichiers en attente ne sont pas abandonnés (envoyés sous la session suivante) et la liste reste visible au compte suivant", () => {
    const q = TestBed.inject(ImportQueueService);
    q.add([file('a.mp3'), file('b.mp3')]);
    // déconnexion (SessionService.logout → auth.currentUser = null), puis connexion d'un autre compte
    currentUser.set(null);
    TestBed.tick();
    currentUser.set({ id: 'u2' } as User);
    TestBed.tick();
    uploads[0].error({ status: 401 });
    expect(upload).toHaveBeenCalledTimes(1);
    expect(q.items().filter((i) => i.status === 'pending')).toEqual([]);
  });
});
