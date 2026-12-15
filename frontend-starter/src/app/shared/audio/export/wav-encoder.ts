/** Données audio à encoder : un Float32Array par canal (même longueur) et la fréquence d'échantillonnage. */
export interface PcmData {
  sampleRate: number;
  channels: readonly Float32Array[];
}

/** Taille de l'en-tête WAV canonique (RIFF + fmt + data). */
export const WAV_HEADER_BYTES = 44;

/** Convertit un échantillon flottant en entier 16 bits : borné à [-1, 1], NaN → 0, arrondi au plus proche. */
export function floatToInt16(sample: number): number {
  if (Number.isNaN(sample)) {
    return 0;
  }
  const s = Math.max(-1, Math.min(1, sample));
  return s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
}

/** Extrait les canaux d'un AudioBuffer (ou équivalent). */
export function pcmFromAudioBuffer(buffer: {
  numberOfChannels: number;
  sampleRate: number;
  getChannelData(c: number): Float32Array;
}): PcmData {
  const channels: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    channels.push(buffer.getChannelData(c));
  }
  return { sampleRate: buffer.sampleRate, channels };
}

/** Encode en WAV PCM 16 bits entrelacé, little-endian ; renvoie les octets du fichier. */
export function encodeWavBytes(data: PcmData): ArrayBuffer {
  const numChannels = data.channels.length;
  if (numChannels < 1) {
    throw new RangeError('Au moins un canal est requis.');
  }
  if (numChannels > 0xffff) {
    throw new RangeError('Trop de canaux pour un fichier WAV.');
  }
  if (!Number.isInteger(data.sampleRate) || data.sampleRate <= 0 || data.sampleRate * numChannels * 2 > 0xffffffff) {
    throw new RangeError("Fréquence d'échantillonnage invalide.");
  }
  const frames = data.channels[0].length;
  if (data.channels.some((ch) => ch.length !== frames)) {
    throw new RangeError('Tous les canaux doivent avoir la même longueur.');
  }
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataBytes = frames * blockAlign;
  if (36 + dataBytes > 0xffffffff) {
    throw new RangeError('Fichier WAV trop volumineux (plus de 4 Go).');
  }
  const buffer = new ArrayBuffer(WAV_HEADER_BYTES + dataBytes);
  const view = new DataView(buffer);
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true); // taille du bloc fmt
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, data.sampleRate, true);
  view.setUint32(28, data.sampleRate * blockAlign, true); // octets par seconde
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // bits par échantillon
  ascii(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = WAV_HEADER_BYTES;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < numChannels; c++) {
      view.setInt16(offset, floatToInt16(data.channels[c][i]), true);
      offset += bytesPerSample;
    }
  }
  return buffer;
}

/** Encode en WAV PCM 16 bits et renvoie un Blob `audio/wav`. */
export function encodeWav(data: PcmData): Blob {
  return new Blob([encodeWavBytes(data)], { type: 'audio/wav' });
}

/** Normalise en place si la crête dépasse 0 dBFS ; renvoie le gain appliqué (1 si inchangé). */
export function normalizePeak(channels: readonly Float32Array[], target = 0.989): number {
  let peak = 0;
  for (const ch of channels) {
    for (let i = 0; i < ch.length; i++) {
      const a = Math.abs(ch[i]);
      // Valeurs non finies ignorées : l'encodeur les borne déjà (NaN → 0, ±Infinity → ±1).
      if (Number.isFinite(a) && a > peak) peak = a;
    }
  }
  if (peak <= 1) {
    return 1;
  }
  const gain = target / peak;
  for (const ch of channels) {
    for (let i = 0; i < ch.length; i++) {
      if (Number.isFinite(ch[i])) ch[i] *= gain;
    }
  }
  return gain;
}
