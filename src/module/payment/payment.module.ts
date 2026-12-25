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
import { Refund } from './entities/refund.entity';
import { ScheduleChange } from './entities/schedule-change.entity';
import { GuestOrderController } from './guest-order.controller';
import { GuestOrderService } from './services/guest-order.service';
import { PaymentController } from './payment.controller';
import { PaymentService } from './payment.service';
import { RefundController } from './refund.controller';
import { RefundDeskService } from './services/refund-desk.service';
import { RefundService } from './services/refund.service';
import { ScheduleChangeService } from './services/schedule-change.service';
import { MomoService } from './services/momo.service';
import { PaymentReconcileService } from './services/payment-reconcile.service';
import { PaymentSettlementService } from './services/payment-settlement.service';
import { PaypalService } from './services/paypal.service';
import { StripeService } from './services/stripe.service';
import { TicketEmailService } from './services/ticket-email.service';
import { VnpayService } from './services/vnpay.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Payment,
      PaymentTransaction,
      Refund,
      ScheduleChange,
      Booking,
      SeatHold,
    ]),
    TicketModule,
    forwardRef(() => BookingModule),
    MailModule,
    ShiftModule,
  ],
  controllers: [PaymentController, RefundController, GuestOrderController],
  providers: [
    PaymentService,
    PaymentSettlementService,
    PaymentReconcileService,
    MomoService,
    VnpayService,
    PaypalService,
    StripeService,
    RefundService,
    RefundDeskService,
    ScheduleChangeService,
    GuestOrderService,
    TicketEmailService,
  ],
  exports: [PaymentService],
})
export class PaymentModule {}
