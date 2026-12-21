export interface TelegramProvider {
  name: string;
  isMock: boolean;
  /** text is Telegram HTML (b, i, a, code). */
  send(chatId: string, html: string): Promise<{ id: string }>;
}
