'use client';

import React, { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  useForm,
  useFieldArray,
  useController,
  FieldErrors,
} from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ChevronDown, Edit, Loader2, PlusCircle, X } from 'lucide-react';
import { toast } from 'sonner';
import { eventFormSchema, EventFormValues } from '@/lib/schemas/eventSchema';
import type { FlyerPalette } from '@troptix/api';
import {
  changeZone,
  DEFAULT_TIME_ZONE,
  venueTimeZone,
} from '@troptix/datetime';

import {
  ticketTypeSchema,
  TicketTypeFormValues,
} from '@/lib/schemas/ticketSchema';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { AddTicketTypeDrawer } from '../_components/AddTicketTypeDrawer';
import { DateTimeRangeFields } from '@/components/DateTimeField';
import { TimeZoneSelect } from '@/components/TimeZoneSelect';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';

import { usePlacesWidget } from 'react-google-autocomplete';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { EventImageUploader } from '../_components/EventImageUpload';
import {
  PageThemePicker,
  PreviewDots,
  THEME_LABELS,
} from '../_components/PageThemePicker';
import { PageThemePreview } from '../_components/PageThemePreview';
import { PublishRequirements } from '@/components/PublishRequirements';
import { createEvent, updateEvent } from '../_actions/eventActions';
import { PaidTicketingBanner } from '@/components/PaidTicketingBanner';
import { eventFlyerUrl } from '@/lib/supabase/storage';
import { cn } from '@/lib/utils';
import { HostedByPicker } from './HostedByPicker';
import { extractFlyerPaletteFromUrl, themeAvailable } from '@/lib/flyerTheme';

interface EventFormProps {
  initialData?: EventFormValues | null;
  eventId?: string;
  ticketTypes?: TicketTypeFormValues[];
  isDraft?: boolean;
  paidEventsEnabled: boolean;
  organizationName?: string;
  organizations?: { id: string; displayName: string }[];
  organizationId?: string | null;
}

type DrawerState = {
  index: number | null;
  data?: Partial<TicketTypeFormValues>;
};

function defaultEventValues(): EventFormValues {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const nextDay = new Date(tomorrow);
  nextDay.setDate(nextDay.getDate() + 1);
  return {
    eventName: '',
    description: '',
    startsAt: tomorrow,
    endsAt: nextDay,
    // The server render can't know the browser's zone; the form swaps it in on mount.
    timeZone: DEFAULT_TIME_ZONE,
    venue: '',
    address: '',
    country: '',
    countryCode: '',
    latitude: null,
    longitude: null,
    tickets: [
      {
        name: 'General Admission',
        description: '',
        price: 0,
        capacity: 100,
        maxPurchasePerUser: 10,
        accessCode: undefined,
        ticketingFees: 'PASS_TICKET_FEES' as const,
        saleStartsAt: new Date(),
        saleEndsAt: nextDay,
      },
    ],
    imageUrl: null,
    pageTheme: 'off',
    flyerPalette: null,
    isPrivate: false,
    hidePrice: false,
  };
}

