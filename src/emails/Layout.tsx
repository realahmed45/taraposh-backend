import {
  Body,
  Button,
  Column,
  Container,
  Head,
  Hr,
  Html,
  Link,
  Preview,
  Row,
  Section,
  Text,
} from "@react-email/components";
import { C } from "../config/brand.js";

export interface EmailLine {
  title: string;
  variant?: string;
  qty: number;
  amount: string;
}

export interface EmailContent {
  audience: "customer" | "owner";
  preview: string;
  heading: string;
  intro: string[];
  button?: { label: string; url: string };
  secondaryLink?: { label: string; url: string };
  /** Star line: 0 placed, 1 confirmed, 2 dispatched, 3 out for delivery, 4 delivered. */
  stage?: number;
  details?: [string, string][];
  lines?: EmailLine[];
  totals?: [string, string][];
  after?: string[];
  orderNumber?: string;
  footer: { businessName: string; replyTo: string; siteUrl: string; unsubscribeUrl?: string };
}

const STAGES = ["Placed", "Confirmed", "Dispatched", "On the way", "Delivered"];

const font = "Figtree, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const display = "Marcellus, Georgia, 'Times New Roman', serif";

/** The star line: each stage a point of light on one fine line. */
function StarLine({ stage }: { stage: number }) {
  return (
    <Section style={{ padding: "4px 0 20px" }}>
      <table role="presentation" width="100%" cellPadding={0} cellSpacing={0} style={{ borderCollapse: "collapse" }}>
        <tbody>
          <tr>
            {STAGES.map((label, i) => {
              const lit = i <= stage;
              return (
                <td key={label} align="center" valign="top" style={{ width: "20%", position: "relative" }}>
                  <table role="presentation" width="100%" cellPadding={0} cellSpacing={0}>
                    <tbody>
                      <tr>
                        <td style={{ borderTop: i === 0 ? "none" : `1px solid ${i <= stage ? C.sona : C.line}`, width: "50%", fontSize: 0, lineHeight: 0 }}>
                          &nbsp;
                        </td>
                        <td style={{ width: 0 }}>
                          <div
                            style={{
                              width: lit ? 10 : 8,
                              height: lit ? 10 : 8,
                              borderRadius: 10,
                              background: lit ? C.sona : C.white,
                              border: `1px solid ${lit ? C.sona : C.line}`,
                              margin: "-6px auto 0",
                            }}
                          />
                        </td>
                        <td style={{ borderTop: i === STAGES.length - 1 ? "none" : `1px solid ${i < stage ? C.sona : C.line}`, width: "50%", fontSize: 0, lineHeight: 0 }}>
                          &nbsp;
                        </td>
                      </tr>
                    </tbody>
                  </table>
                  <Text
                    style={{
                      margin: "8px 0 0",
                      fontFamily: font,
                      fontSize: 11,
                      lineHeight: "14px",
                      color: lit ? C.raat : C.inkMuted,
                      fontWeight: i === stage ? 600 : 400,
                    }}
                  >
                    {label}
                  </Text>
                </td>
              );
            })}
          </tr>
        </tbody>
      </table>
    </Section>
  );
}

