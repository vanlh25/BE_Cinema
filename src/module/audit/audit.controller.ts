import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { JwtAuthGuard } from '../../core/security/jwt/jwt-auth.guard';
import { Roles } from '../../core/security/roles/roles.decorator';
import { RolesGuard } from '../../core/security/roles/roles.guard';
import { EUserRole } from '../users/enums/user.enum';
import { AuditService } from './audit.service';
import { GetAuditLogsQueryDto } from './dto/audit.dto';
import { AuditLog } from './entities/audit-log.entity';

@Controller('audit-logs')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(EUserRole.ADMIN)
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @Get()
  async getLogs(
    @Query() query: GetAuditLogsQueryDto,
  ): Promise<ApiResponse<AuditLog[]>> {
    return this.auditService.getLogs(query);
  }
}