export default function EventForm({
  initialData,
  eventId,
  ticketTypes,
  isDraft,
  paidEventsEnabled,
  organizationName,
  organizations,
  organizationId = null,
}: EventFormProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [drawer, setDrawer] = useState<DrawerState | null>(null);

  const isEditing = !!eventId;
  const [defaults] = useState(() => initialData ?? defaultEventValues());
  const [themeOpen, setThemeOpen] = useState(
    () => (defaults.pageTheme ?? 'off') !== 'off'
  );
  const form = useForm<EventFormValues>({
    resolver: zodResolver(eventFormSchema),
    defaultValues: defaults,
    mode: 'onChange',
  });

  const { fields, append, remove, update, replace } = useFieldArray({
    control: form.control,
    name: 'tickets',
  });

  // Registered controllers (not watch/setValue) so both fields report errors,
  // and submit's focus-on-error can reach the trigger buttons via field.ref.
  const startsAtCtl = useController({
    control: form.control,
    name: 'startsAt',
  });
  const endsAtCtl = useController({ control: form.control, name: 'endsAt' });
  const datesError = startsAtCtl.fieldState.error ?? endsAtCtl.fieldState.error;
  const timeZone = form.watch('timeZone');

  // Keeps every wall-clock time the organizer chose and moves the moments.
  // A sale that has already opened stays open.
  const moveToZone = (next: string) => {
    const prev = form.getValues('timeZone');
    if (next === prev) return;
    const move = (d: Date) => changeZone(d, prev, next);
    const now = new Date();
    form.setValue('startsAt', move(form.getValues('startsAt')));
    form.setValue('endsAt', move(form.getValues('endsAt')), {
      shouldValidate: true,
    });
    replace(
      (form.getValues('tickets') ?? []).map((t) => ({
        ...t,
        saleStartsAt:
          t.saleStartsAt <= now ? t.saleStartsAt : move(t.saleStartsAt),
        saleEndsAt: move(t.saleEndsAt),
      }))
    );
    form.setValue('timeZone', next, { shouldDirty: true });
  };

  useEffect(() => {
    if (isEditing) return;
    form.setValue('timeZone', Intl.DateTimeFormat().resolvedOptions().timeZone);
  }, [form, isEditing]);

  // `isExtracting` gates Save so a mid-extraction submit can't persist a stale
  // palette. Extraction failure keeps the stored palette — it is not "no usable color".
  const [isExtracting, setIsExtracting] = useState(false);
  const extractSeq = useRef(0);
  const refreshPalette = async (path: string | null, file?: File | null) => {
    const token = ++extractSeq.current;
    if (!path) {
      form.setValue('flyerPalette', null, { shouldDirty: true });
      form.setValue('pageTheme', 'off', { shouldDirty: true });
      return;
    }
    setIsExtracting(true);
    try {
      let palette: FlyerPalette | null = null;
      if (file) {
        const objectUrl = URL.createObjectURL(file);
        try {
          palette = await extractFlyerPaletteFromUrl(objectUrl);
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      } else {
        const url = eventFlyerUrl(path);
        palette = url ? await extractFlyerPaletteFromUrl(url) : null;
      }
      if (token !== extractSeq.current) return;
      if (!palette) {
        toast.error(
          "Couldn't read the flyer's colors. Older uploads may need re-uploading to enable page themes."
        );
        return;
      }
      form.setValue('flyerPalette', palette, { shouldDirty: true });
      if (!themeAvailable(palette)) {
        form.setValue('pageTheme', 'off', { shouldDirty: true });
      }
    } finally {
      if (token === extractSeq.current) setIsExtracting(false);
    }
  };

  const previewPrices = (isEditing ? (ticketTypes ?? []) : fields).map(
    (t) => t.price ?? 0
  );

  const handleDrawerSubmit = (
    ticketData: TicketTypeFormValues & { id?: string }
  ) => {
    // Strip the RHF-array id so it never masquerades as a DB id.
    const { id: _rhfId, ...dataToSave } = ticketData;
    if (drawer?.index != null) {
      update(drawer.index, dataToSave);
    } else {
      append(dataToSave);
    }
  };

  const handlePlaceSelected = (
    place: google.maps.places.PlaceResult | null
  ) => {
    if (!place) return;

    const countryComponent = place.address_components?.find((c) =>
      c.types.includes('country')
    );
    // Null (not 0) when geometry is missing — 0,0 is the Gulf-of-Guinea "null
    // island" that the map guard would otherwise center on.
    const location = place.geometry?.location;
    const formattedAddress = place.formatted_address ?? place.name ?? '';

    form.setValue('address', formattedAddress, {
      shouldValidate: true,
      shouldDirty: true,
    });
    form.setValue('country', countryComponent?.long_name || undefined, {
      shouldDirty: true,
    });
    form.setValue('countryCode', countryComponent?.short_name || undefined, {
      shouldDirty: true,
    });
    form.setValue('latitude', location ? location.lat() : null, {
      shouldDirty: true,
    });
    form.setValue('longitude', location ? location.lng() : null, {
      shouldDirty: true,
    });
    if (!isEditing) {
      void venueTimeZone({
        countryCode: countryComponent?.short_name,
        latitude: location?.lat(),
        longitude: location?.lng(),
      }).then((zone) => zone && moveToZone(zone));
    }

    if (
      place.name &&
      place.name !== formattedAddress.split(',')[0] &&
      !form.getValues('venue')
    ) {
      form.setValue('venue', place.name, { shouldDirty: true });
    }
  };

  const { ref: placesRef } = usePlacesWidget({
    apiKey: process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY!,
    onPlaceSelected: handlePlaceSelected,
    options: {
      componentRestrictions: { country: ['jm', 'us', 'ca', 'gb', 'tt'] },
      fields: [
        'address_components',
        'geometry.location',
        'formatted_address',
        'name',
      ],
      types: ['geocode', 'establishment'],
    },
  });

  const onSubmit = (data: EventFormValues) => {
    startTransition(async () => {
      try {
        const result = eventId
          ? await updateEvent(eventId, data)
          : await createEvent(data);

        if (result.success && result.eventId) {
          toast.success(
            isEditing
              ? 'Event updated successfully!'
              : 'Event created successfully!'
          );
          router.push(`/organizer/events/${result.eventId}`);
          router.refresh();
        } else {
          toast.error(result.error || 'An unknown error occurred.');
        }
      } catch (error) {
        console.error('Submission error:', error);
        toast.error('An unexpected error occurred during submission.');
      }
    });
  };

  const onError = (errors: FieldErrors<EventFormValues>) => {
    toast.error(
      `Form validation failed. Please check the fields: ${Object.keys(errors).join(', ')}`
    );
  };

  return (
    <div className="space-y-8">
      {!paidEventsEnabled && <PaidTicketingBanner />}
      <div className="flex flex-col md:flex-row gap-8">
        <div className="md:w-1/3 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Event Image</CardTitle>

              <CardDescription>Upload an image for your event.</CardDescription>
            </CardHeader>

            <CardContent>
              <EventImageUploader
                currentImageUrl={form.watch('imageUrl')}
                onUploadComplete={(url, file) => {
                  form.setValue('imageUrl', url, {
                    shouldValidate: true,
                    shouldDirty: true,
                  });
                  void refreshPalette(url, file);
                }}
              />
            </CardContent>
          </Card>

          <Card>
            <Collapsible open={themeOpen} onOpenChange={setThemeOpen}>
              <CollapsibleTrigger asChild>
                <button type="button" className="w-full text-left">
                  <CardHeader>
                    <div className="flex items-center justify-between gap-2">
                      <CardTitle>Page Theme</CardTitle>
                      <ChevronDown
                        className={cn(
                          'h-4 w-4 text-muted-foreground transition-transform',
                          themeOpen && 'rotate-180'
                        )}
                      />
                    </div>
                    {themeOpen ? (
                      <CardDescription>
                        Color your event page from your flyer.
                      </CardDescription>
                    ) : (
                      <div className="flex items-center gap-2.5 pt-1">
                        <PreviewDots
                          theme={form.watch('pageTheme') ?? 'off'}
                          palette={form.watch('flyerPalette') ?? null}
                        />
                        <span className="font-medium">
                          {THEME_LABELS[form.watch('pageTheme') ?? 'off']}
                        </span>
                      </div>
                    )}
                  </CardHeader>
                </button>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <CardContent className="space-y-4">
                  <FormField
                    control={form.control}
                    name="pageTheme"
                    render={({ field }) => (
                      <PageThemePicker
                        value={field.value ?? 'off'}
                        onChange={(theme) =>
                          form.setValue('pageTheme', theme, {
                            shouldDirty: true,
                          })
                        }
                        palette={form.watch('flyerPalette') ?? null}
                        hasFlyer={!!form.watch('imageUrl')}
                        disabled={isPending}
                        analyzing={isExtracting}
                        onAnalyze={() =>
                          void refreshPalette(
                            form.getValues('imageUrl') ?? null
                          )
                        }
                        onPickAccent={(hex) => {
                          const palette = form.getValues('flyerPalette');
                          if (!palette) return;
                          form.setValue(
                            'flyerPalette',
                            { ...palette, chosenAccent: hex },
                            { shouldDirty: true }
                          );
                        }}
                      />
                    )}
                  />
                  <PageThemePreview
                    theme={form.watch('pageTheme') ?? 'off'}
                    palette={form.watch('flyerPalette') ?? null}
                    name={form.watch('eventName')}
                    imageUrl={eventFlyerUrl(form.watch('imageUrl'))}
                    startsAt={form.watch('startsAt')}
                    endsAt={form.watch('endsAt')}
                    venue={form.watch('venue')}
                    prices={previewPrices}
                    hidePrice={form.watch('hidePrice')}
                  />
                </CardContent>
              </CollapsibleContent>
            </Collapsible>
          </Card>

          {isEditing && isDraft ? (
            <PublishRequirements
              eventData={{
                id: eventId || '',
                name: form.watch('eventName'),
                description: form.watch('description'),
                organizer: organizationName ?? '',
                startsAt: form.watch('startsAt'),
                endsAt: form.watch('endsAt'),
                venue: form.watch('venue'),
                address: form.watch('address'),
                imageUrl: form.watch('imageUrl'),
                ticketTypes: ticketTypes ?? [],
              }}
            />
          ) : null}
        </div>

        <div className="md:w-2/3">
          <Form {...form}>
            <form
              onSubmit={form.handleSubmit(onSubmit, onError)}
              className="space-y-8"
            >
              <Card>
                <CardHeader>
                  <CardTitle>Event Details</CardTitle>
                </CardHeader>

                <CardContent className="space-y-4">
                  <FormField
                    control={form.control}
                    name="eventName"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Event Name</FormLabel>

                        <FormControl>
                          <Input
                            placeholder="e.g., Annual Summer Concert"
                            {...field}
                          />
                        </FormControl>

                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="description"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Description</FormLabel>

                        <FormControl>
                          <Textarea
                            placeholder="Tell attendees about the event..."
                            rows={4}
                            maxLength={4000}
                            {...field}
                            value={field.value ?? ''}
                          />
                        </FormControl>

                        <div className="text-right text-xs text-muted-foreground">
                          {(field.value ?? '').length}/4000
                        </div>

                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormItem>
                    <FormLabel>Hosted by</FormLabel>
                    <div className="flex items-center gap-2">
                      <div className="flex h-10 flex-1 items-center rounded-md border border-input bg-muted/40 px-3 text-sm font-medium">
                        {organizationName ?? 'Your organizer profile'}
                      </div>
                      {organizations && (
                        <HostedByPicker
                          organizations={organizations}
                          currentId={organizationId}
                        />
                      )}
                    </div>
                    <FormDescription>
                      Events are hosted by your organization.{' '}
                      <Link
                        href="/organizer/profile"
                        className="underline underline-offset-2 hover:text-primary"
                      >
                        Edit your profile
                      </Link>
                      .
                    </FormDescription>
                  </FormItem>

                  <div>
                    <DateTimeRangeFields
                      start={startsAtCtl.field.value}
                      end={endsAtCtl.field.value}
                      timeZone={timeZone}
                      onChange={({ start, end }) => {
                        startsAtCtl.field.onChange(start);
                        endsAtCtl.field.onChange(end);
                      }}
                      startFieldProps={{
                        ref: startsAtCtl.field.ref,
                        'aria-invalid': !!startsAtCtl.fieldState.error,
                        'aria-describedby': datesError
                          ? 'event-dates-error'
                          : undefined,
                      }}
                      endFieldProps={{
                        ref: endsAtCtl.field.ref,
                        'aria-invalid': !!endsAtCtl.fieldState.error,
                        'aria-describedby': datesError
                          ? 'event-dates-error'
                          : undefined,
                      }}
                    />
                    {datesError ? (
                      <p
                        id="event-dates-error"
                        className="mt-2 text-sm text-destructive"
                      >
                        {datesError.message}
                      </p>
                    ) : null}
                  </div>

                  <FormField
                    control={form.control}
                    name="timeZone"
                    render={() => (
                      <FormItem>
                        <FormLabel>Time zone</FormLabel>
                        {isEditing ? (
                          <div className="flex h-10 items-center rounded-md border border-input bg-muted/40 px-3 text-sm sm:w-72">
                            {timeZone.replaceAll('_', ' ')}
                          </div>
                        ) : (
                          <FormControl>
                            <TimeZoneSelect
                              value={timeZone}
                              onChange={moveToZone}
                              disabled={isPending}
                            />
                          </FormControl>
                        )}
                        <FormDescription>
                          {isEditing
                            ? "The venue's time zone. Every time on this event is in it."
                            : 'Set from the venue. Changing it keeps the times you picked.'}
                        </FormDescription>
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="address"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Street Address / Location Details</FormLabel>
                        <FormControl>
                          <Input
                            placeholder="Start typing address, e.g., Hope Road, Kingston"
                            {...field}
                            ref={(el) => {
                              field.ref(el);
                              (
                                placesRef as React.MutableRefObject<HTMLInputElement | null>
                              ).current = el;
                            }}
                          />
                        </FormControl>

                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="venue"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Venue / Location</FormLabel>

                        <FormControl>
                          <Input
                            placeholder="e.g., Kingston Waterfront or Online"
                            {...field}
                          />
                        </FormControl>

                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="isPrivate"
                    render={({ field }) => (
                      <FormItem className="flex items-center gap-3 space-y-0 rounded-md border px-3 py-3">
                        <div className="flex-1 space-y-1">
                          <FormLabel>Private event</FormLabel>
                          <FormDescription>
                            Hidden from Discover and your organization page.
                            Anyone with the link can still view it and get
                            tickets.
                          </FormDescription>
                        </div>
                        <FormControl>
                          <Switch
                            checked={field.value}
                            onCheckedChange={field.onChange}
                            disabled={isPending}
                            aria-label="Private event"
                          />
                        </FormControl>
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="hidePrice"
                    render={({ field }) => (
                      <FormItem className="flex items-center gap-3 space-y-0 rounded-md border px-3 py-3">
                        <div className="flex-1 space-y-1">
                          <FormLabel>Hide price</FormLabel>
                          <FormDescription>
                            Leaves the price off your event page. Buyers see
                            ticket prices when they open checkout.
                          </FormDescription>
                        </div>
                        <FormControl>
                          <Switch
                            checked={field.value}
                            onCheckedChange={field.onChange}
                            disabled={isPending}
                            aria-label="Hide price"
                          />
                        </FormControl>
                      </FormItem>
                    )}
                  />
                </CardContent>
              </Card>

              {!isEditing && (
                <Card>
                  <CardHeader>
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <CardTitle>Tickets</CardTitle>
                        <CardDescription>
                          Add tickets for your event. This is optional, you can
                          add them later.
                        </CardDescription>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        className="shrink-0"
                        onClick={() => setDrawer({ index: null })}
                        disabled={isPending}
                      >
                        <PlusCircle className="mr-2 h-4 w-4" />
                        Add Ticket Option
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent>
                    {fields.length > 0 ? (
                      <div className="rounded-md border">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Name</TableHead>
                              <TableHead>Price ($)</TableHead>
                              <TableHead>Quantity</TableHead>
                              <TableHead className="text-right">
                                Actions
                              </TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {fields.map((field, index) => (
                              <TableRow key={field.id}>
                                <TableCell
                                  className="max-w-[200px] truncate font-medium"
                                  title={field.name}
                                >
                                  {field.name}
                                </TableCell>
                                <TableCell>
                                  ${field.price?.toFixed(2)}
                                </TableCell>
                                <TableCell>{field.capacity}</TableCell>
                                <TableCell className="text-right space-x-1">
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-7 w-7"
                                    onClick={() =>
                                      setDrawer({
                                        index,
                                        data: { ...fields[index] },
                                      })
                                    }
                                    disabled={isPending}
                                  >
                                    <Edit className="h-4 w-4" />
                                    <span className="sr-only">Edit</span>
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-7 w-7 text-destructive hover:text-destructive"
                                    onClick={() => remove(index)}
                                    type="button"
                                    disabled={isPending}
                                  >
                                    <X className="h-4 w-4" />
                                    <span className="sr-only">Remove</span>
                                  </Button>
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>
                    ) : (
                      <p className="text-sm text-muted-foreground text-center py-4">
                        No ticket types added yet. Add one to publish.
                      </p>
                    )}
                    {form.formState.errors.tickets &&
                      !Array.isArray(form.formState.errors.tickets) && (
                        <p className="text-sm font-medium text-destructive mt-2">
                          {form.formState.errors.tickets.message ||
                            form.formState.errors.tickets.root?.message}
                        </p>
                      )}
                  </CardContent>
                </Card>
              )}

              <div className="flex justify-end gap-2">
                <Button
                  type="submit"
                  disabled={
                    isPending || !form.formState.isValid || isExtracting
                  }
                >
                  {isPending ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />{' '}
                      {isEditing ? 'Saving...' : 'Creating...'}
                    </>
                  ) : isEditing ? (
                    'Save Changes'
                  ) : (
                    'Create Event'
                  )}
                </Button>
              </div>
            </form>
          </Form>
        </div>
      </div>
      {!isEditing && (
        <AddTicketTypeDrawer
          paidEventsEnabled={paidEventsEnabled}
          open={drawer !== null}
          setOpen={(open) => !open && setDrawer(null)}
          onSubmit={handleDrawerSubmit}
          initialData={drawer?.data}
          ticketSchema={ticketTypeSchema}
          defaultSaleEnd={form.getValues('endsAt')}
          timeZone={timeZone}
        />
      )}
    </div>
  );
}
