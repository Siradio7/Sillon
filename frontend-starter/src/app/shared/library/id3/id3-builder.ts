/** Outils de test : construction manuelle d'en-têtes ID3. */
export const latin = (s: string) => Uint8Array.from([...s].map((c) => c.charCodeAt(0) & 0xff));
export const utf8 = (s: string) => new TextEncoder().encode(s);
export function utf16le(s: string, bom = true): Uint8Array {
  const out: number[] = bom ? [0xff, 0xfe] : [];
  for (const c of s) {
    const v = c.charCodeAt(0);
    out.push(v & 0xff, v >> 8);
  }
  return Uint8Array.from(out);
}
export function utf16be(s: string): Uint8Array {
  const out: number[] = [];
  for (const c of s) {
    const v = c.charCodeAt(0);
    out.push(v >> 8, v & 0xff);
  }
  return Uint8Array.from(out);
}
export const cat = (...parts: (Uint8Array | number[])[]) => {
  const all = parts.map((p) => (p instanceof Uint8Array ? p : Uint8Array.from(p)));
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of all) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
export const ss = (n: number) => [(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f];
const be32 = (n: number) => [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];

/** Frame ID3 (v2.2 : id 3 car., v2.3 : taille 32 bits, v2.4 : syncsafe). */
export function frame(version: 2 | 3 | 4, id: string, body: Uint8Array, flags = 0): Uint8Array {
  if (version === 2) {
    const n = body.length;
    return cat(latin(id), [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff], body);
  }
  return cat(latin(id), version === 4 ? ss(body.length) : be32(body.length), [flags >> 8, flags & 0xff], body);
}
export const text = (enc: number, value: Uint8Array) => cat([enc], value);

export function tag(version: 2 | 3 | 4, frames: Uint8Array, flags = 0, padding = 0): Uint8Array {
  const body = cat(frames, new Uint8Array(padding));
  return cat(latin('ID3'), [version, 0, flags], ss(body.length), body);
}

export function apic(type: number, mime: string, data: number[], desc = ''): Uint8Array {
  return cat([0], latin(mime), [0, type], latin(desc), [0], data);
}

export function v1(title: string, artist: string, album: string, year: string): Uint8Array {
  const f = (s: string, n: number) => {
    const b = new Uint8Array(n);
    b.set(latin(s).subarray(0, n));
    return b;
  };
  return cat(latin('TAG'), f(title, 30), f(artist, 30), f(album, 30), f(year, 4), new Uint8Array(31));
}

export const buf = (b: Uint8Array) => b.slice().buffer as ArrayBuffer;
