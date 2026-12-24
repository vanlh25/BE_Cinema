export enum EShowtimeStatus {
  SCHEDULED = 'SCHEDULED',
  ACTIVE = 'ACTIVE',
  COMPLETED = 'COMPLETED',
  CANCELLED = 'CANCELLED',
}

// Cách khách nghe hiểu phim ở suất đó; ORIGINAL là phim Việt không cần phụ đề
export enum ELanguageVersion {
  SUBTITLED = 'SUBTITLED',
  DUBBED = 'DUBBED',
  ORIGINAL = 'ORIGINAL',
}
