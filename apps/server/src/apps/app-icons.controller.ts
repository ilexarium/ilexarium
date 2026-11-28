import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Ip,
  NotFoundException,
  Param,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import {
  APP_ICON_LIMITS,
  type AppIconEntry,
  type AppIconsList,
  type PublicUser,
} from '@ilex/shared';
import type { Request, Response } from 'express';
import { readBody } from '../common/read-body.js';
import { AppIcons, iconTooLarge, invalidIcon } from './app-icons.js';
import { CHANGE_LIMIT } from './apps.constants.js';
import { AppIconQueryDto, AppParamsDto } from './apps.dto.js';

/** Icons people gave their apps: an address of their own, beside `/api/apps`. */
@Controller('app-icons')
export class AppIconsController {
  constructor(private readonly appIcons: AppIcons) {}

  @Get()
  async list(): Promise<AppIconsList> {
    return { icons: await this.appIcons.list() };
  }

  /**
   * The icon, only ever as an image: its checked type, never sniffed, sandboxed if opened. Kept
   * by the browser for as long as the address names the current version.
   */
  @Get(':name')
  async icon(
    @Param() { name }: AppParamsDto,
    @Query() { v }: AppIconQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    const icon = await this.appIcons.find(name);
    if (!icon) throw new NotFoundException('No icon');
    const current = v === String(icon.updatedAt.getTime());
    res.status(200).set({
      'Content-Type': icon.type,
      'Content-Length': String(icon.bytes.length),
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Cache-Control': current ? 'private, max-age=31536000, immutable' : 'private, no-cache',
    });
    res.end(Buffer.from(icon.bytes));
  }

  /** The body is the picture itself, judged by its bytes (`Content-Type` is ignored). */
  @Put(':name')
  @UseGuards(ThrottlerGuard)
  @Throttle(CHANGE_LIMIT)
  async set(
    @Param() { name }: AppParamsDto,
    @Req() req: Request,
    @CurrentUser() user: PublicUser,
    @Ip() ip: string,
  ): Promise<AppIconEntry> {
    const bytes = await readBody(req, APP_ICON_LIMITS.maxBytes, {
      tooLarge: iconTooLarge,
      unreadable: invalidIcon,
    });
    return this.appIcons.set(name, bytes, { user, ip });
  }

  @Delete(':name')
  @HttpCode(204)
  @UseGuards(ThrottlerGuard)
  @Throttle(CHANGE_LIMIT)
  async remove(
    @Param() { name }: AppParamsDto,
    @CurrentUser() user: PublicUser,
    @Ip() ip: string,
  ): Promise<void> {
    await this.appIcons.remove(name, { user, ip });
  }
}
