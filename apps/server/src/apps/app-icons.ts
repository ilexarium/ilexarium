import { BadRequestException, Injectable, PayloadTooLargeException } from '@nestjs/common';
import {
  APP_ERROR_CODES,
  APP_ICON_LIMITS,
  type AppIconEntry,
  PROFILE_ERROR_CODES,
} from '@ilex/shared';
import { AuditService } from '../audit/audit.service.js';
import { inspectPicture } from '../common/picture.js';
import { DockerService } from '../docker/docker.service.js';
import type { LinuxActor } from '../linux-sessions/linux-sessions.model.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { appError } from './app-errors.js';
import type { StoredAppIcon } from './apps.model.js';

/**
 * Icons people gave their apps, by Compose project. Only how Ilexarium shows an app — nothing on
 * the machine — so any signed-in user may change one. Audited by the app's name, like the
 * profile picture.
 */
@Injectable()
export class AppIcons {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dockerService: DockerService,
    private readonly auditService: AuditService,
  ) {}

  async list(): Promise<AppIconEntry[]> {
    const icons = await this.prisma.appIcon.findMany({
      select: { name: true, updatedAt: true },
      orderBy: { name: 'asc' },
    });
    return icons.map(({ name, updatedAt }) => ({ name, updatedAt: updatedAt.toISOString() }));
  }

  find(name: string): Promise<StoredAppIcon | null> {
    return this.prisma.appIcon.findUnique({
      where: { name },
      select: { bytes: true, type: true, updatedAt: true },
    });
  }

  /**
   * Kept only if its bytes are a WebP, JPEG or PNG of exactly `size` square, at most `maxBytes` —
   * whatever the browser said it was — and Docker runs the app (not one of the platform's own).
   */
  async set(name: string, bytes: Buffer, { user, ip }: LinuxActor): Promise<AppIconEntry> {
    if (bytes.length > APP_ICON_LIMITS.maxBytes) throw iconTooLarge();
    const picture = inspectPicture(bytes);
    const size = APP_ICON_LIMITS.size;
    if (!picture || picture.width !== size || picture.height !== size) throw invalidIcon();
    await this.assertKnown(name);
    const icon = { bytes: new Uint8Array(bytes), type: picture.type, updatedAt: new Date() };
    await this.prisma.appIcon.upsert({
      where: { name },
      create: { name, ...icon },
      update: icon,
    });
    await this.auditService.tryRecord({
      action: 'app.icon',
      outcome: 'success',
      userId: user.id,
      username: user.username,
      ip,
      details: { name, change: 'set', type: picture.type, bytes: bytes.length },
    });
    return { name, updatedAt: icon.updatedAt.toISOString() };
  }

  /** Back to the template's icon or the box; none there is no error. */
  async remove(name: string, { user, ip }: LinuxActor): Promise<void> {
    const { count } = await this.prisma.appIcon.deleteMany({ where: { name } });
    if (count === 0) return;
    await this.auditService.tryRecord({
      action: 'app.icon',
      outcome: 'success',
      userId: user.id,
      username: user.username,
      ip,
      details: { name, change: 'removed' },
    });
  }

  /** The app's files are deleted: a new app of that name starts with the default icon. */
  async forget(name: string): Promise<void> {
    await this.prisma.appIcon.deleteMany({ where: { name } });
  }

  private async assertKnown(name: string): Promise<void> {
    const containers = await this.dockerService.listContainers().catch(() => {
      throw appError(APP_ERROR_CODES.dockerUnavailable, 'Docker did not answer');
    });
    const own = containers.filter((container) => container.composeProject === name);
    if (own.length === 0 || own.some((container) => container.protected)) {
      throw appError(APP_ERROR_CODES.notInDocker, 'Docker has no container of this app');
    }
  }
}

export function invalidIcon(): BadRequestException {
  const size = APP_ICON_LIMITS.size;
  return new BadRequestException({
    message: `A WebP, JPEG or PNG picture of ${size}×${size} pixels`,
    code: PROFILE_ERROR_CODES.invalidPicture,
  });
}

export function iconTooLarge(): PayloadTooLargeException {
  return new PayloadTooLargeException({
    message: `At most ${APP_ICON_LIMITS.maxBytes} bytes`,
    code: PROFILE_ERROR_CODES.pictureTooLarge,
  });
}
