import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { BookingConcession } from '../booking/entities/booking-concession.entity';
import { Cinema } from '../cinema/entities/cinema.entity';
import {
  AdjustStocksDto,
  CreateConcessionProductDto,
  GetConcessionsQueryDto,
  UpdateConcessionProductDto,
} from './dto/concession.dto';
import { ConcessionProduct } from './entities/concession-product.entity';
import { ConcessionStock } from './entities/concession-stock.entity';

export type ConcessionView = ConcessionProduct & { stockQuantity: number };

export interface ICinemaStock {
  cinemaId: number;
  cinemaName: string;
  quantity: number;
}

@Injectable()
export class ConcessionService {
  constructor(
    @InjectRepository(ConcessionProduct)
    private readonly productRepository: Repository<ConcessionProduct>,
    @InjectRepository(BookingConcession)
    private readonly bookingConcessionRepository: Repository<BookingConcession>,
    @InjectRepository(ConcessionStock)
    private readonly stockRepository: Repository<ConcessionStock>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  /** Tạo sản phẩm và nhập cùng một số lượng ban đầu cho mọi rạp. */
  async create(
    dto: CreateConcessionProductDto,
  ): Promise<ApiResponse<ConcessionView>> {
    const quantity = dto.stockQuantity ?? 0;
    const saved = await this.dataSource.transaction(async (manager) => {
      const product = await manager.save(
        ConcessionProduct,
        manager.create(ConcessionProduct, {
          name: dto.name.trim(),
          description: dto.description?.trim() || null,
          imageUrl: dto.imageUrl?.trim() || null,
          price: dto.price,
          isActive: dto.isActive ?? true,
        }),
      );
      const cinemas = await manager.find(Cinema, { select: ['id'] });
      await manager.insert(
        ConcessionStock,
        cinemas.map((cinema) => ({
          cinemaId: cinema.id,
          productId: product.id,
          quantity,
        })),
      );
      return { product, total: quantity * cinemas.length };
    });
    return new ApiResponse(true, 'Tạo sản phẩm bắp nước thành công', {
      ...saved.product,
      stockQuantity: saved.total,
    });
  }

  /**
   * Lấy danh sách sản phẩm bắp nước có phân trang và hỗ trợ lọc theo từ khóa, tồn kho, trạng thái.
   * Tồn kho là của rạp trong bộ lọc, hoặc tổng mọi rạp khi không chọn rạp.
   */
  async findAll(
    query: GetConcessionsQueryDto,
  ): Promise<ApiResponse<ConcessionView[]>> {
    const { page, pageSize, search, inStockOnly, includeInactive, cinemaId } =
      query;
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
      qb.andWhere(
        `EXISTS (SELECT 1 FROM "concession_stocks" s WHERE s."productId" = product.id AND s."quantity" > 0${cinemaId ? ' AND s."cinemaId" = :cinemaId' : ''})`,
        { cinemaId },
      );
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
      await this.attachStock(products, cinemaId),
      { page, pageSize, totalItems, totalPages },
    );
  }

  async findOne(id: number): Promise<ApiResponse<ConcessionView>> {
    const product = await this.findProductOrThrow(id);
    const [view] = await this.attachStock([product]);
    return new ApiResponse(true, 'Lấy thông tin sản phẩm thành công', view);
  }

  /** Tồn kho của một sản phẩm ở từng rạp, kể cả rạp chưa từng nhập hàng. */
  async getStocks(productId: number): Promise<ApiResponse<ICinemaStock[]>> {
    await this.findProductOrThrow(productId);
    const [cinemas, stocks] = await Promise.all([
      this.dataSource
        .getRepository(Cinema)
        .find({ select: ['id', 'name'], order: { name: 'ASC' } }),
      this.stockRepository.find({ where: { productId } }),
    ]);
    const quantityByCinema = new Map(
      stocks.map((stock) => [stock.cinemaId, stock.quantity]),
    );
    return new ApiResponse(
      true,
      'Lấy tồn kho theo rạp thành công',
      cinemas.map((cinema) => ({
        cinemaId: cinema.id,
        cinemaName: cinema.name,
        quantity: quantityByCinema.get(cinema.id) ?? 0,
      })),
    );
  }

