import { describe, expect, it } from 'vitest';
import { authDomainFor } from './firebase.config';

describe('authDomainFor', () => {
  it('usa el dominio propio en app.crmlead.app', () => {
    expect(authDomainFor('app.crmlead.app')).toBe('app.crmlead.app');
  });
  it('usa el de Firebase en los demás sitios', () => {
    expect(authDomainFor('crm-lead-follow-up.web.app')).toBe('crm-lead-follow-up.firebaseapp.com');
    expect(authDomainFor('localhost')).toBe('crm-lead-follow-up.firebaseapp.com');
    expect(authDomainFor(undefined)).toBe('crm-lead-follow-up.firebaseapp.com');
  });
});
