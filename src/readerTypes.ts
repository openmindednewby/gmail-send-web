import type { MailAddress, MailAttachment } from './mailTypes';

export interface GmailSearch {
  senders: readonly string[];
  recipients: readonly string[];
  since: Date;
}

export interface ReceivedAttachment extends MailAttachment {
  partId: string;
  inline: boolean;
}

export type FailedAttachment = Omit<ReceivedAttachment, 'bytes'>;

export interface ReceivedMessage {
  id: string;
  sender: MailAddress;
  senderVerified: boolean;
  subject: string;
  receivedAt: Date;
  attachments: readonly ReceivedAttachment[];
  failedAttachments: readonly FailedAttachment[];
  hasUsableAttachment: boolean;
  text: string;
  html: string;
}
