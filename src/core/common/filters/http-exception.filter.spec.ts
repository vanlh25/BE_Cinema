import { ArgumentsHost, BadRequestException } from '@nestjs/common';
import { HttpExceptionFilter } from './http-exception.filter';

describe('HttpExceptionFilter', () => {
  const messageFor = (message: string) => {
    const json = jest.fn();
    const response = { status: () => ({ json }) };
    new HttpExceptionFilter().catch(new BadRequestException([message]), {
      switchToHttp: () => ({
        getResponse: () => response,
        getRequest: () => ({ method: 'POST', url: '/' }),
      }),
    } as unknown as ArgumentsHost);
    const [body] = json.mock.calls[0] as [{ error: { message: string } }];
    return body.error.message;
  };

  it.each([
    ['guest.Vui lòng nhập email', 'Vui lòng nhập email'],
    ['concessions.0.Số lượng không hợp lệ', 'Số lượng không hợp lệ'],
    ['Mật khẩu tối thiểu 8 ký tự', 'Mật khẩu tối thiểu 8 ký tự'],
    ['Ngày chiếu sai. Hãy chọn lại', 'Ngày chiếu sai. Hãy chọn lại'],
  ])('trả "%s" thành "%s"', (raw, expected) =>
    expect(messageFor(raw)).toBe(expected),
  );
});
