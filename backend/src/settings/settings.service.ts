import { Body, Controller, Get, Injectable, Put } from '@nestjs/common';
import * as path from 'path';
import { DATA_DIR, readJson, writeJson } from '../storage';

export interface Settings {
  steamId: string | null;
  name: string | null;
}

const FILE = path.join(DATA_DIR, 'settings.json');

@Injectable()
export class SettingsService {
  get(): Settings {
    return readJson<Settings>(FILE, { steamId: null, name: null });
  }
  set(s: Partial<Settings>): Settings {
    const next = { ...this.get(), ...s };
    writeJson(FILE, next);
    return next;
  }
}

@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}
  @Get() get() {
    return this.settings.get();
  }
  @Put() put(@Body() body: Partial<Settings>) {
    return this.settings.set({ steamId: body.steamId ?? null, name: body.name ?? null });
  }
}
