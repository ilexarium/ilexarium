import { liveIntervalUpdateSchema } from '@ilex/shared';
import { zodDto } from '../common/zod-dto.js';

export class LiveIntervalUpdateDto extends zodDto(liveIntervalUpdateSchema) {}
