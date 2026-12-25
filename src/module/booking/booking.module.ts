import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { Seat } from '../cinema/entities/seat.entity';
import { ConcessionProduct } from '../concession/entities/concession-product.entity';
import { ConcessionStock } from '../concession/entities/concession-stock.entity';
import { PricingModule } from '../pricing/pricing.module';
import { Promotion } from '../promotion/entities/promotion.entity';
import { Showtime } from '../showtime/entities/showtime.entity';
import { Ticket } from '../ticket/entities/ticket.entity';
import { User } from '../users/entities/user.entity';
import { BookingController } from './booking.controller';
import { BookingService } from './booking.service';
import { ConcessionHandoverService } from './concession-handover.service';
import { BookingConcession } from './entities/booking-concession.entity';
import { Booking } from './entities/booking.entity';
import { SeatHold } from './entities/seat-hold.entity';
import { GuestSessionService } from './guest-session.service';
import { SeatGateway } from './seat.gateway';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Booking,
      BookingConcession,
      SeatHold,
      Seat,
      Ticket,
      Showtime,
      ConcessionProduct,
      ConcessionStock,
      Promotion,
      User,
    ]),
    AuthModule,
    PricingModule,
  ],
  controllers: [BookingController],
  providers: [
    BookingService,
    ConcessionHandoverService,
    GuestSessionService,
    SeatGateway,
  ],
  exports: [BookingService, SeatGateway],
})
export class BookingModule {}
