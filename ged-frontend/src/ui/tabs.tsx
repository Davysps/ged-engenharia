import * as TabsPrimitive from '@radix-ui/react-tabs';
import type { ComponentProps } from 'react';
import { cn } from './utils';

export const Tabs = TabsPrimitive.Root;

export const TabsListExport = TabsPrimitive.List;
export const TabsTriggerExport = TabsPrimitive.Trigger;
export const TabsContentExport = TabsPrimitive.Content;

export function TabsList({ className, ...props }: ComponentProps<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      className={cn(
        'inline-flex h-10 items-center gap-1 rounded-xl border border-line bg-surface-2 p-1 text-muted',
        className
      )}
      {...props}
    />
  );
}

export function TabsTrigger({ className, ...props }: ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      className={cn(
        'inline-flex h-8 items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium text-muted transition-colors focus-visible:outline-2 focus-visible:outline-[var(--ring)] data-[state=active]:bg-surface data-[state=active]:text-ink data-[state=active]:shadow-sm',
        className
      )}
      {...props}
    />
  );
}

export function TabsContent({ className, ...props }: ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      className={cn('mt-4 outline-none focus-visible:outline-2 focus-visible:outline-[var(--ring)]', className)}
      {...props}
    />
  );
}

