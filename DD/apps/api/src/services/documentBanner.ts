import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export const DOCUMENT_BANNER_UPLOAD_DIR = path.resolve(__dirname, '../../../uploads/document-banners');
export const MAX_DOCUMENT_BANNER_SIZE = 50 * 1024 * 1024;

const bannerFilenamePattern = /^document-banner_[a-f0-9]{32}\.(?:png|jpg)$/;

export function validateDocumentBanner(
  buffer: Buffer,
  mimeType: string,
): { valid: true; extension: '.png' | '.jpg' } | { valid: false; error: string } {
  if (mimeType === 'image/png' && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    return { valid: true, extension: '.png' };
  }
  if (mimeType === 'image/jpeg' && buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { valid: true, extension: '.jpg' };
  }
  return { valid: false, error: 'Upload a valid PNG or JPEG image.' };
}

export async function saveDocumentBanner(buffer: Buffer, extension: '.png' | '.jpg'): Promise<string> {
  await fs.promises.mkdir(DOCUMENT_BANNER_UPLOAD_DIR, { recursive: true });
  const filename = `document-banner_${crypto.randomBytes(16).toString('hex')}${extension}`;
  await fs.promises.writeFile(path.join(DOCUMENT_BANNER_UPLOAD_DIR, filename), buffer, { flag: 'wx' });
  return filename;
}

export function documentBannerFilename(settings: unknown): string | null {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return null;
  const filename = (settings as Record<string, unknown>).documentBanner;
  if (filename == null) return null;
  if (typeof filename !== 'string' || !bannerFilenamePattern.test(filename)) {
    throw new Error('The saved document banner filename is invalid.');
  }
  return filename;
}

export function readDocumentBanner(settings: unknown): Buffer | null {
  const filename = documentBannerFilename(settings);
  return filename ? fs.readFileSync(path.join(DOCUMENT_BANNER_UPLOAD_DIR, filename)) : null;
}

export function documentBannerMimeType(filename: string): 'image/png' | 'image/jpeg' {
  if (!bannerFilenamePattern.test(filename)) throw new Error('The saved document banner filename is invalid.');
  return filename.endsWith('.png') ? 'image/png' : 'image/jpeg';
}

export async function removeDocumentBanner(filename: string): Promise<void> {
  if (!bannerFilenamePattern.test(filename)) throw new Error('The saved document banner filename is invalid.');
  try {
    await fs.promises.unlink(path.join(DOCUMENT_BANNER_UPLOAD_DIR, filename));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}
