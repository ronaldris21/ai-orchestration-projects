# Email

Builds a message, keeps it encrypted in the database until it is sent, and sends it from a worker. It knows nothing about the product it runs in: `boundary.test.ts` fails when it does.

| file | what it does |
|---|---|
| `message.ts` | `renderEmail`: both parts of a message from plain text, in one layout |
| `http-sender.ts` | `httpSender`: one POST in Resend's shape, and a code for every way it can fail |
| `settings.ts` | `readEmailSettings`: `off`, `mailbox` or `http`, or an error that names the wrong setting |
| `seal.ts` | `emailKeys`: encrypts a waiting message, and turns an address into a key for counting |
| `sender.ts` | `Sender`: what a transport has to be |
| `outbox.ts` | `queueEmail`: writes a message into the caller's transaction, within the limits. The only file that touches the table |
| `worker.ts` | `startEmailWorker`: sends what is due, tries again, gives up at the expiry date. `emailStatus` says how it goes |
| `index.ts` | what the app may import |

## How a message goes out
1. A feature calls `queueEmail` as the last step of its own transaction. If that rolls back, there is no message.
2. The worker claims one due row, sends it with no transaction open, and settles it. The content is deleted then.
3. A refusal that can pass is tried again after 30 s, 2 min, 10 min, 30 min, then every hour, until the message expires (24 hours at most). Then the row is `failed` with a code.
4. Settled rows are deleted after 30 days.

## Rules
- Content is plain text. `renderEmail` is the only place that writes HTML, and it escapes everything.
- A link goes to the app's own origin, which comes from configuration, never from a request.
- No log line, error or readable column holds an address, a link or message text.
- The folder imports only what `boundary.test.ts` lists, and never reads the environment: the app passes it in.

## Take it to another product
1. This folder.
2. `src/db/schema/email-outbox.ts` and its migration.
3. A `mailer.ts` of your own: it reads the environment, says where the mailbox is allowed and names the kinds of message.
