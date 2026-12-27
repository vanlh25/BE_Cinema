import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { QueryFailedError } from 'typeorm';

interface ICustomErrorBody {
  success: false;
  error: {
    code: string;
    message: string;
  };
}

interface IHttpErrorObject {
  message?: string | string[];
  error?: string;
}

interface IPostgresDriverError {
  code?: string;
}

const PG_ERROR_UNIQUE_VIOLATION = '23505';
const PG_ERROR_FOREIGN_KEY_VIOLATION = '23503';
const PG_ERROR_INVALID_TEXT_REPRESENTATION = '22P02';
// NestJS tự thêm đường dẫn như "guest." hay "concessions.0." trước thông báo của trường lồng nhau
const NESTED_FIELD_PREFIX = /^(?:\w+\.)+(?=\S)/;

/**
 * Bộ lọc ngoại lệ toàn cục chuẩn hóa mọi lỗi HTTP và lỗi PostgreSQL/hệ thống
 * về cấu trúc JSON thống nhất, tuyệt đối không để lộ stack trace ra client.
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  /**
   * Bắt và định dạng toàn bộ ngoại lệ phát sinh trong chu kỳ xử lý HTTP.
   *
   * @param exception Ngoại lệ bất kỳ bị ném từ controller, guard, pipe hoặc service
   * @param host Ngữ cảnh thực thi hiện tại của NestJS
   */
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    // Bước 1: Xử lý ngoại lệ thuộc nhóm HttpException (bao gồm CustomException và ValidationPipe)
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const exceptionResponse = exception.getResponse();

      // Giữ nguyên định dạng nếu đã là CustomException chuẩn { success: false, error: {...} }
      if (this.isCustomErrorBody(exceptionResponse)) {
        response.status(status).json(exceptionResponse);
        return;
      }

      const message = this.extractHttpMessage(
        exceptionResponse,
        exception.message,
      );
      const code = this.mapStatusToErrorCode(status);

      if (status >= Number(HttpStatus.INTERNAL_SERVER_ERROR)) {
        this.logger.error(
          `HTTP ${status} tại ${request.method} ${request.url}: ${message}`,
          exception.stack,
        );
      }

      response.status(status).json({
        success: false,
        error: { code, message },
      });
      return;
    }

    // Bước 2: Chuyển đổi lỗi truy vấn PostgreSQL phổ biến sang mã HTTP thân thiện, tránh lộ schema DB
    if (exception instanceof QueryFailedError) {
      const driverError = exception.driverError as
        IPostgresDriverError | undefined;
      const pgCode = driverError?.code;

      this.logger.error(
        `Lỗi truy vấn PostgreSQL (${pgCode ?? 'UNKNOWN'}) tại ${request.method} ${request.url}`,
        exception.stack,
      );

      if (pgCode === PG_ERROR_UNIQUE_VIOLATION) {
        response.status(HttpStatus.CONFLICT).json({
          success: false,
          error: {
            code: 'DUPLICATE_RESOURCE',
            message: 'Dữ liệu đã tồn tại trong hệ thống',
          },
        });
        return;
      }

      if (pgCode === PG_ERROR_FOREIGN_KEY_VIOLATION) {
        response.status(HttpStatus.CONFLICT).json({
          success: false,
          error: {
            code: 'RESOURCE_IN_USE',
            message:
              'Dữ liệu đang được sử dụng bởi bản ghi khác, không thể thực hiện thao tác',
          },
        });
        return;
      }

      if (pgCode === PG_ERROR_INVALID_TEXT_REPRESENTATION) {
        response.status(HttpStatus.BAD_REQUEST).json({
          success: false,
          error: {
            code: 'INVALID_INPUT',
            message: 'Định dạng dữ liệu đầu vào không hợp lệ',
          },
        });
        return;
      }
    }

    // Bước 3: Ghi log lỗi hệ thống không xác định ở server và trả thông điệp chung an toàn cho client
    const errorStack = exception instanceof Error ? exception.stack : undefined;
    const errorDetail =
      exception instanceof Error ? exception.message : String(exception);

    this.logger.error(
      `Lỗi hệ thống tại ${request.method} ${request.url}: ${errorDetail}`,
      errorStack,
    );

    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      success: false,
      error: {
        code: 'SYSTEM_ERROR',
        message: 'Hệ thống đang gặp sự cố, vui lòng thử lại sau',
      },
    });
  }

  private isCustomErrorBody(value: unknown): value is ICustomErrorBody {
    if (typeof value !== 'object' || value === null) {
      return false;
    }
    const candidate = value as Record<string, unknown>;
    return (
      candidate.success === false &&
      typeof candidate.error === 'object' &&
      candidate.error !== null
    );
  }

  private extractHttpMessage(responseBody: unknown, fallback: string): string {
    if (typeof responseBody === 'string') {
      return responseBody;
    }
    if (typeof responseBody === 'object' && responseBody !== null) {
      const errorObj = responseBody as IHttpErrorObject;
      if (Array.isArray(errorObj.message) && errorObj.message.length > 0) {
        return errorObj.message[0].replace(NESTED_FIELD_PREFIX, '');
      }
      if (typeof errorObj.message === 'string' && errorObj.message.length > 0) {
        return errorObj.message;
      }
    }
    return fallback;
  }

  private mapStatusToErrorCode(status: number): string {
    switch (status as HttpStatus) {
      case HttpStatus.BAD_REQUEST:
        return 'VALIDATION_ERROR';
      case HttpStatus.UNAUTHORIZED:
        return 'UNAUTHORIZED';
      case HttpStatus.FORBIDDEN:
        return 'FORBIDDEN';
      case HttpStatus.NOT_FOUND:
        return 'NOT_FOUND';
      case HttpStatus.CONFLICT:
        return 'CONFLICT';
      case HttpStatus.TOO_MANY_REQUESTS:
        return 'TOO_MANY_REQUESTS';
      default:
        return 'SYSTEM_ERROR';
    }
  }
}
