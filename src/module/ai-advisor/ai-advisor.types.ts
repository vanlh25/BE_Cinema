import { EChatRole } from './dto/chat.dto';

export interface ISuggestedShowtime {
  showtimeId: number;
  startTime: string;
  cinemaName: string;
  format: string;
  price?: number | null;
  seatsLeft?: number;
}

export interface ISuggestedMovie {
  movieId: number;
  title: string;
  posterUrl: string | null;
  reason: string;
  showtimes: ISuggestedShowtime[];
}

// Người hỏi: có userId khi đã đăng nhập, khách vãng lai chỉ có IP
export interface IAdvisorCaller {
  userId?: number;
  ip: string;
}

export interface IAdvisorReply {
  reply: string;
  suggestions: ISuggestedMovie[];
}

export interface ISavedChatMessage {
  id: number;
  role: EChatRole;
  content: string;
  suggestions: ISuggestedMovie[];
}

export interface ISavedChat {
  messages: ISavedChatMessage[];
  // Thời điểm cuộc trò chuyện tự xóa; null khi chưa có câu nào
  expiresAt: string | null;
}
