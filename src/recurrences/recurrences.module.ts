import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RecurrenceRule } from './entities/recurrence-rule.entity';
import { RecurrencesService } from './recurrences.service';
import { RecurrencesController } from './recurrences.controller';
import { Transaction } from '../transactions/entities/transaction.entity';
import { Category } from '../transactions/entities/category.entity';
import { Account } from '../accounts/entities/account.entity';

/**
 * NÃO importa `TransactionsModule` nem `AccountsModule`, de propósito: usa
 * os repositórios direto.
 *
 * A dependência corre numa direção só — `TransactionsModule` e
 * `AccountsModule` importam ESTE para poder completar a série numa
 * leitura e para contar ocorrências futuras no aviso do cartão. Importar
 * de volta fecharia o ciclo, e ciclo de módulo no Nest quebra em
 * `forwardRef` espalhado por três arquivos.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([RecurrenceRule, Transaction, Category, Account]),
  ],
  controllers: [RecurrencesController],
  providers: [RecurrencesService],
  exports: [RecurrencesService],
})
export class RecurrencesModule {}
