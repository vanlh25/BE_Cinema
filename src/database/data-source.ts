import 'dotenv/config';
import { join } from 'path';
import { DataSource } from 'typeorm';

const DEFAULT_POSTGRES_PORT = 5432;

/**
 * Nguồn kết nối TypeORM chuẩn PostgreSQL dùng cho CLI migration
 * (migration:generate, migration:run, migration:revert).
 */
export const AppDataSource = new DataSource({
  type: 'postgres',
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || DEFAULT_POSTGRES_PORT,
  username: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASS || '',
  database: process.env.DB_NAME || 'cinema_db',
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
  // Nạp toàn bộ entity trong các module (hỗ trợ cả chạy ts-node và bản build dist)
  entities: [join(__dirname, '../module/**/*.entity{.ts,.js}')],
  migrations: [join(__dirname, '../migrations/*{.ts,.js}')],
  synchronize: false,
  logging: false,
});
