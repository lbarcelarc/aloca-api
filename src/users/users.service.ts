import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { User } from './entities/user.entity';
import { UpdateProfileDto } from './dto/update-profile.dto';

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
  ) {}

  findByEmailWithPassword(email: string): Promise<User | null> {
    return this.usersRepository
      .createQueryBuilder('user')
      .addSelect('user.passwordHash')
      .where('user.email = :email', { email: email.toLowerCase() })
      .getOne();
  }

  findByEmail(email: string): Promise<User | null> {
    return this.usersRepository.findOne({
      where: { email: email.toLowerCase() },
    });
  }

  /**
   * Como findById, mas trazendo o hash — a coluna é `select: false`, então
   * ela só vem quando alguém pede explicitamente. Usado na troca de senha,
   * que precisa conferir a senha atual.
   */
  findByIdWithPassword(id: string): Promise<User | null> {
    return this.usersRepository
      .createQueryBuilder('user')
      .addSelect('user.passwordHash')
      .where('user.id = :id', { id })
      .getOne();
  }

  async updatePassword(id: string, passwordHash: string): Promise<void> {
    await this.usersRepository.update({ id }, { passwordHash });
  }

  findById(id: string): Promise<User | null> {
    return this.usersRepository.findOne({ where: { id } });
  }

  /**
   * Edita o perfil. Só `name` e `timezone` — ver o docblock do DTO para por
   * que `baseCurrency` não é editável.
   *
   * PATCH vazio é recusado em vez de virar UPDATE sem efeito: quase sempre
   * significa que o cliente mandou um campo com nome errado, e o
   * ValidationPipe (forbidNonWhitelisted) já teria barrado o que ele
   * conhece. Responder 200 aqui esconderia o engano.
   */
  async updateProfile(id: string, dto: UpdateProfileDto): Promise<User> {
    const user = await this.findById(id);
    if (!user) {
      throw new NotFoundException('Usuário não encontrado');
    }

    if (dto.name === undefined && dto.timezone === undefined) {
      throw new BadRequestException(
        'Informe ao menos um campo para atualizar (name ou timezone)',
      );
    }

    if (dto.name !== undefined) user.name = dto.name;
    if (dto.timezone !== undefined) user.timezone = dto.timezone;

    return this.usersRepository.save(user);
  }

  /**
   * Aceita um EntityManager para participar de uma transação externa — o
   * cadastro cria usuário e carteira Principal atomicamente (ver
   * AuthService.register).
   */
  create(
    data: {
      email: string;
      name: string;
      passwordHash: string;
    },
    manager?: EntityManager,
  ): Promise<User> {
    const repo = manager ? manager.getRepository(User) : this.usersRepository;
    const user = repo.create({
      email: data.email.toLowerCase(),
      name: data.name,
      passwordHash: data.passwordHash,
    });
    return repo.save(user);
  }
}
