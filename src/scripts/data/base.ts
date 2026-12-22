/** Starting data: cities, attributes, categories, policy page drafts and FAQ. Safe to re-run. */

export const CITIES: [string, string, number][] = [
  // name, province, sort order (lower = nearer the top of the list)
  ["Karachi", "Sindh", 1], ["Lahore", "Punjab", 2], ["Islamabad", "ICT", 3], ["Rawalpindi", "Punjab", 4], ["Faisalabad", "Punjab", 5],
  ["Multan", "Punjab", 6], ["Peshawar", "KP", 7], ["Gujranwala", "Punjab", 8], ["Sialkot", "Punjab", 9], ["Hyderabad", "Sindh", 10],
  ["Quetta", "Balochistan", 11], ["Bahawalpur", "Punjab", 12], ["Sargodha", "Punjab", 13], ["Sukkur", "Sindh", 14], ["Abbottabad", "KP", 15],
  ["Gujrat", "Punjab", 20], ["Sahiwal", "Punjab", 20], ["Okara", "Punjab", 20], ["Jhelum", "Punjab", 20], ["Sheikhupura", "Punjab", 20],
  ["Rahim Yar Khan", "Punjab", 20], ["Kasur", "Punjab", 20], ["Dera Ghazi Khan", "Punjab", 20], ["Mardan", "KP", 20], ["Mingora", "KP", 20],
  ["Larkana", "Sindh", 20], ["Nawabshah", "Sindh", 20], ["Mirpur Khas", "Sindh", 20], ["Chiniot", "Punjab", 20], ["Jhang", "Punjab", 20],
  ["Wah Cantt", "Punjab", 20], ["Attock", "Punjab", 20], ["Mandi Bahauddin", "Punjab", 20], ["Hafizabad", "Punjab", 20], ["Vehari", "Punjab", 20],
  ["Burewala", "Punjab", 20], ["Khanewal", "Punjab", 20], ["Muzaffargarh", "Punjab", 20], ["Bahawalnagar", "Punjab", 20], ["Toba Tek Singh", "Punjab", 20],
  ["Chakwal", "Punjab", 20], ["Mianwali", "Punjab", 20], ["Kohat", "KP", 20], ["Nowshera", "KP", 20], ["Swabi", "KP", 20],
  ["Mansehra", "KP", 20], ["Haripur", "KP", 20], ["Dera Ismail Khan", "KP", 20], ["Muzaffarabad", "AJK", 20], ["Mirpur (AJK)", "AJK", 20],
  ["Gilgit", "GB", 20], ["Jacobabad", "Sindh", 20], ["Khairpur", "Sindh", 20], ["Thatta", "Sindh", 20], ["Turbat", "Balochistan", 20],
  ["Gwadar", "Balochistan", 20], ["Narowal", "Punjab", 20], ["Pakpattan", "Punjab", 20], ["Layyah", "Punjab", 20], ["Lodhran", "Punjab", 20],
];

export const ATTRIBUTES = [
  { key: "occasion", name: "Occasion", filterable: true, variantAxis: false, options: ["Everyday", "Eid", "Mehndi", "Barat", "Office"] },
  { key: "colour", name: "Colour", filterable: true, variantAxis: true, options: [["Gold", "#C8963E"], ["Silver", "#C9CED8"], ["Rose gold", "#C98A7A"], ["Green", "#2F6B4F"], ["Red", "#A32035"], ["Maroon", "#6B1E2E"], ["Pink", "#D98AA6"], ["Blue", "#27477A"], ["White / pearl", "#F4F1EA"], ["Black", "#1B1B1F"], ["Multi", ""]] },
  { key: "plating", name: "Plating", filterable: true, variantAxis: false, options: ["Gold plated", "Silver plated", "Rose gold plated", "Antique finish", "Rhodium plated"] },
  { key: "size", name: "Size", filterable: false, variantAxis: true, options: ["2.2", "2.4", "2.6", "2.8", "Ring 6", "Ring 7", "Ring 8", "Ring 9", "Adjustable", "One size"] },
] as const;

