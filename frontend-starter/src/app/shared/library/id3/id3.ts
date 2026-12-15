/** Image intégrée (APIC / PIC). */
export interface Id3Picture {
  mime: string;
  data: Uint8Array;
  /** Type ID3 (3 = couverture avant). */
  type: number;
}

/** Tags extraits d'un fichier MP3. */
export interface Id3Tags {
  title?: string;
  artist?: string;
  album?: string;
  year?: string;
  picture?: Id3Picture;
}

/** Taille totale (en-tête compris, pied éventuel) du bloc ID3v2 en tête, ou 0 s'il n'y en a pas. */
export function id3v2Size(head: Uint8Array): number {
  if (head.length < 10 || head[0] !== 0x49 || head[1] !== 0x44 || head[2] !== 0x33) return 0;
  if (head[3] === 0xff || head[4] === 0xff) return 0;
  const size = syncsafe(head, 6);
  if (size < 0) return 0;
  return 10 + size + (head[3] === 4 && head[5] & 0x10 ? 10 : 0);
}

function syncsafe(b: Uint8Array, o: number): number {
  if (o + 4 > b.length) return -1;
  if ((b[o] | b[o + 1] | b[o + 2] | b[o + 3]) & 0x80) return -1;
  return (b[o] << 21) | (b[o + 1] << 14) | (b[o + 2] << 7) | b[o + 3];
}

/** Retire l'unsynchronisation (0xFF 0x00 → 0xFF). */
function deunsync(b: Uint8Array): Uint8Array {
  const out = new Uint8Array(b.length);
  let j = 0;
  for (let i = 0; i < b.length; i++) {
    out[j++] = b[i];
    if (b[i] === 0xff && b[i + 1] === 0x00) i++;
  }
  return out.subarray(0, j);
}

function latin1(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return s;
}

function decode(b: Uint8Array, enc: number): string {
  try {
    switch (enc) {
      case 0:
        return latin1(b);
      case 1: {
        if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
        if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
        return new TextDecoder('utf-16le').decode(b);
      }
      case 2:
        return new TextDecoder('utf-16be').decode(b);
      case 3:
        return new TextDecoder('utf-8').decode(b);
      default:
        return '';
    }
  } catch {
    return '';
  }
}

/** Texte d'une frame T*** : valeurs multiples (séparées par \0) jointes par « / ». */
function textFrame(b: Uint8Array): string | undefined {
  if (b.length < 1) return undefined;
  const enc = b[0];
  let body = b.subarray(1);
  // UTF-16 : chaque valeur peut porter son propre BOM.
  if (enc === 1) {
    const parts: string[] = [];
    let start = 0;
    for (let i = 0; i + 1 < body.length; i += 2) {
      if (body[i] === 0 && body[i + 1] === 0) {
        parts.push(decode(body.subarray(start, i), 1));
        start = i + 2;
      }
    }
    parts.push(decode(body.subarray(start, body.length - ((body.length - start) % 2)), 1));
    return clean(parts.join('\0'));
  }
  if (enc === 2) body = body.subarray(0, body.length - (body.length % 2));
  return clean(decode(body, enc));
}

function clean(s: string): string | undefined {
  const v = s
    .replace(/﻿/g, '')
    // Caractères de contrôle (\t, \n, BEL…) remplacés par une espace ; \0 reste le séparateur de valeurs.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0001-\u001f\u007f-\u009f]/g, ' ')
    .split('\0')
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('/');
  return v || undefined;
}

/** Fin d'une chaîne terminée par \0 (ou \0\0 en UTF-16) à partir de `o` ; renvoie l'index après le terminateur. */
function skipString(b: Uint8Array, o: number, enc: number): number {
  const wide = enc === 1 || enc === 2;
  for (let i = o; i < b.length; i += wide ? 1 : 1) {
    if (wide) {
      if ((i - o) % 2 === 0 && b[i] === 0 && b[i + 1] === 0 && i + 1 < b.length) return i + 2;
    } else if (b[i] === 0) return i + 1;
  }
  return -1;
}

