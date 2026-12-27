import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CloudinaryModule } from '../cloudinary/cloudinary.module';
import { Promotion } from '../promotion/entities/promotion.entity';
import { Showtime } from '../showtime/entities/showtime.entity';
import { ShowtimeModule } from '../showtime/showtime.module';
import { Movie } from './entities/movie.entity';
import { MovieController } from './movie.controller';
import { MovieService } from './movie.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Movie, Showtime, Promotion]),
    CloudinaryModule,
    ShowtimeModule,
  ],
  controllers: [MovieController],
  providers: [MovieService],
})
export class MovieModule {}
