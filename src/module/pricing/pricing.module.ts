import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TicketPrice } from '../ticket/entities/ticket-price.entity';
import { Holiday } from './entities/holiday.entity';
import { PriceSettings } from './entities/price-settings.entity';
import { PriceTimeSlot } from './entities/price-time-slot.entity';
import { PricingController } from './pricing.controller';
import { PricingService } from './pricing.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      TicketPrice,
      PriceSettings,
      PriceTimeSlot,
      Holiday,
    ]),
  ],
  controllers: [PricingController],
  providers: [PricingService],
  exports: [PricingService],
})
export class PricingModule {}
