import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Booking } from '../booking/entities/booking.entity';
import { Room } from '../cinema/entities/room.entity';
import { Movie } from '../movie/entities/movie.entity';
import { PricingModule } from '../pricing/pricing.module';
import { Ticket } from '../ticket/entities/ticket.entity';
import { Showtime } from './entities/showtime.entity';
import { ShowtimeAvailabilityService } from './showtime-availability.service';
import { ShowtimeImpactService } from './showtime-impact.service';
import { ShowtimeController } from './showtime.controller';
import { ShowtimeSchedulerService } from './showtime.scheduler';
import { ShowtimeService } from './showtime.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Showtime, Movie, Room, Booking, Ticket]),
    PricingModule,
  ],
  controllers: [ShowtimeController],
  providers: [
    ShowtimeService,
    ShowtimeAvailabilityService,
    ShowtimeSchedulerService,
    ShowtimeImpactService,
  ],
  exports: [
    ShowtimeService,
    ShowtimeImpactService,
    ShowtimeAvailabilityService,
  ],
})
export class ShowtimeModule {}
