import { IsIn, IsInt, Max, Min } from 'class-validator';
import { ALL_TAGS } from '../../analysis/death-tags';
import type { DeathTag } from '../../types';

const TARGET = 'The target must be a whole number from 0 to 100';

export class SetGoalDto {
  @IsIn(ALL_TAGS, { message: 'Unknown death tag' })
  tag!: DeathTag;

  @IsInt({ message: TARGET })
  @Min(0, { message: TARGET })
  @Max(100, { message: TARGET })
  targetPct!: number;
}
