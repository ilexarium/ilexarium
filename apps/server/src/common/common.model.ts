import type { ProfilePictureType } from '@ilex/shared';
import type { z } from 'zod';

/** A DTO class that carries the Zod schema the global `ZodValidationPipe` validates it with. */
export interface ZodDtoClass<TSchema extends z.ZodType = z.ZodType> {
  new (): z.output<TSchema>;
  readonly schema: TSchema;
}

/** What a picture's bytes say it is (`inspectPicture`). */
export interface PictureInfo {
  type: ProfilePictureType;
  width: number;
  height: number;
}
