import { Repository } from 'typeorm';
import { Booking } from '../booking/entities/booking.entity';
import { MovieReview } from './entities/movie-review.entity';
import { ReviewService } from './review.service';

describe('ReviewService', () => {
  const upsert = jest.fn();
  const remove = jest.fn();
  let hasWatched = true;
  const conditions: string[] = [];
  const builder = {
    innerJoin: () => builder,
    where: (sql: string) => (conditions.push(sql), builder),
    andWhere: (sql: string) => (conditions.push(sql), builder),
    getExists: () => Promise.resolve(hasWatched),
  };
  const service = new ReviewService(
    { upsert, delete: remove } as unknown as Repository<MovieReview>,
    { createQueryBuilder: () => builder } as unknown as Repository<Booking>,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    conditions.length = 0;
  });

  it('lets only customers whose show has ended write a review', async () => {
    hasWatched = false;
    await expect(service.saveReview(9, 3, { rating: 5 })).rejects.toMatchObject(
      { status: 403 },
    );
    expect(upsert).not.toHaveBeenCalled();
    expect(conditions.join(' ')).toContain('movieEndTime < now()');
  });

  it('keeps a hidden review hidden when its author edits it', async () => {
    hasWatched = true;
    await service.saveReview(9, 3, { rating: 4, comment: '' });
    expect(upsert).toHaveBeenCalledWith(
      { userId: 9, movieId: 3, rating: 4, comment: null },
      ['userId', 'movieId'],
    );
  });

  it('does not let the author delete a hidden review to post it again', async () => {
    remove.mockResolvedValue({ affected: 0 });
    await expect(service.deleteMyReview(9, 3)).rejects.toMatchObject({
      status: 404,
    });
    expect(remove).toHaveBeenCalledWith({
      userId: 9,
      movieId: 3,
      isHidden: false,
    });
  });
});
