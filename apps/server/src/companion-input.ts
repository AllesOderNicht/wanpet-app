import { ApiError } from './errors';
export function chatText(value: unknown, max = 4000): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /\u0000/.test(value)) throw new ApiError(400, 'INVALID_INPUT', 'Invalid text');
  return value.trim();
}
export function resourceId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value)) throw new ApiError(400, 'INVALID_INPUT', 'Invalid id');
  return value;
}