export const CATEGORIES = ["Earrings", "Necklaces", "Bangles", "Rings", "Sets", "Tikka & Matha Patti"];

const REVIEW_NOTE = "> **Draft for you to review.** Text in [square brackets] needs your real details before launch.\n\n";

export const PAGES: { slug: string; title: string; seoDescription: string; body: string }[] = [
  {
    slug: "about",
    title: "About Das Sitare",
    seoDescription: "Das Sitare means ten stars. Artificial jewellery for women in Pakistan, delivered to your door.",
    body: `${REVIEW_NOTE}## Dressed in stars

Das Sitare (دس Sitare) means *ten stars*. We think of every piece as a small point of light, and of an outfit as a constellation: the jhumkay, the choori, the ring that pulls it all together.

We make and source artificial jewellery for the days that matter and the days that don't: Eid mornings, mehndi nights, and ordinary Tuesdays at the office.

## What we promise

- **Honest descriptions.** Every piece is artificial jewellery. We say what it is made of, how it is plated and how big it really is.
- **Photos of the real piece.** What you see is what we pack.
- **Cash on delivery across Pakistan.** Pay when it arrives.
- **Easy exchanges.** If something isn't right, tell us within [7] days.

## Who we are

[Write two or three sentences about yourself: where you are based, why you started Das Sitare, and who packs the parcels.]`,
  },
  {
    slug: "contact",
    title: "Contact us",
    seoDescription: "Reach Das Sitare on WhatsApp, email or Instagram.",
    body: `${REVIEW_NOTE}We're a small team and we read every message.

- **WhatsApp:** [03XX XXXXXXX] (fastest)
- **Email:** [hello@dassitare.com]
- **Instagram:** [@dassitare]

**Hours:** [Monday to Saturday, 10am to 7pm]

**About an order?** Include your order number (it looks like DS-7K4M2Q) so we can help straight away. You can also [track your order](/track) any time.

**Return address:** [Your return address]`,
  },
  {
    slug: "care",
    title: "Jewellery care",
    seoDescription: "How to keep your artificial jewellery looking its best.",
    body: `${REVIEW_NOTE}Artificial jewellery is plated, so a little care keeps it shining much longer.

## The simple rules

1. **Jewellery goes on last.** Perfume, hairspray, lotion and makeup first, then your pieces.
2. **Keep it dry.** Take pieces off before wuzu, washing hands, bathing or swimming.
3. **Wipe after wearing.** A soft dry cloth removes sweat and oils.
4. **Store separately.** Keep each piece in its pouch or a zip bag, away from air and sunlight, so pieces don't scratch each other.
5. **Avoid chemicals.** Soap, detergent and cleaning sprays wear plating down.

## What to expect

Plating wears over time with use. This is normal for artificial jewellery and isn't a fault. How long it lasts depends on how often you wear a piece and how you look after it.

## If a stone comes loose

Message us with a photo within the exchange period and we'll help.`,
  },
  {
    slug: "size-guide",
    title: "Size guide",
    seoDescription: "How to measure your bangle and ring size at home.",
    body: `${REVIEW_NOTE}## Bangles

Bangle sizes are the **inner width in inches** (2.2, 2.4, 2.6, 2.8).

### Measure a bangle you already own

1. Take a bangle that fits you well.
2. Lay it flat and measure straight across the **inside** from edge to edge.
3. Match the measurement:

| Size | Inner width |
| --- | --- |
| 2.2 | 2 2/16 in (5.4 cm) |
| 2.4 | 2 4/16 in (5.7 cm) |
| 2.6 | 2 6/16 in (6.0 cm) |
| 2.8 | 2 8/16 in (6.4 cm) |

### No bangle to measure?

1. Bring your thumb and little finger together, as if sliding on a bangle.
2. Wrap a strip of paper around the **widest part of your hand** (over the knuckles).
3. Mark where it meets and measure the length.

| Around the hand | Size |
| --- | --- |
| up to 17 cm | 2.2 |
| 17 to 18 cm | 2.4 |
| 18 to 19 cm | 2.6 |
| 19 to 20.5 cm | 2.8 |

Between two sizes? Choose the larger one.

## Rings

1. Wrap a strip of paper around the base of your finger.
2. Mark where it meets and measure the length in millimetres.

| Around the finger | Ring size |
| --- | --- |
| 51 to 52 mm | 6 |
| 54 to 55 mm | 7 |
| 56 to 57 mm | 8 |
| 59 to 60 mm | 9 |

Measure at the end of the day, when fingers are at their largest. Many of our rings are **adjustable** and fit most sizes.

[Check these tables against your own stock before launch.]`,
  },
  {
    slug: "delivery",
    title: "Delivery",
    seoDescription: "Delivery times, charges and cash on delivery across Pakistan.",
    body: `${REVIEW_NOTE}## Where we deliver

Across Pakistan, by courier.

## How long it takes

- **Major cities:** usually [2 to 3] working days after you confirm.
- **Other cities and towns:** usually [3 to 5] working days.

Working days don't include Sundays or public holidays. Around Eid, couriers can take a little longer.

## What it costs

The delivery charge depends on your city and is shown in your bag and at checkout before you place the order. Orders over the free-delivery amount shown in your bag ship free.

## Cash on delivery

Pay the rider in cash when your parcel arrives. Please keep the exact amount ready.

**We confirm every COD order before packing.** After you order, we'll message you with a **Confirm my order** button. Your order is packed once you confirm. If we don't hear back within 48 hours, the order is cancelled automatically and you can order again.

## Paying in advance

You can also pay by bank transfer, Easypaisa or JazzCash. Advance orders get a small discount, shown at checkout.

## Tracking

When your parcel leaves, we send the courier name and tracking number. You can also [track your order here](/track) with your order number and mobile number.

## If you miss the rider

The courier will usually call first and try again. If a parcel can't be delivered it comes back to us.`,
  },
  {
    slug: "exchange-and-returns",
    title: "Exchange and returns",
    seoDescription: "How exchanges and returns work at Das Sitare.",
    body: `${REVIEW_NOTE}We want you to love what you ordered. If something isn't right, here's what to do.

## You can ask for an exchange if

- the piece arrived **damaged**,
- we sent the **wrong piece**,
- the **size** doesn't fit (bangles and rings), or
- it looks clearly **different from the photos**.

## How long you have

Tell us within **[7] days** of delivery.

## How to ask

1. Open the link in your delivery message, or [track your order](/track).
2. Tap **Request an exchange**, choose a reason and add a short note.
3. We'll message you within a day with the next steps. A photo of the piece helps us sort it out quickly.

## Conditions

- The piece should be **unworn**, in its original packing.
- For hygiene reasons, **earrings and nose pins can't be exchanged** unless they arrived damaged or wrong.
- [Say who pays the return courier charge: for example, "If the mistake is ours, we pay. For size exchanges, you pay the courier charge."]

## Refunds

- **Cash on delivery orders:** [say how you refund, e.g. to your bank account, Easypaisa or JazzCash within X working days of receiving the piece back].
- **Advance payments:** refunded to the account you paid from.

## Cancelling

You can cancel from the link in your order message any time **before the order is packed**. After that, please message us.`,
  },
  {
    slug: "privacy",
    title: "Privacy policy",
    seoDescription: "What information Das Sitare collects and how it is used.",
    body: `${REVIEW_NOTE}Last updated: [date]

## What we collect

When you order, we collect your **name, mobile number, city, address** and, if you choose to give it, your **email**. If you pay in advance, we also keep the transaction ID and the payment screenshot you send.

When you browse, we record basic technical information (device type, pages viewed) and, if you came from an advert, which advert.

## Why we collect it

- to deliver your order and contact you about it,
- to confirm cash-on-delivery orders,
- to handle exchanges and refunds,
- to understand which adverts bring orders, and
- to prevent fraud and repeated refused parcels.

## Who we share it with

- **Couriers**, to deliver your parcel.
- **Service providers** that send our emails and WhatsApp messages and host our website.
- **Meta (Facebook and Instagram)**: we use the Meta Pixel and Conversions API to measure advertising. Contact details shared for this are hashed first.

We never sell your information.

## Messages

Messages about your order (confirmation, tracking, delivery) are part of the service. **Marketing messages are only sent if you opted in**, and every one has an unsubscribe link.

## Your choices

You can ask us to **show you, correct or delete** your information. Write to [hello@dassitare.com]. We keep order records as long as the law and our accounts require.

## Security

Payment screenshots are stored privately. Staff access is protected with two-step sign-in.

## Contact

[Business name, address, email]`,
  },
  {
    slug: "terms",
    title: "Terms and conditions",
    seoDescription: "The terms that apply when you order from Das Sitare.",
    body: `${REVIEW_NOTE}Last updated: [date]

By ordering from Das Sitare you agree to these terms.

## Our products

All Das Sitare pieces are **artificial (fashion) jewellery**. They are not gold, silver or precious stones unless a product page clearly says so. Colours can look slightly different on different screens.

## Prices

Prices are in Pakistani rupees and include [applicable taxes]. The total, including delivery, is shown before you place your order.

## Orders

An order is accepted when we confirm it. Cash-on-delivery orders must be **confirmed by you** before we pack them; unconfirmed orders are cancelled after 48 hours. We may cancel an order if a piece is out of stock, a price was listed by mistake, or we can't verify the order.

## Refused parcels

Please don't order unless you intend to receive the parcel. Customers who repeatedly refuse cash-on-delivery parcels may be asked to pay in advance.

## Delivery, exchanges and returns

See our [Delivery](/p/delivery) and [Exchange and returns](/p/exchange-and-returns) pages, which are part of these terms.

## Reviews

Reviews come from customers who received their order. We remove spam and abusive content. We don't remove honest negative reviews.

## Contact

[Business name, address, email, phone]

[Have these terms checked against Pakistani consumer law before launch.]`,
  },
];

