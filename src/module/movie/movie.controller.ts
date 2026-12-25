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
import { imageUploadOptions } from '../../core/common/upload/image-upload.options';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { JwtAuthGuard } from '../../core/security/jwt/jwt-auth.guard';
import { Roles } from '../../core/security/roles/roles.decorator';
import { RolesGuard } from '../../core/security/roles/roles.guard';
import { IMovieRating } from '../review/utils/movie-rating';
import { EUserRole } from '../users/enums/user.enum';
import {
  CreateMovieRequestDto,
  GetMoviesQueryDto,
  UpdateMovieRequestDto,
} from './dto/movie.dto';
import { Movie } from './entities/movie.entity';
import { IMovieListItemResponse, MovieService } from './movie.service';

@Controller('movies')
export class MovieController {
  constructor(private readonly movieService: MovieService) {}

  @Post('create-movie')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @UseInterceptors(FileInterceptor('poster', imageUploadOptions))
  @HttpCode(HttpStatus.CREATED)
  async createMovie(
    @Body() request: CreateMovieRequestDto,
    @UploadedFile() poster?: Express.Multer.File,
  ): Promise<ApiResponse<Movie>> {
    return this.movieService.createMovie(request, poster);
  }

  @Put('update-movie/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @UseInterceptors(FileInterceptor('poster', imageUploadOptions))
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

  @Get('genres')
  @HttpCode(HttpStatus.OK)
  async getPublicGenres(): Promise<ApiResponse<string[]>> {
    return this.movieService.getPublicGenres();
  }

  @Get('get-movie/:id')
  @HttpCode(HttpStatus.OK)
  async getMovie(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<Movie & IMovieRating>> {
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
