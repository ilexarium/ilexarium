import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Ip,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { CurrentSession, CurrentUser } from '@nestjs/authentication';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type {
  FileList,
  FileSummary,
  FileText,
  LinuxSession,
  LinuxSessionAnswer,
  PublicUser,
} from '@ilex/shared';
import contentDisposition from 'content-disposition';
import type { Request, Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { TooManyAttemptsFilter } from '../auth/too-many-attempts.filter.js';
import { LinuxSessions } from '../linux-sessions/linux-sessions.js';
import { SIGN_IN_LIMIT, SUDO_LIMIT } from '../linux-sessions/linux-sessions.constants.js';
import {
  FilePathQueryDto,
  FileRenameDto,
  FileUploadQueryDto,
  LinuxSignInDto,
  LinuxSudoDto,
  NewFolderDto,
} from './files.dto.js';
import { FilesService, mediaRange } from './files.service.js';

/**
 * Linux sign-in and the file explorer. Every route needs an
 * app session; the file routes also a Linux session (403 `linux_session_required` otherwise —
 * never 401, which means the app session is gone).
 */
@Controller('files')
@UseFilters(TooManyAttemptsFilter)
export class FilesController {
  constructor(
    private readonly linuxSessions: LinuxSessions,
    private readonly filesService: FilesService,
  ) {}

  @Get('session')
  session(@CurrentSession() session: { id: string }): LinuxSessionAnswer {
    return { session: this.linuxSessions.current(session.id) };
  }

  /** Sign in as a Linux user (the password goes to sshd, nowhere else). */
  @Post('session')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle(SIGN_IN_LIMIT)
  signIn(
    @Body() body: LinuxSignInDto,
    @CurrentSession() session: { id: string },
    @CurrentUser() user: PublicUser,
    @Ip() ip: string,
  ): Promise<LinuxSession> {
    return this.linuxSessions.signIn(session.id, body, { user, ip });
  }

  @Delete('session')
  @HttpCode(204)
  signOut(
    @CurrentSession() session: { id: string },
    @CurrentUser() user: PublicUser,
    @Ip() ip: string,
  ): Promise<void> {
    return this.linuxSessions.signOut(session.id, { user, ip });
  }

  /** Unlocks the account's sudo with its password (the same as its sign-in): ilex-root runs. */
  @Post('session/sudo')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @Throttle(SUDO_LIMIT)
  unlockSudo(
    @Body() body: LinuxSudoDto,
    @CurrentSession() session: { id: string },
    @CurrentUser() user: PublicUser,
    @Ip() ip: string,
  ): Promise<LinuxSession> {
    return this.linuxSessions.unlockSudo(session.id, body.password, { user, ip });
  }

  /** "Lock now": sudo locked (ilex-root ends); the Linux session stays. */
  @Delete('session/sudo')
  @HttpCode(200)
  async lockSudo(
    @CurrentSession() session: { id: string },
    @CurrentUser() user: PublicUser,
    @Ip() ip: string,
  ): Promise<LinuxSessionAnswer> {
    return { session: await this.linuxSessions.lockSudo(session.id, { user, ip }) };
  }

  @Get('list')
  list(
    @Query() { path, root }: FilePathQueryDto,
    @CurrentSession() session: { id: string },
  ): Promise<FileList> {
    return this.filesService.list(session.id, path, root === 'true');
  }

  @Get('summary')
  summary(
    @Query() { path, root }: FilePathQueryDto,
    @CurrentSession() session: { id: string },
  ): Promise<FileSummary> {
    return this.filesService.summary(session.id, path, root === 'true');
  }

  /** Always an attachment, never shown in the browser: a file from a disk never runs as the app. */
  @Get('download')
  async download(
    @Query() { path, root }: FilePathQueryDto,
    @CurrentSession() session: { id: string },
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.filesService.download(session.id, path, root === 'true');
    res.status(200).set({
      'Content-Type': 'application/octet-stream',
      // RFC 6266 for any name: a Latin-1 fallback, and the real name encoded when it needs it.
      'Content-Disposition': contentDisposition(file.name),
      'Content-Length': String(file.size),
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'no-store',
    });
    await pipeline(file.stream, res).catch(() => res.destroy());
  }

  /** A folder as a zip, an attachment like a file; no length, it's known only at the end. */
  @Get('download-folder')
  async downloadFolder(
    @Query() { path, root }: FilePathQueryDto,
    @CurrentSession() session: { id: string },
    @Res() res: Response,
  ): Promise<void> {
    const zip = await this.filesService.downloadFolder(session.id, path, root === 'true');
    res.status(200).set({
      'Content-Type': 'application/zip',
      'Content-Disposition': contentDisposition(zip.name),
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'no-store',
    });
    await pipeline(zip.stream, res).catch(() => res.destroy());
  }

  /**
   * An image for the preview, its type checked from its bytes; sandboxed and never sniffed, so
   * even opened in a tab of its own it can't run as the app.
   */
  @Get('preview')
  async preview(
    @Query() { path, root }: FilePathQueryDto,
    @CurrentSession() session: { id: string },
    @Res() res: Response,
  ): Promise<void> {
    const image = await this.filesService.previewImage(session.id, path, root === 'true');
    res.status(200).set({
      'Content-Type': image.type,
      'Content-Disposition': 'inline',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'no-store',
    });
    await pipeline(image.stream, res).catch(() => res.destroy());
  }

  /**
   * Audio or video for the preview, one byte range at a time (seeking); its type checked from its
   * bytes, sandboxed and never sniffed like the image preview.
   */
  @Get('media')
  async media(
    @Query() { path, root }: FilePathQueryDto,
    @CurrentSession() session: { id: string },
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const media = await this.filesService.previewMedia(session.id, path, root === 'true');
    const range = mediaRange(req.range(media.size, { combine: true }));
    res.set({
      'Accept-Ranges': 'bytes',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'no-store',
    });
    if (range === 'unsatisfiable') {
      res.status(416).set('Content-Range', `bytes */${media.size}`).end();
      return;
    }
    res.status(range ? 206 : 200).set({
      'Content-Type': media.type,
      'Content-Disposition': 'inline',
      'Content-Length': String(range ? range.end - range.start + 1 : media.size),
      ...(range && { 'Content-Range': `bytes ${range.start}-${range.end}/${media.size}` }),
    });
    // Express answers HEAD with this handler: the headers only, nothing read.
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = await media.read(range);
    await pipeline(stream, res).catch(() => res.destroy());
  }

  /** A text file's start as JSON: never served as a page. */
  @Get('text')
  text(
    @Query() { path, root }: FilePathQueryDto,
    @CurrentSession() session: { id: string },
  ): Promise<FileText> {
    return this.filesService.readText(session.id, path, root === 'true');
  }

  /** The file is the request's body (streamed through, never held in memory). */
  @Put('upload')
  @HttpCode(204)
  upload(
    @Query() query: FileUploadQueryDto,
    @Req() req: Request,
    @CurrentSession() session: { id: string },
    @CurrentUser() user: PublicUser,
    @Ip() ip: string,
  ): Promise<void> {
    const length = req.headers['content-length'];
    const size = length !== undefined && /^\d+$/.test(length) ? Number(length) : null;
    return this.filesService.upload(
      session.id,
      {
        folder: query.folder,
        name: query.name,
        replace: query.replace === 'true',
        root: query.root === 'true',
      },
      req,
      size,
      { user, ip },
    );
  }

  @Post('folder')
  @HttpCode(204)
  newFolder(
    @Body() body: NewFolderDto,
    @CurrentSession() session: { id: string },
    @CurrentUser() user: PublicUser,
    @Ip() ip: string,
  ): Promise<void> {
    return this.filesService.newFolder(
      session.id,
      body.parent,
      body.name,
      { user, ip },
      body.root === true,
    );
  }

  @Post('rename')
  @HttpCode(204)
  rename(
    @Body() body: FileRenameDto,
    @CurrentSession() session: { id: string },
    @CurrentUser() user: PublicUser,
    @Ip() ip: string,
  ): Promise<void> {
    return this.filesService.rename(
      session.id,
      body.from,
      body.to,
      { user, ip },
      body.root === true,
    );
  }

  @Delete()
  @HttpCode(204)
  delete(
    @Query() { path, root }: FilePathQueryDto,
    @CurrentSession() session: { id: string },
    @CurrentUser() user: PublicUser,
    @Ip() ip: string,
  ): Promise<void> {
    return this.filesService.delete(session.id, path, { user, ip }, root === 'true');
  }
}
