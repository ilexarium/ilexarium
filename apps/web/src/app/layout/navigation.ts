import {
  lucideActivity,
  lucideArchive,
  lucideBell,
  lucideBellRing,
  lucideBlocks,
  lucideBoxes,
  lucideFolderOpen,
  lucideHardDrive,
  lucideLayoutDashboard,
  lucideScrollText,
  lucideServerCog,
  lucideSquareTerminal,
  lucideStethoscope,
  lucideCircleArrowUp,
  lucideSlidersHorizontal,
} from '@ng-icons/lucide';
import type { NavGroup } from './layout.model';

/** Existing pages only — each feature adds its own entry. */
export const NAVIGATION: NavGroup[] = [
  {
    items: [
      { label: 'nav.dashboard', link: '/', icon: 'lucideLayoutDashboard', exact: true },
      { label: 'nav.apps', link: '/apps', icon: 'lucideBlocks' },
      { label: 'nav.backups', link: '/backups', icon: 'lucideArchive', attention: 'backups' },
      { label: 'nav.alerts', link: '/alerts', icon: 'lucideBell', attention: 'alerts' },
    ],
  },
  {
    label: 'nav.machine',
    items: [
      { label: 'nav.disks', link: '/disks', icon: 'lucideHardDrive' },
      { label: 'nav.services', link: '/system/services', icon: 'lucideServerCog' },
      { label: 'nav.containers', link: '/containers', icon: 'lucideBoxes' },
      { label: 'nav.processes', link: '/system/processes', icon: 'lucideActivity' },
      { label: 'nav.journal', link: '/system/logs', icon: 'lucideScrollText' },
    ],
  },
  {
    label: 'nav.tools',
    items: [
      { label: 'nav.files', link: '/system/files', icon: 'lucideFolderOpen' },
      { label: 'nav.terminal', link: '/system/terminal', icon: 'lucideSquareTerminal' },
    ],
  },
  {
    label: 'nav.settings',
    items: [
      { label: 'nav.general', link: '/settings/general', icon: 'lucideSlidersHorizontal' },
      { label: 'nav.notifications', link: '/settings/notifications', icon: 'lucideBellRing' },
      {
        label: 'nav.updates',
        link: '/settings/updates',
        icon: 'lucideCircleArrowUp',
        attention: 'updates',
      },
      { label: 'nav.machineCheck', link: '/settings/machine-check', icon: 'lucideStethoscope' },
    ],
  },
];

export const NAV_ICONS = {
  lucideActivity,
  lucideFolderOpen,
  lucideSquareTerminal,
  lucideLayoutDashboard,
  lucideScrollText,
  lucideBoxes,
  lucideBlocks,
  lucideArchive,
  lucideBell,
  lucideBellRing,
  lucideHardDrive,
  lucideServerCog,
  lucideStethoscope,
  lucideCircleArrowUp,
  lucideSlidersHorizontal,
};
