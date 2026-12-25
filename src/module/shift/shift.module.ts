import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Cinema } from '../cinema/entities/cinema.entity';
import { Payment } from '../payment/entities/payment.entity';
import { CounterShift } from './entities/counter-shift.entity';
import { ShiftController } from './shift.controller';
import { ShiftService } from './shift.service';

@Module({
  imports: [TypeOrmModule.forFeature([CounterShift, Payment, Cinema])],
  controllers: [ShiftController],
  providers: [ShiftService],
  exports: [ShiftService],
})
export class ShiftModule {}
