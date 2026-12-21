import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { DemosController } from './demos/demos.controller';
import { DemosService } from './demos/demos.service';
import { SettingsController, SettingsService } from './settings/settings.service';
import { CoachController } from './coach/coach.controller';
import { CoachService } from './coach/coach.service';
import { AuthController } from './steam/auth.controller';
import { SteamAuthGuard } from './steam/auth.guard';
import { AuthService } from './steam/auth.service';
import { SteamStore } from './steam/steam-store';

@Module({
  controllers: [DemosController, SettingsController, CoachController, AuthController],
  providers: [DemosService, SettingsService, CoachService, SteamStore, AuthService, { provide: APP_GUARD, useClass: SteamAuthGuard }],
})
export class AppModule {}
