import { HttpStatus } from '@nestjs/common';
import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';
import multer from 'multer';
import { CustomException } from '../../exceptions/custom.exception';

const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

/** Quy tắc nhận ảnh dùng chung cho poster phim và ảnh rạp. */
export const imageUploadOptions: MulterOptions = {
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_SIZE_BYTES },
  fileFilter: (_req, file, callback) => {
    if (!ALLOWED_IMAGE_MIMES.has(file.mimetype)) {
      callback(
        new CustomException(
          HttpStatus.BAD_REQUEST,
          'INVALID_IMAGE_FILE',
          'Ảnh chỉ hỗ trợ định dạng JPEG, PNG, WEBP hoặc GIF',
        ),
        false,
      );
      return;
    }
    callback(null, true);
  },
};
