# WhatsApp templates

Submit these in **Meta Business Suite → WhatsApp Manager → Message templates**. The names must match exactly, because the code sends by name.

For every template:

- **Category:** Utility (only `ds_review_request` and `ds_back_in_stock` may be classed as Marketing by Meta; accept whatever Meta assigns).
- **Language:** English (`en`). If you submit the Roman Urdu wording instead, keep the same name and set `WHATSAPP_TEMPLATE_LANG` to the language code you chose.
- **Button:** one "Visit website" button with a **dynamic URL**. The URL is the base shown in the table plus `{{1}}`. Replace `https://dassitare.com` with your real store address.
- **Sample values** (Meta asks for them): name `Ayesha`, order `DS-7K2M4Q`, amount `Rs 2,450`, courier `TCS`, tracking `779812345678`, button value `abc123`.

Until templates are approved, nothing breaks: each WhatsApp message appears in the admin as a one-tap "Send on WhatsApp" button with the text already written.

| Template | Button label | Button URL |
|---|---|---|
| all order templates below | see each | `https://dassitare.com/o/{{1}}` |
| `ds_review_request` | Leave a review | `https://dassitare.com/review/{{1}}` |
| `ds_back_in_stock` | View piece | `https://dassitare.com/product/{{1}}` |
| `ds_custom_received`, `ds_custom_quote`, `ds_custom_quote_reminder` | see each | `https://dassitare.com/q/{{1}}` |
| `ds_custom_quote_expired`, `ds_custom_declined` | no button | none |

---

## ds_order_received
Sent when a cash-on-delivery order is placed. Button: **Confirm my order**

**English**
> Assalam o alaikum {{1}}! Shukriya for your Das Sitare order {{2}}. Total {{3}}, cash on delivery. Please tap below to confirm so we can pack it for you.

**Roman Urdu**
> Assalam o alaikum {{1}}! Das Sitare order {{2}} ka shukriya. Total {{3}}, cash on delivery. Neeche tap kar ke order confirm kar dein taake hum pack kar saken.

## ds_order_received_advance
Sent when an advance-payment order is placed. Button: **Payment details**

**English**
> Assalam o alaikum {{1}}! Shukriya for your Das Sitare order {{2}}. Total {{3}}. Tap below for payment details and to share your transaction ID.

**Roman Urdu**
> Assalam o alaikum {{1}}! Das Sitare order {{2}} ka shukriya. Total {{3}}. Payment details dekhne aur transaction ID share karne ke liye neeche tap karein.

## ds_confirm_reminder
First reminder if the order is not confirmed. Button: **Confirm my order**

**English**
> {{1}}, your Das Sitare order {{2}} ({{3}}) is waiting for your confirmation. Tap below and we'll pack it straight away.

**Roman Urdu**
> {{1}}, aap ka Das Sitare order {{2}} ({{3}}) confirmation ka intezar kar raha hai. Neeche tap karein, hum foran pack kar denge.

## ds_final_reminder
Last reminder before the order is cancelled. Button: **Confirm my order**

**English**
> {{1}}, last reminder for your Das Sitare order {{2}}. If we don't hear from you, the order will be cancelled and the pieces released. Tap below to keep it.

**Roman Urdu**
> {{1}}, Das Sitare order {{2}} ka aakhri reminder. Agar aap confirm nahin karte to order cancel ho jayega. Order rakhne ke liye neeche tap karein.

## ds_order_confirmed
Button: **View my order**

**English**
> Shukriya {{1}}! Your Das Sitare order {{2}} ({{3}}) is confirmed. We're packing it now and will message you when it ships.

**Roman Urdu**
> Shukriya {{1}}! Aap ka Das Sitare order {{2}} ({{3}}) confirm ho gaya hai. Hum pack kar rahe hain, ship hote hi aap ko bata denge.

## ds_payment_checking
Sent when the customer shares a transaction ID. Button: **View my order**

**English**
> {{1}}, we've received your payment details for Das Sitare order {{2}}. We're checking them and will confirm shortly.

