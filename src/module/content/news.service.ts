import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { PaginationQueryDto } from '../../core/dto/pagination-query.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { SaveNewsDto } from './dto/content.dto';
import { NewsPost } from './entities/news-post.entity';
import { toSlug } from './utils/slug';

export type NewsListItem = Pick<
  NewsPost,
  'id' | 'title' | 'slug' | 'summary' | 'coverUrl' | 'publishedAt'
>;

@Injectable()
export class NewsService {
  constructor(
    @InjectRepository(NewsPost)
    private readonly newsRepository: Repository<NewsPost>,
  ) {}

  async getPublishedNews({
    page,
    pageSize,
  }: PaginationQueryDto): Promise<ApiResponse<NewsListItem[]>> {
    const [items, totalItems] = await this.newsRepository.findAndCount({
      where: { isPublished: true },
      // Danh sách không cần tải toàn bộ nội dung bài
      select: ['id', 'title', 'slug', 'summary', 'coverUrl', 'publishedAt'],
      order: { publishedAt: 'DESC', id: 'DESC' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    return new ApiResponse(true, 'Lấy tin tức thành công', items, {
      page,
      pageSize,
      totalItems,
      totalPages: Math.ceil(totalItems / pageSize),
    });
  }

  /** @throws CustomException (404) Khi bài không có hoặc còn là bản nháp */
  async getPublishedPost(slug: string): Promise<ApiResponse<NewsPost>> {
    const post = await this.newsRepository.findOne({
      where: { slug, isPublished: true },
    });
    return new ApiResponse(
      true,
      'Lấy bài viết thành công',
      this.assertFound(post),
    );
  }

  /** Danh sách cho quản lý, gồm cả bản nháp và nội dung để mở form sửa. */
  async getAllNews({
    page,
    pageSize,
  }: PaginationQueryDto): Promise<ApiResponse<NewsPost[]>> {
    const [items, totalItems] = await this.newsRepository.findAndCount({
      order: { id: 'DESC' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    return new ApiResponse(true, 'Lấy danh sách tin tức thành công', items, {
      page,
      pageSize,
      totalItems,
      totalPages: Math.ceil(totalItems / pageSize),
    });
  }

  async createPost(dto: SaveNewsDto): Promise<ApiResponse<NewsPost>> {
    const post = await this.newsRepository.save(
      this.newsRepository.create({
        ...this.toFields(dto),
        slug: await this.findFreeSlug(dto.title),
        publishedAt: dto.isPublished ? new Date() : null,
      }),
    );
    return new ApiResponse(true, 'Đã thêm tin tức', post);
  }

  async updatePost(
    id: number,
    dto: SaveNewsDto,
  ): Promise<ApiResponse<NewsPost>> {
    const post = this.assertFound(
      await this.newsRepository.findOne({ where: { id } }),
    );
    Object.assign(post, this.toFields(dto));
    // Giữ ngày đăng lần đầu khi sửa hoặc gỡ rồi đăng lại
    if (dto.isPublished) {
      post.publishedAt ??= new Date();
    }
    return new ApiResponse(
      true,
      'Đã lưu tin tức',
      await this.newsRepository.save(post),
    );
  }

  async deletePost(id: number): Promise<ApiResponse<null>> {
    const { affected } = await this.newsRepository.delete({ id });
    this.assertFound(affected || null);
    return new ApiResponse(true, 'Đã xóa tin tức', null);
  }

  private toFields(
    dto: SaveNewsDto,
  ): Pick<
    NewsPost,
    'title' | 'summary' | 'content' | 'coverUrl' | 'isPublished'
  > {
    return {
      title: dto.title,
      summary: dto.summary,
      content: dto.content,
      coverUrl: dto.coverUrl ?? null,
      isPublished: dto.isPublished,
    };
  }

  /** Hai bài trùng tiêu đề thì bài sau có thêm số ở cuối địa chỉ. */
  private async findFreeSlug(title: string): Promise<string> {
    const base = toSlug(title);
    let slug = base;
    for (
      let suffix = 2;
      await this.newsRepository.existsBy({ slug });
      suffix++
    ) {
      slug = `${base}-${suffix}`;
    }
    return slug;
  }

  private assertFound<T>(value: T | null): T {
    if (value === null) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'NEWS_NOT_FOUND',
        'Không tìm thấy bài viết',
      );
    }
    return value;
  }
}
