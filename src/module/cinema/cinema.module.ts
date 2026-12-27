import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SeatHold } from '../booking/entities/seat-hold.entity';
import { Showtime } from '../showtime/entities/showtime.entity';
import { CloudinaryModule } from '../cloudinary/cloudinary.module';
import { ShowtimeModule } from '../showtime/showtime.module';
import { Ticket } from '../ticket/entities/ticket.entity';
import { CinemaController } from './cinema.controller';
import { CinemaService } from './cinema.service';
import { Cinema } from './entities/cinema.entity';
import { RoomTypeConfig } from './entities/room-type-config.entity';
import { Room } from './entities/room.entity';
import { Seat } from './entities/seat.entity';
import { RoomLayoutService } from './room-layout.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Cinema,
      Room,
      Seat,
      RoomTypeConfig,
      Showtime,
      Ticket,
      SeatHold,
    ]),
    ShowtimeModule,
    CloudinaryModule,
  ],
  controllers: [CinemaController],
  providers: [CinemaService, RoomLayoutService],
  exports: [CinemaService],
})
export class CinemaModule {}
