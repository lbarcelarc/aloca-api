import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Categorias semeadas no cadastro + arquivamento.
 *
 * **SEM BACKFILL, e isso é decisão consciente.** As contas que já existem
 * no banco são todas sintéticas (usuários descartáveis de smoke test e da
 * validação do aloca-web) e serão apagadas antes do primeiro uso real, então
 * semear retroativamente seria trabalho para dado que vai sumir — e um
 * `INSERT ... SELECT` por usuário existente ainda teria que decidir o que
 * fazer quando o usuário já tivesse criado à mão uma categoria de mesmo
 * nome, colidindo com `uq_categories_user_name_type`. Só contas NOVAS
 * ganham as semeadas, pela transação do `POST /auth/register`.
 *
 * Consequência a saber: usuário criado ANTES desta migration segue com a
 * tela de categorias vazia, e `isDefault` false em tudo que ele tiver
 * criado. Não é bug.
 *
 * A unique `uq_categories_user_name_type` NÃO é tocada: `archivedAt` fica
 * fora dela porque arquivar não libera o nome — ver o docblock da entity.
 */
export class Phase6iCategoriesSeedAndArchive1787243900000 implements MigrationInterface {
  name = 'Phase6iCategoriesSeedAndArchive1787243900000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // DEFAULT false cobre as linhas existentes sem UPDATE explícito: tudo
    // que já está lá foi criado à mão pelo usuário, então "não é semeada"
    // é a resposta correta para elas.
    await queryRunner.query(
      `ALTER TABLE "categories" ADD "isDefault" boolean NOT NULL DEFAULT false`,
    );
    await queryRunner.query(
      `ALTER TABLE "categories" ADD "archivedAt" TIMESTAMP WITH TIME ZONE`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "categories" DROP COLUMN "archivedAt"`,
    );
    await queryRunner.query(`ALTER TABLE "categories" DROP COLUMN "isDefault"`);
  }
}
