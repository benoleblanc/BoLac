import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { isNativePlatform } from '@/lib/platform';

const EXPORT_DIR = 'export';
/** Taille des morceaux écrits un à un : une sauvegarde avec photos est trop lourde pour un seul envoi au natif. */
const CHUNK_BYTES = 1024 * 1024;

/**
 * Remet un fichier à l'utilisateur. Sur le web : téléchargement via un lien
 * `<a>` temporaire. Dans l'appli Android, la WebView ignore ces liens : le
 * fichier est écrit dans le cache puis proposé à la fenêtre de partage
 * (OneDrive, courriel...).
 */
export async function downloadBlob(blob: Blob, filename: string): Promise<void> {
  if (isNativePlatform()) {
    await shareBlob(blob, filename);
    return;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function shareBlob(blob: Blob, filename: string): Promise<void> {
  const directory = Directory.Cache;
  const path = `${EXPORT_DIR}/${filename}`;
  // Vide les exports précédents, pour ne pas accumuler de gros fichiers dans le cache.
  await Filesystem.rmdir({ path: EXPORT_DIR, directory, recursive: true }).catch(() => undefined);
  await Filesystem.writeFile({ path, directory, recursive: true, data: await toBase64(blob.slice(0, CHUNK_BYTES)) });
  for (let start = CHUNK_BYTES; start < blob.size; start += CHUNK_BYTES) {
    await Filesystem.appendFile({ path, directory, data: await toBase64(blob.slice(start, start + CHUNK_BYTES)) });
  }
  const { uri } = await Filesystem.getUri({ path, directory });
  try {
    await Share.share({ title: filename, files: [uri] });
  } catch (err) {
    // Fermer la fenêtre de partage sans rien choisir n'est pas une erreur.
    if (!/cancel/i.test(String(err))) throw err;
  }
}
