import { render } from "@react-email/render";
import { createElement } from "react";
import { Layout, type EmailContent } from "./Layout.js";

/** Renders the HTML and the plain-text version of an email. */
export async function renderEmail(content: EmailContent): Promise<{ html: string; text: string }> {
  const el = createElement(Layout, content);
  const html = await render(el);
  const text = await render(el, { plainText: true });
  return { html, text };
}
