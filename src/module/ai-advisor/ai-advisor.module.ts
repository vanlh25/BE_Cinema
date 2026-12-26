import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Cinema } from '../cinema/entities/cinema.entity';
import { ConcessionProduct } from '../concession/entities/concession-product.entity';
import { Movie } from '../movie/entities/movie.entity';
import { PricingModule } from '../pricing/pricing.module';
import { Promotion } from '../promotion/entities/promotion.entity';
import { Showtime } from '../showtime/entities/showtime.entity';
import { ShowtimeModule } from '../showtime/showtime.module';
import { AdvisorCatalogService } from './advisor-catalog.service';
import { AdvisorUserContextService } from './advisor-user-context.service';
import { AiAdvisorController } from './ai-advisor.controller';
import { AiAdvisorService } from './ai-advisor.service';
import { ChatHistoryService } from './chat-history.service';
import { AiChatMessage } from './entities/ai-chat-message.entity';
import { AiChat } from './entities/ai-chat.entity';
import { geminiProvider } from './gemini.provider';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Movie,
      Showtime,
      Cinema,
      Promotion,
      ConcessionProduct,
      AiChat,
      AiChatMessage,
    ]),
    ShowtimeModule,
    PricingModule,
  ],
  controllers: [AiAdvisorController],
  providers: [
    AiAdvisorService,
    AdvisorCatalogService,
    AdvisorUserContextService,
    ChatHistoryService,
    geminiProvider,
  ],
})
export class AiAdvisorModule {}
