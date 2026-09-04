import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy';
import { UsersService } from './users.service';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { DeleteAccountDto } from './dto/delete-account.dto';

@ApiTags('users')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('me')
  @ApiOperation({ summary: 'Retorna o perfil do usuário autenticado' })
  @ApiResponse({
    status: 200,
    description: 'Perfil do usuário (sem o hash de senha).',
    schema: {
      example: {
        id: 42,
        email: 'arthur.godoy@example.com',
        name: 'Arthur Godoy Bezerra',
        baseCurrency: 'BRL',
        timezone: 'America/Sao_Paulo',
        emailVerifiedAt: null,
        createdAt: '2026-01-05T12:00:00.000Z',
        updatedAt: '2026-01-05T12:00:00.000Z',
        deletedAt: null,
      },
    },
  })
  @ApiResponse({
    status: 401,
    description: 'Token de acesso ausente, inválido ou expirado.',
  })
  async me(@CurrentUser() user: AuthenticatedUser) {
    const found = await this.usersService.findById(user.userId);
    return found;
  }

  @Patch('me')
  @ApiOperation({
    summary: 'Edita o perfil do usuário autenticado',
    description:
      'Só `name` e `timezone`. `baseCurrency` NÃO é editável: ela não é formatação, é a moeda em que o ledger inteiro já está denominado, e não existe conversão de câmbio no projeto — trocá-la mudaria em silêncio o significado de todo o histórico, inclusive da apuração de IR. Ver o docblock de UpdateProfileDto.',
  })
  @ApiResponse({
    status: 200,
    description: 'Perfil atualizado (sem o hash de senha).',
  })
  @ApiResponse({
    status: 400,
    description:
      'Nenhum campo informado, nome fora de 2-120 caracteres, ou timezone que não é um fuso IANA válido.',
  })
  @ApiResponse({
    status: 401,
    description: 'Token de acesso ausente, inválido ou expirado.',
  })
  updateMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateProfileDto,
  ) {
    return this.usersService.updateProfile(user.userId, dto);
  }

  /**
   * Responde 200 com corpo, e NÃO 204. O 204 é o default de um DELETE bem
   * sucedido, mas aqui ele seria a resposta errada: a exclusão não tem
   * desfazer nem cópia, então o recibo É o único registro do que existia.
   * Devolver "sem conteúdo" para a operação mais destrutiva da API deixaria
   * quem apagou sem nada para conferir.
   *
   * O corpo vai no DELETE porque as duas provas precisam ser secretas e
   * deliberadas: senha em query string cairia em log de acesso.
   */
  @Delete('me')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Exclui a conta do usuário autenticado e todos os dados dela',
    description:
      'IMEDIATO E IRREVERSÍVEL: apaga de vez, sem lixeira e sem desfazer. ' +
      'Exige a senha atual (identidade) e o e-mail da conta digitado ' +
      '(intenção) — as duas, porque cobrem falhas diferentes. Apaga em ' +
      'ordem explícita dentro de uma transação, e devolve o inventário do ' +
      'que saiu, que é o único registro que sobra.',
  })
  @ApiResponse({
    status: 200,
    description: 'Conta excluída. O corpo é o recibo do que foi apagado.',
    schema: {
      example: {
        deletedAt: '2026-09-04T18:40:00.000Z',
        user: { id: 42, email: 'arthur.godoy@example.com', name: 'Arthur' },
        deleted: {
          transactions: 73,
          budgets: 2,
          fixed_income_applications: 1,
          operations: 3,
          tax_monthly_assessments: 0,
          patrimony_snapshots: 64,
          refresh_tokens: 4,
          accounts: 3,
          categories: 17,
          assets: 2,
          custodians: 1,
          import_batches: 0,
        },
        totalRows: 171,
        answers: 'O que foi apagado desta conta, tabela por tabela...',
        doesNotAnswer: 'Não diz que o acesso caiu na mesma hora...',
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: 'A confirmação não bate com o e-mail da conta.',
  })
  @ApiResponse({
    status: 401,
    description: 'Token ausente/inválido, ou senha atual incorreta.',
  })
  deleteMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: DeleteAccountDto,
  ) {
    return this.usersService.deleteAccount(user.userId, dto);
  }
}
