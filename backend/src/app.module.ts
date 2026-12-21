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
import { QrLoginService } from './steam/qr-login.service';
import { SteamStore } from './steam/steam-store';
import { ValveController } from './steam/valve.controller';
import { ValveService } from './steam/valve.service';

@Module({
  controllers: [DemosController, SettingsController, CoachController, AuthController, ValveController],
  providers: [
    DemosService,
    SettingsService,
    CoachService,
    SteamStore,
    AuthService,
    ValveService,
    QrLoginService,
    { provide: APP_GUARD, useClass: SteamAuthGuard },
  ],
})
export class AppModule {}