**Roman Urdu**
> {{1}}, Das Sitare order {{2}} ki payment details mil gayi hain. Hum check kar rahe hain, jald confirm karenge.

## ds_payment_received
Button: **View my order**

**English**
> {{1}}, we've received your payment of {{2}} for Das Sitare order {{3}}. Your order is confirmed and being packed.

**Roman Urdu**
> {{1}}, Das Sitare order {{3}} ki {{2}} payment mil gayi hai. Aap ka order confirm hai aur pack ho raha hai.

## ds_payment_problem
Button: **Fix payment details**

**English**
> {{1}}, we couldn't match the payment for Das Sitare order {{2}}. Reason: {{3}}. Please tap below to share the details again.

**Roman Urdu**
> {{1}}, Das Sitare order {{2}} ki payment match nahin hui. Wajah: {{3}}. Neeche tap kar ke details dobara share karein.

## ds_dispatched
Button: **Track my order**

**English**
> {{1}}, your Das Sitare order {{2}} is on its way with {{3}}. Tracking number: {{4}}. Amount to pay on delivery: {{5}}.

**Roman Urdu**
> {{1}}, aap ka Das Sitare order {{2}} {{3}} ke zariye rawana ho gaya hai. Tracking number: {{4}}. Delivery par dene wali raqam: {{5}}.

## ds_out_for_delivery
Button: **Track my order**

**English**
> {{1}}, your Das Sitare order {{2}} is out for delivery today. Please keep your phone nearby. Amount to pay: {{3}}.

**Roman Urdu**
> {{1}}, aap ka Das Sitare order {{2}} aaj delivery ke liye nikal chuka hai. Phone qareeb rakhein. Dene wali raqam: {{3}}.

## ds_delivered
Button: **View my order**

**English**
> {{1}}, your Das Sitare order {{2}} has been delivered. We hope you love it. If anything isn't right, tap below within the exchange period.

**Roman Urdu**
> {{1}}, aap ka Das Sitare order {{2}} deliver ho gaya hai. Umeed hai pasand aaya hoga. Koi masla ho to exchange period ke andar neeche tap karein.

## ds_review_request
Sent a few days after delivery, once. Button: **Leave a review**

**English**
> {{1}}, how are you liking your pieces from Das Sitare order {{2}}? An honest review, good or bad, helps other shoppers.

**Roman Urdu**
> {{1}}, Das Sitare order {{2}} ke pieces kaise lage? Aap ka sacha review, acha ho ya bura, doosre customers ki madad karta hai.

## ds_order_cancelled
Button: **View my order**

**English**
> {{1}}, your Das Sitare order {{2}} has been cancelled. Nothing is owed. You can order again any time.

**Roman Urdu**
> {{1}}, aap ka Das Sitare order {{2}} cancel kar diya gaya hai. Aap par koi raqam wajib nahin. Aap jab chahein dobara order kar sakte hain.

## ds_return_update
Sent when a parcel starts coming back. Button: **View my order**

**English**
> {{1}}, your Das Sitare order {{2}} is on its way back to us. We'll update you once it arrives.

**Roman Urdu**
> {{1}}, aap ka Das Sitare order {{2}} wapas hamare paas aa raha hai. Pohanchte hi aap ko update denge.

## ds_return_received
Button: **View my order**

**English**
> {{1}}, we've received the return for Das Sitare order {{2}}. We'll check the pieces and update you on the next step.

**Roman Urdu**
> {{1}}, Das Sitare order {{2}} ka return hamein mil gaya hai. Pieces check kar ke aap ko agla step batayenge.

## ds_refund_sent
Button: **View my order**

**English**
> {{1}}, we've sent your refund of {{2}} for Das Sitare order {{3}}. It may take a little time to show in your account.

**Roman Urdu**
> {{1}}, Das Sitare order {{3}} ka {{2}} refund bhej diya gaya hai. Account mein aane mein thora waqt lag sakta hai.

## ds_exchange_received
Button: **View my order**

