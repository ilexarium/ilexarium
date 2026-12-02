import { DOCUMENT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { VideoFrames } from './video-frames';

describe('VideoFrames', () => {
  let video: HTMLVideoElement;
  let frames: VideoFrames;

  beforeEach(() => {
    const document = TestBed.inject(DOCUMENT);
    const create = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((name: string) => {
      const element = create(name);
      if (name === 'video') video = element as HTMLVideoElement;
      return element;
    });
    frames = TestBed.inject(VideoFrames);
  });

  afterEach(() => vi.restoreAllMocks());

  it('loads the video muted, metadata only, and seeks a little way in', () => {
    void frames.poster('/api/files/media?path=%2Fa.mp4', new AbortController().signal);
    expect(video.getAttribute('src')).toBe('/api/files/media?path=%2Fa.mp4');
    expect(video.muted).toBe(true);
    expect(video.preload).toBe('metadata');
    Object.defineProperty(video, 'duration', { value: 120 });
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(video.currentTime).toBe(5);
  });

  it('no frame when the browser can’t play it, or the preview goes first: the video let go', async () => {
    const failed = frames.poster('/a.mkv', new AbortController().signal);
    const failedVideo = video;
    video.dispatchEvent(new Event('error'));
    expect(await failed).toBeNull();
    expect(failedVideo.hasAttribute('src')).toBe(false);

    const abort = new AbortController();
    const gone = frames.poster('/b.mp4', abort.signal);
    abort.abort();
    expect(await gone).toBeNull();
    expect(video.hasAttribute('src')).toBe(false);
  });

  it('a frame of no size draws nothing', async () => {
    const poster = frames.poster('/c.mp4', new AbortController().signal);
    video.dispatchEvent(new Event('seeked'));
    expect(await poster).toBeNull();
  });
});