  /**
   * Nhập thêm hoặc giảm kho của từng rạp. Nhận phần thay đổi nên không ghi đè số vừa bán ra.
   *
   * @throws CustomException (409) Khi phần giảm lớn hơn số còn lại; không rạp nào bị thay đổi
   */
  async adjustStocks(
    productId: number,
    dto: AdjustStocksDto,
  ): Promise<ApiResponse<ICinemaStock[]>> {
    await this.findProductOrThrow(productId);
    const cinemaIds = dto.changes.map((item) => item.cinemaId);
    await this.dataSource.transaction(async (manager) => {
      const cinemaCount = await manager.count(Cinema, {
        where: { id: In(cinemaIds) },
      });
      if (cinemaCount !== cinemaIds.length) {
        throw new CustomException(
          HttpStatus.NOT_FOUND,
          'CINEMA_NOT_FOUND',
          'Không tìm thấy rạp',
        );
      }
      // Rạp mới chưa có dòng tồn kho nên tạo trước, rồi mới cộng trừ nguyên tử
      await manager
        .createQueryBuilder()
        .insert()
        .into(ConcessionStock)
        .values(cinemaIds.map((cinemaId) => ({ cinemaId, productId })))
        .orIgnore()
        .execute();
      const changes = [...dto.changes].sort((a, b) => a.cinemaId - b.cinemaId);
      for (const { cinemaId, change } of changes) {
        const result = await manager
          .createQueryBuilder()
          .update(ConcessionStock)
          .set({ quantity: () => '"quantity" + :change' })
          .where(
            '"cinemaId" = :cinemaId AND "productId" = :productId AND "quantity" + :change >= 0',
            { cinemaId, productId, change },
          )
          .execute();
        if (result.affected !== 1) {
          throw new CustomException(
            HttpStatus.CONFLICT,
            'STOCK_NOT_ENOUGH',
            'Kho vừa thay đổi và không còn đủ để giảm số này, vui lòng tải lại',
          );
        }
      }
    });
    return this.getStocks(productId);
  }

  async update(
    id: number,
    dto: UpdateConcessionProductDto,
  ): Promise<ApiResponse<ConcessionView>> {
    const product = await this.findProductOrThrow(id);

    if (dto.name !== undefined) product.name = dto.name.trim();
    if (dto.description !== undefined) {
      product.description = dto.description ? dto.description.trim() : null;
    }
    if (dto.imageUrl !== undefined) {
      product.imageUrl = dto.imageUrl ? dto.imageUrl.trim() : null;
    }
    if (dto.price !== undefined) product.price = dto.price;
    if (dto.isActive !== undefined) product.isActive = dto.isActive;

    const updated = await this.productRepository.save(product);
    const [view] = await this.attachStock([updated]);
    return new ApiResponse(true, 'Cập nhật sản phẩm thành công', view);
  }

  /**
   * Xóa sản phẩm nếu chưa từng phát sinh đơn hàng, ngược lại ngừng kinh doanh mềm (isActive = false)
   * để bảo toàn lịch sử đơn đặt vé và tránh lỗi khóa ngoại PostgreSQL.
   */
  async remove(id: number): Promise<ApiResponse<null>> {
    const product = await this.findProductOrThrow(id);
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
  // ─── PRIVATE HELPERS ──────────────────────────────────────────────────

  private async findProductOrThrow(id: number): Promise<ConcessionProduct> {
    const product = await this.productRepository.findOne({ where: { id } });
    if (!product) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'PRODUCT_NOT_FOUND',
        'Không tìm thấy sản phẩm',
      );
    }
    return product;
  }

  /** Gắn số tồn cho cả trang bằng một truy vấn. */
  private async attachStock(
    products: ConcessionProduct[],
    cinemaId?: number,
  ): Promise<ConcessionView[]> {
    if (products.length === 0) {
      return [];
    }
    const stocks = await this.stockRepository.find({
      where: {
        productId: In(products.map((product) => product.id)),
        ...(cinemaId ? { cinemaId } : {}),
      },
    });
    const totals = new Map<number, number>();
    for (const { productId, quantity } of stocks) {
      totals.set(productId, (totals.get(productId) ?? 0) + quantity);
    }
    return products.map((product) => ({
      ...product,
      stockQuantity: totals.get(product.id) ?? 0,
    }));
  }
}
