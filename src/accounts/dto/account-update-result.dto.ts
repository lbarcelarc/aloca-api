import { ApiPropertyOptional } from '@nestjs/swagger';
import { Account } from '../entities/account.entity';

/**
 * A conta salva, mais o aviso da mudança da regra de fechamento quando
 * ela mudou.
 *
 * É a MESMA forma do `staleMonthsWarning` do snapshot mensal: um campo de
 * texto OPCIONAL ao lado do dado, presente só quando há o que avisar —
 * nunca um envelope novo em volta da resposta. Envelopar quebraria o
 * `aloca-web`, que já lê a conta direto do corpo do PATCH; um campo a
 * mais é aditivo e some quando não se aplica.
 */
export type AccountUpdateResult = Account & {
  closingRuleChangeWarning?: string;
};

/** Só para o Swagger: o `type` acima é interseção e não vira schema. */
export class AccountUpdateResponse extends Account {
  @ApiPropertyOptional({
    example:
      'Regra alterada (fechamento 25 -> 20) e ela vale só das PRÓXIMAS compras em diante. Os 8 lançamento(s) que já existem NÃO foram reatribuídos: cada um continua na fatura em que nasceu, inclusive os da fatura ainda aberta. Faturas já vistas e pagas não mudam de valor. Se a intenção era corrigir uma compra que caiu na fatura errada, o caminho é a compra, não o cartão: desfaça o pagamento dela, exclua e lance de novo com a data certa.',
    description:
      'Presente APENAS quando closingDay ou dueDay mudaram. Diz o que a ' +
      'mudança fez e, principalmente, o que ela NÃO fez — a atribuição de ' +
      'fatura é congelada no nascimento do lançamento e nada é reescrito.',
  })
  closingRuleChangeWarning?: string;
}
