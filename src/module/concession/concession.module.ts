import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BookingConcession } from '../booking/entities/booking-concession.entity';
import { ConcessionController } from './concession.controller';
import { ConcessionService } from './concession.service';
import { ConcessionProduct } from './entities/concession-product.entity';

@Module({
  imports: [TypeOrmModule.forFeature([ConcessionProduct, BookingConcession])],
  controllers: [ConcessionController],
  providers: [ConcessionService],
  exports: [ConcessionService],
})
export class ConcessionModule {}
