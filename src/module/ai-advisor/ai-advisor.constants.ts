export const DEFAULT_AI_MODEL = 'gemini-3.5-flash-lite';
export const GEMINI_CLIENT = Symbol('GEMINI_CLIENT');

export const AI_REQUEST_TIMEOUT_MS = 30_000;
export const AI_MAX_ATTEMPTS = 2;
// Bao gồm cả phần model suy nghĩ lẫn câu trả lời
export const AI_MAX_OUTPUT_TOKENS = 4000;

export const MAX_MESSAGE_LENGTH = 500;
export const MAX_HISTORY_ITEMS = 10;
export const MAX_HISTORY_CONTENT_LENGTH = 2000;

export const USER_REQUESTS_PER_MINUTE = 5;
export const USER_REQUESTS_PER_DAY = 50;
// Khách chưa đăng nhập được ít lượt hơn vì chỉ nhận diện được theo IP
export const GUEST_REQUESTS_PER_DAY = 20;
export const MINUTE_SECONDS = 60;
export const DAY_SECONDS = 24 * 60 * 60;

export const CATALOG_CACHE_KEY = 'cache:ai-advisor:catalog:v2';
export const CATALOG_CACHE_TTL_SECONDS = 120;
export const CATALOG_MAX_MOVIES = 80;
export const CATALOG_MAX_SHOWTIMES = 800;
export const CATALOG_SHOWTIME_DAYS = 14;
export const CATALOG_HOLIDAY_DAYS = 60;
export const USER_RECENT_BOOKINGS_LIMIT = 6;
export const DESCRIPTION_MAX_LENGTH = 220;

export const MAX_SUGGESTIONS = 4;
export const MAX_SHOWTIMES_PER_SUGGESTION = 3;