**English**
> {{1}}, we've received your exchange request for Das Sitare order {{2}}. We'll message you within a day with the next steps.

**Roman Urdu**
> {{1}}, Das Sitare order {{2}} ki exchange request mil gayi hai. Hum ek din ke andar agle steps bata denge.

## ds_back_in_stock
Sent only to people who asked to be told. Button: **View piece**

**English**
> Good news! {{1}} is back in stock at Das Sitare for {{2}}. You asked us to let you know.

**Roman Urdu**
> Khushkhabri! {{1}} Das Sitare par dobara stock mein hai, qeemat {{2}}. Aap ne humein batane ko kaha tha.

## ds_custom_received
Sent when a customer sends a "Design your own" request. Button: **See my request** (`/q/{{1}}`)

**English**
> Assalam o alaikum {{1}}! We've received your Das Sitare custom request {{2}}. We'll send you a quote with the price and making time. Nothing to pay until you accept it.

**Roman Urdu**
> Assalam o alaikum {{1}}! Aap ki Das Sitare custom request {{2}} mil gayi hai. Hum qeemat aur banane ka waqt quote mein bhejenge. Quote accept karne tak kuch ada nahin karna.

## ds_custom_quote
Sent when you send a quote. Button: **Accept and pay** (`/q/{{1}}`)

**English**
> {{1}}, your Das Sitare quote for custom set {{2}} is ready: {{3}}, made in {{4}}. The quote is open until {{5}}. Tap below to accept and pay.

**Roman Urdu**
> {{1}}, custom set {{2}} ka Das Sitare quote tayyar hai: {{3}}, {{4}} mein ban jayega. Quote {{5}} tak khula hai. Accept aur payment ke liye neeche tap karein.

## ds_custom_quote_reminder
Sent once, 24 hours after a quote that has not been accepted. Button: **Accept and pay** (`/q/{{1}}`)

**English**
> {{1}}, your Das Sitare quote for custom set {{2}} ({{3}}, made in {{4}}) is still open until {{5}}. Tap below to accept and pay.

**Roman Urdu**
> {{1}}, custom set {{2}} ka Das Sitare quote ({{3}}, {{4}} mein tayyar) {{5}} tak khula hai. Accept aur payment ke liye neeche tap karein.

## ds_custom_quote_expired
Sent when a quote runs out. No button.

**English**
> {{1}}, the Das Sitare quote for your custom set {{2}} has expired, so nothing was charged. Still want it? Send the request again on our website and we'll quote it afresh.

**Roman Urdu**
> {{1}}, custom set {{2}} ka Das Sitare quote khatam ho gaya hai, koi charge nahin hua. Ab bhi chahiye? Website par dobara request bhejein, hum naya quote denge.

## ds_custom_declined
Sent when you decline a request. No button.

**English**
> {{1}}, thank you for your Das Sitare custom request {{2}}. We're sorry, we can't make this one: {{3}}. You're welcome to send a different idea any time.

**Roman Urdu**
> {{1}}, Das Sitare custom request {{2}} ka shukriya. Maazrat, hum yeh design nahin bana sakte: {{3}}. Aap koi aur idea kabhi bhi bhej sakti hain.

## ds_custom_making
Sent when you approve the payment for a custom order. Button: **Track my order** (`/o/{{1}}`)

**English**
> Shukriya {{1}}! We've received your payment for order {{2}} and started making your custom set. It should be ready by {{3}}.

**Roman Urdu**
> Shukriya {{1}}! Order {{2}} ki payment mil gayi hai aur aap ka custom set banna shuru ho gaya hai. {{3}} tak tayyar ho jayega.

## ds_custom_ready
Sent when you tap Ready to pack. Button: **Track my order** (`/o/{{1}}`)

**English**
> {{1}}, your Das Sitare custom set (order {{2}}) is ready and will be on its way soon. You'll get the tracking number when it leaves.

**Roman Urdu**
> {{1}}, aap ka Das Sitare custom set (order {{2}}) tayyar hai aur jald rawana ho jayega. Rawangi par tracking number mil jayega.
