# Changelog

## 0.1.0

- `buildMimeMessage`: ASCII message text with RFC 2047 subject and names, RFC 2231 filenames, base64 body and attachments, CRLF line ends. Line breaks in header values cannot add headers.
- `createGmailSender({ clientId })`: sends through `users.messages.send` with a token limited to `gmail.send`, held in memory only. The Google Identity script loads on first use or on `prepare()`.
- `GmailSendError.kind`: expired sign-in, popup blocked, rejected, network (sign-in script only) or unknown outcome (the mail may have been sent). Script load, sign-in and each Gmail request have a time limit.
