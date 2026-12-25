import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CloudinaryModule } from '../cloudinary/cloudinary.module';
import { BannerService } from './banner.service';
import { ContentController } from './content.controller';
import { Banner } from './entities/banner.entity';
import { NewsPost } from './entities/news-post.entity';
import { NewsService } from './news.service';

@Module({
  imports: [TypeOrmModule.forFeature([Banner, NewsPost]), CloudinaryModule],
  controllers: [ContentController],
  providers: [BannerService, NewsService],
})
export class ContentModule {}
