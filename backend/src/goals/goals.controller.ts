import { Body, Controller, Delete, Get, Put } from '@nestjs/common';
import { SettingsService } from '../settings/settings.service';
import type { GoalResponse } from '../types';
import { SetGoalDto } from './dto/set-goal.dto';
import { GoalsService } from './goals.service';

/** The goal is always the signed-in player's, never a viewed player's. */
@Controller('goal')
export class GoalsController {
  constructor(
    private readonly goals: GoalsService,
    private readonly settings: SettingsService,
  ) {}

  @Get()
  async get(): Promise<GoalResponse> {
    return { goal: await this.goals.get(this.me()) };
  }

  @Put()
  async set(@Body() { tag, targetPct }: SetGoalDto): Promise<GoalResponse> {
    return { goal: await this.goals.set(this.me(), tag, targetPct) };
  }

  @Delete()
  async drop(): Promise<GoalResponse> {
    await this.goals.drop(this.me());
    return { goal: null };
  }

  /** The guard answers 401 before a request without an account gets here. */
  private me(): string {
    return this.settings.get().steamId!;
  }
}
