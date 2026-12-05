import * as React from 'react';
import {
  Html,
  Head,
  Preview,
  Body,
  Container,
  Section,
  Text,
  Heading,
  Button,
  Hr,
  Img,
  Link,
  Tailwind,
  pixelBasedPreset,
} from 'react-email';

export interface TicketRefund {
  firstName: string | null;
  eventName: string;
  eventImageUrl: string | null;
  organizerName: string;
  orderId: string;
  lines: { name: string; quantity: number }[];
  amount: string;
  feeRefunded: boolean;
  paymentMethod: string | null;
  remainingTickets: number;
  baseUrl: string;
}

export default function TicketRefundTemplate({
  refund,
}: {
  refund: TicketRefund;
}) {
  const whole = refund.remainingTickets === 0;
  const refundedCount = refund.lines.reduce((n, l) => n + l.quantity, 0);
  const ticketsUrl = `${refund.baseUrl}/orders/${refund.orderId}/tickets`;

  return (
    <Html>
      <Head />
      <Preview>
        {`${refund.amount} is on its way back to you for ${refund.eventName}`}
      </Preview>
      <Tailwind config={{ presets: [pixelBasedPreset] }}>
        <Body className="bg-slate-50">
          <Container className="w-full max-w-[480px] mx-auto bg-white font-sans rounded-xl">
            <Section className="bg-indigo-500 w-full text-[1px] leading-[6px]">
              {' '}
            </Section>

            <Section className="text-center pt-5">
              <Link href={refund.baseUrl}>
                <Text className="inline-block mb-3 text-[28px] font-bold text-indigo-500 m-0">
                  TropTix
                </Text>
              </Link>
            </Section>

            <Heading className="text-2xl text-center px-6 pt-4 mb-2 text-slate-900">
              Your refund is on its way
            </Heading>
            <Text className="text-center text-slate-500 px-6 m-0">
              {refund.firstName ? `Hi ${refund.firstName}. ` : ''}
              {refund.organizerName} refunded{' '}
              {whole ? 'your order' : 'part of your order'} for{' '}
              {refund.eventName}.
            </Text>

            <Section className="p-6">
              {refund.eventImageUrl && (
                <Img
                  src={refund.eventImageUrl}
                  alt={refund.eventName}
                  className="w-full mb-6"
                  style={{ borderRadius: '12px' }}
                />
              )}

              <Section className="bg-slate-50 rounded-xl text-center py-5 px-4">
                <Text className="text-xs font-semibold uppercase tracking-wide text-slate-500 m-0">
                  Refunded
                </Text>
                <Text className="text-[36px] leading-[44px] font-bold text-slate-900 m-0 mt-1">
                  {refund.amount}
                </Text>
                {refund.paymentMethod && (
                  <Text className="text-sm text-slate-500 m-0 mt-1">
                    to {refund.paymentMethod}
                  </Text>
                )}
              </Section>

              <Section className="mt-6">
                <Text className="text-sm font-bold text-black mb-4">
                  REFUND DETAILS
                </Text>
                <table
                  cellPadding="0"
                  cellSpacing="0"
                  className="w-full border-collapse"
                  style={{ width: '100%', lineHeight: '1.6' }}
                >
                  <tbody>
                    {refund.lines.map((line) => (
                      <tr key={line.name}>
                        <td className="text-sm text-slate-900 font-medium pr-4 align-top pt-2">
                          {line.name}
                        </td>
                        <td className="text-sm text-slate-900 font-medium text-right pt-2">
                          {line.quantity}{' '}
                          {line.quantity === 1 ? 'ticket' : 'tickets'}
                        </td>
                      </tr>
                    ))}
                    <tr>
                      <td className="text-sm text-slate-500 pr-4 pt-2">
                        Service fee
                      </td>
                      <td className="text-sm text-slate-500 text-right pt-2">
                        {refund.feeRefunded ? 'Refunded' : 'Not refunded'}
                      </td>
                    </tr>
                    <tr>
                      <td className="text-sm text-slate-500 pr-4 pt-2">
                        Order number
                      </td>
                      <td className="text-sm text-slate-900 text-right pt-2">
                        {refund.orderId}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </Section>

              <Hr className="border-slate-200 my-6" />

              <Text className="text-sm text-slate-700 m-0">
                {whole
                  ? `Your ${refundedCount === 1 ? 'ticket no longer works' : 'tickets no longer work'} at the door.`
                  : `The refunded ${refundedCount === 1 ? 'ticket no longer works' : 'tickets no longer work'} at the door. Your other ${refund.remainingTickets} ${refund.remainingTickets === 1 ? 'ticket is' : 'tickets are'} still valid.`}
              </Text>
              <Text className="text-sm text-slate-500 mt-3 mb-0">
                Your bank may take 5–10 business days to show the refund.
              </Text>

              {!whole && (
                <Button
                  href={ticketsUrl}
                  className="block bg-indigo-500 text-white text-base font-semibold no-underline text-center py-3 px-5 rounded-md w-1/2 mx-auto mt-6"
                >
                  View tickets
                </Button>
              )}
            </Section>

            <Hr className="border-slate-200 my-2" />

            <Text className="text-xs text-center text-slate-400 px-6 pb-6">
              Powered by{' '}
              <Link
                href={refund.baseUrl}
                style={{ textDecoration: 'underline', color: '#6366f1' }}
              >
                TropTix
              </Link>
              .
            </Text>
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
}

TicketRefundTemplate.PreviewProps = {
  refund: {
    firstName: 'Emmanuel',
    eventName: 'Sundown Soirée',
    eventImageUrl:
      'https://images.unsplash.com/photo-1516450360452-9312f5e86fc7?w=800',
    organizerName: 'On Deck JA',
    orderId: 'UHZPSDVNNWPZ',
    lines: [{ name: 'General Admission', quantity: 1 }],
    amount: '$25.00',
    feeRefunded: false,
    paymentMethod: 'Visa ending in 4242',
    remainingTickets: 1,
    baseUrl: 'http://localhost:3000',
  },
} satisfies { refund: TicketRefund };
