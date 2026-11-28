import { type AppSummary, appsFromContainers, catalogIconPath, type Container } from '@ilex/shared';
import type { ContainerGroup } from './containers.model';

/** A plain stop isn't trouble here: unexpected stops are the alerts' job. */
export function needsAttention(container: Pick<Container, 'state' | 'health'>): boolean {
  return (
    container.health === 'unhealthy' ||
    container.state === 'restarting' ||
    container.state === 'dead'
  );
}

/**
 * One group per app (as the Apps page sees them, with its icon), by name, the containers of no app last. Never
 * by state: a group moving while someone reaches for a row's menu would put the wrong row there.
 */
export function groupByApp(
  containers: readonly Container[],
  iconUrl: (app: AppSummary) => string | null = (app) =>
    app.template ? catalogIconPath(app.template.id) : null,
): ContainerGroup[] {
  const apps = new Map(appsFromContainers(containers).map((app) => [app.name, app]));
  const byApp = new Map<string | null, Container[]>();
  for (const container of containers) {
    const project = container.composeProject;
    const key = project !== null && apps.has(project) ? project : null;
    const own = byApp.get(key);
    if (own) own.push(container);
    else byApp.set(key, [container]);
  }
  const groups = [...byApp].map(([name, own]): ContainerGroup => ({
    app: name === null ? null : { name, iconUrl: iconUrl(apps.get(name)!) },
    containers: [...own].sort((a, b) => a.name.localeCompare(b.name)),
    running: own.filter((c) => c.state === 'running').length,
  }));
  return groups.sort(
    (a, b) =>
      Number(a.app === null) - Number(b.app === null) ||
      (a.app?.name ?? '').localeCompare(b.app?.name ?? ''),
  );
}
