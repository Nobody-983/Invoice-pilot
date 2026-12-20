import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { AppError } from '../middleware/errorHandler.js';

export const MAX_FILE_BYTES = 8 * 1024 * 1024; // 8 MB per file
export const MAX_FILES_PER_SUBMISSION = 5;

const ALLOWED_TYPES = {
  pdf: { mime: 'application/pdf', magic: [Buffer.from('%PDF-')] },
  png: { mime: 'image/png', magic: [Buffer.from([0x89, 0x50, 0x4e, 0x47])] },
  jpg: { mime: 'image/jpeg', magic: [Buffer.from([0xff, 0xd8, 0xff])] },
  jpeg: { mime: 'image/jpeg', magic: [Buffer.from([0xff, 0xd8, 0xff])] },
  gif: { mime: 'image/gif', magic: [Buffer.from('GIF87a'), Buffer.from('GIF89a')] },
  webp: {
    mime: 'image/webp',
    magic: [Buffer.from([0x52, 0x49, 0x46, 0x46])],
  },
  txt: { mime: 'text/plain' },
  md: { mime: 'text/markdown' },
  csv: { mime: 'text/csv' },
  json: { mime: 'application/json' },
  zip: { mime: 'application/zip', magic: [Buffer.from([0x50, 0x4b, 0x03, 0x04])] },
  doc: { mime: 'application/msword', magic: [Buffer.from([0xd0, 0xcf, 0x11, 0xe0])] },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', magic: [Buffer.from([0x50, 0x4b, 0x03, 0x04])] },
  xls: { mime: 'application/vnd.ms-excel', magic: [Buffer.from([0xd0, 0xcf, 0x11, 0xe0])] },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', magic: [Buffer.from([0x50, 0x4b, 0x03, 0x04])] },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', magic: [Buffer.from([0x50, 0x4b, 0x03, 0x04])] },
};

export function getUploadDir() {
  return process.env.UPLOAD_DIR
    ? path.resolve(process.env.UPLOAD_DIR)
    : path.resolve(process.cwd(), 'uploads');
}

function safeOriginalName(name) {
  const base = path.basename(String(name || 'file').replace(/\\/g, '/'));
  return base.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 255) || 'file';
}

function extensionOf(name) {
  const idx = String(name).lastIndexOf('.');
  if (idx < 0) return '';
  return String(name).slice(idx + 1).toLowerCase();
}

function assertMagic(ext, buffer) {
  const spec = ALLOWED_TYPES[ext];
  if (!spec?.magic) return;
  const ok = spec.magic.some((prefix) => {
    if (buffer.length < prefix.length) return false;
    return prefix.every((byte, i) => buffer[i] === byte);
  });
  if (!ok) {
    throw new AppError(400, `File content does not match the declared .${ext} type`);
  }
}

export function validateFileMeta({ filename, mimeType, dataBase64 }) {
  const originalName = safeOriginalName(filename);
  const ext = extensionOf(originalName);
  if (!ext || !ALLOWED_TYPES[ext]) {
    throw new AppError(
      400,
      `Unsupported file type${ext ? ` (.${ext})` : ''}. Allowed: ${Object.keys(ALLOWED_TYPES).join(', ')}`
    );
  }
  if (typeof dataBase64 !== 'string' || !dataBase64.trim()) {
    throw new AppError(400, 'File data is required');
  }
  const cleaned = dataBase64.replace(/^data:[^;]+;base64,/i, '').trim();
  let buffer;
  try {
    buffer = Buffer.from(cleaned, 'base64');
  } catch {
    throw new AppError(400, 'File data is not valid base64');
  }
  if (!buffer.length) throw new AppError(400, 'Uploaded file is empty');
  if (buffer.length > MAX_FILE_BYTES) {
    throw new AppError(413, `File exceeds the ${MAX_FILE_BYTES / (1024 * 1024)} MB limit`);
  }
  assertMagic(ext, buffer);

  // Reject mismatched dangerous MIME hints (e.g. text/html disguised as an image)
  const declared = String(mimeType || '').toLowerCase();
  if (declared && /html|javascript|svg|executable/.test(declared)) {
    throw new AppError(400, 'Active content file types are not allowed');
  }

  const spec = ALLOWED_TYPES[ext];
  const mime = declared && declared.startsWith(spec.mime.split('/')[0])
    ? declared
    : spec.mime;
  return {
    originalName,
    ext,
    mime,
    buffer,
    sizeBytes: buffer.length,
    sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
  };
}

/**
 * Persist a validated upload under the configured upload directory using a
 * random stored filename. Only metadata + storage key are recorded in PostgreSQL.
 */
export function writeUploadFile({ buffer, ext }) {
  const dir = getUploadDir();
  fs.mkdirSync(dir, { recursive: true });
  const storedName = `${crypto.randomUUID()}.${ext}`;
  const fullPath = path.join(dir, storedName);
  fs.writeFileSync(fullPath, buffer, { mode: 0o640 });
  return {
    storedName,
    storageKey: storedName,
    fullPath,
  };
}

export function resolveStoredPath(storageKey) {
  const dir = getUploadDir();
  const resolved = path.resolve(dir, path.basename(storageKey));
  const root = path.resolve(dir);
  if (!resolved.startsWith(root + path.sep)) {
    throw new AppError(400, 'Invalid file storage reference');
  }
  if (!fs.existsSync(resolved)) {
    throw new AppError(404, 'Stored file is missing');
  }
  return resolved;
}

export function deleteStoredFile(storageKey) {
  try {
    const dir = getUploadDir();
    const resolved = path.resolve(dir, path.basename(storageKey));
    if (resolved.startsWith(path.resolve(dir) + path.sep) && fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
    }
  } catch {
    // best-effort cleanup only
  }
}
