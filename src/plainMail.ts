import type { MailAddress, MailMessage } from './mailTypes';

export interface PlainMailAttachment {
  filename: string;
  contentType: string;
  data: Uint8Array;
}

export interface PlainMailMessage {
  from: string;
  to: readonly string[];
  cc: readonly string[];
  subject: string;
  body: string;
  attachment: PlainMailAttachment;
}

function address(email: string): MailAddress {
  return { email };
}

/** Converts a message whose addresses are plain strings, with one attachment, to the shape the Gmail senders send. */
export function toGmailMessage(message: PlainMailMessage): MailMessage {
  const { filename, contentType, data } = message.attachment;
  return {
    from: address(message.from),
    to: message.to.map(address),
    cc: message.cc.map(address),
    subject: message.subject,
    body: message.body,
    attachments: [{ filename, contentType, bytes: data }],
  };
}
