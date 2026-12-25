import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport } from 'nodemailer';
import { ENV_VARS } from '../../constants/env.constants';
import { MAIL_TRANSPORT, MailService } from './mail.service';

const DEFAULT_MAIL_PORT = 587;
const IMPLICIT_TLS_PORT = 465;

@Module({
  providers: [
    {
      provide: MAIL_TRANSPORT,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        // Ép kiểu số nguyên cho MAIL_PORT vì giá trị đọc từ .env luôn là string ở runtime
        const port =
          Number(config.get<string>(ENV_VARS.MAIL_PORT)) || DEFAULT_MAIL_PORT;

        return createTransport(
          {
            host: config.get<string>(ENV_VARS.MAIL_HOST),
            port,
            secure: port === IMPLICIT_TLS_PORT,
            auth: {
              user: config.get<string>(ENV_VARS.MAIL_USER),
              pass: config.get<string>(ENV_VARS.MAIL_PASS),
            },
          },
          { from: config.get<string>(ENV_VARS.MAIL_FROM) },
        );
      },
    },
    MailService,
  ],
  exports: [MailService],
})
export class MailModule {}
