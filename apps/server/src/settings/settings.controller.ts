import { Body, Controller, Get, Ip, Put, UseGuards } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { AppSettings, PublicUser } from '@ilex/shared';
import { CHANGE_LIMIT } from './settings.constants.js';
import { LiveIntervalUpdateDto } from './settings.dto.js';
import { SettingsService } from './settings.service.js';

/** App-wide settings: any signed-in user may read and change them. */
@Controller('settings')
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @Get()
  settings(): AppSettings {
    return this.settingsService.settings();
  }

  @Put('live-interval')
  @UseGuards(ThrottlerGuard)
  @Throttle(CHANGE_LIMIT)
  changeLiveInterval(
    @Body() body: LiveIntervalUpdateDto,
    @CurrentUser() user: PublicUser,
    @Ip() ip: string,
  ): Promise<AppSettings> {
    return this.settingsService.changeLiveInterval(body.liveIntervalMs, { user, ip });
  }
}
