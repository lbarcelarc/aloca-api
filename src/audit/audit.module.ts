import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuditLog } from './entities/audit-log.entity';
import { AuditService } from './audit.service';
import { AuditController } from './audit.controller';
import { AuditSubscriber } from './audit.subscriber';

/**
 * O subscriber é provider daqui só para ser instanciado uma vez pelo Nest —
 * ele se registra sozinho no DataSource no construtor. Nenhum outro módulo
 * precisa importar este: auditoria não é dependência de ninguém, é efeito da
 * própria persistência.
 */
@Module({
  imports: [TypeOrmModule.forFeature([AuditLog])],
  providers: [AuditService, AuditSubscriber],
  controllers: [AuditController],
})
export class AuditModule {}
