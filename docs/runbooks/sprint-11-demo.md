# Sprint 11 demo: the Team Leader acts from the field

A team leader accepts the team's task, sees the team members, and lets a Casual volunteer into the team (FR-404, FR-316, FR-305 AC 4). About 15 minutes after the setup. Automated version at the API level: `npm run e2e:sprint11 -w @sar/e2e`.

## Setup

Follow [field-web-demo.md](field-web-demo.md): "Before anything else" (PC clock), "Once per PC" (Tailscale), then start the stack and the field app:

```bash
docker compose -f deploy/compose/compose.yaml --profile full up -d --build --wait
scripts/field-serve.sh --live            # add --replay for a desk demo without GPS
```

Once the stack is up, create the demo incident and the C2 account (it prints the password):

```bash
npm run field-demo-setup
```

On a stack that already holds telemetry history, wait a few minutes after the upgrade: member positions appear in the roster only after `operations` has read that history.

| Screen | Who | Where |
| --- | --- | --- |
| C2, desktop browser | Incident Commander (`field-demo-c2`, from `npm run field-demo-setup`) | `https://<host>/` |
| Phone 1 | Leader | `https://<host>:8446/` |
| Phone 2, or a second browser profile | Member | the same |
| Phone 3, or a third browser profile | Casual volunteer | the same |

Register the three field users with **Create account** on the sign-in page. Then, signed in as `sar-admin` in the C2, open **User administration** and give the Leader the qualification `tl-qualified` and the Member `trained`. Give the Casual user none. Wait 15 seconds before they join.

## Steps

| # | Do | Expect |
| --- | --- | --- |
| 1 | C2: open the Exercise incident (the one `field-demo-setup` created). Leader and Member: choose it, accept the data notice, finish readiness, **Start scan**. | Both show in the C2 as Scanning, not simulated. |
| 2 | C2, **Teams**: **New team** "Alpha"; **Move participant in** the Member; **Appoint leader** the Leader. | Within half a minute the Leader's phone offers **My team**. |
| 3 | C2, **Tasks**: **New area task**, draw an area, create it, **Assign to** Alpha. | Within half a minute both phones show the task. The Member reads "Waiting for the team leader to answer" and has no buttons. |
| 4 | Leader: **Accept task**. | The C2 shows the assignment Accepted; the Member's phone updates. (To show a rejection, **Reject** instead of accepting, type a reason, **Reject task**: C2 shows the reason and the task returns to the queue. Then assign it to Alpha again. A second task cannot show this, because it waits while Alpha holds one.) |
| 5 | Leader: open **My team**. | **Team members** lists the Member only, with state and "Position ±N m · time ago". It refreshes every 10 seconds. The Member has no My team screen. |
| 6 | Member: hold **SOS**. Then C2: acknowledge and resolve it. | The Leader's list shows "In distress", then clears. |
| 7 | Casual: choose the incident and send the join request. | The Casual phone waits for approval; within 10 seconds the request is under **Waiting to join** on the Leader's My team screen. |
| 8 | Leader: **Approve**. | The Casual user is in Alpha, without a step in the C2, and appears in **Team members**. |
| 9 | A second Casual user (or the same steps with a fourth account) asks to join. Leader: **Reject**, **Reject request**. | That phone reads "Request declined" and offers **Back to incidents**. |
| 10 | C2: move the Leader out of Alpha. | The Leader's phone no longer offers the team screen (FR-112 AC 2). |

## Afterwards

`npm run field-demo-reset` closes the demo incident and keeps the accounts.

## Not part of this demo

Lost contact positions (they need several minutes of silence), and distributing the task among members (FR-405).
