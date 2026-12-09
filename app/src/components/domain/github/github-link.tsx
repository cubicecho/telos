import type { ReactNode } from 'react';
import { Linking, Pressable } from 'react-native';
import { cn } from '@/lib/utils';

/**
 * A link out to GitHub: an issue, a pull request, a project. Opened with `Linking`, which on the web
 * is a new tab, so it needs no router and leaves the board where it was.
 *
 * @param url Where it goes.
 * @param label What a screen reader calls it, when the children are an icon.
 */
export function GithubLink({
  url,
  label,
  className,
  children,
}: {
  url: string;
  label?: string | undefined;
  className?: string | undefined;
  children: ReactNode;
}) {
  return (
    <Pressable
      role="link"
      aria-label={label}
      onPress={() => void Linking.openURL(url)}
      className={cn('rounded-sm focus-visible:ring-2 focus-visible:ring-active focus-visible:ring-offset-1', className)}
    >
      {children}
    </Pressable>
  );
}
