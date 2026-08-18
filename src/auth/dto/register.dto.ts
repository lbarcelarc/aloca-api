import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';

export class RegisterDto {
  @ApiProperty({ example: 'arthur.godoy@example.com' })
  @IsEmail()
  email: string;

  @ApiProperty({
    example: 'S3nhaForte!23',
    minLength: 8,
    maxLength: 72,
    description: 'Mínimo 8 caracteres. Armazenada com hash bcrypt.',
  })
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  password: string;

  @ApiProperty({ example: 'Arthur Godoy Bezerra' })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name: string;
}
