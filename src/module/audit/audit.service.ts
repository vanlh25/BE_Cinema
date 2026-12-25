import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { startOfVietnamDay } from '../showtime/utils/vietnam-day';
import { GetAuditLogsQueryDto } from './dto/audit.dto';
import { AuditLog } from './entities/audit-log.entity';

const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(
    @InjectRepository(AuditLog)
    private readonly auditRepository: Repository<AuditLog>,
  ) {}

  /** Lưu một thao tác. Lỗi ở đây chỉ ghi log máy chủ vì thao tác chính đã thành công. */
  async record(entry: Omit<AuditLog, 'id' | 'createdAt'>): Promise<void> {
    try {
      await this.auditRepository.save(this.auditRepository.create(entry));
    } catch (error) {
      this.logger.error(
        `Không ghi được nhật ký "${entry.action}" của user #${entry.actorId}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  async getLogs({
    page,
    pageSize,
    area,
    actorId,
    keyword,
    startDate,
    endDate,
  }: GetAuditLogsQueryDto): Promise<ApiResponse<AuditLog[]>> {
    const qb = this.auditRepository
      .createQueryBuilder('log')
      .orderBy('log.id', 'DESC')
      .skip((page - 1) * pageSize)
      .take(pageSize);
    if (area) {
      qb.andWhere('log.area = :area', { area });
    }
    if (actorId) {
      qb.andWhere('log.actorId = :actorId', { actorId });
    }
    if (keyword?.trim()) {
      const escaped = keyword.trim().replace(/[\\%_]/g, (char) => `\\${char}`);
      qb.andWhere(
        `(unaccent(log.actorName) ILIKE unaccent(:keyword) ESCAPE '\\' OR log.targetId ILIKE :keyword ESCAPE '\\')`,
        { keyword: `%${escaped}%` },
      );
    }
    if (startDate) {
      qb.andWhere('log.createdAt >= :from', {
        from: startOfVietnamDay(startDate),
      });
    }
    if (endDate) {
      // Tính hết ngày kết thúc theo giờ Việt Nam
      qb.andWhere('log.createdAt < :to', {
        to: new Date(startOfVietnamDay(endDate).getTime() + DAY_MS),
      });
    }
    const [logs, totalItems] = await qb.getManyAndCount();
    return new ApiResponse(true, 'Lấy nhật ký thao tác thành công', logs, {
      page,
      pageSize,
      totalItems,
      totalPages: Math.ceil(totalItems / pageSize),
    });
  }
}
