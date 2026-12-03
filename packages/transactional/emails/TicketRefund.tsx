import * as React from 'react';
import {
  Html,
  Head,
  Body,
  Container,
  Text,
  Section,
  Row,
  Column,
  Button,
} from 'react-email';

export interface TicketRefund {
  firstName: string | null;
  eventName: string;
  organizerName: string;
  lines: { name: string; quantity: number }[];
  amount: string;
  feeRefunded: boolean;
  paymentMethod: string | null;
  remainingTickets: number;
  ticketsUrl: string | null;
}

const cell = { padding: '8px 12px', borderTop: '1px solid #e4e4e7' };

export default function TicketRefundTemplate({
  refund,
}: {
  refund: TicketRefund;
}) {
  const whole = refund.remainingTickets === 0;
  return (
    <Html>
      <Head />
      <Body style={{ fontFamily: 'Helvetica, Arial, sans-serif' }}>
        <Container>
          <Text>Hi {refund.firstName ?? 'there'},</Text>
          <Text>
            {refund.organizerName} refunded {whole ? 'your' : 'part of your'}{' '}
            order for <strong>{refund.eventName}</strong>.
          </Text>
          <Section style={{ border: '1px solid #e4e4e7', borderRadius: 6 }}>
            {refund.lines.map((line) => (
              <Row key={line.name} style={{ padding: '8px 12px' }}>
                <Column>
                  {line.quantity} × {line.name}
                </Column>
              </Row>
            ))}
            <Row style={{ ...cell, color: '#71717a' }}>
              <Column>
                Service fee {refund.feeRefunded ? 'refunded' : 'not refunded'}
              </Column>
            </Row>
            <Row style={{ ...cell, fontWeight: 'bold' }}>
              <Column>
                Refunded
                {refund.paymentMethod ? ` to ${refund.paymentMethod}` : ''}
              </Column>
              <Column align="right">{refund.amount}</Column>
            </Row>
          </Section>
          <Text>
            {whole
              ? 'Your tickets no longer work at the door.'
              : `The refunded ${
                  refund.lines.reduce((n, l) => n + l.quantity, 0) === 1
                    ? 'ticket no longer works'
                    : 'tickets no longer work'
                } at the door. Your other ${refund.remainingTickets} ${
                  refund.remainingTickets === 1 ? 'ticket is' : 'tickets are'
                } still valid.`}
          </Text>
          <Text style={{ color: '#71717a' }}>
            Your bank may take 5–10 business days to show the refund.
          </Text>
          {refund.ticketsUrl && !whole && (
            <Button
              href={refund.ticketsUrl}
              style={{
                background: '#18181b',
                color: '#ffffff',
                padding: '10px 16px',
                borderRadius: 6,
              }}
            >
              View your tickets
            </Button>
          )}
          <Text>— TropTix</Text>
        </Container>
      </Body>
    </Html>
  );
}
