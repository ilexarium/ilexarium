import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { apiErrorCode } from '../../shared/forms/submission-errors';
import { FilesApi } from './files-api';

describe('FilesApi.mediaCheck', () => {
  function setUp() {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    return { api: TestBed.inject(FilesApi), backend: TestBed.inject(HttpTestingController) };
  }

  it('asks one byte; a refusal’s code reads like any other answer’s', () => {
    const { api, backend } = setUp();
    let failure: unknown;
    api.mediaCheck('/home/anna/fake.mp3', true).subscribe({ error: (e: unknown) => (failure = e) });
    const call = backend.expectOne((r) => r.url === '/api/files/media');
    expect(call.request.headers.get('Range')).toBe('bytes=0-0');
    expect(call.request.params.get('path')).toBe('/home/anna/fake.mp3');
    expect(call.request.params.get('root')).toBe('true');
    call.flush(JSON.stringify({ code: 'not_previewable' }), {
      status: 409,
      statusText: 'Conflict',
    });
    expect(apiErrorCode(failure)).toBe('not_previewable');
  });

  it('a byte that came: the server would send it, the browser just can’t play it', () => {
    const { api, backend } = setUp();
    let answered = false;
    api.mediaCheck('/home/anna/a.mkv').subscribe(() => (answered = true));
    backend.expectOne((r) => r.url === '/api/files/media').flush('\u001a');
    expect(answered).toBe(true);
  });
});
