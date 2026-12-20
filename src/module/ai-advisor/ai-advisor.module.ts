import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Movie } from '../movie/entities/movie.entity';
import { Showtime } from '../showtime/entities/showtime.entity';
import { AdvisorCatalogService } from './advisor-catalog.service';
import { AiAdvisorController } from './ai-advisor.controller';
import { AiAdvisorService } from './ai-advisor.service';
import { anthropicProvider } from './anthropic.provider';

@Module({
  imports: [TypeOrmModule.forFeature([Movie, Showtime])],
  controllers: [AiAdvisorController],
  providers: [AiAdvisorService, AdvisorCatalogService, anthropicProvider],
})
export class AiAdvisorModule {}
