import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';
import { SettingsService } from './settings.service';

/** A given steamId wins, otherwise the signed-in player. */
@Injectable()
export class ResolvePlayerPipe implements PipeTransform {
  constructor(private readonly settings: SettingsService) {}

  transform(v: unknown): string {
    if (typeof v === 'string' && v) return v;
    if (v === undefined || v === null || v === '') {
      const sid = this.settings.get().steamId;
      if (sid) return sid;
    }
    throw new BadRequestException('Pick your player first');
  }
}
