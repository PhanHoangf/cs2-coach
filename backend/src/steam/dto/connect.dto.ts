import { Equals } from 'class-validator';

export class ConnectDto {
  @Equals(true, { message: 'Acknowledge the warning first' })
  acknowledgedRisks!: boolean;
}
