import { describe, expect, it } from 'vitest';
import { isSenderVerified } from './senderAuth';

const SUPPLIER = 'billing@supplier.example';

function authenticationResults(value: string): { name: string; value: string } {
  return { name: 'Authentication-Results', value };
}

describe('isSenderVerified', () => {
  it('with Google reporting dmarc=pass for the From domain, returns true', () => {
    const headers = [
      authenticationResults(
        'mx.google.com;\r\n       dkim=pass header.i=@supplier.example header.s=s1 header.b=Ab12Cd34;\r\n       spf=pass (google.com: domain of billing@supplier.example designates 192.0.2.10 as permitted sender) smtp.mailfrom=billing@supplier.example;\r\n       dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=supplier.example',
      ),
    ];

    const verified = isSenderVerified(headers, SUPPLIER);

    expect(verified).toBe(true);
  });

  it('with Google reporting dkim=pass signed by the From domain and no dmarc, returns true', () => {
    const headers = [
      authenticationResults(
        'mx.google.com;\r\n       dkim=pass header.i=@supplier.example header.s=s1 header.b=Ab12Cd34;\r\n       spf=neutral (google.com: 192.0.2.10 is neither permitted nor denied by best guess record for domain of billing@supplier.example) smtp.mailfrom=billing@supplier.example',
      ),
    ];

    const verified = isSenderVerified(headers, SUPPLIER);

    expect(verified).toBe(true);
  });

  it('with dkim=pass signed by a parent of the From domain, returns true', () => {
    const headers = [authenticationResults('mx.google.com; dkim=pass header.d=supplier.example header.s=s1 header.b=Ab12')];

    const verified = isSenderVerified(headers, 'billing@mail.supplier.example');

    expect(verified).toBe(true);
  });

  it('with dkim, spf and dmarc failing, returns false', () => {
    const headers = [
      authenticationResults(
        'mx.google.com;\r\n       dkim=fail header.i=@supplier.example header.s=s1 header.b=Ab12Cd34;\r\n       spf=fail (google.com: domain of billing@supplier.example does not designate 198.51.100.7 as permitted sender) smtp.mailfrom=billing@supplier.example;\r\n       dmarc=fail (p=NONE sp=NONE dis=NONE) header.from=supplier.example',
      ),
    ];

    const verified = isSenderVerified(headers, SUPPLIER);

    expect(verified).toBe(false);
  });

  it('with only spf=pass, returns false', () => {
    const headers = [
      authenticationResults(
        'mx.google.com;\r\n       spf=pass (google.com: domain of billing@supplier.example designates 192.0.2.10 as permitted sender) smtp.mailfrom=billing@supplier.example',
      ),
    ];

    const verified = isSenderVerified(headers, SUPPLIER);

    expect(verified).toBe(false);
  });

  it('with no Authentication-Results header, returns false', () => {
    const headers = [{ name: 'From', value: 'Supplier <billing@supplier.example>' }];

    const verified = isSenderVerified(headers, SUPPLIER);

    expect(verified).toBe(false);
  });

  it.each([
    ['another domain', 'mx.google.com; dkim=pass header.i=@mailer.example header.s=s1 header.b=Ab12; dmarc=fail (p=NONE sp=NONE dis=NONE) header.from=supplier.example'],
    ['a domain sharing only the suffix', 'mx.google.com; dkim=pass header.d=lier.example header.s=s1 header.b=Ab12'],
    ['a bare top-level domain', 'mx.google.com; dkim=pass header.d=example header.s=s1 header.b=Ab12'],
  ])('with dkim=pass signed by %s, returns false', (_name, value) => {
    const headers = [authenticationResults(value)];

    const verified = isSenderVerified(headers, SUPPLIER);

    expect(verified).toBe(false);
  });

  it('with dmarc=pass for another From domain, returns false', () => {
    const headers = [authenticationResults('mx.google.com; dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=mailer.example')];

    const verified = isSenderVerified(headers, SUPPLIER);

    expect(verified).toBe(false);
  });

  it('with Google failing and a lower header claiming mx.google.com passed, returns false', () => {
    const headers = [
      authenticationResults('mx.google.com; dkim=none; spf=softfail smtp.mailfrom=billing@supplier.example; dmarc=fail header.from=supplier.example'),
      authenticationResults('mx.google.com; dkim=pass header.i=@supplier.example; dmarc=pass header.from=supplier.example'),
    ];

    const verified = isSenderVerified(headers, SUPPLIER);

    expect(verified).toBe(false);
  });

  it('with the top header from another server passing, returns false', () => {
    const headers = [
      authenticationResults('relay.supplier.example; dkim=pass header.i=@supplier.example; dmarc=pass header.from=supplier.example'),
      authenticationResults('mx.google.com; dkim=fail header.i=@supplier.example; dmarc=fail header.from=supplier.example'),
    ];

    const verified = isSenderVerified(headers, SUPPLIER);

    expect(verified).toBe(false);
  });

  it.each([
    ['an unparseable header', [authenticationResults('dmarc pass supplier')], SUPPLIER],
    ['an empty header', [authenticationResults('')], SUPPLIER],
    ['a From without a domain', [authenticationResults('mx.google.com; dmarc=pass header.from=supplier.example')], 'billing'],
  ])('with %s, returns false', (_name, headers, from) => {
    const verified = isSenderVerified(headers, from);

    expect(verified).toBe(false);
  });

  it.each([
    ['a quoted ";" smuggling a fake dkim=pass', 'mx.google.com; dkim=fail reason="x; dkim=pass header.d=supplier.example x" header.d=supplier.example; dmarc=fail header.from=supplier.example'],
    ['a nested comment', 'mx.google.com; dkim=pass (x (y) z) header.d=supplier.example'],
    ['an unbalanced comment', 'mx.google.com; dkim=pass (x header.d=supplier.example'],
    ['a backslash escape', 'mx.google.com; dkim=pass header.d=supplier.example\\; dmarc=fail header.from=supplier.example'],
    ['dmarc=pass without header.from', 'mx.google.com; dmarc=pass (p=REJECT sp=REJECT dis=NONE)'],
    ['header.d with stray characters', 'mx.google.com; dkim=pass header.d=@supplier.example header.s=s1'],
    ['header.i with two @', 'mx.google.com; dkim=pass header.i=evil@mailer.example@supplier.example header.s=s1'],
    ['header.d given twice', 'mx.google.com; dkim=pass header.d=mailer.example header.d=supplier.example'],
    ['an spf=pass written in dkim form', 'mx.google.com; spf=pass header.d=supplier.example'],
  ])('with %s, returns false', (_name, value) => {
    const headers = [authenticationResults(value)];

    const verified = isSenderVerified(headers, SUPPLIER);

    expect(verified).toBe(false);
  });

  it('with dkim=pass and header.i naming a mailbox at the From domain, returns true', () => {
    const headers = [authenticationResults('mx.google.com; dkim=pass header.i=billing@supplier.example header.s=s1 header.b=Ab12')];

    const verified = isSenderVerified(headers, SUPPLIER);

    expect(verified).toBe(true);
  });
});
