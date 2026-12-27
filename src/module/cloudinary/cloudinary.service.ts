import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { v2 as cloudinary, UploadApiResponse } from 'cloudinary';
import 'multer';
import * as streamifier from 'streamifier';
import { ENV_VARS } from '../../constants/env.constants';
import { CustomException } from '../../core/exceptions/custom.exception';

const ALLOWED_IMAGE_MIME_TYPES = new Set<string>([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

@Injectable()
export class CloudinaryService {
  private readonly logger = new Logger(CloudinaryService.name);
  private readonly folder: string;

  constructor(private readonly configService: ConfigService) {
    cloudinary.config({
      cloud_name: this.configService.get<string>(
        ENV_VARS.CLOUDINARY_CLOUD_NAME,
      ),
      api_key: this.configService.get<string>(ENV_VARS.CLOUDINARY_API_KEY),
      api_secret: this.configService.get<string>(
        ENV_VARS.CLOUDINARY_API_SECRET,
      ),
    });

    this.folder =
      this.configService.get<string>(ENV_VARS.CLOUDINARY_FOLDER) ||
      'cinema_uploads';
  }

  /**
   * Kiểm tra định dạng ảnh hợp lệ và tải lên Cloudinary theo luồng stream bộ nhớ.
   */
  uploadImage(file: Express.Multer.File): Promise<UploadApiResponse> {
    if (!file || !ALLOWED_IMAGE_MIME_TYPES.has(file.mimetype)) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'INVALID_IMAGE_FILE',
        'Chỉ hỗ trợ tải lên ảnh định dạng JPEG, PNG, WEBP hoặc GIF',
      );
    }

    return new Promise((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        { folder: this.folder, resource_type: 'image' },
        (error, result) => {
          if (error || !result) {
            this.logger.error('Upload ảnh lên Cloudinary thất bại', error);
            return reject(
              new CustomException(
                HttpStatus.BAD_GATEWAY,
                'CLOUDINARY_UPLOAD_FAILED',
                'Tải ảnh lên máy chủ lưu trữ thất bại, vui lòng thử lại',
              ),
            );
          }
          resolve(result);
        },
      );

      streamifier.createReadStream(file.buffer).pipe(uploadStream);
    });
  }
}
