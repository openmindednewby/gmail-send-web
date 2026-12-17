export interface MailAddress {
  email: string;
  name?: string;
}

export interface MailAttachment {
  filename: string;
  contentType: string;
  bytes: Uint8Array;
}

export interface MailInlineImage {
  cid: string;
  contentType: string;
  bytes: Uint8Array;
}

export interface MailMessage {
  from: MailAddress;
  to: readonly MailAddress[];
  cc?: readonly MailAddress[];
  subject: string;
  body: string;
  attachments?: readonly MailAttachment[];
  html?: string;
  inlineImages?: readonly MailInlineImage[];
}

export interface MailSendResult {
  messageId: string;
}