export function Layout(props: EmailContent) {
  const isOwner = props.audience === "owner";
  return (
    <Html lang="en">
      <Head>
        <meta name="color-scheme" content="light dark" />
        <meta name="supported-color-schemes" content="light dark" />
        <style>{`
          @media (prefers-color-scheme: dark) {
            .tp-body { background: #0E1729 !important; }
            .tp-card { background: #14213A !important; border-color: #26334F !important; }
            .tp-text, .tp-text td, .tp-heading { color: #EEF1F6 !important; }
            .tp-muted { color: #AEB8CC !important; }
          }
          a { color: ${C.rani}; }
        `}</style>
      </Head>
      <Preview>{props.preview}</Preview>
      <Body className="tp-body" style={{ background: C.chaandi, margin: 0, padding: "24px 0", fontFamily: font }}>
        <Container style={{ maxWidth: 560, width: "100%", margin: "0 auto", padding: "0 12px" }}>
          <Section style={{ padding: "8px 8px 16px" }}>
            <Row>
              <Column>
                <Text className="tp-heading" style={{ margin: 0, fontFamily: display, fontSize: 22, letterSpacing: 1, color: C.raat }}>
                  <span style={{ color: C.sona }}>✦</span> Das Sitare
                </Text>
              </Column>
              <Column align="right">
                {props.orderNumber ? (
                  <Text className="tp-muted" style={{ margin: 0, fontSize: 13, color: C.inkMuted, fontVariantNumeric: "tabular-nums" }}>
                    {props.orderNumber}
                  </Text>
                ) : null}
              </Column>
            </Row>
          </Section>

          <Section
            className="tp-card"
            style={{ background: C.white, border: `1px solid ${C.line}`, borderRadius: 16, padding: "28px 24px" }}
          >
            {props.stage !== undefined ? <StarLine stage={props.stage} /> : null}
            <Text className="tp-heading" style={{ margin: "0 0 12px", fontFamily: display, fontSize: isOwner ? 22 : 26, lineHeight: 1.25, color: C.raat }}>
              {props.heading}
            </Text>
            {props.intro.map((p, i) => (
              <Text key={i} className="tp-text" style={{ margin: "0 0 12px", fontSize: 16, lineHeight: "24px", color: C.raat }}>
                {p}
              </Text>
            ))}

            {props.button ? (
              <Section style={{ padding: "8px 0 16px" }}>
                <Button
                  href={props.button.url}
                  style={{
                    background: C.rani,
                    color: C.white,
                    fontSize: 16,
                    fontWeight: 600,
                    borderRadius: 10,
                    padding: "14px 24px",
                    textDecoration: "none",
                    display: "inline-block",
                  }}
                >
                  {props.button.label}
                </Button>
                {props.secondaryLink ? (
                  <Text style={{ margin: "12px 0 0", fontSize: 14 }}>
                    <Link href={props.secondaryLink.url} style={{ color: C.rani }}>
                      {props.secondaryLink.label}
                    </Link>
                  </Text>
                ) : null}
              </Section>
            ) : null}

            {props.details?.length ? (
              <table role="presentation" width="100%" cellPadding={0} cellSpacing={0} className="tp-text" style={{ margin: "4px 0 12px" }}>
                <tbody>
                  {props.details.map(([k, v]) => (
                    <tr key={k}>
                      <td className="tp-muted" style={{ padding: "4px 12px 4px 0", fontSize: 14, color: C.inkMuted, verticalAlign: "top", width: 120 }}>
                        {k}
                      </td>
                      <td style={{ padding: "4px 0", fontSize: 14, color: C.raat, whiteSpace: "pre-line" }}>{v}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}

            {props.lines?.length ? (
              <>
                <Hr style={{ borderColor: C.line, margin: "16px 0" }} />
                <table role="presentation" width="100%" cellPadding={0} cellSpacing={0} className="tp-text">
                  <tbody>
                    {props.lines.map((l, i) => (
                      <tr key={i}>
                        <td style={{ padding: "6px 0", fontSize: 14, color: C.raat }}>
                          {l.title}
                          {l.variant ? <span className="tp-muted" style={{ color: C.inkMuted }}> · {l.variant}</span> : null}
                          <span className="tp-muted" style={{ color: C.inkMuted }}> × {l.qty}</span>
                        </td>
                        <td align="right" style={{ padding: "6px 0", fontSize: 14, color: C.raat, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                          {l.amount}
                        </td>
                      </tr>
                    ))}
                    {props.totals?.map(([k, v], i) => (
                      <tr key={k}>
                        <td style={{ padding: "4px 0", fontSize: 14, color: i === props.totals!.length - 1 ? C.raat : C.inkMuted, fontWeight: i === props.totals!.length - 1 ? 600 : 400, borderTop: i === 0 ? `1px solid ${C.line}` : "none", paddingTop: i === 0 ? 10 : 4 }}>
                          {k}
                        </td>
                        <td align="right" style={{ padding: "4px 0", fontSize: 14, color: C.raat, fontWeight: i === props.totals!.length - 1 ? 600 : 400, fontVariantNumeric: "tabular-nums", borderTop: i === 0 ? `1px solid ${C.line}` : "none", paddingTop: i === 0 ? 10 : 4 }}>
                          {v}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            ) : null}

            {props.after?.map((p, i) => (
              <Text key={i} className="tp-muted" style={{ margin: "12px 0 0", fontSize: 14, lineHeight: "22px", color: C.inkMuted }}>
                {p}
              </Text>
            ))}
          </Section>

          <Section style={{ padding: "16px 8px" }}>
            <Text className="tp-muted" style={{ margin: 0, fontSize: 12, lineHeight: "18px", color: C.inkMuted }}>
              {isOwner
                ? "Das Sitare admin alert. Change who gets alerts in Admin → Settings → Alerts."
                : `Questions? Just reply to this email or write to ${props.footer.replyTo}.`}
            </Text>
            <Text className="tp-muted" style={{ margin: "6px 0 0", fontSize: 12, lineHeight: "18px", color: C.inkMuted }}>
              {props.footer.businessName} · <Link href={props.footer.siteUrl} style={{ color: C.inkMuted }}>{props.footer.siteUrl.replace(/^https?:\/\//, "")}</Link>
              {props.footer.unsubscribeUrl ? (
                <>
                  {" · "}
                  <Link href={props.footer.unsubscribeUrl} style={{ color: C.inkMuted }}>
                    Unsubscribe
                  </Link>
                </>
              ) : null}
            </Text>
          </Section>
        </Container>
      </Body>
    </Html>
  );
}
