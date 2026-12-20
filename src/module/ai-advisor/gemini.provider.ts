import { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import { ENV_VARS } from '../../constants/env.constants';
import {
  AI_MAX_RETRIES,
  AI_REQUEST_TIMEOUT_MS,
  ANTHROPIC_CLIENT,
} from './ai-advisor.constants';

/** Trả về null khi chưa cấu hình key để server vẫn khởi động được. */
export const anthropicProvider: Provider = {
  provide: ANTHROPIC_CLIENT,
  inject: [ConfigService],
  useFactory: (config: ConfigService): Anthropic | null => {
    const apiKey = config.get<string>(ENV_VARS.ANTHROPIC_API_KEY)?.trim();
    return apiKey
      ? new Anthropic({
          apiKey,
          timeout: AI_REQUEST_TIMEOUT_MS,
          maxRetries: AI_MAX_RETRIES,
        })
      : null;
  },
};
