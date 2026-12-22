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

// The size option with slug "custom" is the "Send my measurements" choice (see lib/measurements.ts).
export const ATTRIBUTES = [
  { key: "shape", name: "Shape", filterable: true, variantAxis: true, options: ["Almond", "Coffin", "Stiletto", "Square", "Oval"] },
  { key: "length", name: "Length", filterable: true, variantAxis: true, options: ["Short", "Medium", "Long"] },
  { key: "finish", name: "Finish", filterable: true, variantAxis: false, options: ["Glossy", "Matte", "Chrome", "3D art"] },
  { key: "occasion", name: "Occasion", filterable: true, variantAxis: false, options: ["Everyday", "Eid", "Mehndi", "Barat", "Office"] },
  { key: "colour", name: "Colour", filterable: true, variantAxis: true, options: [["Gold", "#C8963E"], ["Silver", "#C9CED8"], ["Rose gold", "#C98A7A"], ["Green", "#2F6B4F"], ["Red", "#A32035"], ["Maroon", "#6B1E2E"], ["Pink", "#D98AA6"], ["Blue", "#27477A"], ["White / pearl", "#F4F1EA"], ["Black", "#1B1B1F"], ["Multi", ""]] },
  { key: "plating", name: "Plating", filterable: true, variantAxis: false, options: ["Gold plated", "Silver plated", "Rose gold plated", "Antique finish", "Rhodium plated"] },
  { key: "size", name: "Size", filterable: false, variantAxis: true, options: ["XS", "S", "M", "L", "2.2", "2.4", "2.6", "2.8", "Ring 6", "Ring 7", "Ring 8", "Ring 9", "Adjustable", "One size", { name: "Custom fit", slug: "custom" }] },
] as const;

export const CATEGORIES = ["Press-on nails", "Earrings", "Necklaces", "Bangles", "Rings", "Sets", "Tikka & Matha Patti"];

/**
 * Info pages. Words in {{double braces}} are the owner's shop facts (Admin → Settings → Shop facts):
 * they are filled in when the page is shown, and a sentence, list item or section whose fact is
 * still empty is left out. See services/shop-facts.ts.
 */