export const FAQ: [string, string, string][] = [
  ["Orders", "Is this real gold or silver?", "No. Every Das Sitare piece is artificial (fashion) jewellery. Each product page tells you the material and the plating."],
  ["Orders", "How do I confirm my order?", "After you order, we message you with a **Confirm my order** button. One tap confirms it and we start packing. If you don't confirm within 48 hours the order is cancelled automatically."],
  ["Orders", "Can I change or cancel my order?", "Yes, until it's packed. Open the link in your order message and choose **Change address** or **Cancel**."],
  ["Orders", "Do I need an account?", "No. Just your name, mobile number and address."],
  ["Payment", "How can I pay?", "Cash on delivery, or in advance by bank transfer, Easypaisa or JazzCash. Advance payments get a small discount shown at checkout."],
  ["Payment", "I paid in advance. What now?", "Share the transaction ID and a screenshot from your order link. We check it, usually within a few hours, and message you when it's approved."],
  ["Delivery", "How long does delivery take?", "Usually 2 to 5 working days depending on your city. Your checkout shows the estimate for your city."],
  ["Delivery", "How do I track my order?", "Use the [Track order](/track) page with your order number and mobile number, or the link in your messages."],
  ["Exchanges", "What if something is wrong?", "Tell us within the exchange period from your order link. See [Exchange and returns](/p/exchange-and-returns)."],
  ["Care", "How do I keep my jewellery looking new?", "Keep it dry, put it on after perfume and makeup, and store each piece in its pouch. See [Jewellery care](/p/care)."],
  ["Care", "Which bangle size am I?", "See our [Size guide](/p/size-guide) with two easy ways to measure at home."],
];