function pictureFrame(b: Uint8Array, v22: boolean): Id3Picture | undefined {
  if (b.length < 4) return undefined;
  const enc = b[0];
  let o = 1;
  let mime: string;
  if (v22) {
    const fmt = latin1(b.subarray(1, 4)).toUpperCase();
    mime = fmt === 'PNG' ? 'image/png' : fmt === 'JPG' ? 'image/jpeg' : fmt === '-->' ? '-->' : 'image/' + fmt.toLowerCase();
    o = 4;
  } else {
    const end = skipString(b, 1, 0);
    if (end < 0) return undefined;
    mime = latin1(b.subarray(1, end - 1)).trim().toLowerCase();
    o = end;
  }
  if (mime === '-->') return undefined;
  if (o >= b.length) return undefined;
  const type = b[o++];
  const after = skipString(b, o, enc);
  if (after < 0 || after >= b.length) return undefined;
  const data = b.slice(after);
  if (!mime || mime === 'image/') mime = sniffMime(data);
  else if (!mime.includes('/')) mime = 'image/' + (mime === 'jpg' ? 'jpeg' : mime);
  return { mime, data, type };
}

function sniffMime(d: Uint8Array): string {
  if (d[0] === 0x89 && d[1] === 0x50) return 'image/png';
  return 'image/jpeg';
}

const IDS: Record<string, keyof Omit<Id3Tags, 'picture'>> = {
  TT2: 'title',
  TP1: 'artist',
  TAL: 'album',
  TYE: 'year',
  TIT2: 'title',
  TPE1: 'artist',
  TALB: 'album',
  TYER: 'year',
  TDRC: 'year',
};

function parseV2(all: Uint8Array): Id3Tags | null {
  if (id3v2Size(all) === 0) return null;
  const major = all[3];
  if (major < 2 || major > 4) return null;
  const flags = all[5];
  const size = syncsafe(all, 6);
  let tag = all.subarray(10, Math.min(all.length, 10 + size));
  // v2.2/2.3 : unsynchronisation globale appliquée avant la lecture des frames.
  if (flags & 0x80 && major < 4) tag = deunsync(tag);
  let o = 0;
  if (flags & 0x40 && major >= 3) {
    if (major === 3) {
      if (tag.length < 4) return {};
      o = 4 + ((tag[0] << 24) | (tag[1] << 16) | (tag[2] << 8) | tag[3]) >>> 0;
    } else {
      const s = syncsafe(tag, 0);
      if (s < 0) return {};
      o = s;
    }
  }
  const v22 = major === 2;
  const headLen = v22 ? 6 : 10;
  const idLen = v22 ? 3 : 4;
  const out: Id3Tags = {};
  let firstPic: Id3Picture | undefined;
  let frontPic: Id3Picture | undefined;
  while (o + headLen <= tag.length) {
    if (tag[o] === 0) break; // remplissage
    const id = latin1(tag.subarray(o, o + idLen));
    if (!/^[A-Z0-9]+$/.test(id)) break;
    let fsize: number;
    if (v22) fsize = (tag[o + 3] << 16) | (tag[o + 4] << 8) | tag[o + 5];
    else if (major === 4) fsize = syncsafe(tag, o + 4);
    else fsize = ((tag[o + 4] << 24) | (tag[o + 5] << 16) | (tag[o + 6] << 8) | tag[o + 7]) >>> 0;
    const fflags = v22 ? 0 : (tag[o + 8] << 8) | tag[o + 9];
    o += headLen;
    if (fsize === 0) continue; // frame vide (ex. TCON vide) : ignorée, la lecture continue
    if (fsize < 0 || o + fsize > tag.length) break;
    let body = tag.subarray(o, o + fsize);
    o += fsize;
    if (major === 3 && fflags & 0x00c0) continue; // compression/chiffrement non gérés
    if (major === 4) {
      if (fflags & 0x000c) continue; // compression/chiffrement
      if (fflags & 0x0040) body = body.subarray(1); // identité de groupe
      if (fflags & 0x0001) body = body.subarray(4); // indicateur de longueur des données
      if (fflags & 0x0002 || flags & 0x80) body = deunsync(body);
    }
    const key = IDS[id];
    if (key) {
      if (out[key] === undefined) {
        const v = textFrame(body);
        if (v) out[key] = key === 'year' ? v.slice(0, 4) : v;
      }
    } else if (id === 'APIC' || id === 'PIC') {
      const pic = pictureFrame(body, v22);
      if (pic && pic.data.length) {
        firstPic ??= pic;
        if (pic.type === 3) frontPic ??= pic;
      }
    }
  }
  const picture = frontPic ?? firstPic;
  if (picture) out.picture = picture;
  return out;
}

