# Email

Builds a message, keeps it encrypted in the database until it is sent, and sends it from a worker. It knows nothing about the product it runs in: `boundary.test.ts` fails when it does.

Here so far: building a message, the settings and the sealing. The table and the worker come next (CLK-452).

| file | what it does |
|---|---|
| `message.ts` | `renderEmail`: both parts of a message from plain text, in one layout |
| `http-sender.ts` | `httpSender`: one POST in Resend's shape, and a code for every way it can fail |
| `index.ts` | what the rest of the app may import |
| `settings.ts` | `readEmailSettings`: `off`, `mailbox` or `http`, or an error that names the wrong setting |
| `seal.ts` | `emailKeys`: encrypts a waiting message, and turns an address into a key for counting |
| `sender.ts` | `Sender`: what a transport has to be |

## Rules
- Content is plain text. `renderEmail` is the only place that writes HTML, and it escapes everything.
- A link goes to the app's own origin, which comes from configuration, never from a request.
- No log line, error or readable column holds an address, a link or message text.
- The folder imports only what `boundary.test.ts` lists, and never reads the environment: the app passes it in.

## Take it to another product
1. This folder.
2. `src/db/schema/email-outbox.ts` and its migration.
3. A `mailer.ts` of your own: it reads the environment, says where the mailbox is allowed and names the kinds of message.
