import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AuthStore } from '../auth/auth-store';
import { fakeAuthApi, OWNER } from '../auth/testing';
import { AppsApi } from './apps-api';
import { AppsStore } from './apps-store';
import { testTemplate } from './testing';

const AT = '2026-11-28T12:00:00.000Z';

async function setup() {
  const auth = fakeAuthApi({ user: OWNER });
  const appsApi = {
    templates: vi.fn(() => of([testTemplate('navidrome')])),
    icons: vi.fn(() => of({ icons: [{ name: 'music', updatedAt: AT }] })),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'login', children: [] }]),
      auth.provider,
      { provide: AppsApi, useValue: appsApi },
    ],
  });
  await TestBed.inject(AuthStore).load();
  const store = TestBed.inject(AppsStore);
  TestBed.tick();
  return { store, appsApi };
}

describe('AppsStore icons', () => {
  it('its own icon first (versioned), else its template’s from the catalog, else none', async () => {
    const { store } = await setup();
    const navidrome = { id: 'navidrome', version: '2' };
    expect(store.appIconUrl({ name: 'music', template: navidrome })).toBe(
      `/api/app-icons/music?v=${new Date(AT).getTime()}`,
    );
    expect(store.appIconUrl({ name: 'songs', template: navidrome })).toBe(
      '/api/catalog/navidrome/icon',
    );
    expect(store.appIconUrl({ name: 'old', template: { id: 'gone', version: '1' } })).toBeNull();
    expect(store.appIconUrl({ name: 'mine', template: null })).toBeNull();
    expect(store.hasOwnIcon('music')).toBe(true);
    expect(store.hasOwnIcon('songs')).toBe(false);
  });

  it('follows a saved and a removed icon without reading the list again', async () => {
    const { store, appsApi } = await setup();
    const later = '2026-11-28T13:00:00.000Z';
    store.iconSaved({ name: 'music', updatedAt: later });
    store.iconSaved({ name: 'photos', updatedAt: later });
    expect(store.appIconUrl({ name: 'music', template: null })).toBe(
      `/api/app-icons/music?v=${new Date(later).getTime()}`,
    );
    store.iconRemoved('music');
    expect(store.hasOwnIcon('music')).toBe(false);
    expect(store.hasOwnIcon('photos')).toBe(true);
    expect(appsApi.icons).toHaveBeenCalledTimes(1);
  });

  it('forgets the icons at sign-out', async () => {
    const { store } = await setup();
    TestBed.inject(AuthStore).logout();
    TestBed.tick();
    expect(store.icons()).toBeNull();
  });
});
