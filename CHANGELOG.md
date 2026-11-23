# Changelog

## 0.2.0

- `createGmailApiSender({ getToken, forgetToken })`: the same Gmail send, time limit and error kinds as `createGmailSender`, over a token the caller supplies, with no browser dependency (Node CLIs). `createGmailSender` now runs on it.
- `toGmailMessage`: converts a message with plain-string addresses and one attachment (`PlainMailMessage`) to `MailMessage`.

## 0.1.0

- `buildMimeMessage`: ASCII message text with RFC 2047 subject and names, RFC 2231 filenames, base64 body and attachments, CRLF line ends. Line breaks in header values cannot add headers.
- `createGmailSender({ clientId })`: sends through `users.messages.send` with a token limited to `gmail.send`, held in memory only. The Google Identity script loads on first use or on `prepare()`.
- `GmailSendError.kind`: expired sign-in, popup blocked, rejected, network (sign-in script only) or unknown outcome (the mail may have been sent). Script load, sign-in and each Gmail request have a time limit.
