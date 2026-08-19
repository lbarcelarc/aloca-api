import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class ChangePasswordDto {
  @ApiProperty({
    example: 'S3nhaAntiga!23',
    description:
      'Senha atual. Exigida mesmo com o usuário já autenticado: access ' +
      'token roubado não pode virar troca de senha.',
  })
  @IsString()
  currentPassword: string;

  @ApiProperty({
    example: 'S3nhaNova!456',
    minLength: 8,
    maxLength: 72,
    description: 'Mesma política do cadastro. Armazenada com hash bcrypt.',
  })
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  newPassword: string;
}
