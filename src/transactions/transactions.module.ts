import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Transaction } from './entities/transaction.entity';
import { Category } from './entities/category.entity';
import { Budget } from '../budgets/entities/budget.entity';
import { Account } from '../accounts/entities/account.entity';
import { TransactionsService } from './transactions.service';
import { TransactionsController } from './transactions.controller';
import { CategoriesService } from './categories.service';
import { CategoriesController } from './categories.controller';
import { RecurrencesModule } from '../recurrences/recurrences.module';
import { RecurrenceRule } from '../recurrences/entities/recurrence-rule.entity';

@Module({
  // Budget entra porque a exclusão de categoria precisa saber se existe
  // orçamento apontando para ela (a FK é RESTRICT, mas softDelete não a
  // dispara — ver CategoriesService.remove). Account entra porque todo
  // lançamento precisa de uma conta existente, do usuário e não arquivada.
  // `RecurrencesModule` entra numa direção só: este módulo precisa
  // completar a série numa leitura de mês distante e delegar a edição em
  // lote de uma ocorrência. O módulo de recorrência NÃO importa este de
  // volta — ele usa os repositórios direto, para não fechar o ciclo.
  imports: [
    TypeOrmModule.forFeature([
      Transaction,
      Category,
      Budget,
      Account,
      RecurrenceRule,
    ]),
    RecurrencesModule,
  ],
  providers: [TransactionsService, CategoriesService],
  controllers: [TransactionsController, CategoriesController],
  exports: [TransactionsService, CategoriesService],
})
export class TransactionsModule {}
