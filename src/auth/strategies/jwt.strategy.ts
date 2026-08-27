import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import { ExtractJwt, Strategy } from 'passport-jwt';

export interface JwtPayload {
  /**
   * Id do usuário. Virou NÚMERO com a troca de uuid por inteiro
   * sequencial, e a consequência é que todo token emitido antes disso
   * deixa de valer: o `sub` antigo é um uuid que não casa com nenhuma
   * linha. Não há migração possível nem desejável — o banco foi zerado
   * junto.
   */
  sub: number;
  email: string;
  /** Identificador único do token; garante que dois tokens emitidos no mesmo
   * segundo nunca sejam idênticos (ver `AuthService.issueTokenPair`). */
  jti?: string;
}

export interface AuthenticatedUser {
  userId: number;
  email: string;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(config: ConfigService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.getOrThrow<string>('JWT_ACCESS_SECRET'),
    });
  }

  validate(payload: JwtPayload): AuthenticatedUser {
    return { userId: payload.sub, email: payload.email };
  }
}
