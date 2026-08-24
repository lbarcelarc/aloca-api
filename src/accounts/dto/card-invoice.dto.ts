import { ApiProperty } from '@nestjs/swagger';
import Decimal from 'decimal.js';
import {
  MONEY_SCALE,
  ResponseScale,
} from '../../common/serialization/response-scale.decorator';

/**
 * A CONVENÇÃO VIAJA COM O DADO, e não na documentação.
 *
 * Mesmo mecanismo do `answers`/`doesNotAnswer` do snapshot mensal, e pela
 * mesma razão: "fatura de outubro" é ambíguo — pode ser a que fecha em
 * outubro ou a que vence em outubro, e as duas leituras diferem em um mês
 * inteiro de compras. Sem o rótulo no payload, a tela teria que INFERIR
 * qual é, e uma inferência errada mostra um mês de gastos no lugar de
 * outro sem nada acusar.
 */
export class CardInvoiceConvention {
  @ApiProperty({
    example: 'A fatura é identificada pelo mês em que VENCE',
    description: 'Como ler o `referenceMonth`.',
  })
  identifiedBy: string;

  @ApiProperty({
    example:
      'Compra no próprio dia do fechamento entra NESTA fatura (fechamento inclusivo)',
    description: 'O que acontece na borda do ciclo.',
  })
  closingRule: string;

  @ApiProperty({
    example:
      'Não é o mês em que a fatura fecha: com fechamento 25 e vencimento 5, a fatura de outubro fechou em 25/09',
    description: 'A leitura que o `referenceMonth` NÃO tem.',
  })
  isNot: string;
}

/** Uma linha da fatura. */
export class CardInvoiceItem {
  @ApiProperty({ example: '9f6b1a2c-8d3e-4f50-9a1b-2c3d4e5f6a7b' })
  id: string;

  @ApiProperty({ example: 'Mercado' })
  description: string;

  @ApiProperty({ example: 'EXPENSE', enum: ['EXPENSE', 'INCOME'] })
  type: string;

  @ApiProperty({ example: '250.00' })
  @ResponseScale(MONEY_SCALE)
  amount: Decimal;

  @ApiProperty({
    example: '2026-08-26',
    description:
      'Data da compra. É o `paidAt` da linha: no cartão o dinheiro anda ' +
      'na hora da compra, e o pagamento ao banco é o outro evento.',
  })
  purchaseDate: string | null;

  @ApiProperty({ example: 'Mercado', nullable: true })
  categoryName: string | null;

  @ApiProperty({ example: 3, description: 'Número da parcela.' })
  installmentNumber: number;

  @ApiProperty({ example: 12 })
  installmentTotal: number;
}

/**
 * Fatura DERIVADA, nunca materializada.
 *
 * Não existe tabela `invoices`, e a razão não é "porque saldo também é
 * derivado": a fatura é função pura das transações mais o dia de
 * fechamento, e materializá-la criaria um segundo estado que só está
 * certo enquanto ninguém editar o passado — e editar o passado é caminho
 * SUPORTADO neste projeto (`PATCH /transactions/:id/unpay` existe para
 * isso).
 *
 * O único input irreproduzível seria o `closingDay`, que pode mudar. Ele
 * deixa de ser input aqui porque a atribuição é CONGELADA em
 * `competenceDate` no nascimento da linha: a fatura agrupa pelo valor
 * gravado, não recalcula do dia atual do cartão. Sem esse congelamento,
 * mudar o dia de fechamento reescreveria faturas passadas em silêncio, e
 * aí materializar passaria a ser a escolha certa.
 *
 * A fronteira onde materializar volta a fazer sentido: importar a fatura
 * do EMISSOR. Aí o total é fato externo, não reproduzível do nosso
 * ledger, e a tabela vira registro de conciliação — outra coisa, com
 * outra justificativa.
 */
export class CardInvoice {
  @ApiProperty({ example: '0f6b1a2c-8d3e-4f50-9a1b-2c3d4e5f6a7b' })
  accountId: string;

  @ApiProperty({ example: 'Nubank' })
  accountName: string;

  @ApiProperty({
    example: '2026-10-01',
    description: 'Dia 1 do mês de VENCIMENTO — ver `convention`.',
  })
  referenceMonth: string;

  /**
   * Fechamento pela regra ATUAL do cartão.
   *
   * LIMITAÇÃO CONHECIDA, e é a única coisa desta fatura que não é
   * congelada: a data de fechamento de um ciclo passado não é
   * recuperável depois que o `closingDay` muda, porque o sistema não
   * guarda dado por ciclo — guardar seria a tabela de faturas que este
   * bloco recusou. As COMPRAS da fatura não se movem (a atribuição está
   * congelada em `competenceDate`) e o `dueDate` também não (está
   * congelado na linha); só esta data passa a descrever a regra nova.
   *
   * O efeito prático é contido: fatura passada está fechada com qualquer
   * regra, e `closed` não depende só desta data.
   */
  @ApiProperty({ example: '2026-09-25' })
  closingDate: string;

  /**
   * Vencimento CONGELADO, lido da própria linha
   * (`transactions.dueDate`). Mudar o `dueDay` do cartão não reescreve o
   * vencimento de uma fatura que já tem compra dentro.
   */
  @ApiProperty({ example: '2026-10-05' })
  dueDate: string;

  @ApiProperty({
    example: true,
    description:
      'A data de fechamento já passou. Fatura fechada ainda pode mudar de ' +
      'valor se entrar compra retroativa — ver `retroactiveWarning`.',
  })
  closed: boolean;

  @ApiProperty({ type: CardInvoiceConvention })
  convention: CardInvoiceConvention;

  @ApiProperty({ example: '1250.00', description: 'Soma das compras.' })
  @ResponseScale(MONEY_SCALE)
  purchases: Decimal;

  @ApiProperty({
    example: '80.00',
    description:
      'Soma dos estornos lançados nesta fatura. Estorno é evento NOVO, ' +
      'nunca edição da compra original.',
  })
  @ResponseScale(MONEY_SCALE)
  refunds: Decimal;

  @ApiProperty({
    example: '1170.00',
    description: 'purchases - refunds. Negativo significa crédito a favor.',
  })
  @ResponseScale(MONEY_SCALE)
  total: Decimal;

  @ApiProperty({
    example: '1170.00',
    description:
      'Transferências PAGAS recebidas por este cartão com esta ' +
      'competência. O vínculo entre pagamento e fatura é a competência da ' +
      'transferência.',
  })
  @ResponseScale(MONEY_SCALE)
  paid: Decimal;

  @ApiProperty({
    example: '0.00',
    description: 'total - paid. Negativo significa que se pagou a mais.',
  })
  @ResponseScale(MONEY_SCALE)
  remaining: Decimal;

  @ApiProperty({ type: [CardInvoiceItem] })
  items: CardInvoiceItem[];
}
