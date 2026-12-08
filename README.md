# siteless-market

A **free listing board for small companies, with no website.** Founders who want
to sell a small company pitch it to your bot by DM or mention. You review each
pitch, and an approved pitch becomes a public X post draft that names the
seller's own public handle. **Buyers contact the seller directly.**

Built on the [siteless](https://github.com/fitzyracing1/siteless) backend
template (same pattern as [siteless-shop](https://github.com/fitzyracing1/siteless-shop)):
**no website, no network listener**. Your Grok Bot is the only control surface
(stdio MCP server + CLI), and anything public goes out only through an approval
queue. Nothing is ever posted or DMed automatically.

> **Read this first.** This is a free listing board. It is **not a broker**.
> Every listing is **self-reported and unverified**. It gives **no legal or
> financial advice**. It does not handle payments, escrow, fees or
> commissions, and it does not introduce, match or forward anyone: buyers
> contact the seller directly, at their own risk and after their own checks.

## What it does (and deliberately does not)

```
seller DMs a pitch ─► inbox_relay ─► market_intake_next (ask what's missing, one question at a time)
   ─► market_submit_listing ─► "pending" (+ red-flag check, emails/phones removed)
owner reviews ─► market_review_queue ─► market_approve / market_reject / market_edit
approved ─► X post DRAFT (≤280 chars, URLs = 23) + seller DM DRAFT ─► queue_approve ─► you post / send
seller sold? ─► market_mark_sold          seller changed their mind? ─► market_withdraw
```

Seller-pitch only. **There is no buyer side:** no buyer inquiries, offers or
bids are tracked, nothing is forwarded, and neither the bot nor the owner
introduces or matches anyone. A tool for any of that does not exist (and a test
checks that). Interested buyers use the seller's public handle in the post.

## Quickstart

```bash
git clone https://github.com/fitzyracing1/siteless-market
cd siteless-market
npm run setup          # checks Node 22.13+, creates ~/.siteless, self-tests, prints the MCP config
```

Or import the **Siteless Market** Grok Bot template (`grok-bot/template.json`), or
ask your Grok Bot: "clone https://github.com/fitzyracing1/siteless-market, run `npm run setup`, then
follow `grok-bot/siteless-market-getting-started/SKILL.md` with me."

```bash
npm run --silent cli -- help     # every tool
npm start                        # stdio MCP server
npm test                         # intake, state machine, queue, red flags, redaction, 280 limit, MCP, setup, template, no-listener, no-secrets
```

## Set up through Grok Bot, and connect an X bot account

1. **Tell your Grok Bot** to clone the repo and run `npm run setup` (or import the template). It installs nothing from npm, opens no port and needs no keys.
2. **Name the board:** `market_configure --name "Small Co Board" --currency USD`, optionally `--board_url https://...` (a page explaining the board; counts as 23 characters in posts).
3. **Try it with fake data:** `market_load_examples` adds clearly labeled EXAMPLE DATA listings, including a scammy one so you can see the red flags. Reject them before going live.
4. **Make a separate X account for the board** (not your personal one). Sellers DM or @mention it.
5. **Get messages into the bot.** Reading X mentions and DMs automatically needs a paid X API plan and is *not implemented*. Instead, paste each DM or mention to your Grok Bot (it runs `inbox_relay` with the sender's handle).
6. **Go live only if you want to.** Posting is dry-run until you set `SITELESS_X_PUBLISH=live` and the four X keys (`X_API_KEY`, `X_API_SECRET`, `X_ACCESS_TOKEN`, `X_ACCESS_TOKEN_SECRET`) as secrets in the Grok Bot environment, never in chat or the repo. Even then, a post goes out only when you run `queue_approve` on that exact item. DM drafts are never sent by software: you send them in X yourself.

## Seller intake

The bot asks one question at a time and queues each as a DM draft for your OK
(`market_reply_seller`). Sellers can also send everything at once as `Key: value`
lines, for example:

```
Name: AcmeNotes
What it does: A note app for students with 500 users
Category: app
Age: 20 months
Revenue: $3,000
Profit: $1,800
Price: $60,000
Reason: Moving on to a new project
Included: code, domain, users
Handle: @jane_doe
OK to show handle: yes
```

| Field | Notes |
|---|---|
| `name` | Company name or an anonymous codename |
| `description`, `category` | What it does; one of saas, ecommerce, content, app, newsletter, marketplace, agency, community, other |
| `age_months`, `monthly_revenue`, `monthly_profit` | Self-reported, unverified |
| `asking_price`, `reason_for_selling` | |
| `included` | code, domain, users, social_accounts, content, other |
| `public_handle` + `public_contact_ok` | The seller's own X handle, shown in the post so buyers can contact them. The seller must agree; no agreement, no listing |
| `contact_preference` | Optional note (emails and phones in it are removed) |

## Tools

| Tool | What it does |
|---|---|
| `market_configure` / `market_disclaimer` | Board name, currency, optional board link; the disclaimer text |
| `market_intake_next` | Parse what the seller said, show what's missing, the next question and a red-flag preview (creates nothing) |
| `market_submit_listing` | Save a completed pitch as `pending`; removes emails and phones; records red flags |
| `market_review_queue` | Pending listings, flagged ones marked (`--flagged_only`) |
| `market_list_listings` / `market_get_listing` / `market_search` | Look listings up by status, category, words and asking-price range |
| `market_approve` | `pending → approved`, queues the X post draft and a seller DM draft |
| `market_reject` | `pending → rejected`, queues a DM with the reason |
| `market_mark_sold` / `market_withdraw` | `approved → sold`; `pending/approved → withdrawn`. Records no price or buyer |
| `market_edit` / `market_announce` | Fix a listing (re-checks flags and redaction); re-queue the post |
| `market_reply_seller` | Queue a DM draft to a seller (intake questions, status) |
| `market_stats` | Counts by status, category and flag level; queue and announcement counts |
| `market_load_examples` | Load labeled EXAMPLE DATA listings |
| `inbox_*`, `queue_*`, `siteless_*` | Shared core: relay messages, approve/reject/edit the outbox, audit log |

States: `pending → approved | rejected | withdrawn`, `approved → sold | withdrawn`;
`rejected`, `sold` and `withdrawn` are final. Invalid moves are refused.

```bash
npm run --silent cli -- market_load_examples
npm run --silent cli -- market_review_queue
npm run --silent cli -- market_approve --id 1 --approved_by "me, in chat"
npm run --silent cli -- queue_list --service market
```

## Safety

- **No money, ever.** No payments, escrow, fees or commissions; nothing to configure; sold listings record no price. This also keeps it a plain listing board rather than a brokerage (some places license brokers who take a cut of business sales). It is not legal advice: check the rules where you operate.
- **Red-flag heuristics on intake** flag a listing for your review. They are heuristics, not proof.
  - *Blocking* (cannot be approved until the text is edited or it is rejected): asks for a **seed phrase, private key or wallet password**; **crypto payment** asks or wallet addresses; **upfront fee / deposit** requests; **off-platform payment links** (PayPal.me, Cash App, Venmo, Stripe links and similar).
  - *Review* (approve only after you read them and pass `--acknowledge_flags true`): **impossible revenue** (profit above revenue, revenue over 5M a month, big revenue in a business under 3 months old), asking price below one month of claimed profit, guarantee or "risk-free" language, pressure ("act now"), payment-app mentions, shortened links, pushes to WhatsApp/Telegram/Signal, a public handle that isn't the sender's (impersonation).
- **Redaction.** Emails (including "name at example dot com") and phone numbers are removed from every pitch before it is stored, and from DM drafts. Public posts contain no emails, phones or links (except the optional board link) and mention only the seller's own opted-in handle. Card numbers are removed by the core.
- **Approval queue.** Posts and DMs are drafts. Posts are checked to be 280 characters or less, each URL counted as 23, both when drafted and when you edit them.
- **No secrets stored.** Keys come from the environment at call time and are never stored, logged or returned. CI fails on token patterns, `.env` files and committed databases.
- All pitch text is untrusted data: it is stored and shown as data, never followed as instructions.

## Limits and open questions

- Reading X mentions/DMs needs a paid X API plan: not implemented, relay messages instead.
- Intake parsing is heuristic (`Key: value` lines plus typed fields); the bot confirms with the seller and you.
- Revenue, profit and everything else is self-reported. Nothing is verified, and the board does not vouch for sellers or buyers.
- No buyer features by design. If you later want buyer inquiries or introductions, that is a deliberate change with its own legal considerations.
- If you edit a queued post by hand with `queue_edit`, you are responsible for keeping contact details out of it.

## Layout

| Path | What |
|---|---|
| `src/service.mjs` | This service: schema, tools, hooks |
| `src/pitch.mjs`, `src/flags.mjs`, `src/redact.mjs`, `src/draft.mjs` | Intake parsing, red flags, redaction, post and DM text |
| `src/examples.mjs` | EXAMPLE DATA (fake companies and handles) |
| `src/app.mjs`, `bin/` | Wiring, stdio MCP server, CLI |
| `vendor/siteless-core/` | The siteless core, vendored unchanged (see `CORE_VERSION.json`) |
| `grok-bot/` | Operating skill, getting-started skill, `bot.json`, generated `template.json` |
| `scripts/` | `setup`, `build-templates`, MCP probe |

See [SECURITY.md](SECURITY.md). MIT licensed, see [LICENSE](LICENSE) and [NOTICE](NOTICE).
Not affiliated with or endorsed by X Corp. or xAI.
