import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module';
import { GoalsController } from './goals.controller';
import { GoalsService } from './goals.service';

@Module({
  imports: [SettingsModule],
  controllers: [GoalsController],
  providers: [GoalsService],
})
export class GoalsModule {}
