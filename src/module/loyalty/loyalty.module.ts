import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Promotion } from '../promotion/entities/promotion.entity';
import { User } from '../users/entities/user.entity';
import { BirthdayGiftService } from './birthday-gift.service';
import { PointTransaction } from './entities/point-transaction.entity';
import { LoyaltyController } from './loyalty.controller';
import { LoyaltyService } from './loyalty.service';

@Module({
  imports: [TypeOrmModule.forFeature([User, Promotion, PointTransaction])],
  controllers: [LoyaltyController],
  providers: [LoyaltyService, BirthdayGiftService],
})
export class LoyaltyModule {}
