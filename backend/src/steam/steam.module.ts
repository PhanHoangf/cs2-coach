import { Module } from '@nestjs/common';
import { Database } from '../db/database';
import { DemosModule } from '../demos/demos.module';
import { SettingsModule } from '../settings/settings.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { QrLoginService } from './qr-login.service';
import { SteamStore } from './steam-store';
import { ValveController } from './valve.controller';
import { ValveService } from './valve.service';

@Module({
  imports: [SettingsModule, DemosModule],
  controllers: [AuthController, ValveController],
  providers: [
    { provide: SteamStore, useFactory: (db: Database) => SteamStore.open(db), inject: [Database] },
    AuthService,
    QrLoginService,
    ValveService,
  ],
  exports: [SteamStore],
})
export class SteamModule {}
