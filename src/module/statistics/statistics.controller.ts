import {
  Controller,
  Get,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { JwtAuthGuard } from '../../core/security/jwt/jwt-auth.guard';
import { Roles } from '../../core/security/roles/roles.decorator';
import { RolesGuard } from '../../core/security/roles/roles.guard';
import { EUserRole } from '../users/enums/user.enum';
import {
  GetMoviePerformanceQueryDto,
  GetRevenueQueryDto,
  GetSalesReportQueryDto,
} from './dto/statistics-query.dto';
import {
  DashboardSummaryData,
  MoviePerformanceItem,
  RevenueStatisticItem,
  StatisticsService,
} from './statistics.service';
import { ISalesReport, SalesReportService } from './sales-report.service';

@Controller('statistics')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(EUserRole.ADMIN)
export class StatisticsController {
  constructor(
    private readonly statisticsService: StatisticsService,
    private readonly salesReportService: SalesReportService,
  ) {}

  @Get('sales-report')
  async getSalesReport(
    @Query() query: GetSalesReportQueryDto,
  ): Promise<ApiResponse<ISalesReport>> {
    return this.salesReportService.getReport(query);
  }

  // Trả thẳng file nên không bọc trong ApiResponse
  @Get('sales-report/export')
  async exportSalesReport(
    @Query() query: GetSalesReportQueryDto,
  ): Promise<StreamableFile> {
    const file = await this.salesReportService.exportReport(query);
    return new StreamableFile(file, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: `attachment; filename="bao-cao-${query.startDate.slice(0, 10)}-${query.endDate.slice(0, 10)}.xlsx"`,
    });
  }

  @Get('revenue')
  async getRevenueStatistics(
    @Query() query: GetRevenueQueryDto,
  ): Promise<ApiResponse<RevenueStatisticItem[]>> {
    return this.statisticsService.getRevenueStatistics(query);
  }

  @Get('movies')
  async getMoviePerformance(
    @Query() query: GetMoviePerformanceQueryDto,
  ): Promise<ApiResponse<MoviePerformanceItem[]>> {
    return this.statisticsService.getMoviePerformance(query);
  }

  @Get('summary')
  async getSummary(): Promise<ApiResponse<DashboardSummaryData>> {
    return this.statisticsService.getSummary();
  }
}
