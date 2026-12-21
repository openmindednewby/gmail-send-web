import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isSenderVerified } from './senderAuth';

function realHeaders(fixture: string): { name: string; value: string }[] {
  const value = readFileSync(new URL(`./fixtures/auth-results-${fixture}.txt`, import.meta.url), 'utf8');
  return [{ name: 'Authentication-Results', value }];
}

describe('isSenderVerified', () => {
  it.each([
    ['a Stripe receipt with a quoted header.b', 'stripe-receipt', 'invoice+statements+acct_1@stripe.com'],
    ['a SendGrid mail with a quoted smtp.mailfrom', 'anthropic-sendgrid', 'no-reply@mail.anthropic.com'],
    ['a Mailgun mail with dmarc for the parent domain', 'anthropic-mailgun', 'hello@email.anthropic.com'],
    ['an Amazon SES mail', 'anthropic-ses', 'invoice@mail.anthropic.com'],
  ])('with the real Gmail header of %s, returns true', (_name, fixture, from) => {
    const headers = realHeaders(fixture);

    const verified = isSenderVerified(headers, from);

    expect(verified).toBe(true);
  });

  it('with the real Stripe header but a From at anthropic.com, returns false', () => {
    const headers = realHeaders('stripe-receipt');

    const verified = isSenderVerified(headers, 'billing@anthropic.com');

    expect(verified).toBe(false);
  });

  it('with a From at anthropic.com, a quoted stripe.com signature and dmarc=fail, returns false', () => {
    const headers = [
      {
        name: 'Authentication-Results',
        value:
          'mx.google.com;\r\n       dkim=pass header.i=@stripe.com header.s=s1 header.b="Ab/Cd12";\r\n       spf=pass (google.com: domain of bounce@stripe.com designates 192.0.2.10 as permitted sender) smtp.mailfrom="bounce+x=y@stripe.com";\r\n       dmarc=fail (p=REJECT sp=REJECT dis=NONE) header.from=anthropic.com',
      },
    ];

    const verified = isSenderVerified(headers, 'billing@anthropic.com');

    expect(verified).toBe(false);
  });

  it('with a quoted value hiding a dkim=pass for the From domain, returns false', () => {
    const headers = [
      {
        name: 'Authentication-Results',
        value: 'mx.google.com; dkim=fail header.d=stripe.com reason="dkim=pass header.d=anthropic.com"; dmarc=fail header.from=anthropic.com',
      },
    ];

    const verified = isSenderVerified(headers, 'billing@anthropic.com');

    expect(verified).toBe(false);
  });
});
