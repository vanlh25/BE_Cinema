import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Movie } from '../movie/entities/movie.entity';
import { Showtime } from '../showtime/entities/showtime.entity';
import { AdvisorCatalogService } from './advisor-catalog.service';
import { AiAdvisorController } from './ai-advisor.controller';
import { AiAdvisorService } from './ai-advisor.service';
import { ChatHistoryService } from './chat-history.service';
import { AiChatMessage } from './entities/ai-chat-message.entity';
import { AiChat } from './entities/ai-chat.entity';
import { geminiProvider } from './gemini.provider';

@Module({
  imports: [TypeOrmModule.forFeature([Movie, Showtime, AiChat, AiChatMessage])],
  controllers: [AiAdvisorController],
  providers: [
    AiAdvisorService,
    AdvisorCatalogService,
    ChatHistoryService,
    geminiProvider,
  ],
})
export class AiAdvisorModule {}
