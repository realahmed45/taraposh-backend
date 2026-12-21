export interface WhatsAppTemplateMessage {
  to: string; // E.164
  template: string;
  language: string;
  bodyParams: string[];
  /** Dynamic suffix for a URL button (e.g. the signed token), if the template has one. */
  buttonUrlParam?: string;
}

export interface WhatsAppProvider {
  name: string;
  isMock: boolean;
  /** false when WhatsApp isn't connected: messages go to the one-tap fallback in admin. */
  connected: boolean;
  sendTemplate(msg: WhatsAppTemplateMessage): Promise<{ id: string }>;
  sendText(to: string, text: string): Promise<{ id: string }>;
}
