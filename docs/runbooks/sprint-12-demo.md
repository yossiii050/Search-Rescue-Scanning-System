# Sprint 12 demo: the searcher's side

A searcher sees who to look for, answers a team invitation, reports how a task ended, and signs out (FR-1001, FR-1002, FR-310, FR-408, FR-103). About 15 minutes after the setup. Automated version at the API level: `npm run e2e:sprint12 -w @sar/e2e`.

## Setup

As in [sprint-11-demo.md](sprint-11-demo.md): stack, field app, `npm run field-demo-setup`, and the phones of a Leader (`tl-qualified`), a Member (`trained`), and a Casual volunteer. In the C2, before the phones join, add to the Exercise incident a subject with a photo, an age, and the Clothing or Circumstances field (the part only Trained and above see).

## Steps

| # | Do | Expect |
| --- | --- | --- |
| 1 | Casual volunteer: choose the incident, accept the data notice, finish readiness. | Waiting for approval: the incident name only, no subject and no search area. |
| 2 | C2: approve the volunteer. | Their phone shows Awaiting team. Tap **Who we are looking for**: the basic details. |
| 3 | Leader and Member join; C2 makes team "Alpha", moves the Member in, appoints the Leader. Leader and Member open **Who we are looking for**. | The photo and the subject's details; more fields than the volunteer sees. |
| 4 | C2: invite the volunteer to Alpha. Volunteer: **Join the team**. | The volunteer is Joined and in Alpha. |
| 5 | C2: assign the queued task to Alpha. Leader: **Accept task**, then **Report task outcome**, Completed. | The C2 shows the report as an Info alert and the task awaits closure. |
| 6 | C2: create a second task with **New area task** and assign it to the Member; Member accepts. Leader, **My team**: **Report outcome for** the Member, Partially completed, with a reason. | The C2 shows the outcome and the reason. |
| 7 | Member: open **Who we are looking for** and tap **Sign out**. Then go back, check out, and tap **Sign out** again. | First: "Check out of the incident before you sign out." Then the sign-in screen. Signing in again asks for the password. |

Not covered: the main field screen covers the top bar, so **Sign out** and the language switch are reached from another screen; a lost network during a report, and iPhone behaviour (not tested on a phone). Where the browser exposes no battery level (iOS Safari), the roster shows no Battery critical for that member (OQ-210).
