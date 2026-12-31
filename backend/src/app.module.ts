import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { AppExceptionFilter } from './common/app-exception.filter';
import { createValidationPipe } from './common/validation';
import { DatabaseModule } from './db/database.module';
import { CoachModule } from './coach/coach.module';
import { DemosModule } from './demos/demos.module';
import { GoalsModule } from './goals/goals.module';
import { SettingsModule } from './settings/settings.module';
import { SteamAuthGuard } from './steam/auth/auth.guard';
import { SteamModule } from './steam/steam.module';

@Module({
  imports: [DatabaseModule, SettingsModule, DemosModule, SteamModule, CoachModule, GoalsModule],
  providers: [
    { provide: APP_GUARD, useClass: SteamAuthGuard },
    { provide: APP_PIPE, useFactory: createValidationPipe },
    { provide: APP_FILTER, useClass: AppExceptionFilter },
  ],
})
export class AppModule {}
