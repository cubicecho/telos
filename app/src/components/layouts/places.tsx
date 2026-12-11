import { usePathname } from 'expo-router';
import type { ReactElement } from 'react';
import { Activity, History, List } from '@/components/app-icons';
import { useHandedBackCount } from '@/components/domain/ai/ai-status';
import { Settings } from '@/components/ui/icons';
import { useAi } from '@/lib/ai';

/** A page the app's navigation goes to, as the sidebar and the phone's bar both list it. */
export type Place = {
  href: string;
  label: string;
  iconSlot: ReactElement;
  count?: number | undefined;
  active: boolean;
  /** Where the sidebar draws it: over the projects, or among the quiet rows at its foot. */
  section: 'main' | 'footer';
};

/**
 * The app's places, in order. Agents and Activity are there only while AI is on.
 *
 * @returns The places, with the one on screen marked active.
 */
export function usePlaces(): Place[] {
  const pathname = usePathname();
  const ai = useAi();
  const handedBack = useHandedBackCount();
  const place = (href: string, label: string, iconSlot: ReactElement, section: Place['section'], count?: number) => ({
    href,
    label,
    iconSlot,
    section,
    count,
    active: pathname === href || pathname.startsWith(`${href}/`),
  });
  return [
    place('/overview', 'All projects', <List />, 'main'),
    ...(ai.on
      ? [
          place('/agents', 'Agents', <Activity />, 'footer', handedBack > 0 ? handedBack : undefined),
          place('/activity', 'Activity', <History />, 'footer'),
        ]
      : []),
    place('/settings', 'Settings', <Settings />, 'footer'),
  ];
}
