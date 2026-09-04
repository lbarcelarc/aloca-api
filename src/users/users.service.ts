import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { User } from './entities/user.entity';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { DeleteAccountDto } from './dto/delete-account.dto';
import {
  AccountDeletionReceipt,
  DELETION_ANSWERS,
  DELETION_DOES_NOT_ANSWER,
  DELETION_ORDER,
  DeletionTally,
} from './account-deletion';

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
    private readonly dataSource: DataSource,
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
  findByIdWithPassword(id: number): Promise<User | null> {
    return this.usersRepository
      .createQueryBuilder('user')
      .addSelect('user.passwordHash')
      .where('user.id = :id', { id })
      .getOne();
  }

  async updatePassword(id: number, passwordHash: string): Promise<void> {
    await this.usersRepository.update({ id }, { passwordHash });
  }

  findById(id: number): Promise<User | null> {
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
  async updateProfile(id: number, dto: UpdateProfileDto): Promise<User> {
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
   * Apaga a conta e TUDO que é dela. Imediato, irreversível, sem desfazer.
   *
   * HARD DELETE, e não soft delete com purga depois: a purga dependeria de
   * um CRON externo que este projeto não tem, e "apagado" viraria uma
   * marca que nunca se cumpre — o pior dos dois mundos, porque o usuário
   * acredita que os dados sumiram e eles continuam lá. Some agora ou não
   * some.
   *
   * ORDEM EXPLÍCITA, nunca `DELETE FROM users` confiando no cascade: as
   * quatro FKs RESTRICT entre tabelas irmãs derrubam o comando se o
   * Postgres escolher o ramo errado primeiro, e a ordem entre ramos de um
   * cascade não é especificada. Ver o docblock de DELETION_ORDER.
   *
   * TUDO numa transação: metade de uma conta apagada é pior que nenhuma.
   *
   * NÃO passa pelo `remove` de service nenhum, e é isso que preserva as
   * guardas de exclusão avulsa sem afrouxá-las. A guarda de categoria
   * (`isDefault`, lançamento, orçamento) existe para impedir que um
   * cadastro referenciado suma ENQUANTO A CONTA CONTINUA EXISTINDO,
   * deixando histórico órfão numa conta viva. Aqui não sobra conta, nem
   * histórico, nem tela onde o órfão apareceria: o predicado da guarda não
   * é satisfeito, ele deixa de ter sujeito. Um parâmetro `force` no
   * `remove` seria o afrouxamento de verdade — nasceria como forma
   * permanente de burlar a guarda a partir de qualquer lugar, e a proteção
   * passaria a valer só enquanto ninguém o passasse.
   */
  async deleteAccount(
    userId: number,
    dto: DeleteAccountDto,
  ): Promise<AccountDeletionReceipt> {
    const user = await this.findByIdWithPassword(userId);
    if (!user) {
      throw new NotFoundException('Usuário não encontrado');
    }

    // Identidade primeiro: sem a senha, um access token vazado viraria
    // destruição permanente — e aqui não há nem o consolo de trocar a
    // senha de volta.
    const matches = await bcrypt.compare(
      dto.currentPassword,
      user.passwordHash,
    );
    if (!matches) {
      throw new UnauthorizedException('Senha atual incorreta');
    }

    // Intenção depois, e conferida contra o e-mail REAL da conta, não
    // contra o que o cliente mandou junto: ninguém digita o próprio
    // endereço por engano.
    if (dto.confirmation.trim().toLowerCase() !== user.email.toLowerCase()) {
      throw new BadRequestException(
        'A confirmação não bate com o e-mail desta conta. Para excluir, ' +
          'digite o e-mail cadastrado — a exclusão é imediata e não tem ' +
          'desfazer.',
      );
    }

    const identity = { id: user.id, email: user.email, name: user.name };

    return this.dataSource.transaction(async (manager) => {
      const deleted = {} as DeletionTally;
      let totalRows = 0;

      for (const { table, entity } of DELETION_ORDER) {
        // `delete` por critério, e não `remove(entity)` linha a linha — a
        // convenção da casa fala de escrita que precisa passar por hook e
        // validação de entidade, e aqui não há hook nenhum a disparar:
        // as linhas estão indo embora junto com o dono. Carregar dezenas
        // de milhares de linhas para apagá-las uma a uma seria a versão
        // cara do mesmo resultado. É também o que garante que linha com
        // `deletedAt` preenchido também saia: DELETE de verdade não
        // enxerga soft delete, e soft-deletada que ficasse seguraria a FK
        // e derrubaria o delete do usuário.
        const result = await manager.delete(entity, { userId });
        const affected = result.affected ?? 0;
        deleted[table] = affected;
        totalRows += affected;
      }

      const userResult = await manager.delete(User, { id: userId });
      if ((userResult.affected ?? 0) === 0) {
        // Chegar aqui significa que a linha sumiu entre a leitura e este
        // ponto. Estourar desfaz a transação inteira; devolver recibo de
        // uma exclusão que não acabou seria mentir no único registro que
        // sobra.
        throw new NotFoundException('Usuário não encontrado');
      }
      totalRows += 1;

      return {
        deletedAt: new Date().toISOString(),
        user: identity,
        deleted,
        totalRows,
        answers: DELETION_ANSWERS,
        doesNotAnswer: DELETION_DOES_NOT_ANSWER,
      };
    });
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
