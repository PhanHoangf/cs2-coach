import { Module } from '@nestjs/common';
import { DemosController } from './demos/demos.controller';
import { DemosService } from './demos/demos.service';
import { SettingsController, SettingsService } from './settings/settings.service';
import { CoachController } from './coach/coach.controller';
import { CoachService } from './coach/coach.service';

@Module({
  controllers: [DemosController, SettingsController, CoachController],
  providers: [DemosService, SettingsService, CoachService],
})
export class AppModule {}
