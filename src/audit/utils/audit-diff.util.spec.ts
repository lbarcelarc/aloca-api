import Decimal from 'decimal.js';
import { buildAuditChanges, isSensitiveField } from './audit-diff.util';

describe('buildAuditChanges', () => {
  it('registra só os campos que mudaram, com o valor antes e depois', () => {
    const changes = buildAuditChanges(
      ['status', 'amount', 'description', 'paidAt'],
      {
        status: 'PENDING',
        amount: new Decimal('150.00'),
        description: 'Aluguel',
        paidAt: null,
      },
      {
        status: 'PAID',
        amount: new Decimal('150.00'),
        description: 'Aluguel',
        paidAt: new Date('2026-08-18T14:32:10.412Z'),
      },
    );

    expect(changes).toEqual({
      status: { before: 'PENDING', after: 'PAID' },
      paidAt: { before: null, after: '2026-08-18T14:32:10.412Z' },
    });
    // amount e description não mudaram: não podem inchar o log.
    expect(Object.keys(changes)).toHaveLength(2);
  });

  it('trata Decimal por valor, não por referência', () => {
    // Dois objetos Decimal diferentes com o mesmo valor: comparação crua
    // marcaria como alteração, o que sujaria o log a cada save.
    const changes = buildAuditChanges(
      ['unitPrice'],
      { unitPrice: new Decimal('32.7') },
      { unitPrice: new Decimal('32.70') },
    );

    expect(changes).toEqual({});
  });

  it('serializa valor monetário como string, nunca como número', () => {
    const changes = buildAuditChanges(
      ['principal'],
      { principal: new Decimal('1000.00') },
      { principal: new Decimal('1234.56') },
    );

    // `1000`, e não `1000.00`: o normalizador preserva o valor exato, não
    // formata. Forçar escala aqui (toFixed) truncaria quantidade de cripto,
    // que tem 8 casas.
    expect(changes.principal).toEqual({
      before: '1000',
      after: '1234.56',
    });
    expect(typeof changes.principal.after).toBe('string');
  });

  it('ignora createdAt, updatedAt e deletedAt', () => {
    const changes = buildAuditChanges(
      ['createdAt', 'updatedAt', 'deletedAt'],
      { createdAt: new Date(0), updatedAt: new Date(0), deletedAt: null },
      {
        createdAt: new Date(0),
        updatedAt: new Date(1),
        deletedAt: new Date(1),
      },
    );

    expect(changes).toEqual({});
  });

  it('nunca registra campo sensível, mesmo que o valor tenha mudado', () => {
    const changes = buildAuditChanges(
      ['email', 'passwordHash', 'refreshToken', 'tokenHash', 'apiSecret'],
      {
        email: 'antigo@exemplo.com',
        passwordHash: '$2b$10$antigo',
        refreshToken: 'rt-antigo',
        tokenHash: 'sha-antigo',
        apiSecret: 'sk-antigo',
      },
      {
        email: 'novo@exemplo.com',
        passwordHash: '$2b$10$novo',
        refreshToken: 'rt-novo',
        tokenHash: 'sha-novo',
        apiSecret: 'sk-novo',
      },
    );

    expect(changes).toEqual({
      email: { before: 'antigo@exemplo.com', after: 'novo@exemplo.com' },
    });
    const serialized = JSON.stringify(changes);
    for (const secret of ['antigo', 'novo'].flatMap((s) => [
      `$2b$10$${s}`,
      `rt-${s}`,
      `sha-${s}`,
      `sk-${s}`,
    ])) {
      expect(serialized).not.toContain(secret);
    }
  });

  it('reconhece campo sensível independente de caixa', () => {
    expect(isSensitiveField('PasswordHash')).toBe(true);
    expect(isSensitiveField('refreshTokenExpiresAt')).toBe(true);
    expect(isSensitiveField('description')).toBe(false);
  });
});
