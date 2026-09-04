import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  BadRequestException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { UsersService } from './users.service';
import { User } from './entities/user.entity';
import { UpdateProfileDto } from './dto/update-profile.dto';

describe('UsersService.updateProfile', () => {
  let service: UsersService;
  let usersRepo: { findOne: jest.Mock; save: jest.Mock };

  const userId = 1047;
  const existingUser = () =>
    ({
      id: userId,
      email: 'arthur@example.com',
      name: 'Arthur Godoy',
      baseCurrency: 'BRL',
      timezone: 'America/Sao_Paulo',
    }) as User;

  beforeEach(async () => {
    usersRepo = {
      findOne: jest.fn().mockResolvedValue(existingUser()),
      save: jest.fn((u: User) => Promise.resolve(u)),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: getRepositoryToken(User), useValue: usersRepo },
        { provide: DataSource, useValue: { transaction: jest.fn() } },
      ],
    }).compile();

    service = moduleRef.get(UsersService);
  });

  it('atualiza o nome', async () => {
    const result = await service.updateProfile(userId, {
      name: 'Arthur G. B.',
    });

    expect(result.name).toBe('Arthur G. B.');
    expect(usersRepo.save).toHaveBeenCalled();
  });

  it('atualiza o timezone', async () => {
    const result = await service.updateProfile(userId, {
      timezone: 'Europe/Lisbon',
    });

    expect(result.timezone).toBe('Europe/Lisbon');
  });

  it('PATCH parcial não zera o campo que não veio', async () => {
    const result = await service.updateProfile(userId, { name: 'Só o nome' });

    expect(result.timezone).toBe('America/Sao_Paulo');
  });

  it('nunca altera baseCurrency, nem se ela vier no corpo', async () => {
    const result = await service.updateProfile(userId, {
      name: 'Arthur',
      // Campo fora do DTO: o ValidationPipe barraria antes de chegar aqui,
      // mas o service também não pode escrevê-lo por conta própria.
      ...({ baseCurrency: 'USD' } as object),
    });

    expect(result.baseCurrency).toBe('BRL');
  });

  it('recusa PATCH sem nenhum campo em vez de responder 200 sem efeito', async () => {
    await expect(service.updateProfile(userId, {})).rejects.toThrow(
      BadRequestException,
    );
    expect(usersRepo.save).not.toHaveBeenCalled();
  });

  it('usuário inexistente vira 404', async () => {
    usersRepo.findOne.mockResolvedValue(null);

    await expect(service.updateProfile(userId, { name: 'X' })).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('UpdateProfileDto', () => {
  const parse = (body: Record<string, unknown>) =>
    validateSync(plainToInstance(UpdateProfileDto, body));

  it('aceita fuso IANA válido', () => {
    expect(parse({ timezone: 'America/Sao_Paulo' })).toHaveLength(0);
  });

  it('recusa timezone inventado', () => {
    expect(parse({ timezone: 'Marte/Olympus' })).toHaveLength(1);
  });

  it('recusa nome curto demais e longo demais', () => {
    expect(parse({ name: 'A' })).toHaveLength(1);
    expect(parse({ name: 'x'.repeat(121) })).toHaveLength(1);
  });

  it('remove espaço em volta do nome antes de validar', () => {
    const dto = plainToInstance(UpdateProfileDto, { name: '  Arthur  ' });

    expect(validateSync(dto)).toHaveLength(0);
    expect(dto.name).toBe('Arthur');
  });

  it('nome só de espaços é recusado (vira string vazia no trim)', () => {
    expect(parse({ name: '   ' })).toHaveLength(1);
  });

  it('baseCurrency no corpo é recusada pelo ValidationPipe global', async () => {
    // Mesma configuração do main.ts: forbidNonWhitelisted transforma campo
    // desconhecido em 400, em vez de ignorá-lo em silêncio.
    const pipe = new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    });

    await expect(
      pipe.transform(
        { name: 'Arthur', baseCurrency: 'USD' },
        { type: 'body', metatype: UpdateProfileDto },
      ),
    ).rejects.toThrow(BadRequestException);
  });
});
