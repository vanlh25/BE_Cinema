import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { ApiResponse } from '../../core/dto/ApiResponse.dto';
import { CustomException } from '../../core/exceptions/custom.exception';
import { IAuthenticatedUser } from '../../core/security/jwt/jwt-payload.interface';
import { assertCinemaScope } from '../../core/security/roles/staff-scope';
import { Booking } from './entities/booking.entity';
import { EBookingStatus } from './enums/booking.enum';

export interface IHandoverResult {
  concessionsDeliveredAt: Date;
}

/** Ghi nhận quầy đã giao bắp nước để khách không nhận hai lần. */
@Injectable()
export class ConcessionHandoverService {
  constructor(
    @InjectRepository(Booking)
    private readonly bookingRepository: Repository<Booking>,
  ) {}

  /**
   * Đánh dấu đã giao toàn bộ bắp nước của đơn.
   *
   * @throws CustomException (400) Khi đơn không có bắp nước hoặc chưa trả tiền
   * @throws CustomException (409) Khi bắp nước đã được giao trước đó
   */
  async deliver(
    bookingId: number,
    staff: IAuthenticatedUser,
  ): Promise<ApiResponse<IHandoverResult>> {
    // Bước 1: Kiểm tra đơn thuộc rạp của nhân viên và có bắp nước để giao
    const booking = await this.bookingRepository.findOne({
      where: { id: bookingId },
      relations: ['showtime', 'showtime.room', 'bookingConcessions'],
    });
    if (!booking) {
      throw new CustomException(
        HttpStatus.NOT_FOUND,
        'BOOKING_NOT_FOUND',
        'Không tìm thấy đơn đặt vé',
      );
    }
    assertCinemaScope(staff, booking.showtime.room.cinemaId);
    if (booking.bookingConcessions.length === 0) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'NO_CONCESSIONS',
        'Đơn này không có bắp nước',
      );
    }
    if (booking.status !== EBookingStatus.PAID) {
      throw new CustomException(
        HttpStatus.BAD_REQUEST,
        'BOOKING_NOT_PAID',
        'Đơn chưa thanh toán hoặc đã bị hủy nên không giao bắp nước',
      );
    }

    // Bước 2: Điều kiện nằm ngay trong lệnh UPDATE nên hai quầy bấm cùng lúc chỉ một nơi giao được
    const deliveredAt = new Date();
    const result = await this.bookingRepository.update(
      {
        id: bookingId,
        status: EBookingStatus.PAID,
        concessionsDeliveredAt: IsNull(),
      },
      {
        concessionsDeliveredAt: deliveredAt,
        concessionsDeliveredById: staff.id,
      },
    );
    if (result.affected !== 1) {
      throw new CustomException(
        HttpStatus.CONFLICT,
        'CONCESSIONS_ALREADY_DELIVERED',
        'Bắp nước của đơn này đã được giao hoặc đơn vừa bị hủy, vui lòng tra cứu lại',
      );
    }
    return new ApiResponse(true, 'Đã ghi nhận giao bắp nước', {
      concessionsDeliveredAt: deliveredAt,
    });
  }
}
