import { RefundStatus } from '@troptix/db';
import type { PrismaClient } from '@troptix/db';
import type { Actor } from '../trpc/context';
import type {
  PlatformRefundFilter,
  PlatformRefunds,
} from '../contracts/refunds';
import { countByName, fullName } from './_shared/organizerMapping';
import { requirePlatformOwner } from './organizer-scope';

export const PLATFORM_REFUNDS_LIMIT = 200;
const DAY_MS = 24 * 60 * 60 * 1000;

export async function listPlatformRefunds(
  prisma: PrismaClient,
  actor: Actor,
  filter: PlatformRefundFilter = 'all',
  now: Date = new Date()
): Promise<PlatformRefunds> {
  await requirePlatformOwner(prisma, actor);

  const since = new Date(now.getTime() - 30 * DAY_MS);
  const [rows, recent] = await Promise.all([
    prisma.refund.findMany({
      where: filter === 'all' ? {} : { status: filter },
      orderBy: { createdAt: 'desc' },
      take: PLATFORM_REFUNDS_LIMIT,
      select: {
        id: true,
        createdAt: true,
        status: true,
        amountCents: true,
        feeRefunded: true,
        reason: true,
        issuedByUserId: true,
        issuedBy: {
          select: {
            name: true,
            firstName: true,
            lastName: true,
            email: true,
            isPlatformOwner: true,
          },
        },
        tickets: { select: { ticketType: { select: { name: true } } } },
        order: {
          select: {
            id: true,
            event: {
              select: {
                id: true,
                name: true,
                organization: {
                  select: { displayName: true, ownerUserId: true },
                },
              },
            },
          },
        },
      },
    }),
    prisma.refund.findMany({
      where: {
        createdAt: { gte: since },
        status: { not: RefundStatus.FAILED },
      },
      select: {
        amountCents: true,
        order: { select: { event: { select: { organizationId: true } } } },
      },
    }),
  ]);

  return {
    rows: rows.map((refund) => {
      const { event } = refund.order;
      return {
        id: refund.id,
        createdAt: refund.createdAt.toISOString(),
        status: refund.status,
        amountCents: refund.amountCents,
        feeRefunded: refund.feeRefunded,
        reason: refund.reason,
        organizationName: event.organization.displayName,
        ownerUserId: event.organization.ownerUserId,
        eventId: event.id,
        eventName: event.name,
        orderId: refund.order.id,
        tickets: countByName(
          refund.tickets.map((t) => t.ticketType?.name ?? 'Ticket')
        ),
        issuedBy: fullName(refund.issuedBy) ?? refund.issuedBy.email,
        issuedByPlatformOwner:
          refund.issuedBy.isPlatformOwner &&
          refund.issuedByUserId !== event.organization.ownerUserId,
      };
    }),
    last30Days: {
      count: recent.length,
      amountCents: recent.reduce((sum, r) => sum + r.amountCents, 0),
      organizationCount: new Set(
        recent.map((r) => r.order.event.organizationId)
      ).size,
    },
  };
}
