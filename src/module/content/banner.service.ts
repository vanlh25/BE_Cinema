import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { PaginationQueryDto } from '../../core/dto/pagination-query.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { vietnamToday } from '../showtime/utils/vietnam-day';
import { SaveBannerDto } from './dto/content.dto';
import { Banner } from './entities/banner.entity';

export type PublicBanner = Pick<
  Banner,
  'id' | 'title' | 'imageUrl' | 'linkUrl'
>;

const MAX_HOME_BANNERS = 8;

@Injectable()
export class BannerService {
  constructor(
    @InjectRepository(Banner)
    private readonly bannerRepository: Repository<Banner>,
  ) {}

  /** Banner đang bật và trong thời gian hiển thị theo ngày Việt Nam. */
  async getActiveBanners(): Promise<ApiResponse<PublicBanner[]>> {
    const banners = await this.bannerRepository
      .createQueryBuilder('banner')
      .select([
        'banner.id',
        'banner.title',
        'banner.imageUrl',
        'banner.linkUrl',
      ])
      .where('banner.isActive = true')
      .andWhere('(banner.startDate IS NULL OR banner.startDate <= :today)')
      .andWhere('(banner.endDate IS NULL OR banner.endDate >= :today)', {
        today: vietnamToday(),
      })
      .orderBy('banner.sortOrder', 'ASC')
      .addOrderBy('banner.id', 'DESC')
      .take(MAX_HOME_BANNERS)
      .getMany();
    return new ApiResponse(true, 'Lấy banner thành công', banners);
  }

  async getBanners({
    page,
    pageSize,
  }: PaginationQueryDto): Promise<ApiResponse<Banner[]>> {
    const [banners, totalItems] = await this.bannerRepository.findAndCount({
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
    const banner = await this.bannerRepository.save(
      this.bannerRepository.create(this.toFields(dto)),
    );
    return new ApiResponse(true, 'Đã thêm banner', banner);
  }

  async updateBanner(
    id: number,
    dto: SaveBannerDto,
  ): Promise<ApiResponse<null>> {
    const { affected } = await this.bannerRepository.update(
      { id },
      this.toFields(dto),
    );
    this.assertFound(affected);
    return new ApiResponse(true, 'Đã lưu banner', null);
  }

  async deleteBanner(id: number): Promise<ApiResponse<null>> {
    const { affected } = await this.bannerRepository.delete({ id });
    this.assertFound(affected);
    return new ApiResponse(true, 'Đã xóa banner', null);
  }

  /** @throws CustomException (400) Khi ngày kết thúc trước ngày bắt đầu */
  private toFields(dto: SaveBannerDto): Omit<Banner, 'id' | 'createdAt'> {
    const startDate = dto.startDate?.slice(0, 10) ?? null;
    const endDate = dto.endDate?.slice(0, 10) ?? null;
    if (startDate && endDate && endDate < startDate) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'INVALID_DATE_RANGE',
        'Ngày kết thúc không được trước ngày bắt đầu',
      );
    }
    return {
      title: dto.title,
      imageUrl: dto.imageUrl,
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
