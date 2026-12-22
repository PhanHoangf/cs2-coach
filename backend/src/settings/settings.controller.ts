import { BadRequestException, Controller, Get, Put } from '@nestjs/common';
import { SettingsService } from './settings.service';

@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}
  @Get() get() {
    return this.settings.get();
  }
  @Put() put() {
    throw new BadRequestException('Your player is your Steam account. Sign in with another account to change it.');
  }
}