export const PAGES: { slug: string; title: string; seoDescription: string; body: string }[] = [
  {
    slug: "about",
    title: "About Das Sitare",
    seoDescription: "Das Sitare means ten stars. Hand-designed press-on nails for women in Pakistan, delivered to your door.",
    body: `## Ten stars

Das Sitare (دس Sitare) means *ten stars*: ten nails, each one a small night sky. We design press-on nail sets by hand, and more pieces for women are on the way.

## What we promise

- **Honest descriptions.** We say what each piece is made of, what is in the box and how big it really is.
- **Photos of the real piece.** What you see is what we pack.
- **Delivery across Pakistan.** Pay cash on delivery, or in advance.
- **Help if something is wrong.** Tell us within {{exchange_days}} days of delivery.

## Who we are

{{about_us}}`,
  },
  {
    slug: "contact",
    title: "Contact us",
    seoDescription: "Reach Das Sitare on WhatsApp, email or Instagram.",
    body: `We're a small team and we read every message.

- **WhatsApp:** {{whatsapp}} (fastest)
- **Email:** {{email}}
- **Instagram:** {{instagram}}

**Hours:** {{hours}}

**About an order?** Include your order number (it looks like DS-7K4M2Q) so we can help straight away. You can also [track your order](/track) any time.

**Return address:** {{return_address}}`,
  },
  {
    slug: "care",
    title: "Wear and care",
    seoDescription: "How to apply, remove and look after your Das Sitare press-on nails.",
    body: `## Putting them on

1. Wash and dry your hands. Push back the cuticles gently and wipe each nail with the prep pad.
2. Lay the set out and match each press-on to its finger before you start.
3. Use the **adhesive tabs** for a short wear, or the **glue** for a longer one.
4. Press each nail on from the cuticle towards the tip and hold it firmly. Keep holding for {{glue_hold_seconds}} seconds.
5. Keep your hands dry for the first hour.

## Taking them off

Soak your fingertips in warm soapy water, then lift each nail gently from the side with the cuticle stick. Soaking takes about {{soak_minutes}} minutes. Never pull or force a nail off.

## Wearing them again

Sets can be worn again with care. Peel off the old adhesive, wipe the back clean and keep the set in its box.

## How long they last

- **With adhesive tabs:** {{wear_time_tabs}}
- **With glue:** {{wear_time_glue}}

## If something arrives damaged

Message us with a photo within the exchange period and we'll help.`,
  },
  {
    slug: "size-guide",
    title: "Size guide",
    seoDescription: "How to find your press-on nail size at home.",
    body: `## Press-on nails

Sets come in standard sizes (**XS, S, M, L**).

### Measure your nails

1. Stick a strip of clear tape across the **widest part** of one nail, from side to side.
2. Mark both edges of the nail on the tape with a pen.
3. Peel the tape off, lay it flat on a ruler and read the width in **millimetres**.
4. Do this for all ten nails. Left and right hands can differ.

### Find your size

{{size_chart}}

### Between two sizes?

Choose the larger one: a nail that is slightly wide can be filed at the sides.`,
  },
  {
    slug: "delivery",
    title: "Delivery",
    seoDescription: "Delivery times, charges and cash on delivery across Pakistan.",
    body: `## Where we deliver

Across Pakistan, by courier.

## How long it takes

- **Major cities:** usually {{delivery_major_days}} working days after you confirm.
- **Other cities and towns:** usually {{delivery_other_days}} working days.

Your checkout shows the estimate for your city. Working days don't include Sundays or public holidays. Around Eid, couriers can take a little longer.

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
    body: `We want you to love what you ordered. If something isn't right, here's what to do.

## You can ask for an exchange if

- the piece arrived **damaged**,
- we sent the **wrong piece**,
- the **size** doesn't fit (bangles and rings), or
- it looks clearly **different from the photos**.

## How long you have

Tell us within **{{exchange_days}} days** of delivery.

## How to ask

1. Open the link in your delivery message, or [track your order](/track).
2. Tap **Request an exchange**, choose a reason and add a short note.
3. We'll message you within a day with the next steps. A photo of the piece helps us sort it out quickly.

## Conditions

- The piece should be **unworn**, in its original packing.
- For hygiene reasons, **earrings and nose pins can't be exchanged** unless they arrived damaged or wrong.
- {{return_courier_policy}}

## Refunds

- **Cash on delivery orders:** {{cod_refund_policy}}
- **Advance payments:** refunded to the account you paid from.

## Cancelling

You can cancel from the link in your order message any time **before the order is packed**. After that, please message us.`,
  },
  {
    slug: "privacy",
    title: "Privacy policy",
    seoDescription: "What information Das Sitare collects and how it is used.",
    body: `## What we collect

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

You can ask us to **show you, correct or delete** your information. To ask, write to {{email}}. We keep order records as long as the law and our accounts require.

## Security

Payment screenshots are stored privately. Staff access is protected with two-step sign-in.

## Contact

{{business_contact}}`,
  },
  {
    slug: "custom-order-terms",
    title: "Custom order terms",
    seoDescription: "How custom orders work at Das Sitare: original designs, advance payment and what happens once making starts.",
    body: `These terms apply when you ask us to make something to your own idea.

## Original designs only

We make original designs. We do not copy protected characters, logos, artwork or other brands. If a request asks for one, we will suggest an original idea in the same mood or decline the request.

## How it works

1. You send your idea, your size and the date you need it by.
2. We reply with a quote: the price, the making time and how long the quote stays open.
3. You accept the quote and pay in advance. Custom orders are not cash on delivery.
4. We start making once your payment is approved.

## Changes and cancelling

You can cancel before your payment is approved. Once making has started the order cannot be cancelled or refunded, because the piece is made only for you.

## Returns

Custom and made-to-measure pieces cannot be returned or exchanged unless they arrive faulty or are not what the quote described. If that happens, message us with a photo and we will put it right.

## Colours and small differences

Each piece is made by hand, so small differences from a sketch or a reference picture are normal. Colours can look slightly different on different screens.`,
  },
  {
    slug: "terms",
    title: "Terms and conditions",
    seoDescription: "The terms that apply when you order from Das Sitare.",
    body: `By ordering from Das Sitare you agree to these terms.

## Our products

Each product page says what the piece is and what it is made of. Nothing we sell is gold, silver or precious stone unless a product page clearly says so. Colours can look slightly different on different screens.

Our designs are original. We do not make pieces that copy protected characters, logos or other brands.

## Prices

Prices are in Pakistani rupees. They include {{tax_wording}}. The total, including delivery, is shown before you place your order.

## Orders

An order is accepted when we confirm it. Cash-on-delivery orders must be **confirmed by you** before we pack them; unconfirmed orders are cancelled after 48 hours. We may cancel an order if a piece is out of stock, a price was listed by mistake, or we can't verify the order.

## Refused parcels

Please don't order unless you intend to receive the parcel. Customers who repeatedly refuse cash-on-delivery parcels may be asked to pay in advance.

## Delivery, exchanges and returns

See our [Delivery](/p/delivery) and [Exchange and returns](/p/exchange-and-returns) pages, which are part of these terms.

## Reviews

Reviews come from customers who received their order. We remove spam and abusive content. We don't remove honest negative reviews.

## Contact

{{business_contact}}`,
  },
];

export const FAQ: [string, string, string][] = [
  ["Orders", "What comes in a nail set?", "Each product page lists exactly what is in the box."],
  ["Orders", "How do I confirm my order?", "After you order, we message you with a **Confirm my order** button. One tap confirms it and we start packing. If you don't confirm within 48 hours the order is cancelled automatically."],
  ["Orders", "Can I change or cancel my order?", "Yes, until it's packed. Open the link in your order message and choose **Change address** or **Cancel**."],
  ["Orders", "Do I need an account?", "No. Just your name, mobile number and address."],
  ["Payment", "How can I pay?", "Cash on delivery, or in advance by bank transfer, Easypaisa or JazzCash. Advance payments get a small discount shown at checkout."],
  ["Payment", "I paid in advance. What now?", "Share the transaction ID and a screenshot from your order link. We check it, usually within a few hours, and message you when it's approved."],
  ["Delivery", "How long does delivery take?", "It depends on your city. Delivery usually takes {{delivery_days}} working days. Your checkout shows the estimate for your city."],
  ["Delivery", "How do I track my order?", "Use the [Track order](/track) page with your order number and mobile number, or the link in your messages."],
  ["Exchanges", "What if something is wrong?", "Tell us within the exchange period from your order link. See [Exchange and returns](/p/exchange-and-returns)."],
  ["Care", "How do I put my nails on and take them off?", "See [Wear and care](/p/care) for the steps."],
  ["Care", "Which size am I?", "See our [Size guide](/p/size-guide) to measure at home."],
];
