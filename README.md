# Friendsmas

A private, full-day Christmas game show for 10–12 friends: a host control room on a laptop, a stage on the TV, and every guest playing on their phone.

The full product spec lives in the [Friendsmas Product Spec](https://claude.ai/code/artifact/00fe1706-0d45-4ff4-92a7-3ea455094363).

## What's built so far

**Block 5: the running order**

- **Seven slots, always in this order:** Round 1, Beat the House 1, Round 2, Beat the House 2, Round 3, Beat the House 3, Round 4. They're made automatically and live under Scoring as "Running order"; each slot shows what's left to fill in (for example "3 of 10 questions"). Slots can be renamed (a Beat the House slot is named after its game, such as Frisbee or Charades) but not removed or changed into another kind. Activities made before Block 5 sit underneath under "Other activities".
- **Quiz rounds** hold 10 questions each, answered by teams together. A question can be multiple choice, true or false, closest to, exact answer, a poll, "Who wrote this?" or a face mash, and any question can have a photo or a video clip. A clip plays on the TV when the question opens and the timer allows for it; "Play the clip again" replays it. Polls and "Closest to" questions can be set to "Everyone answers on their own": each guest answers on their own phone. In a poll, everyone in the majority scores the points for their team; in "Closest to", the team scores the points once if either teammate is closest.
- **Polls in a round:** teams vote between your own options, the guests or the teams (never their own team), and every team that picks the most popular answer scores the question's points.
- **Survey photos and screen time:** besides food and secret facts, the survey asks every player for a baby photo, the oldest photo in their camera roll, and their daily average screen time this week (all required; optional for the House). Photos save the moment they're picked. Guests who answered before these were added are taken back to the survey next time they open the link. The control room's Questionnaire panel shows everyone's photos and screen time, and a quiz question's photo can be any guest's survey photo ("…or use a guest's survey photo").
- **Who's who? (team by team):** uses the survey answers: baby photos, oldest camera-roll photos, secret facts or screen times. One question gives every team a turn, one after another: team 1 gets its own set to match, then "Next: [team]'s turn" gives team 2 a different set, and so on. Each set (4 by default, up to 6) comes only from guests on the other teams, picked at the start of the turn and spread so everyone appears about equally, so nothing gives the answer away. The team matches each one to a name on their phones (each name once); everyone else watches the TV. Each right match scores the question's points, plus an optional bonus for all of them. Before a team answers, the control room can give the turn to a different team instead. Turns get a minute unless you set a time. **Answers are held:** nothing is revealed between turns (the same photo, screen time or person can come up again in a later team's set, so a reveal would give it away). Each closed turn goes straight to "Next: [team]'s turn", no points are given out until every team has played, and then "Reveal everyone's answers" shows the answers one team at a time ("Show [team]'s answers"), before the quiz moves on.
- **Face mash in a round:** upload the mash photo and tick who's in it (up to 4) from the face mash names list (Jack, Fleur, Arabella, Tallulah, Finn, Harry, Pat, Amy, Carissa, Amber, Callan, Izzy and Ned to start with; "Edit the names list" in the question editor changes it for every face mash). Teams tick the names on their phones, in any order. Each right name scores the question's points, plus a bonus for getting everyone. A celebrity is optional: type one and teams type it too, with near-miss spellings flagged in the control room, where ✓/✗ decides it. Each person in the mash can have their original photo, shown above their name at the reveal.
- **"Who wrote this?" in a round:** pick a guest's secret fact; it goes on the TV anonymously, teams guess the writer, and the reveal unmasks them. The writer's phone tells them it's theirs, and their team can't score on it.
- **The House can win.** In each quiz round the House scores the same as the lowest team (kept up to date as answers are marked). In each Beat the House round the hosts play the game alongside the teams: the round shows its description (set with Edit; it appears on everyone's phones), then a points box for each team and the House. "Save the points" puts them on the scoreboard (an empty box means none; saving again replaces them), and the round's results on the TV rank the House among the teams. Each round can also have a photo ("Add a photo for the TV"), shown large beside the game's name and "Can you beat THE HOUSE?" while the round is on the TV. It's ranked on the leaderboard with the teams, wins ties, and if it finishes top the finale announces "The winner of Friendsmas is… The House".
- **The hosts are the House.** The survey starts with "I'm playing" / "I'm hosting (the House)". Hosts fill in their dish and selfie (secret facts optional), stay out of the team draw and secret missions, and appear with their photos beside "The House" on the leaderboard and in the finale. On the day their phones say "You're the House". The control room's ⋯ menu next to a guest switches them either way (before they're on a team).
- **Next up** steps through the running order: once the leaderboard is up to date, the big button starts the next unplayed slot.

**Block 1: joining, guest list, team draw and team identities**

- **Joining.** Guests open the private link (or scan the QR code on the TV), tap their name if you've added it, or type their own nickname, and pick an avatar. By default typed nicknames join straight away; switch off "Guests can join with their own nickname" in the control room to approve each one instead. Guests can change their nickname from their phone at any time. Phones are remembered. A guest who lost their place (closed the browser, new phone) taps their name under "Already joined?" or types the same nickname, and they're straight back in, with their answers intact; their other phone keeps working too. A 4-digit rejoin code still works as well.
- **Opened from Messenger or Instagram.** Those apps' own browsers forget guests when closed and can't do notifications, so the guest page shows an "Open in Safari" (or Chrome) button that carries their key across, plus the manual steps if the app blocks it.
- **Team draw.** The host locks the draw, and the server shuffles everyone into teams with a cryptographically secure random function and saves the result. The wheel on the TV only reveals what was saved, one name per spin, with the last team completed in a final "…which means" moment. Double clicks, a second tab or a refresh can't reroll anything.
- **Odd numbers.** With an odd number of guests, the host must choose between a team of three and a solo player before locking.
- **Keep apart.** In the Team draw panel, list pairs who mustn't be on the same team (couples, exes). The draw reshuffles until every pair is on different teams, so it's still a fair random draw, and late arrivals added with "random" go to a team without anyone they're kept apart from. If the pairs make it impossible, locking says so.
- **Reveal modes.** In live mode, each phone buzzes when its owner is drawn. In grand-finale mode, phones wait until every team is drawn.
- **Team identities.** Each team gets a colour, then types its own name on their phones (up to 24 characters) within two minutes. The host can edit or reject any name, and change any team's colour. (Updated in Block 4: the suggested names and mottos are gone.)
- **After the draw.** The host can add late arrivals to a team (or let the app choose one of the smallest teams), move players, mark someone as gone home, or reset the draw with a typed confirmation.
- **Control room.** One big button always does the next step. There's an intermission switch for the TV, and an activity log records every change.
- **Rehearsal.** "Add 6 test guests" fills the guest list for a practice run.

**Block 2: scoring and the leaderboard**

- **Activities.** Plan the day's games in the control room: team or individual, scored by places (for example 5, 3, 1), per correct answer or by your judgement, with optional instructions and a timer for the TV.
- **Team-only points.** Every point belongs to a team and can record which guest earned it. Totals are always added up from the points history, so nothing is counted twice. Undo voids a score; nothing is deleted.
- **Fast scoring.** One tap per team for places, a counter for correct answers, quick +1/+2/+3/+5 for judged games, and bonuses or penalties with a reason. Every award has a 10-second undo.
- **Hidden until revealed.** New points stay off the TV and phones. Show an activity's results, then reveal the standings: the leaderboard fills in from last place up, with each team's gain and movement.
- **Blackout and finale.** Freeze the leaderboard for the last stretch, then reveal the final results, ending with the winners, their photos and confetti. Ties share a place.
- **Phones** show what's playing, the timer, their team's place and their own share of the points, but only after the TV has revealed them.
- **Start fresh** clears a rehearsal (teams, points, reveals and test guests) but keeps your activities and the guest link. Once real points exist, the draw can't be reset.

**Block 3: the quiz engine**

- **Quizzes are activities.** Choose "Quiz on phones" when adding an activity, then set team or individual answers, points per correct answer, seconds per question and an optional speed bonus.
- **Question editor** in the control room: multiple choice (2–6 options), true or false, closest to, exact answer (several accepted spellings), poll and "Who wrote this?", each with an optional photo and video clip, its own points and time, notes for you and a fun fact. Reorder, edit or delete at any time.
- **Spreadsheet import.** Paste rows from Google Sheets or Excel (or a CSV) with the columns Type, Question, Answer, Wrong answers 1–5, Seconds, Points, Notes, Fun fact (type "poll" puts the answer and wrong answers in as the poll's choices). There's a template to download.
- **Running it.** The big button steps through: open a question, close answers (or let the timer do it), reveal the answer, next question, then show the round results. The TV shows the question, picture, options, countdown and who's answered; the reveal shows the answer and who got it.
- **Phones** show the question and answer buttons. In team quizzes, partners share one answer and see each other's choice; the last answer in counts.
- **Marking is automatic.** Typed answers ignore case and punctuation; near misses are flagged for you to tick or cross. You can overrule any mark, even after the reveal. Closest-number points go to every team tied for closest.
- **Presenter view** shows the answer, your notes, the fun fact, every answer as it comes in, and the next question. Questions and answers never reach guests' phones or the TV until you open and reveal them.

**Block 4: the guests, the show and The House**

- **Team names.** Teams type their own name on their phones (up to 24 characters, two minutes, no duplicates). Teams that don't choose stay as Team 1, Team 2 and so on. The host can edit a name, or reject it so the team can type a new one.
- **The phone footer.** Once a guest has joined, a bar along the bottom of their phone stays there all game: their photo and nickname (change either), their food and secret facts (change their answers), and their secret mission.
- **Photos everywhere.** Each guest's selfie sits on their wheel segment (upright when it reaches the pointer) and fills the screen when they're drawn. Photos also appear on team cards, the leaderboard, quiz and poll reveals, score awards, the missions reveal and the finale. Guests without a photo show their emoji.
- **Guest questionnaire.** Through the guest link, before or on the day: their dish (name, main/side/dessert/drinks/other, dietary notes), up to three secret facts, then their photo. A guest who hasn't done it is asked to finish it when they join, unless the draw or a quiz is happening. Before the day (`EVENT_DATE` in `shared/types.ts`, set to 2026-12-19), guests who have finished see a thank-you screen saying they can close the page; on the day the same link, on the same phone, takes them straight in. The control room shows everyone's answers, who hasn't finished, who has no photo, and what everyone's bringing, with warnings about duplicate dishes and missing courses. Guests can list up to three dishes, each with its own course and dietary notes ("Bringing more than one thing? Add another dish"). Every dish in the control room's answers table has "Leave off the welcome page" (and "Show it again"), for when two people have put in the same thing; it only hides that dish from the TV menu. Couples cooking together don't double up: in the survey, a guest can tap a dish someone has already listed ("Making a dish with someone who's already answered?") and the menu shows it once with both names and photos. If two people still type the same dish, the control room flags it as a duplicate; leave one of them off the welcome page. The host can fill in answers for someone. Secret facts only go to the control room (and back to the guest who wrote them) until one comes up in "Who wrote this?".
- **Welcome screen.** Replaces the arrivals screen on the TV, headed simply "Friendsmas": the menu grouped by course with each person's photo and name, the trophy ("Up for grabs"), everyone who's arrived, and the QR code to join. It updates live, and you can put it back on the TV later from the TV controls. Add photos from past Friendsmases in the control room's **Friendsmas memories** panel (pick several at once); the welcome screen then gives the slideshow the whole middle of the screen, with the menu and arrivals on the left and the trophy and QR code on the right. Each photo is shown whole, in a frame that fits its shape.
- **Secret missions.** Write the missions list at the top of the control room's Secret missions panel (six starter examples to replace; paste several at once, one per line). Send them one guest at a time from the table (Send a mission for a random one, or Choose… to pick it), to everyone waiting at once, or automatically as each guest joins; every guest gets a different mission, and it pops up on their phone straight away. Phones show a full-screen "Top secret mission" that must be tapped to reveal, can be hidden and viewed again from the corner button, and never appears on the TV or other phones. The control room table shows guest, mission (hidden until you choose to see it), whether they've opened it, and status, with redraw, choose a specific mission or take it back. "Completed" gives +5 to the guest's team (recorded against the guest, hidden until the next leaderboard reveal); "Noticed" fails it, voids the +5 if it was given, and flashes a "Mission failed" alert (with a buzz) on that guest's phone. An optional finale reveal stamps every mission on the TV.
- **Polls on phones.** A third activity format alongside live games and quizzes. General polls let guests vote for each other (with photos), the teams or your own options, scored as points for the winner, points for voting with the majority, or just for fun. Nobody can vote for themselves or their own team. "Who wrote this?" uses the secret facts: pick which facts to use and their order; each fact goes on the TV anonymously, everyone guesses whose it is (the writer sits it out), and the reveal shows the writer's photo and who guessed right. Points per right guess, plus a bonus for the writer(s) who fool the most people across the round. Votes stay secret until the reveal, with the same open → close → reveal → next flow and presenter view (live vote counts) as the quiz.
- **The Grand Prize.** Upload a trophy photo and photos of past winners. The trophy appears on the welcome and intermission screens, and gets its own unveiling before the finale: spotlights, drumroll, the trophy rising out of the dark and "The Grand Prize". Past winners appear in the welcome screen's slideshow, one after every two memories, in a gilded frame with a gold caption plaque, and the slideshow's title changes to "Hall of Fame" while they're on.
- **Sound.** Everything the TV plays is synthesised in the browser through a big-room reverb: brass fanfares, timpani hits, snare rolls ending in a cymbal crash, a long game-show buzzer and a ticking-clock countdown. Beat the House activities open with "Can you beat… THE HOUSE?" on screen and a deep announcer voice (the TV browser's own speech voice, pitched down) over a low brass hit. Chrome on a laptop has the best voices; if a TV browser has none, the words and the brass hit still play.
- **Videos.** Upload clips (MP4, WebM or MOV, up to 80 MB each, 1 GB in total) and use them in activities two ways: an opening video plays by itself, full screen with sound, when the activity goes on the TV; linked clips (up to 10 per activity, in the order you set) each get a ▶ Play button in that activity's controls, so you play them when you reach that point, such as the House's frisbee throw in a Beat the House round. After a clip ends the TV goes back to the activity. A bar at the top of the control room has play, pause, restart and skip; clips also end by themselves. Clips are stored in the event's own Durable Object storage in 1.5 MB chunks (no card needed) and streamed to the TV with seeking support. If you outgrow that, the upload and streaming code is in one place in `worker/room.ts`, ready to move to R2.
- **The House (other activities).** Any activity outside the running order can be "Beat the House": choose whether the highest or lowest score wins, the points for each team that beats the House and the points the House takes if nobody does. Before the round, lock in the House's score; it can't be changed and never reaches the TV or phones until the face-off. Record each team's score (quizzes and polls use the points earned), then face off on the TV: the vault door swings open on the House's score and each team is stamped "Beat it!" or "Beaten". The House wins ties, and teams that don't beat it get nothing. The House is ranked on the leaderboard with the teams and can win (see Block 5: the running order).

### The control room

- **Three views,** switched at the top: **Prepare** (the "Ready for the night?" checklist, writing rounds, the survey, missions, photos, videos and the prize), **Run the night** (the next step, scoring, teams, missions and the prize), and **Phone view** (big buttons for the night: the next step, whatever's live on the TV, the running order, TV controls and secret missions). Phones open on the phone view; each device remembers its choice.
- **Rules of the evening** (in Prepare): one rule per line, starting from a set that describes the night. "Show the rules on the TV" (or the button under Next up before the draw) puts "How tonight works" on the TV; "Show rule 2 of 8" reveals them one at a time so you can talk through each, or "Show them all". Locking the draw moves the TV on.
- **Notifications for secret missions:** guests turn them on from their phone (a card under their answers, and in their profile sheet). Android: one tap. iPhone (iOS 16.4+): "Get set up", then Share → Add to Home Screen, then open Friendsmas from the Home Screen and tap "Turn on notifications" (the link carries their sign-in across, since Home Screen apps keep their own storage). Whenever a guest is handed a new mission, each of their phones gets "🎄 Something's waiting for you" (guests don't know about secret missions until one arrives, so nothing guest-facing mentions them: the phone card is "Set up Friendsmas to play" and the rule says it's needed to play). Guests can send themselves a test; the control room shows 🔔 next to guests who have them on, "Send a test notification" in their ⋯ menu, and a count under Secret missions. Needs the `VAPID_PRIVATE_KEY` secret in Cloudflare (the public half is `VAPID_PUBLIC_KEY` in `shared/types.ts`); the sending is in `worker/push.ts`, with no libraries.
- **Ready for the night?** lists what's left (rounds short of 10 questions, Beat the House rounds without a description, survey answers, missing survey photos, missions, trophy, slideshow) with a "Go there" button for each.
- **Rehearse** (in Prepare): runs a full rehearsal on the TV. Tick who plays on their own phone (the hosts are ticked to start with, and play as normal players in a rehearsal), and add test guests to fill the teams. Nobody else is drawn or handed missions. "End the rehearsal" clears the test guests, the draw, teams, points and leaderboard, and puts secret missions back exactly as they were before it started.
- **Two control rooms at once:** each one can say who's using it ("This is Jack/Finn"); the others see "2 control rooms open" and what the other person just did, and the activity log names who did each thing. A quiz step meant for a question that's already moved on (Finn pressed Next while you pressed Reveal) is refused, as is revealing the leaderboard twice.
- **Undo:** voiding points asks first, then offers Undo for a few seconds; saving Beat the House points offers Undo too.
- **Tidying:** after the draw, the Teams panel shows teams compactly ("Edit teams" for the full editors). Old activities outside the running order can be hidden ("Hide these") and shown again. Removing real guests with Start fresh needs a second confirmation (type REMOVE EVERYONE).

## Screens

| Address | Who uses it |
| --- | --- |
| `/host` | You, on the laptop (needs the host password) |
| `/tv` | Connect a TV: it shows a 4-digit code; type it into **Connect a TV** in the control room and the TV becomes the stage (and remembers it next time) |
| `/stage?c=<event code>` | The TV screen. Follows the control room live. **Open TV screen on this laptop** opens it on the laptop, for HDMI |
| `/e/<event code>` | Guests' phones. Use **Copy guest link** in the control room |

## How it works

- `worker/` is the server: a Cloudflare Worker with one Durable Object (`EventRoom`) that holds the whole event. It handles one action at a time, so nothing can collide.
- `worker/logic.ts` holds every game rule as plain functions, with each feature's rules in a sibling module it brings in: `scoring.ts`, `quiz.ts`, `polls.ts`, `guests.ts` (the questionnaire), `missions.ts`, `house.ts` and `show.ts` (welcome screen, memories, grand prize and videos). `worker/views.ts` decides what each screen may see; unrevealed draw results, quiz answers, votes, secret facts, missions and the House's score never leave the server early.
- Pictures (quiz images, the trophy, past winners) and video chunks are stored in the Durable Object's SQLite storage; `worker/room.ts` serves them.
- `client/` is the React app for all three screens. `shared/types.ts` is shared by both sides.
- Sound is synthesised in the browser and only plays on the stage.

## Deploying to Cloudflare (one-time setup)

1. In the [Cloudflare dashboard](https://dash.cloudflare.com), go to **Workers & Pages → Create → Import a repository**, connect GitHub and choose `jacklunn2/friendsmas`.
2. Use these build settings:
   - Build command: `npm run build`
   - Deploy command: `npx wrangler deploy`
3. After the first deploy, open the Worker's **Settings → Variables and Secrets**, add a **Secret** called `HOST_PASSWORD` with a password of your choice, and redeploy.
4. Visit `https://friendsmas.<your-subdomain>.workers.dev/host` and sign in.

From then on, every push to `main` deploys automatically.

## Developing locally

```bash
npm install
cp .dev.vars.example .dev.vars   # then set a local HOST_PASSWORD
npm run dev                      # http://localhost:5173/host
```

Checks:

```bash
npm test                                             # game-rule tests
npm run typecheck
node scripts/simulate.mjs http://localhost:5173 <password>   # full rehearsal: host, stage, 12 phones, the questionnaire, missions, scoring, a quiz, polls, the House, the grand prize and a video upload
```

The rehearsal script starts the local event fresh and clears its guest list and activities, so only run it against your local server, never the live one.
