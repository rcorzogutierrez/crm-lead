import { describe, expect, it, vi } from 'vitest';
import { validatePayload } from './intake-core';
import { escapeHtml, noticeAddresses, noticeEmail, noticeRecipients } from './notify-core';
import { sendWithResend } from './notify';

function form(extra: Record<string, unknown> = {}) {
  const r = validatePayload({ name: 'María Gómez', email: 'maria@ejemplo.com', phone: '(305) 555-0101', ...extra });
  if (!r.ok) throw new Error(r.error);
  return r.data;
}

describe('noticeRecipients', () => {
  it('avisa al responsable y a los correos del sitio, sin repetir', () => {
    expect(noticeRecipients('Luis@Acme.com', undefined, ['rafa@acme.com', 'luis@acme.com', ' RAFA@acme.com '])).toEqual([
      'luis@acme.com',
      'rafa@acme.com',
    ]);
  });
  it('el sitio puede no avisar al responsable', () => {
    expect(noticeRecipients('luis@acme.com', false, ['rafa@acme.com'])).toEqual(['rafa@acme.com']);
    expect(noticeRecipients('luis@acme.com', false, [])).toEqual([]);
  });
  it('descarta lo que no es un email y se queda con 5 adicionales', () => {
    expect(noticeRecipients('', true, ['nada', 3, 'a@b.co'])).toEqual(['a@b.co']);
    const many = ['1', '2', '3', '4', '5', '6'].map((n) => `x${n}@acme.com`);
    expect(noticeRecipients(null, true, many)).toHaveLength(5);
  });
});

describe('noticeAddresses', () => {
  it('el super-admin siempre recibe copia oculta, sin repetirse', () => {
    expect(noticeAddresses(['luis@acme.com'], ['Rafa@crm.com'])).toEqual({ to: ['luis@acme.com'], bcc: ['rafa@crm.com'] });
    expect(noticeAddresses(['rafa@crm.com'], ['rafa@crm.com'])).toEqual({ to: ['rafa@crm.com'], bcc: [] });
  });
  it('si el sitio no avisa a nadie, le llega solo a él', () => {
    expect(noticeAddresses([], ['rafa@crm.com', ''])).toEqual({ to: ['rafa@crm.com'], bcc: [] });
    expect(noticeAddresses([], [])).toEqual({ to: [], bcc: [] });
  });
});

describe('noticeEmail', () => {
  const base = { site: 'Web Acme', company: 'Acme', assigneeName: 'Luis', merged: false, leadUrl: 'https://crm.test/leads/L1' };

  it('lleva lo que pidió, el enlace al negocio y responde al lead', () => {
    const m = noticeEmail({ ...base, form: form({ company: 'Gómez SA', interest: 'Seguro de auto', message: 'Llamar\npor la tarde', fields: { Zona: 'Norte' } }) });
    expect(m.subject).toBe('Nuevo lead web: María Gómez (Gómez SA) · Web Acme');
    expect(m.replyTo).toBe('maria@ejemplo.com');
    expect(m.text).toContain('Le interesa: Seguro de auto');
    expect(m.text).toContain('Zona: Norte');
    expect(m.text).toContain('https://crm.test/leads/L1');
    expect(m.html).toContain('href="tel:+13055550101"');
    expect(m.html).toContain('Llamar<br>por la tarde');
    expect(m.html).toContain('href="https://crm.test/leads/L1"');
  });

  it('dice cuando se sumó a un negocio abierto y sin email no pone reply-to', () => {
    const m = noticeEmail({ ...base, merged: true, form: form({ email: '' }) });
    expect(m.subject).toBe('María Gómez volvió a escribir desde Web Acme');
    expect(m.replyTo).toBeNull();
    expect(m.text).not.toContain('Si respondes');
  });

  it('escapa el HTML de lo que manda el formulario', () => {
    const m = noticeEmail({ ...base, form: form({ name: '<b>Eva</b>', message: '"><script>x</script>' }) });
    expect(m.html).not.toContain('<script>');
    expect(m.html).toContain('&lt;b&gt;Eva&lt;/b&gt;');
    expect(escapeHtml(`a&'"`)).toBe('a&amp;&#39;&quot;');
  });
});

describe('sendWithResend', () => {
  const mail = { subject: 'S', text: 'T', html: '<p>H</p>', replyTo: 'maria@ejemplo.com' };

  it('manda a la API con la clave e idempotencia', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: 're_1' }), { status: 200 }));
    const id = await sendWithResend('re_key', 'CRM <a@b.co>', ['luis@acme.com'], ['rafa@crm.com'], mail, 'intake-acme-1', fetchMock as typeof fetch);
    expect(id).toBe('re_1');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer re_key');
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toBe('intake-acme-1');
    expect(JSON.parse(init.body as string)).toMatchObject({ to: ['luis@acme.com'], bcc: ['rafa@crm.com'], reply_to: 'maria@ejemplo.com', subject: 'S' });
  });

  it('lanza si Resend lo rechaza', async () => {
    const fetchMock = vi.fn(async () => new Response('{"message":"domain not verified"}', { status: 403 }));
    await expect(sendWithResend('k', 'f', ['a@b.co'], [], mail, 'i', fetchMock as typeof fetch)).rejects.toThrow('resend 403');
  });
});
