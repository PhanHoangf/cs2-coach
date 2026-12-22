import { Module } from '@nestjs/common';
import { Database } from '../db/database';
import { SettingsModule } from '../settings/settings.module';
import { DemosController } from './demos.controller';
import { DemosService } from './demos.service';

@Module({
  imports: [SettingsModule],
  controllers: [DemosController],
  providers: [
    {
      provide: DemosService,
      useFactory: (db: Database) => DemosService.open(db),
      inject: [Database],
    },
  ],
  exports: [DemosService],
})
export class DemosModule {}
