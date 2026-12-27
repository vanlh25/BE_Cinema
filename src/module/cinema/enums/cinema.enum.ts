export enum ERoomType {
  STANDARD = 'STANDARD',
  COUPLE = 'COUPLE',
  VIP = 'VIP',
  IMAX = 'IMAX',
}

export enum ESeatType {
  STANDARD = 'STANDARD',
  VIP = 'VIP',
  // Một ghế đôi bán cho hai người và chiếm hai ô trên sơ đồ
  COUPLE = 'COUPLE',
}

export enum ESeatStatus {
  EMPTY = 'EMPTY',
  MAINTENANCE = 'MAINTENANCE',
}

export enum ECinemaStatus {
  ACTIVE = 'ACTIVE',
  MAINTENANCE = 'MAINTENANCE',
  INACTIVE = 'INACTIVE',
}

export enum ERoomStatus {
  ACTIVE = 'ACTIVE',
  MAINTENANCE = 'MAINTENANCE',
  INACTIVE = 'INACTIVE',
}
