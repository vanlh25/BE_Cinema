import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Movie } from '../movie/entities/movie.entity';
import { FavoriteMovie } from './entities/favorite-movie.entity';
import { FavoriteController } from './favorite.controller';
import { FavoriteService } from './favorite.service';

@Module({
  imports: [TypeOrmModule.forFeature([FavoriteMovie, Movie])],
  controllers: [FavoriteController],
  providers: [FavoriteService],
})
export class FavoriteModule {}
