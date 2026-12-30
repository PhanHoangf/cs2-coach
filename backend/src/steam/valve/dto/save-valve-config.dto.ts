import { IsString } from 'class-validator';

export class SaveValveConfigDto {
  @IsString({ message: 'Match-history code must look like XXXX-XXXXX-XXXX' })
  authCode!: string;

  @IsString({ message: 'Share code must look like CSGO-xxxxx-xxxxx-xxxxx-xxxxx-xxxxx' })
  shareCode!: string;
}
