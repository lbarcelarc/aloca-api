import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Operation } from './entities/operation.entity';
import { Asset } from '../assets/entities/asset.entity';
import { Custodian } from '../custodians/entities/custodian.entity';
import { Account } from '../accounts/entities/account.entity';
import { Transaction } from '../transactions/entities/transaction.entity';
import { OperationsService } from './operations.service';
import { OperationsController } from './operations.controller';
import { PatrimonyModule } from '../patrimony/patrimony.module';

@Module({
  // Account e Transaction entram pela ponte com o caixa (Bloco 3c): a
  // operação valida a conta informada e grava/remove a TRANSFER vinculada
  // na própria transação de banco.
  imports: [
    TypeOrmModule.forFeature([
      Operation,
      Asset,
      Custodian,
      Account,
      Transaction,
    ]),
    // A EDIÇÃO precisa avisar que a série de patrimônio ficou obsoleta, e
    // quem sabe quais meses têm snapshot é o PatrimonySnapshotService. Não
    // há ciclo: patrimony não importa operations (usa a entity Operation
    // direto, via forFeature).
    PatrimonyModule,
  ],
  providers: [OperationsService],
  controllers: [OperationsController],
  exports: [OperationsService],
})
export class OperationsModule {}
