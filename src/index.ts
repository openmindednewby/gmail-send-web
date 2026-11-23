export { GmailErrorKind } from './GmailErrorKind';
export { GmailSendError } from './GmailSendError';
export { createGmailApiSender, createGmailSender } from './gmailClient';
export type { GmailApiSender, GmailApiSenderOptions, GmailSender, GmailSenderOptions } from './gmailClient';
export type { MailAddress, MailAttachment, MailMessage, MailSendResult } from './mailTypes';
export { buildMimeMessage } from './mime';
export { toGmailMessage } from './plainMail';
export type { PlainMailAttachment, PlainMailMessage } from './plainMail';
