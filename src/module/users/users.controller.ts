import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { JwtAuthGuard } from '../../core/security/jwt/jwt-auth.guard';
import type { IAuthenticatedRequest } from '../../core/security/jwt/jwt-payload.interface';
import { Roles } from '../../core/security/roles/roles.decorator';
import { RolesGuard } from '../../core/security/roles/roles.guard';
import {
  CorrectDateOfBirthDto,
  CreateStaffDto,
  GetUsersQueryDto,
  SearchUsersQueryDto,
  UpdateProfileDto,
  UpdateUserRoleDto,
  UpdateStaffCinemaDto,
  UpdateUserStatusDto,
} from './dto/users.dto';
import { EUserRole } from './enums/user.enum';
import {
  ICreateStaffResponse,
  IUserPublicResponse,
  UsersService,
} from './users.service';

@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async getAllUsers(
    @Query() query: GetUsersQueryDto,
  ): Promise<ApiResponse<IUserPublicResponse[]>> {
    return this.usersService.getAllUsers(query);
  }

  @Post('staff')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.CREATED)
  async createStaff(
    @Body() dto: CreateStaffDto,
  ): Promise<ApiResponse<ICreateStaffResponse>> {
    return this.usersService.createStaff(dto);
  }

  @Get('search')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN, EUserRole.STAFF)
  @HttpCode(HttpStatus.OK)
  async searchUser(
    @Query() query: SearchUsersQueryDto,
  ): Promise<ApiResponse<IUserPublicResponse[]>> {
    return this.usersService.searchUser(query.keyword);
  }

  @Get('profile')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async getProfile(
    @Req() req: IAuthenticatedRequest,
  ): Promise<ApiResponse<IUserPublicResponse>> {
    return this.usersService.getProfile(req.user.id);
  }

  @Put('profile')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async updateProfile(
    @Req() req: IAuthenticatedRequest,
    @Body() dto: UpdateProfileDto,
  ): Promise<ApiResponse<IUserPublicResponse>> {
    return this.usersService.updateProfile(req.user.id, dto);
  }

  @Put(':id/status')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async updateUserStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateUserStatusDto,
    @Req() req: IAuthenticatedRequest,
  ): Promise<ApiResponse<IUserPublicResponse>> {
    return this.usersService.updateUserStatus(id, dto.status, req.user.id);
  }

  @Put(':id/date-of-birth')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async correctDateOfBirth(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CorrectDateOfBirthDto,
  ): Promise<ApiResponse<IUserPublicResponse>> {
    return this.usersService.correctDateOfBirth(id, dto.dateOfBirth);
  }

  @Put(':id/cinema')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async updateStaffCinema(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateStaffCinemaDto,
  ): Promise<ApiResponse<IUserPublicResponse>> {
    return this.usersService.updateStaffCinema(id, dto.cinemaId);
  }

  @Put(':id/role')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async updateUserRole(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateUserRoleDto,
    @Req() req: IAuthenticatedRequest,
  ): Promise<ApiResponse<IUserPublicResponse>> {
    return this.usersService.updateUserRole(id, dto.role, req.user.id);
  }
}
