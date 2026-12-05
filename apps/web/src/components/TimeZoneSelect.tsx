'use client';

import * as React from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const zoneLabel = (zone: string) => zone.replaceAll('_', ' ');

/**
 * `supportedValuesOf` leaves out names such as `UTC` and `Etc/GMT+5` that a
 * lookup or an older row can hold, so the current value is always listed.
 */
export function TimeZoneSelect({
  value,
  onChange,
  disabled,
  ...triggerProps
}: {
  value: string;
  onChange: (zone: string) => void;
  disabled?: boolean;
} & Omit<React.ComponentProps<typeof SelectTrigger>, 'onChange'>) {
  const zones = React.useMemo(() => {
    const all = Intl.supportedValuesOf('timeZone');
    return all.includes(value) ? all : [value, ...all];
  }, [value]);
  return (
    <Select
      value={value}
      // Radix also reports '' from its hidden native select when the value changes.
      onValueChange={(zone) => zone && onChange(zone)}
      disabled={disabled}
    >
      <SelectTrigger className="w-full sm:w-72" {...triggerProps}>
        <SelectValue>{zoneLabel(value)}</SelectValue>
      </SelectTrigger>
      <SelectContent position="popper" className="max-h-72">
        {zones.map((zone) => (
          <SelectItem key={zone} value={zone}>
            {zoneLabel(zone)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
