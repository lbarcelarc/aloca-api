import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { UsersService } from './users.service';
import { User } from './entities/user.entity';
import { DELETION_ORDER } from './account-deletion';

/**
 * A ordem de exclusão é a regra que este arquivo existe para provar, e ela
 * NÃO é verificável por mock de repositório: o mock aceita qualquer ordem.
 * O que os testes abaixo travam é o CONTRATO — que toda tabela filha saia
 * antes da sua pai, e que `users` saia por último — derivado das quatro FKs
 * RESTRICT reais. O teste que só o Postgres pode dar (o delete não estourar)
 * é o de constraint, que roda com TEST_DATABASE_URL.
 */
describe('UsersService.deleteAccount', () => {
  const userId = 1047;
  const email = 'arthur@example.com';
  const senha = 'S3nhaAtual!23';

  let service: UsersService;
  let apagadas: string[];
  let usersRepo: { createQueryBuilder: jest.Mock };

  /** Registra a ORDEM em que cada entity foi apagada. */
  const fakeManager = () =>
    ({
      delete: jest.fn((entity: { name: string }) => {
        apagadas.push(entity.name);
        return Promise.resolve({ affected: 2, raw: [] });
      }),
    }) as unknown as EntityManager;

  beforeEach(async () => {
    apagadas = [];
    const passwordHash = await bcrypt.hash(senha, 4);

    usersRepo = {
      createQueryBuilder: jest.fn(() => ({
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue({
          id: userId,
          email,
          name: 'Arthur',
          passwordHash,
        }),
      })),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: getRepositoryToken(User), useValue: usersRepo },
        {
          provide: DataSource,
          useValue: {
            transaction: jest.fn((cb: (m: EntityManager) => unknown) =>
              cb(fakeManager()),
            ),
          },
        },
      ],
    }).compile();

    service = moduleRef.get(UsersService);
  });

  const corpoValido = () => ({ currentPassword: senha, confirmation: email });

  describe('as duas provas, que cobrem falhas diferentes', () => {
    it('senha errada é 401, e NADA é apagado', async () => {
      await expect(
        service.deleteAccount(userId, {
          currentPassword: 'errada',
          confirmation: email,
        }),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      expect(apagadas).toEqual([]);
    });

    it('confirmação que não bate é 400, e NADA é apagado', async () => {
      await expect(
        service.deleteAccount(userId, {
          currentPassword: senha,
          confirmation: 'outro@example.com',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(apagadas).toEqual([]);
    });

    it('senha certa não dispensa a confirmação', async () => {
      await expect(
        service.deleteAccount(userId, {
          currentPassword: senha,
          confirmation: '',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('a confirmação ignora caixa e espaço em volta — digitar não é decorar', async () => {
      const recibo = await service.deleteAccount(userId, {
        currentPassword: senha,
        confirmation: `  ${email.toUpperCase()} `,
      });

      expect(recibo.user.email).toBe(email);
    });
  });

  describe('a ordem, que é a razão de não confiar no cascade', () => {
    /** As quatro FKs RESTRICT reais: filha -> pai que ela segura. */
    const RESTRICT: Array<[string, string]> = [
      ['Operation', 'Asset'],
      ['Operation', 'Custodian'],
      ['Budget', 'Category'],
      ['FixedIncomeApplication', 'Custodian'],
    ];

    it('toda filha de FK RESTRICT sai antes da pai', async () => {
      await service.deleteAccount(userId, corpoValido());

      for (const [filha, pai] of RESTRICT) {
        expect(apagadas.indexOf(filha)).toBeGreaterThanOrEqual(0);
        expect(apagadas.indexOf(filha)).toBeLessThan(apagadas.indexOf(pai));
      }
    });

    it('transactions sai antes de accounts, operations e categories', async () => {
      await service.deleteAccount(userId, corpoValido());

      for (const pai of ['Account', 'Operation', 'Category']) {
        expect(apagadas.indexOf('Transaction')).toBeLessThan(
          apagadas.indexOf(pai),
        );
      }
    });

    it('import_batches sai depois de quem aponta para ela', async () => {
      await service.deleteAccount(userId, corpoValido());

      for (const filha of ['Asset', 'Custodian', 'Operation']) {
        expect(apagadas.indexOf(filha)).toBeLessThan(
          apagadas.indexOf('ImportBatch'),
        );
      }
    });

    it('users sai por ÚLTIMO', async () => {
      await service.deleteAccount(userId, corpoValido());

      expect(apagadas[apagadas.length - 1]).toBe('User');
    });

    it('não apaga a mesma tabela duas vezes', async () => {
      await service.deleteAccount(userId, corpoValido());

      expect(new Set(apagadas).size).toBe(apagadas.length);
    });

    /**
     * META-TESTE, no padrão do que lê os controllers na suíte de
     * isolamento: a fonte da verdade é o DISCO, não `DELETION_ORDER`.
     *
     * Comparar a lista com ela mesma seria a família de teste vazio que
     * este projeto já catalogou seis vezes — passaria com qualquer tabela
     * faltando. Uma entity nova com `userId` que não entre na ordem deixa
     * linha órfã segurando a FK, e o delete do usuário estoura em
     * PRODUÇÃO, na operação que não tem desfazer. Aqui ele estoura antes.
     */
    it('toda entity com userId está em DELETION_ORDER', () => {
      const raiz = join(__dirname, '..');
      const arquivos = execSync(
        `find ${raiz} -name '*.entity.ts' -not -path '*/node_modules/*'`,
        { encoding: 'utf-8' },
      )
        .trim()
        .split('\n');

      const comUserId = arquivos
        .filter((f) => /^\s*userId\??:/m.test(readFileSync(f, 'utf-8')))
        .map((f) => {
          const src = readFileSync(f, 'utf-8');
          return /@Entity\('([^']+)'\)/.exec(src)?.[1] ?? f;
        })
        .sort();

      const naOrdem = DELETION_ORDER.map((t) => t.table).sort();

      expect(comUserId.length).toBeGreaterThan(0);
      expect(naOrdem).toEqual(comUserId);
    });
  });

  describe('o recibo, que é o único registro que sobra', () => {
    it('conta linha por tabela e soma o total, users incluído', async () => {
      const recibo = await service.deleteAccount(userId, corpoValido());

      expect(recibo.deleted.transactions).toBe(2);
      expect(recibo.deleted.categories).toBe(2);
      // 12 tabelas x 2 linhas + o próprio usuário.
      expect(recibo.totalRows).toBe(DELETION_ORDER.length * 2 + 1);
    });

    it('ecoa quem foi apagado — depois não há a quem perguntar', async () => {
      const recibo = await service.deleteAccount(userId, corpoValido());

      expect(recibo.user).toEqual({ id: userId, email, name: 'Arthur' });
      expect(recibo.deletedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    it('declara que o token de acesso já emitido sobrevive até expirar', async () => {
      const recibo = await service.deleteAccount(userId, corpoValido());

      expect(recibo.doesNotAnswer).toMatch(/token de acesso/i);
      expect(recibo.doesNotAnswer).toMatch(/expirar/i);
    });

    it('o recibo tem uma chave por tabela da ordem, sem sobra nem falta', async () => {
      const recibo = await service.deleteAccount(userId, corpoValido());

      expect(Object.keys(recibo.deleted).sort()).toEqual(
        DELETION_ORDER.map((t) => t.table).sort(),
      );
    });
  });
});
