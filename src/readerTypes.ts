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

export interface ReceivedMessage {
  id: string;
  sender: MailAddress;
  subject: string;
  receivedAt: Date;
  attachments: readonly ReceivedAttachment[];
  hasUsableAttachment: boolean;
}
