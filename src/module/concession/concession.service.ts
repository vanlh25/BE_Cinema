import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { BookingConcession } from '../booking/entities/booking-concession.entity';
import {
  CreateConcessionProductDto,
  GetConcessionsQueryDto,
  UpdateConcessionProductDto,
} from './dto/concession.dto';
import { ConcessionProduct } from './entities/concession-product.entity';

@Injectable()
export class ConcessionService {
  constructor(
    @InjectRepository(ConcessionProduct)
    private readonly productRepository: Repository<ConcessionProduct>,
    @InjectRepository(BookingConcession)
    private readonly bookingConcessionRepository: Repository<BookingConcession>,
  ) {}

  async create(
    dto: CreateConcessionProductDto,
  ): Promise<ApiResponse<ConcessionProduct>> {
    const product = this.productRepository.create({
      name: dto.name.trim(),
      description: dto.description?.trim() || null,
      imageUrl: dto.imageUrl?.trim() || null,
      price: dto.price,
      stockQuantity: dto.stockQuantity ?? 0,
      isActive: dto.isActive ?? true,
    });
    const saved = await this.productRepository.save(product);
    return new ApiResponse(true, 'Tạo sản phẩm bắp nước thành công', saved);
  }

  /**
   * Lấy danh sách sản phẩm bắp nước có phân trang và hỗ trợ lọc theo từ khóa, tồn kho, trạng thái.
   */
  async findAll(
    query: GetConcessionsQueryDto,
  ): Promise<ApiResponse<ConcessionProduct[]>> {
    const { page, pageSize, search, inStockOnly, includeInactive } = query;
    const skip = (page - 1) * pageSize;

    const qb = this.productRepository
      .createQueryBuilder('product')
      .orderBy('product.id', 'DESC')
      .skip(skip)
      .take(pageSize);

    // Mặc định chỉ hiển thị sản phẩm đang kinh doanh cho khách hàng; Admin truyền includeInactive=true để xem tất cả
    if (!includeInactive) {
      qb.andWhere('product.isActive = :isActive', { isActive: true });
    }

    if (inStockOnly) {
      qb.andWhere('product.stockQuantity > 0');
    }

    if (search && search.trim().length > 0) {
      const escapedSearch = search
        .trim()
        .replace(/[\\%_]/g, (char) => `\\${char}`);
      qb.andWhere(`product.name ILIKE :search ESCAPE '\\'`, {
        search: `%${escapedSearch}%`,
      });
    }

    const [products, totalItems] = await qb.getManyAndCount();
    const totalPages = Math.ceil(totalItems / pageSize);

    return new ApiResponse(
      true,
      'Lấy danh sách sản phẩm thành công',
      products,
      { page, pageSize, totalItems, totalPages },
    );
  }

  async findOne(id: number): Promise<ApiResponse<ConcessionProduct>> {
    const product = await this.productRepository.findOne({ where: { id } });
    if (!product) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'PRODUCT_NOT_FOUND',
        'Không tìm thấy sản phẩm',
      );
    }
    return new ApiResponse(true, 'Lấy thông tin sản phẩm thành công', product);
  }

  async update(
    id: number,
    dto: UpdateConcessionProductDto,
  ): Promise<ApiResponse<ConcessionProduct>> {
    const product = await this.productRepository.findOne({ where: { id } });
    if (!product) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'PRODUCT_NOT_FOUND',
        'Không tìm thấy sản phẩm',
      );
    }

    if (dto.name !== undefined) product.name = dto.name.trim();
    if (dto.description !== undefined) {
      product.description = dto.description ? dto.description.trim() : null;
    }
    if (dto.imageUrl !== undefined) {
      product.imageUrl = dto.imageUrl ? dto.imageUrl.trim() : null;
    }
    if (dto.price !== undefined) product.price = dto.price;
    if (dto.stockQuantity !== undefined) {
      product.stockQuantity = dto.stockQuantity;
    }
    if (dto.isActive !== undefined) product.isActive = dto.isActive;

    const updated = await this.productRepository.save(product);
    return new ApiResponse(true, 'Cập nhật sản phẩm thành công', updated);
  }

  /**
   * Xóa sản phẩm nếu chưa từng phát sinh đơn hàng, ngược lại ngừng kinh doanh mềm (isActive = false)
   * để bảo toàn lịch sử đơn đặt vé và tránh lỗi khóa ngoại PostgreSQL.
   */
  async remove(id: number): Promise<ApiResponse<null>> {
    const product = await this.productRepository.findOne({ where: { id } });
    if (!product) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'PRODUCT_NOT_FOUND',
        'Không tìm thấy sản phẩm',
      );
    }

    const usageCount = await this.bookingConcessionRepository.count({
      where: { productId: id },
    });

    if (usageCount > 0) {
      product.isActive = false;
      await this.productRepository.save(product);
      return new ApiResponse(
        true,
        'Sản phẩm đã có trong lịch sử đơn hàng nên đã được chuyển sang ngừng kinh doanh',
        null,
      );
    }

    await this.productRepository.remove(product);
    return new ApiResponse(true, 'Xóa sản phẩm thành công', null);
  }
}
