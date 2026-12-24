import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { imageUploadOptions } from '../../core/common/upload/image-upload.options';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { JwtAuthGuard } from '../../core/security/jwt/jwt-auth.guard';
import { Roles } from '../../core/security/roles/roles.decorator';
import { RolesGuard } from '../../core/security/roles/roles.guard';
import { EUserRole } from '../users/enums/user.enum';
import { CinemaService, IRoomDetailResponse } from './cinema.service';
import {
  CreateCinemaDto,
  GetCinemasQueryDto,
  UpdateCinemaDto,
} from './dto/cinema.dto';
import { CreateRoomDto, UpdateRoomDto } from './dto/room.dto';
import { UpdateRoomLayoutDto } from './dto/room-layout.dto';
import { GenerateSeatsDto, UpdateSeatStatusDto } from './dto/seat.dto';
import { Cinema } from './entities/cinema.entity';
import { Room } from './entities/room.entity';
import { Seat } from './entities/seat.entity';
import { IRoomLayoutResponse, RoomLayoutService } from './room-layout.service';

@Controller('cinemas')
export class CinemaController {
  constructor(
    private readonly cinemaService: CinemaService,
    private readonly roomLayoutService: RoomLayoutService,
  ) {}

  // ─── ROOM & SEAT STATIC PREFIX ROUTES (ĐẶT TRƯỚC :id) ─────────────────

  @Get('rooms/:roomId')
  @HttpCode(HttpStatus.OK)
  async getRoomById(
    @Param('roomId', ParseIntPipe) roomId: number,
  ): Promise<ApiResponse<IRoomDetailResponse>> {
    return this.cinemaService.getRoomById(roomId);
  }

  @Put('rooms/:roomId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async updateRoom(
    @Param('roomId', ParseIntPipe) roomId: number,
    @Body() dto: UpdateRoomDto,
  ): Promise<ApiResponse<Room>> {
    return this.cinemaService.updateRoom(roomId, dto);
  }

  @Delete('rooms/:roomId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async deleteRoom(
    @Param('roomId', ParseIntPipe) roomId: number,
  ): Promise<ApiResponse<null>> {
    return this.cinemaService.deleteRoom(roomId);
  }

  @Post('rooms/:roomId/generate-seats')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.CREATED)
  async generateSeats(
    @Param('roomId', ParseIntPipe) roomId: number,
    @Body() dto: GenerateSeatsDto,
  ): Promise<ApiResponse<Seat[]>> {
    return this.cinemaService.generateSeats(roomId, dto);
  }

  @Get('rooms/:roomId/seats')
  @HttpCode(HttpStatus.OK)
  async getSeatsByRoomId(
    @Param('roomId', ParseIntPipe) roomId: number,
  ): Promise<ApiResponse<Seat[]>> {
    return this.cinemaService.getSeatsByRoomId(roomId);
  }

  @Get('rooms/:roomId/layout')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async getRoomLayout(
    @Param('roomId', ParseIntPipe) roomId: number,
  ): Promise<ApiResponse<IRoomLayoutResponse>> {
    return this.roomLayoutService.getLayout(roomId);
  }

  @Put('rooms/:roomId/layout')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async updateRoomLayout(
    @Param('roomId', ParseIntPipe) roomId: number,
    @Body() dto: UpdateRoomLayoutDto,
  ): Promise<ApiResponse<IRoomLayoutResponse>> {
    return this.roomLayoutService.updateLayout(roomId, dto);
  }

  @Patch('rooms/:roomId/seats/:seatId/status')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async updateSeatStatus(
    @Param('roomId', ParseIntPipe) roomId: number,
    @Param('seatId', ParseIntPipe) seatId: number,
    @Body() dto: UpdateSeatStatusDto,
  ): Promise<ApiResponse<Seat>> {
    return this.cinemaService.updateSeatStatus(roomId, seatId, dto.status);
  }

  // ─── CINEMA ROUTES ────────────────────────────────────────────────────

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.CREATED)
  async createCinema(
    @Body() dto: CreateCinemaDto,
  ): Promise<ApiResponse<Cinema>> {
    return this.cinemaService.createCinema(dto);
  }

  @Get()
  @HttpCode(HttpStatus.OK)
  async getAllCinemas(
    @Query() query: GetCinemasQueryDto,
  ): Promise<ApiResponse<Cinema[]>> {
    return this.cinemaService.getAllCinemas(query);
  }

  @Post(':cinemaId/rooms')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.CREATED)
  async createRoom(
    @Param('cinemaId', ParseIntPipe) cinemaId: number,
    @Body() dto: CreateRoomDto,
  ): Promise<ApiResponse<Room>> {
    return this.cinemaService.createRoom(cinemaId, dto);
  }

  @Get('cities')
  @HttpCode(HttpStatus.OK)
  async getCities(): Promise<ApiResponse<string[]>> {
    return this.cinemaService.getCities();
  }

  @Post(':id/image')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @UseInterceptors(FileInterceptor('image', imageUploadOptions))
  @HttpCode(HttpStatus.OK)
  async updateCinemaImage(
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() image?: Express.Multer.File,
  ): Promise<ApiResponse<Cinema>> {
    return this.cinemaService.updateCinemaImage(id, image);
  }

  @Get(':cinemaId/rooms')
  @HttpCode(HttpStatus.OK)
  async getRoomsByCinemaId(
    @Param('cinemaId', ParseIntPipe) cinemaId: number,
  ): Promise<ApiResponse<Room[]>> {
    return this.cinemaService.getRoomsByCinemaId(cinemaId);
  }

  @Get(':id')
  @HttpCode(HttpStatus.OK)
  async getCinemaById(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<Cinema>> {
    return this.cinemaService.getCinemaById(id);
  }

  @Put(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async updateCinema(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateCinemaDto,
  ): Promise<ApiResponse<Cinema>> {
    return this.cinemaService.updateCinema(id, dto);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async deleteCinema(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<null>> {
    return this.cinemaService.deleteCinema(id);
  }
}
