import { TransactionType } from './entities/category.entity';

export interface DefaultCategorySeed {
  name: string;
  type: TransactionType;
}

/**
 * Categorias semeadas no cadastro da conta, para o usuário novo não cair
 * numa tela vazia tendo que inventar a própria taxonomia antes de lançar a
 * primeira despesa.
 *
 * Três decisões deliberadas nesta lista:
 *
 * 1. **Nenhuma categoria de "Rendimentos" ou "Investimentos".** Dividendo,
 *    JCP e rendimento de renda fixa são eventos do LEDGER (operations,
 *    fixed-income), não fluxo de caixa. Semear uma categoria dessas
 *    convidaria o usuário a relançar como receita algo que o patrimônio já
 *    contabiliza — o mesmo dinheiro apareceria duas vezes, e o resultado
 *    seria patrimônio inflado sem nada no sistema acusando o erro.
 * 2. **"Outros" existe nos dois lados**, de propósito. É o escape para o
 *    lançamento que não se encaixa, e sem ele o usuário cria uma categoria
 *    de uma linha só ou desiste de lançar.
 * 3. **Sem cor semeada** (`color` fica null). Cor é escolha estética do
 *    dono; chutar uma paleta de 17 cores geraria trabalho de desfazer.
 *
 * Ordem alfabética NÃO é garantida aqui — a listagem já ordena por nome.
 * A ordem abaixo é a de leitura humana (essenciais primeiro, "Outros" no
 * fim), para quem for revisar a lista.
 */
export const DEFAULT_CATEGORIES: readonly DefaultCategorySeed[] = [
  // Despesa (12)
  { name: 'Moradia', type: TransactionType.EXPENSE },
  { name: 'Mercado', type: TransactionType.EXPENSE },
  { name: 'Restaurantes e delivery', type: TransactionType.EXPENSE },
  { name: 'Transporte', type: TransactionType.EXPENSE },
  { name: 'Saúde', type: TransactionType.EXPENSE },
  { name: 'Educação', type: TransactionType.EXPENSE },
  { name: 'Lazer', type: TransactionType.EXPENSE },
  { name: 'Assinaturas', type: TransactionType.EXPENSE },
  { name: 'Vestuário', type: TransactionType.EXPENSE },
  { name: 'Cuidados pessoais', type: TransactionType.EXPENSE },
  { name: 'Impostos e taxas', type: TransactionType.EXPENSE },
  { name: 'Outros', type: TransactionType.EXPENSE },

  // Receita (5)
  { name: 'Salário', type: TransactionType.INCOME },
  { name: '13º e férias', type: TransactionType.INCOME },
  { name: 'Trabalho autônomo', type: TransactionType.INCOME },
  { name: 'Reembolsos', type: TransactionType.INCOME },
  { name: 'Outros', type: TransactionType.INCOME },
];
