import { ApiProperty } from '@nestjs/swagger';
import { IsString } from 'class-validator';

/**
 * As DUAS provas exigidas para apagar a conta, e elas cobrem falhas
 * DIFERENTES — é por isso que uma não substitui a outra.
 *
 * `currentPassword` prova IDENTIDADE. É a mesma razão da troca de senha:
 * sem ela, um access token vazado viraria destruição permanente da conta,
 * e aqui não há sequer o consolo de trocar a senha de volta.
 *
 * `confirmation` prova INTENÇÃO, e precisa ser verificável no SERVIDOR.
 * Um booleano `confirmado: true` seria a versão fraca disso: um front mal
 * ligado o manda sem nenhuma tela de confirmação ter aparecido, e o
 * servidor não tem como distinguir isso de um usuário decidido. Exigir o
 * próprio e-mail DIGITADO é a prova de que alguém leu alguma coisa —
 * ninguém digita o próprio endereço por engano.
 */
export class DeleteAccountDto {
  @ApiProperty({
    example: 'S3nhaAtual!23',
    description:
      'Senha atual. Exigida mesmo com o usuário já autenticado: access ' +
      'token roubado não pode virar exclusão de conta.',
  })
  @IsString()
  currentPassword: string;

  @ApiProperty({
    example: 'arthur.godoy@example.com',
    description:
      'O e-mail da própria conta, digitado. Confere sem diferenciar ' +
      'maiúsculas de minúsculas. É a confirmação de que a exclusão é ' +
      'deliberada — ver o docblock do DTO para por que não é um booleano.',
  })
  @IsString()
  confirmation: string;
}
