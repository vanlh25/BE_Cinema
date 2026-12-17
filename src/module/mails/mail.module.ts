import { Module } from '@nestjs/common';
import { MailerModule } from '@nestjs-modules/mailer';
import { ConfigService } from '@nestjs/config';
import { ENV_VARS } from '../../constants/env.constants';
import { MailService } from './mail.service';

@Module({
  imports: [
    MailerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        // Ép kiểu số nguyên cho MAIL_PORT vì giá trị đọc từ .env luôn là string ở runtime
        const mailPort =
          Number(config.get<string>(ENV_VARS.MAIL_PORT)) || 587;

        return {
          transport: {
            host: config.get<string>(ENV_VARS.MAIL_HOST),
            port: mailPort,
            secure: mailPort === 465,
            auth: {
              user: config.get<string>(ENV_VARS.MAIL_USER),
              pass: config.get<string>(ENV_VARS.MAIL_PASS),
            },
          },
          defaults: {
            from: config.get<string>(ENV_VARS.MAIL_FROM),
          },
        };
      },
    }),
  ],
  providers: [MailService],
  exports: [MailerModule, MailService],
})
export class MailModule {}