/** Lit un tag ID3v1 (128 derniers octets « TAG »). */
export function parseId3v1(tail: Uint8Array): Id3Tags | null {
  if (tail.length < 128) return null;
  const t = tail.subarray(tail.length - 128);
  if (t[0] !== 0x54 || t[1] !== 0x41 || t[2] !== 0x47) return null;
  // Champ ID3v1 : terminé au premier \0 (les octets suivants sont des restes d'une ancienne valeur).
  const field = (a: number, n: number) => clean(latin1(t.subarray(a, a + n)).split('\0')[0]);
  const out: Id3Tags = {};
  const title = field(3, 30);
  const artist = field(33, 30);
  const album = field(63, 30);
  const year = field(93, 4);
  if (title) out.title = title;
  if (artist) out.artist = artist;
  if (album) out.album = album;
  if (year) out.year = year;
  return out;
}

function hasAny(t: Id3Tags | null): t is Id3Tags {
  return !!t && !!(t.title || t.artist || t.album || t.year || t.picture);
}

/**
 * Analyse un fichier (ou son début) : ID3v2.2/2.3/2.4, avec repli ID3v1 si le tampon contient la fin du fichier.
 * Ne lance jamais ; renvoie null en l'absence de tags exploitables.
 */
export function parseId3(buffer: ArrayBuffer, tail?: ArrayBuffer): Id3Tags | null {
  try {
    const bytes = new Uint8Array(buffer);
    const v2 = parseV2(bytes);
    const v1 = parseId3v1(tail ? new Uint8Array(tail) : bytes);
    if (!hasAny(v2) && !hasAny(v1)) return null;
    return { ...(v1 ?? {}), ...stripUndefined(v2 ?? {}) };
  } catch {
    return null;
  }
}

function stripUndefined(t: Id3Tags): Id3Tags {
  return Object.fromEntries(Object.entries(t).filter(([, v]) => v !== undefined)) as Id3Tags;
}

/** Lit les tags d'un Blob en ne chargeant que le bloc ID3v2 et les 128 derniers octets. */
export async function readId3(blob: Blob): Promise<Id3Tags | null> {
  try {
    const head = new Uint8Array(await blob.slice(0, 10).arrayBuffer());
    const size = id3v2Size(head);
    const start = size ? await blob.slice(0, Math.min(size, 16 * 1024 * 1024)).arrayBuffer() : new ArrayBuffer(0);
    const tail = blob.size >= 128 ? await blob.slice(blob.size - 128).arrayBuffer() : undefined;
    return parseId3(start, tail);
  } catch {
    return null;
  }
}

/** Titre proposé à l'import : « Artiste – Titre », ou Titre seul. */
export function suggestedTitle(tags: Id3Tags | null): string | null {
  if (!tags?.title) return null;
  return tags.artist ? `${tags.artist} – ${tags.title}` : tags.title;
}
