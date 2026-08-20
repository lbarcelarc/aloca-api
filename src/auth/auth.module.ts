import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UsersModule } from '../users/users.module';
import { TransactionsModule } from '../transactions/transactions.module';
import { WalletsModule } from '../wallets/wallets.module';
import { RefreshToken } from './entities/refresh-token.entity';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { JwtStrategy } from './strategies/jwt.strategy';

// AuthService informa secret/expiresIn explicitamente em cada signAsync
// (access e refresh usam segredos e TTLs diferentes), então o módulo não
// precisa de uma configuração global de assinatura.
@Module({
  imports: [
    UsersModule,
    WalletsModule,
    // Exporta CategoriesService, usado para semear as categorias na mesma
    // transação do cadastro.
    TransactionsModule,
    PassportModule,
    TypeOrmModule.forFeature([RefreshToken]),
    JwtModule.register({}),
  ],
  providers: [AuthService, JwtStrategy],
  controllers: [AuthController],
})
export class AuthModule {}
