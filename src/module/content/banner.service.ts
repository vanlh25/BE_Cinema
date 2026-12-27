import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { PaginationQueryDto } from '../../core/dto/pagination-query.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { Movie } from '../movie/entities/movie.entity';
import { EAgeRating, EMovieStatus } from '../movie/enums/movie.enum';
import { vietnamToday } from '../showtime/utils/vietnam-day';
import { SaveBannerDto } from './dto/content.dto';
import { Banner } from './entities/banner.entity';

export interface PublicBannerMovie {
  id: number;
  title: string;
  description: string | null;
  posterUrl: string | null;
  status: EMovieStatus;
  genre: string;
  durationMinutes: number;
  ageRating: EAgeRating;
}

export interface PublicBanner {
  id: number;
  title: string;
  imageUrl: string | null;
  linkUrl: string | null;
  movieId: number;
  movie: PublicBannerMovie;
}

const MAX_HOME_BANNERS = 8;

@Injectable()
export class BannerService {
  constructor(
    @InjectRepository(Banner)
    private readonly bannerRepository: Repository<Banner>,
    @InjectRepository(Movie)
    private readonly movieRepository: Repository<Movie>,
  ) {}

  /** Banner phim đang bật và trong thời gian hiển thị theo ngày Việt Nam (loại phim đã ngừng chiếu). */
  async getActiveBanners(): Promise<ApiResponse<PublicBanner[]>> {
    const banners = await this.bannerRepository
      .createQueryBuilder('banner')
      .innerJoinAndSelect('banner.movie', 'movie')
      .where('banner.isActive = true')
      .andWhere('movie.status != :stopped', { stopped: EMovieStatus.STOPPED })
      .andWhere('(banner.startDate IS NULL OR banner.startDate <= :today)')
      .andWhere('(banner.endDate IS NULL OR banner.endDate >= :today)', {
        today: vietnamToday(),
      })
      .orderBy('banner.sortOrder', 'ASC')
      .addOrderBy('banner.id', 'DESC')
      .take(MAX_HOME_BANNERS)
      .getMany();

    const items: PublicBanner[] = banners
      .filter((banner): banner is Banner & { movie: Movie; movieId: number } =>
        Boolean(banner.movie && banner.movieId),
      )
      .map((banner) => ({
        id: banner.id,
        title: banner.title,
        imageUrl: banner.imageUrl,
        linkUrl: banner.linkUrl,
        movieId: banner.movieId,
        movie: {
          id: banner.movie.id,
          title: banner.movie.title,
          description: banner.movie.description,
          posterUrl: banner.movie.posterUrl,
          status: banner.movie.status,
          genre: banner.movie.genre,
          durationMinutes: banner.movie.durationMinutes,
          ageRating: banner.movie.ageRating,
        },
      }));

    return new ApiResponse(true, 'Lấy banner thành công', items);
  }

  async getBanners({
    page,
    pageSize,
  }: PaginationQueryDto): Promise<ApiResponse<Banner[]>> {
    const [banners, totalItems] = await this.bannerRepository.findAndCount({
      relations: ['movie'],
      order: { sortOrder: 'ASC', id: 'DESC' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    return new ApiResponse(true, 'Lấy danh sách banner thành công', banners, {
      page,
      pageSize,
      totalItems,
      totalPages: Math.ceil(totalItems / pageSize),
    });
  }

  async createBanner(dto: SaveBannerDto): Promise<ApiResponse<Banner>> {
    const fields = await this.toFields(dto);
    const saved = await this.bannerRepository.save(
      this.bannerRepository.create(fields),
    );
    const full = await this.bannerRepository.findOne({
      where: { id: saved.id },
      relations: ['movie'],
    });
    return new ApiResponse(true, 'Đã thêm banner', full ?? saved);
  }

  async updateBanner(
    id: number,
    dto: SaveBannerDto,
  ): Promise<ApiResponse<null>> {
    const fields = await this.toFields(dto);
    const { affected } = await this.bannerRepository.update({ id }, fields);
    this.assertFound(affected);
    return new ApiResponse(true, 'Đã lưu banner', null);
  }

  async deleteBanner(id: number): Promise<ApiResponse<null>> {
    const { affected } = await this.bannerRepository.delete({ id });
    this.assertFound(affected);
    return new ApiResponse(true, 'Đã xóa banner', null);
  }

  /** @throws CustomException (400/404) Khi ngày không hợp lệ hoặc phim không tồn tại */
  private async toFields(
    dto: SaveBannerDto,
  ): Promise<Omit<Banner, 'id' | 'createdAt' | 'movie'>> {
    const startDate = dto.startDate?.slice(0, 10) ?? null;
    const endDate = dto.endDate?.slice(0, 10) ?? null;
    if (startDate && endDate && endDate < startDate) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'INVALID_DATE_RANGE',
        'Ngày kết thúc không được trước ngày bắt đầu',
      );
    }
    const movie = await this.movieRepository.findOne({
      where: { id: dto.movieId },
    });
    if (!movie) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'MOVIE_NOT_FOUND',
        'Không tìm thấy phim đã chọn',
      );
    }
    return {
      movieId: movie.id,
      title: dto.title?.trim() || movie.title,
      imageUrl: dto.imageUrl ?? null,
      linkUrl: dto.linkUrl ?? null,
      sortOrder: dto.sortOrder,
      startDate,
      endDate,
      isActive: dto.isActive,
    };
  }

  private assertFound(affected: number | null | undefined): void {
    if (!affected) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'BANNER_NOT_FOUND',
        'Không tìm thấy banner',
      );
    }
  }
}
