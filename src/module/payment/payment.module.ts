import { forwardRef, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BookingModule } from '../booking/booking.module';
import { Booking } from '../booking/entities/booking.entity';
import { SeatHold } from '../booking/entities/seat-hold.entity';
import { ShiftModule } from '../shift/shift.module';
import { MailModule } from '../mails/mail.module';
import { TicketModule } from '../ticket/ticket.module';
import { PaymentTransaction } from './entities/payment-transaction.entity';
import { Payment } from './entities/payment.entity';
import { GuestOrderController } from './guest-order.controller';
import { GuestOrderService } from './services/guest-order.service';
import { PaymentController } from './payment.controller';
import { PaymentService } from './payment.service';
import { MomoService } from './services/momo.service';
import { CancelledShowtimeService } from './services/cancelled-showtime.service';
import { PaymentReconcileService } from './services/payment-reconcile.service';
import { PaymentSettlementService } from './services/payment-settlement.service';
import { PaypalService } from './services/paypal.service';
import { StripeService } from './services/stripe.service';
import { TicketEmailService } from './services/ticket-email.service';
import { VnpayService } from './services/vnpay.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Payment, PaymentTransaction, Booking, SeatHold]),
    TicketModule,
    forwardRef(() => BookingModule),
    MailModule,
    ShiftModule,
  ],
  controllers: [PaymentController, GuestOrderController],
  providers: [
    PaymentService,
    PaymentSettlementService,
    PaymentReconcileService,
    CancelledShowtimeService,
    MomoService,
    VnpayService,
    PaypalService,
    StripeService,
    GuestOrderService,
    TicketEmailService,
  ],
  exports: [PaymentService],
})
export class PaymentModule {}
