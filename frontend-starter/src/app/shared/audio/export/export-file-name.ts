/** Nom de fichier assaini : `<titre> (Sillon).wav` (caractères interdits retirés, longueur bornée). */
export function exportFileName(title: string | null | undefined): string {
  const clean = (title ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ')
    .replace(/[\u0080-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+/, '');
  // Bornage par points de code (pas d'emoji coupé en deux), sans point en tête (fichier caché) ni espace en fin.
  const bounded = Array.from(clean).slice(0, 120).join('').replace(/^[.\s]+/, '').trimEnd();
  return `${bounded || 'Morceau'} (Sillon).wav`;
}

/** Déclenche le téléchargement d'un Blob puis révoque l'ObjectURL. */
export function downloadBlob(blob: Blob, fileName: string, doc: Document): void {
  const url = URL.createObjectURL(blob);
  const a = doc.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  a.style.display = 'none';
  doc.body.appendChild(a);
  try {
    a.click();
  } finally {
    a.remove();
    // Délai laissé au navigateur pour démarrer le téléchargement avant la révocation.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
