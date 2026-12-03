import multer from 'multer';
import path from 'path';
import AppError from '../errorHelpers/AppError.js';

const storage = multer.memoryStorage();

const IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

const MATERIAL_MIME_TYPES = new Set([...IMAGE_MIME_TYPES, 'application/pdf']);
const MATERIAL_EXTENSIONS = new Set([...IMAGE_EXTENSIONS, '.pdf']);

const createUploader = (
  allowedMimes: Set<string>,
  allowedExts: Set<string>,
  maxFileSizeBytes: number
) =>
  multer({
    storage,
    limits: {
      fileSize: maxFileSizeBytes,
      files: 1,
      fields: 10,
    },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const isAllowed = allowedMimes.has(file.mimetype) && allowedExts.has(ext);

      if (!isAllowed) {
        return cb(
          new AppError(
            400,
            `Unsupported file type (${file.mimetype || 'unknown'}). Allowed extensions: ${Array.from(allowedExts).join(', ')}`
          )
        );
      }

      cb(null, true);
    },
  });

// 5 MB limit, images only (avatars)
export const uploadImage = createUploader(IMAGE_MIME_TYPES, IMAGE_EXTENSIONS, 5 * 1024 * 1024);

// 10 MB limit, PDFs and images only (study materials)
export const upload = createUploader(MATERIAL_MIME_TYPES, MATERIAL_EXTENSIONS, 10 * 1024 * 1024);