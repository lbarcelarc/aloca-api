import { ApiProperty } from '@nestjs/swagger';
import { IsString } from 'class-validator';

export class RefreshTokenDto {
  @ApiProperty({
    example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyLTEyMyJ9...',
    description:
      'Refresh token retornado por /auth/login, /auth/register ou /auth/refresh.',
  })
  @IsString()
  refreshToken: string;
}
