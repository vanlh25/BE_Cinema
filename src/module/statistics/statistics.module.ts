import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Booking } from '../booking/entities/booking.entity';
import { Cinema } from '../cinema/entities/cinema.entity';
import { Movie } from '../movie/entities/movie.entity';
import { Showtime } from '../showtime/entities/showtime.entity';
import { Ticket } from '../ticket/entities/ticket.entity';
import { StatisticsController } from './statistics.controller';
import { SalesReportService } from './sales-report.service';
import { StatisticsService } from './statistics.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Booking, Ticket, Showtime, Movie, Cinema]),
  ],
  controllers: [StatisticsController],
  providers: [StatisticsService, SalesReportService],
  exports: [StatisticsService],
})
export class StatisticsModule {}
