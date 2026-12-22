import { Module } from '@nestjs/common';
import { Database } from '../db/database';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

@Module({
  controllers: [SettingsController],
  providers: [
    {
      provide: SettingsService,
      useFactory: (db: Database) => SettingsService.open(db),
      inject: [Database],
    },
  ],
  exports: [SettingsService],
})
export class SettingsModule {}
