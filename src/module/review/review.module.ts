import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Booking } from '../booking/entities/booking.entity';
import { MovieReview } from './entities/movie-review.entity';
import { ReviewController } from './review.controller';
import { ReviewService } from './review.service';

@Module({
  imports: [TypeOrmModule.forFeature([MovieReview, Booking])],
  controllers: [ReviewController],
  providers: [ReviewService],
})
export class ReviewModule {}
