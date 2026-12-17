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
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';
import multer from 'multer';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { JwtAuthGuard } from '../../core/security/jwt/jwt-auth.guard';
import { Roles } from '../../core/security/roles/roles.decorator';
import { RolesGuard } from '../../core/security/roles/roles.guard';
import { EUserRole } from '../users/enums/user.enum';
import {
  CreateMovieRequestDto,
  GetMoviesQueryDto,
  UpdateMovieRequestDto,
} from './dto/movie.dto';
import { Movie } from './entities/movie.entity';
import { IMovieListItemResponse, MovieService } from './movie.service';

const MAX_POSTER_SIZE_BYTES = 5 * 1024 * 1024;
const ALLOWED_POSTER_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

const posterUploadOptions: MulterOptions = {
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_POSTER_SIZE_BYTES },
  fileFilter: (_req, file, callback) => {
    if (!ALLOWED_POSTER_MIMES.has(file.mimetype)) {
      callback(
        new CustomException(
          HttpStatus.BAD_REQUEST,
          'INVALID_IMAGE_FILE',
          'Poster chỉ hỗ trợ định dạng JPEG, PNG, WEBP hoặc GIF',
        ),
        false,
      );
      return;
    }
    callback(null, true);
  },
};

@Controller('movies')
export class MovieController {
  constructor(private readonly movieService: MovieService) {}

  @Post('create-movie')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN, EUserRole.STAFF)
  @UseInterceptors(FileInterceptor('poster', posterUploadOptions))
  @HttpCode(HttpStatus.CREATED)
  async createMovie(
    @Body() request: CreateMovieRequestDto,
    @UploadedFile() poster?: Express.Multer.File,
  ): Promise<ApiResponse<Movie>> {
    return this.movieService.createMovie(request, poster);
  }

  @Put('update-movie/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN, EUserRole.STAFF)
  @UseInterceptors(FileInterceptor('poster', posterUploadOptions))
  @HttpCode(HttpStatus.OK)
  async updateMovie(
    @Param('id', ParseIntPipe) id: number,
    @Body() request: UpdateMovieRequestDto,
    @UploadedFile() poster?: Express.Multer.File,
  ): Promise<ApiResponse<Movie>> {
    return this.movieService.updateMovie(id, request, poster);
  }

  @Delete('delete-movie/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @HttpCode(HttpStatus.OK)
  async deleteMovie(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<null>> {
    return this.movieService.deleteMovie(id);
  }

  @Get('get-movie/:id')
  @HttpCode(HttpStatus.OK)
  async getMovie(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<Movie>> {
    return this.movieService.getMovie(id);
  }

  @Get('get-all-movies')
  @HttpCode(HttpStatus.OK)
  async getAllMovies(
    @Query() query: GetMoviesQueryDto,
  ): Promise<ApiResponse<IMovieListItemResponse[]>> {
    return this.movieService.getAllMovies(query);
  }
}
