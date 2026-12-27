import { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleGenAI } from '@google/genai';
import { ENV_VARS } from '../../constants/env.constants';
import {
  AI_MAX_ATTEMPTS,
  AI_REQUEST_TIMEOUT_MS,
  GEMINI_CLIENT,
} from './ai-advisor.constants';

/** Trả về null khi chưa cấu hình key để server vẫn khởi động được. */
export const geminiProvider: Provider = {
  provide: GEMINI_CLIENT,
  inject: [ConfigService],
  useFactory: (config: ConfigService): GoogleGenAI | null => {
    const apiKey = config.get<string>(ENV_VARS.GEMINI_API_KEY)?.trim();
    return apiKey
      ? new GoogleGenAI({
          apiKey,
          // v1beta nhận đủ systemInstruction, JSON schema và thinkingConfig
          apiVersion: 'v1beta',
          httpOptions: {
            timeout: AI_REQUEST_TIMEOUT_MS,
            retryOptions: { attempts: AI_MAX_ATTEMPTS },
          },
        })
      : null;
  },
};
