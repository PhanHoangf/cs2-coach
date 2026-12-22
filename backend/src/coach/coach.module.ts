import { Module } from '@nestjs/common';
import { DemosModule } from '../demos/demos.module';
import { SettingsModule } from '../settings/settings.module';
import { CoachController } from './coach.controller';
import { CoachService } from './coach.service';

@Module({
  imports: [DemosModule, SettingsModule],
  controllers: [CoachController],
  providers: [CoachService],
})
export class CoachModule {}
