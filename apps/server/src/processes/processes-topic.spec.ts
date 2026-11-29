import type { ProcessesUpdate } from '@ilex/shared';
import type { Subscription } from 'rxjs';
import type { DockerService } from '../docker/docker.service.js';
import type { SystemReader } from '../host/system-reader.js';
import { RealtimeSubscriptions } from '../realtime/realtime-subscriptions.js';
import { FakeSettings } from '../settings/testing.js';
import { ProcessesTopic } from './processes-topic.js';

const reader = {
  bootTime: async () => 0,
  cpuCount: async () => 4,
  loadAverage: () => [0, 0, 0],
  processes: async () => [],
  cpuTimes: async () => ({ total: 100, idle: 50 }),
  memory: async () => ({
    totalBytes: 8,
    availableBytes: 4,
    swapTotalBytes: 0,
    swapFreeBytes: 0,
  }),
  procHidden: async () => false,
  pressure: async () => null,
  users: async () => new Map(),
};
const docker = { containerNames: async () => new Map() };

describe('ProcessesTopic', () => {
  let settings: FakeSettings;
  let topic: ProcessesTopic;
  let published: ProcessesUpdate[];
  let subscription: Subscription | undefined;

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-11-29T12:00:00Z') });
    settings = new FakeSettings();
    topic = new ProcessesTopic(
      reader as unknown as SystemReader,
      docker as unknown as DockerService,
      settings.asService,
      new RealtimeSubscriptions(),
    );
    published = [];
    subscription = topic.updates$.subscribe((update) => published.push(update));
  });

  afterEach(() => {
    subscription?.unsubscribe();
    vi.useRealTimers();
  });

  it('reads at once, then at the live interval, following a change', async () => {
    await vi.advanceTimersByTimeAsync(0);
    expect(published).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2 * 2_000);
    expect(published).toHaveLength(3);

    settings.set(5_000); // the wait under way ends: a reading at once
    await vi.advanceTimersByTimeAsync(0);
    expect(published).toHaveLength(4);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(published).toHaveLength(4);
    await vi.advanceTimersByTimeAsync(1);
    expect(published).toHaveLength(5);
  });

  it('never reads more than once a second', async () => {
    settings.set(500);
    await vi.advanceTimersByTimeAsync(2_000);
    const before = published.length;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(published).toHaveLength(before + 5);
  });
});
