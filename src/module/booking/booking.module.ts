import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { Seat } from '../cinema/entities/seat.entity';
import { ConcessionProduct } from '../concession/entities/concession-product.entity';
import { Promotion } from '../promotion/entities/promotion.entity';
import { Showtime } from '../showtime/entities/showtime.entity';
import { TicketPrice } from '../ticket/entities/ticket-price.entity';
import { Ticket } from '../ticket/entities/ticket.entity';
import { User } from '../users/entities/user.entity';
import { BookingController } from './booking.controller';
import { BookingService } from './booking.service';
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
      TicketPrice,
      Showtime,
      ConcessionProduct,
      Promotion,
      User,
    ]),
    AuthModule,
  ],
  controllers: [BookingController],
  providers: [BookingService, GuestSessionService, SeatGateway],
  exports: [BookingService, SeatGateway],
})
export class BookingModule {}
