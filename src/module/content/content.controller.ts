import {
  Body,
  Controller,
  Delete,
  Get,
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
import { PaginationQueryDto } from '../../core/dto/pagination-query.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { JwtAuthGuard } from '../../core/security/jwt/jwt-auth.guard';
import { Roles } from '../../core/security/roles/roles.decorator';
import { RolesGuard } from '../../core/security/roles/roles.guard';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { EUserRole } from '../users/enums/user.enum';
import { BannerService, PublicBanner } from './banner.service';
import { SaveBannerDto, SaveNewsDto } from './dto/content.dto';
import { Banner } from './entities/banner.entity';
import { NewsPost } from './entities/news-post.entity';
import { NewsListItem, NewsService } from './news.service';

@Controller()
export class ContentController {
  constructor(
    private readonly bannerService: BannerService,
    private readonly newsService: NewsService,
    private readonly cloudinaryService: CloudinaryService,
  ) {}

  /** Tải ảnh lên trước, form banner và tin tức chỉ lưu địa chỉ ảnh. */
  @Post('content/images')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  @UseInterceptors(FileInterceptor('image', imageUploadOptions))
  async uploadImage(
    @UploadedFile() image?: Express.Multer.File,
  ): Promise<ApiResponse<{ url: string }>> {
    if (!image) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'IMAGE_REQUIRED',
        'Vui lòng chọn ảnh',
      );
    }
    const { secure_url: url } = await this.cloudinaryService.uploadImage(image);
    return new ApiResponse(true, 'Đã tải ảnh lên', { url });
  }

  // ─── BANNER ───────────────────────────────────────────────────────────

  @Get('banners/active')
  async getActiveBanners(): Promise<ApiResponse<PublicBanner[]>> {
    return this.bannerService.getActiveBanners();
  }

  @Get('banners')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  async getBanners(
    @Query() query: PaginationQueryDto,
  ): Promise<ApiResponse<Banner[]>> {
    return this.bannerService.getBanners(query);
  }

  @Post('banners')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  async createBanner(@Body() dto: SaveBannerDto): Promise<ApiResponse<Banner>> {
    return this.bannerService.createBanner(dto);
  }

  @Put('banners/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  async updateBanner(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SaveBannerDto,
  ): Promise<ApiResponse<null>> {
    return this.bannerService.updateBanner(id, dto);
  }

  @Delete('banners/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  async deleteBanner(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<null>> {
    return this.bannerService.deleteBanner(id);
  }

  // ─── TIN TỨC ──────────────────────────────────────────────────────────

  @Get('news')
  async getPublishedNews(
    @Query() query: PaginationQueryDto,
  ): Promise<ApiResponse<NewsListItem[]>> {
    return this.newsService.getPublishedNews(query);
  }

  @Get('news/admin')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  async getAllNews(
    @Query() query: PaginationQueryDto,
  ): Promise<ApiResponse<NewsPost[]>> {
    return this.newsService.getAllNews(query);
  }

  // Tách nhánh "posts" để bài có địa chỉ "admin" không trùng với danh sách của quản lý
  @Get('news/posts/:slug')
  async getPublishedPost(
    @Param('slug') slug: string,
  ): Promise<ApiResponse<NewsPost>> {
    return this.newsService.getPublishedPost(slug);
  }

  @Post('news')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  async createPost(@Body() dto: SaveNewsDto): Promise<ApiResponse<NewsPost>> {
    return this.newsService.createPost(dto);
  }

  @Put('news/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  async updatePost(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SaveNewsDto,
  ): Promise<ApiResponse<NewsPost>> {
    return this.newsService.updatePost(id, dto);
  }

  @Delete('news/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(EUserRole.ADMIN)
  async deletePost(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ApiResponse<null>> {
    return this.newsService.deletePost(id);
  }
}
