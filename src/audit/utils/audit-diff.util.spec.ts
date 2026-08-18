import Decimal from 'decimal.js';
import { buildAuditChanges, isSensitiveField } from './audit-diff.util';

describe('buildAuditChanges', () => {
  it('registra só os campos que mudaram, com o valor antes e depois', () => {
    const changes = buildAuditChanges(
      [
        { name: 'status' },
        { name: 'amount', scale: 2 },
        { name: 'description' },
        { name: 'paidAt' },
      ],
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
      [{ name: 'unitPrice', scale: 8 }],
      { unitPrice: new Decimal('32.7') },
      { unitPrice: new Decimal('32.70') },
    );

    expect(changes).toEqual({});
  });

  it('serializa valor monetário como string, nunca como número', () => {
    const changes = buildAuditChanges(
      [{ name: 'principal', scale: 2 }],
      { principal: new Decimal('1000.00') },
      { principal: new Decimal('1234.56') },
    );

    // Agora com a escala da coluna (numeric(18,2)): o log guarda o que a
    // coluna guarda. Quantidade de cripto não sofre com isso porque a escala
    // vem da própria coluna (8 casas), não de um valor fixo.
    expect(changes.principal).toEqual({
      before: '1000.00',
      after: '1234.56',
    });
    expect(typeof changes.principal.after).toBe('string');
  });

  it('não vê alteração entre o valor não arredondado em memória e o valor lido do banco', () => {
    // Cenário do resgate de renda fixa: o cálculo produz mais casas do que a
    // coluna numeric(18,2) guarda. Se o mesmo registro for salvo duas vezes
    // na mesma request — a primeira com o valor cru, a segunda depois de
    // recarregar do banco —, o diff comparava 6711.228402754947482 contra
    // 6711.23 e registraria alteração de um valor que nunca mudou no banco.
    const emMemoria = new Decimal('6711.228402754947482');
    const noBanco = new Decimal('6711.23');

    const changes = buildAuditChanges(
      [{ name: 'grossRedemptionValue', scale: 2 }],
      { grossRedemptionValue: noBanco },
      { grossRedemptionValue: emMemoria },
    );

    expect(changes).toEqual({});
  });

  it('quantidade de cripto não é truncada — a escala vem da coluna (8 casas)', () => {
    const changes = buildAuditChanges(
      [{ name: 'quantity', scale: 8 }],
      { quantity: new Decimal('0.00000001') },
      { quantity: new Decimal('0.00000002') },
    );

    expect(changes.quantity).toEqual({
      before: '0.00000001',
      after: '0.00000002',
    });
  });

  it('ignora createdAt, updatedAt e deletedAt', () => {
    const changes = buildAuditChanges(
      [{ name: 'createdAt' }, { name: 'updatedAt' }, { name: 'deletedAt' }],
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
      [
        { name: 'email' },
        { name: 'passwordHash' },
        { name: 'refreshToken' },
        { name: 'tokenHash' },
        { name: 'apiSecret' },
      ],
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
