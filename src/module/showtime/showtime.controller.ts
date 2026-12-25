import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { JwtAuthGuard } from '../../core/security/jwt/jwt-auth.guard';
import { Roles } from '../../core/security/roles/roles.decorator';
import { RolesGuard } from '../../core/security/roles/roles.guard';
import { EUserRole } from '../users/enums/user.enum';
import {
  BulkCreateShowtimeDto,
  CreateShowtimeDto,
  GetCinemaShowtimesQueryDto,
  GetShowtimesQueryDto,
  UpdateShowtimeDto,
} from './dto/showtime.dto';
import { Showtime } from './entities/showtime.entity';
import { ScheduledShowtime } from './showtime-availability.service';
import {
  IBulkCreateShowtimeResponse,
  IShowtimeDetailResponse,
  ShowtimeService,
} from './showtime.service';

@Controller('showtimes')
export class ShowtimeController {
  constructor(private readonly showtimeService: ShowtimeService) {}

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.CREATED)
  async create(@Body() dto: CreateShowtimeDto): Promise<ApiResponse<Showtime>> {
    return this.showtimeService.create(dto);
  }

  @Post('bulk')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.CREATED)
  async bulkCreate(
    @Body() dto: BulkCreateShowtimeDto,
  ): Promise<ApiResponse<IBulkCreateShowtimeResponse>> {
    return this.showtimeService.bulkCreate(dto);
  }

  @Get()
  @HttpCode(HttpStatus.OK)
  async findAll(
    @Query() query: GetShowtimesQueryDto,
  ): Promise<ApiResponse<Showtime[]>> {
    return this.showtimeService.findAll(query);
  }

  @Get('by-movie/:movieId')
  @HttpCode(HttpStatus.OK)
  async getByMovieId(
    @Param('movieId', ParseIntPipe) movieId: number,
  ): Promise<ApiResponse<Record<string, ScheduledShowtime[]>>> {
    return this.showtimeService.getByMovieId(movieId);
  }

  @Get('by-cinema/:cinemaId')
  @HttpCode(HttpStatus.OK)
  async getByCinemaId(
    @Param('cinemaId', ParseIntPipe) cinemaId: number,
    @Query() query: GetCinemaShowtimesQueryDto,
  ): Promise<ApiResponse<Record<string, ScheduledShowtime[]>>> {
    return this.showtimeService.getByCinemaId(cinemaId, query);
  }

  @Get(':id')
  @HttpCode(HttpStatus.OK)
  async findOne(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<IShowtimeDetailResponse>> {
    return this.showtimeService.findOne(id);
  }

  @Put(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateShowtimeDto,
  ): Promise<ApiResponse<Showtime>> {
    return this.showtimeService.update(id, dto);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async remove(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<null>> {
    return this.showtimeService.remove(id);
  }
}
