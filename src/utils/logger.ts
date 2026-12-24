// No persistent message logs. Never print Telegram payloads or request URLs.
function message(value: object | string, label?: string) {
  return typeof value === 'string' ? value : label || 'Bot';
}
export const log = {
  info: (value: object | string, label?: string) => console.info(message(value, label)),
  warn: (value: object | string, label?: string) => console.warn(message(value, label)),
};
