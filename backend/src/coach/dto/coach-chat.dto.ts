import { IsString, Matches } from 'class-validator';

export class CoachChatDto {
  @IsString({ message: 'Empty message' })
  @Matches(/\S/, { message: 'Empty message' })
  message!: string;
}
