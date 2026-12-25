import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ENV_VARS } from '../../constants/env.constants';
import { JwtStrategy } from '../../core/security/jwt/jwt.strategy';
import { MailModule } from '../mails/mail.module';
import { User } from '../users/entities/user.entity';
import { AuthController } from './auth.controller';
import { GoogleIdentityService } from './google-identity.service';
import { AuthService, parseDurationToSeconds } from './auth.service';

const DEFAULT_ACCESS_EXPIRES_SECONDS = 15 * 60;

@Module({
  imports: [
    TypeOrmModule.forFeature([User]),
    PassportModule,
    MailModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const accessSecret = configService.get<string>(
          ENV_VARS.JWT_ACCESS_SECRET,
        );
        if (!accessSecret) {
          throw new Error(
            'Thiếu cấu hình JWT_ACCESS_SECRET trong biến môi trường',
          );
        }

        const expiresInSeconds = parseDurationToSeconds(
          configService.get<string>(ENV_VARS.JWT_ACCESS_EXPIRES_IN),
          DEFAULT_ACCESS_EXPIRES_SECONDS,
        );

        return {
          secret: accessSecret,
          signOptions: {
            expiresIn: expiresInSeconds,
          },
        };
      },
    }),
  ],
  providers: [AuthService, GoogleIdentityService, JwtStrategy],
  controllers: [AuthController],
  exports: [AuthService, JwtModule],
})
export class AuthModule {}
