import { EntityManager } from 'typeorm';
import { ConcessionStock } from '../entities/concession-stock.entity';

interface IStockLine {
  productId: number;
  quantity: number;
}

/**
 * Trừ kho của một rạp bằng một lệnh nguyên tử.
 *
 * @returns false khi rạp không còn đủ hàng hoặc sản phẩm đã ngừng bán
 */
export async function takeStock(
  manager: EntityManager,
  cinemaId: number,
  { productId, quantity }: IStockLine,
): Promise<boolean> {
  const result = await manager
    .createQueryBuilder()
    .update(ConcessionStock)
    .set({ quantity: () => '"quantity" - :quantity' })
    .where(
      `"cinemaId" = :cinemaId AND "productId" = :productId AND "quantity" >= :quantity
       AND EXISTS (SELECT 1 FROM "concession_products" p WHERE p."id" = :productId AND p."isActive" = true)`,
      { cinemaId, productId, quantity },
    )
    .execute();
  return result.affected === 1;
}

/** Trả hàng về kho của rạp, theo productId tăng dần để hai giao dịch song song không khóa chéo nhau. */
export async function returnStock(
  manager: EntityManager,
  cinemaId: number,
  lines: IStockLine[],
): Promise<void> {
  const sorted = [...lines].sort((a, b) => a.productId - b.productId);
  for (const { productId, quantity } of sorted) {
    await manager
      .createQueryBuilder()
      .update(ConcessionStock)
      .set({ quantity: () => '"quantity" + :quantity' })
      .where('"cinemaId" = :cinemaId AND "productId" = :productId', {
        cinemaId,
        productId,
        quantity,
      })
      .execute();
  }
}
