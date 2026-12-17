export interface IPaginationMeta {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export class ApiResponse<T> {
  success: boolean;
  message?: string;
  data?: T;
  pagination?: IPaginationMeta;

  constructor(
    success: boolean,
    message?: string,
    data?: T,
    pagination?: IPaginationMeta,
  ) {
    this.success = success;
    if (message) this.message = message;
    if (data !== undefined) this.data = data;
    if (pagination) this.pagination = pagination;
  }
}
